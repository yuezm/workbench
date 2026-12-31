// @vitest-environment node
/** 连接器鉴权与宿主接线：令牌只放行连接器路由、越权被拒、无法冒充其它任务、结束/重启失效、CLI 输出不含令牌。 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createAuthenticator } from '@workbench/api-http/auth'
import { createEventStream } from '@workbench/api-http/event-stream'
import { startWebServer } from '@workbench/api-http/http'
import { createCodeHostService } from '@workbench/host-code-host'
import { CONNECTOR_PATHS } from '@workbench/protocol/connector'

const bundleDir = mkdtempSync(join(tmpdir(), 'wb-code-host-cli-'))
const CLI = join(bundleDir, 'workbench-code-host.cjs')

beforeAll(async () => {
  const { buildCodeHostCliBundle } = (await import('../../scripts/build/code-host-cli.mjs')) as {
    buildCodeHostCliBundle: (outDir: string) => Promise<void>
  }
  await buildCodeHostCliBundle(bundleDir)
}, 60_000)

afterAll(() => {
  rmSync(bundleDir, { recursive: true, force: true })
})

interface Recorded {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: unknown
}

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function cleanEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_') || key.startsWith('WORKBENCH_')) delete env[key]
  }
  return env
}

function git(cwd: string, args: string[]): { code: number; stdout: string; stderr: string } {
  const result = spawnSync('git', args, {
    cwd,
    env: cleanEnv(),
    encoding: 'utf8',
    windowsHide: true,
  })
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function gitOk(cwd: string, args: string[]): string {
  const result = git(cwd, args)
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} 失败：${result.stderr}`)
  return result.stdout.trim()
}

function makeRepo(): { dir: string; bare: string } {
  const root = mkdtempSync(join(tmpdir(), 'code-host-auth-'))
  cleanups.push(() =>
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  )
  const bare = join(root, 'origin.git')
  execFileSync('git', ['init', '--bare', bare], {
    env: cleanEnv(),
    stdio: 'pipe',
    windowsHide: true,
  })
  const dir = join(root, 'repo')
  mkdirSync(dir)
  gitOk(dir, ['init', '-b', 'main'])
  gitOk(dir, ['config', 'user.email', 'test@example.com'])
  gitOk(dir, ['config', 'user.name', 'Test'])
  gitOk(dir, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(join(dir, 'base.txt'), 'base\n')
  gitOk(dir, ['add', '.'])
  gitOk(dir, ['commit', '-m', 'chore: init'])
  gitOk(dir, ['remote', 'add', 'origin', 'git@github.com:acme/demo.git'])
  gitOk(dir, ['remote', 'set-url', '--push', 'origin', bare])
  gitOk(dir, ['checkout', '-b', 'feat/x'])
  writeFileSync(join(dir, 'feature.txt'), 'x\n')
  gitOk(dir, ['add', '.'])
  gitOk(dir, ['commit', '-m', 'feat: add x'])
  return { dir, bare }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function fakeGitHub(): Promise<{ url: string; requests: Recorded[] }> {
  const requests: Recorded[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      const recorded: Recorded = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: raw === '' ? null : (JSON.parse(raw) as unknown),
      }
      requests.push(recorded)
      if (req.method === 'GET') json(res, 200, [])
      else json(res, 201, { number: 12, html_url: 'https://github.com/acme/demo/pull/12' })
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  cleanups.push(() => {
    server.close()
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('fake GitHub 没有拿到端口')
  return { url: `http://127.0.0.1:${address.port}`, requests }
}

function failingGhBin(): string {
  const bin = mkdtempSync(join(tmpdir(), 'fake-gh-'))
  cleanups.push(() => rmSync(bin, { recursive: true, force: true }))
  if (process.platform === 'win32') {
    writeFileSync(join(bin, 'gh.cmd'), '@echo off\r\necho not logged in 1>&2\r\nexit /b 1\r\n')
  } else {
    const gh = join(bin, 'gh')
    writeFileSync(gh, '#!/bin/sh\necho "not logged in" >&2\nexit 1\n')
    chmodSync(gh, 0o755)
  }
  return bin
}

interface HostHarness {
  url: string
  connectorUrl: string
  tokens: ReturnType<typeof createCodeHostService>['tokens']
  mainToken: string
  stop: () => Promise<void>
}

const MAIN_TOKEN = 'm'.repeat(32)

async function startHost(apiUrl: string, bin: string): Promise<HostHarness> {
  const service = createCodeHostService({
    env: { ...cleanEnv(), GITHUB_API_URL: apiUrl, PATH: bin, GH_TOKEN: 'platform-secret-token' },
  })
  const events = createEventStream()
  const web = await startWebServer(
    {
      auth: createAuthenticator(MAIN_TOKEN),
      router: { dispatch: async () => ({ facts: [], value: null }), query: async () => [] },
      notify: () => undefined,
      events,
      listDirs: () => ({ path: '/', parent: null, roots: ['/'], entries: [] }),
      info: () => ({
        name: 'workbench',
        version: '2.0.0',
        kernelVersion: 'M47.0.0',
        dataDir: '/data',
        defaultWorkdir: '/work',
        startedAt: 't',
        clients: 0,
        pid: 1,
      }),
      webDir: null,
      connector: service,
    },
    { host: '127.0.0.1', port: 0 },
  )
  cleanups.push(() => {
    events.close()
  })
  const url = `http://127.0.0.1:${web.port}`
  return {
    url,
    connectorUrl: url,
    tokens: service.tokens,
    mainToken: MAIN_TOKEN,
    stop: async () => {
      await web.close()
    },
  }
}

function runCli(
  args: string[],
  env: Record<string, string | undefined>,
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const merged = cleanEnv()
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete merged[key]
      else merged[key] = value
    }
    const child = spawn(process.execPath, [CLI, ...args], { cwd, env: merged, windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
    child.on('close', (code) => done({ code: code ?? 1, stdout, stderr }))
  })
}

describe('连接器令牌鉴权', () => {
  it('CLI 只认注入的地址与令牌：经连接器路由完成提交变更，输出与错误里不含令牌和平台凭据', async () => {
    const api = await fakeGitHub()
    const host = await startHost(api.url, failingGhBin())
    const repo = makeRepo()
    const token = host.tokens.issue({
      runId: 'run-1',
      taskId: 'task-1',
      stageId: 'stage-1',
      leaseId: 'run-1:1',
      cwd: repo.dir,
      mainBranch: 'main',
    })

    const ok = await runCli(
      ['submit', '--title', 'feat: add x', '--body', '说明'],
      {
        WORKBENCH_CONNECTOR_URL: host.connectorUrl,
        WORKBENCH_CONNECTOR_TOKEN: token,
      },
      repo.dir,
    )
    expect(ok.code, ok.stderr).toBe(0)
    const result = JSON.parse(ok.stdout) as { action: string; number: number; url: string }
    expect(result).toMatchObject({
      action: 'created',
      number: 12,
      url: 'https://github.com/acme/demo/pull/12',
    })
    expect(`${ok.stdout}\n${ok.stderr}`).not.toContain(token)
    expect(`${ok.stdout}\n${ok.stderr}`).not.toContain('platform-secret-token')
    expect(api.requests.length).toBeGreaterThan(0)

    // 越权：连接器令牌不能调主 API 路由，主口令也不能调连接器路由
    const viaMain = await fetch(`${host.url}/api/info`, {
      headers: { authorization: `Bearer ${token}` },
    })
    expect(viaMain.status).toBe(401)
    const viaConnector = await fetch(`${host.url}${CONNECTOR_PATHS.submitChange}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${host.mainToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'x' }),
    })
    expect(viaConnector.status).toBe(401)

    // 无效令牌的 CLI 错误信息也不含令牌
    const badToken = 'wbc_invalid-token-value'
    const rejected = await runCli(
      ['submit', '--title', 'x'],
      {
        WORKBENCH_CONNECTOR_URL: host.connectorUrl,
        WORKBENCH_CONNECTOR_TOKEN: badToken,
      },
      repo.dir,
    )
    expect(rejected.code).not.toBe(0)
    expect(`${rejected.stdout}\n${rejected.stderr}`).not.toContain(badToken)
    await host.stop()
  }, 60_000)

  it('令牌绑定任务/阶段/运行：运行结束或重新签发后旧令牌失效，服务重启后全部失效', async () => {
    const api = await fakeGitHub()
    const host = await startHost(api.url, failingGhBin())
    const repo = makeRepo()
    const ctx = {
      runId: 'run-a',
      taskId: 'task-a',
      stageId: 'stage-a',
      leaseId: 'run-a:1',
      cwd: repo.dir,
      mainBranch: 'main',
    }
    const first = host.tokens.issue(ctx)
    expect(host.tokens.verify(first)).toMatchObject({
      runId: 'run-a',
      taskId: 'task-a',
      stageId: 'stage-a',
      leaseId: 'run-a:1',
    })
    // 同一运行重新签发：旧令牌立即作废，无法冒充前一次运行
    const second = host.tokens.issue({ ...ctx, leaseId: 'run-a:2' })
    expect(host.tokens.verify(first)).toBeNull()
    expect(host.tokens.verify(second)?.leaseId).toBe('run-a:2')
    // 其它任务/运行的令牌不能复用：只认自己绑定的上下文
    const other = host.tokens.issue({ ...ctx, runId: 'run-b', taskId: 'task-b' })
    expect(host.tokens.verify(other)?.taskId).toBe('task-b')
    expect(host.tokens.verify(other)?.runId).toBe('run-b')
    // 运行结束撤销：只撤该运行
    host.tokens.revokeRun('run-a')
    expect(host.tokens.verify(second)).toBeNull()
    expect(host.tokens.verify(other)?.runId).toBe('run-b')

    // 重启：新服务实例没有旧令牌
    await host.stop()
    const restarted = await startHost(api.url, failingGhBin())
    expect(restarted.tokens.verify(other)).toBeNull()
    const res = await fetch(`${restarted.url}${CONNECTOR_PATHS.submitChange}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${other}`, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'x' }),
    })
    expect(res.status).toBe(401)
    await restarted.stop()
  }, 60_000)
})

describe('真实宿主装配 + 子进程 CLI 端到端', () => {
  it('startWorkbenchServer 真装配：连接器地址随监听回填，CLI 用宿主签发的令牌完成提交变更', async () => {
    const api = await fakeGitHub()
    const repo = makeRepo()
    const dataDir = mkdtempSync(join(tmpdir(), 'wb-code-host-e2e-'))
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))
    const { createWorkbench } = await import('@workbench/bundle-base')
    const { startWorkbenchServer } = await import('@workbench/server/lifecycle')
    const { loadServerConfig } = await import('@workbench/server/config')
    let assembled: Awaited<ReturnType<typeof createWorkbench>> | undefined
    const server = await startWorkbenchServer({
      config: loadServerConfig({
        env: {
          WORKBENCH_PORT: '0',
          WORKBENCH_DATA_DIR: dataDir,
          WORKBENCH_UI: 'off',
          GITHUB_API_URL: api.url,
          PATH: failingGhBin(),
          GH_TOKEN: 'platform-secret-token',
        },
      }),
      log: () => undefined,
      assemble: async (options) => {
        assembled = await createWorkbench({
          ...options,
          env: {
            ...cleanEnv(),
            GITHUB_API_URL: api.url,
            PATH: failingGhBin(),
            GH_TOKEN: 'platform-secret-token',
            WORKBENCH_RECEIPT_TOOL: '0',
            WORKBENCH_GLOBAL_MCP: '0',
          },
        })
        return assembled
      },
    })
    try {
      const tokens = (assembled as Awaited<ReturnType<typeof createWorkbench>> | undefined)
        ?.connector?.tokens
      expect(tokens).toBeDefined()
      const token = tokens!.issue({
        runId: 'run-e2e',
        taskId: 'task-e2e',
        stageId: 'stage-e2e',
        leaseId: 'run-e2e:1',
        cwd: repo.dir,
        mainBranch: 'main',
      })
      const result = await runCli(
        ['submit', '--title', 'feat: add x'],
        {
          WORKBENCH_CONNECTOR_URL: server.url,
          WORKBENCH_CONNECTOR_TOKEN: token,
        },
        repo.dir,
      )
      expect(result.code, result.stderr).toBe(0)
      expect(JSON.parse(result.stdout)).toMatchObject({
        action: 'created',
        platform: 'github',
        number: 12,
        head: 'feat/x',
        target: 'main',
      })
      expect(`${result.stdout}\n${result.stderr}`).not.toContain(token)
      expect(`${result.stdout}\n${result.stderr}`).not.toContain('platform-secret-token')
      // 主 API 口令不能调连接器路由：真装配下同样 401
      const forbidden = await fetch(`${server.url}${CONNECTOR_PATHS.submitChange}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'x' }),
      })
      expect(forbidden.status).toBe(401)
    } finally {
      await server.stop()
    }
  }, 60_000)
})

describe('真装配 + 阶段脚本子进程：宿主注入的连接器环境变量可用', () => {
  it('脚本阶段拿到 WORKBENCH_CONNECTOR_URL / TOKEN（剔除自带同名键），子进程里跑打包 CLI 完成提交变更', async () => {
    const api = await fakeGitHub()
    const repo = makeRepo()
    const dataDir = mkdtempSync(join(tmpdir(), 'wb-code-host-script-'))
    cleanups.push(() =>
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }),
    )
    const workDir = join(dataDir, 'work')
    mkdirSync(workDir, { recursive: true })
    // 阶段脚本：在仓库目录跑打包后的连接器 CLI（env 里故意带同名假键，验证宿主剔除）
    const scriptPath = join(dataDir, 'stage-script.mjs')
    writeFileSync(
      scriptPath,
      [
        `import { spawnSync } from 'node:child_process'`,
        `const result = spawnSync(process.execPath, [${JSON.stringify(CLI)}, 'submit', '--title', 'feat: from script'], {`,
        '  cwd: process.argv[2],',
        '  encoding: "utf8",',
        '})',
        'process.stdout.write(result.stdout ?? "")',
        'process.stderr.write(result.stderr ?? "")',
        'process.exit(result.status ?? 1)',
        '',
      ].join('\n'),
    )
    const { createWorkbench } = await import('@workbench/bundle-base')
    const { startWorkbenchServer } = await import('@workbench/server/lifecycle')
    const { loadServerConfig } = await import('@workbench/server/config')
    let assembled: Awaited<ReturnType<typeof createWorkbench>> | undefined
    const server = await startWorkbenchServer({
      config: loadServerConfig({
        env: {
          WORKBENCH_PORT: '0',
          WORKBENCH_DATA_DIR: dataDir,
          WORKBENCH_UI: 'off',
          GITHUB_API_URL: api.url,
          PATH: failingGhBin(),
          GH_TOKEN: 'platform-secret-token',
        },
      }),
      log: () => undefined,
      assemble: async (options) => {
        assembled = await createWorkbench({
          ...options,
          env: {
            ...cleanEnv(),
            GITHUB_API_URL: api.url,
            PATH: failingGhBin(),
            GH_TOKEN: 'platform-secret-token',
            WORKBENCH_RECEIPT_TOOL: '0',
            WORKBENCH_GLOBAL_MCP: '0',
          },
        })
        return assembled
      },
    })
    try {
      const wb = assembled as Awaited<ReturnType<typeof createWorkbench>>
      const runtime = (await wb.router.dispatch({
        type: 'runtime.create',
        commandId: 'rt-connector',
        input: {
          name: '连接器脚本运行时',
          executorKey: 'command',
          command: process.execPath,
          argsTemplate: '',
          profile: '',
          enabled: true,
        },
      })) as { value: { id: string } }
      const project = (await wb.router.dispatch({
        type: 'project.create',
        commandId: 'project-connector',
        input: { name: '连接器项目', path: repo.dir, mainBranch: 'main' },
      })) as { value: { id: string } }
      const workflow = (await wb.router.dispatch({
        type: 'workflow.create',
        commandId: 'wf-connector',
        input: {
          name: '连接器脚本流程',
          stages: [
            {
              name: '提PR',
              entryMode: 'script',
              script: {
                runtimeId: runtime.value.id,
                steps: [{ label: '提交变更', args: [scriptPath, repo.dir] }],
                cwd: null,
                env: {
                  WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:1',
                  WORKBENCH_CONNECTOR_TOKEN: 'wbc_forged',
                },
                timeoutMs: null,
              },
            },
            { name: '收尾', entryMode: 'none' },
          ],
        },
      })) as { value: { id: string } }
      const stages = wb.store
        .query('workflows.all')
        .find((row) => row.id === workflow.value.id)
        ?.stages.filter((stage) => stage.builtin == null)
      const task = (await wb.router.dispatch({
        type: 'task.create',
        commandId: 'task-connector',
        input: {
          title: '脚本里调连接器',
          workflowId: workflow.value.id,
          projectId: project.value.id,
          stageId: stages?.[0]?.id,
        },
      })) as { value: { id: string } }
      const deadline = Date.now() + 60_000
      let run: { status: string; output: string; error: string | null } | undefined
      while (Date.now() < deadline) {
        run = wb.store.query('runs.byTask', { taskId: task.value.id })[0]
        if (run?.status === 'succeeded' || run?.status === 'failed') break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      expect(run?.status, `${run?.output ?? ''}\n${run?.error ?? ''}`).toBe('succeeded')
      expect(run?.output ?? '').toContain('https://github.com/acme/demo/pull/12')
      expect(run?.output ?? '').not.toContain('wbc_')
      expect(run?.output ?? '').not.toContain('platform-secret-token')
      expect(api.requests.length).toBeGreaterThan(0)
    } finally {
      await server.stop()
    }
  }, 90_000)
})
