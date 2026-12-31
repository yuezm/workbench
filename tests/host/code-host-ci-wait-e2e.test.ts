// @vitest-environment node
/**
 * 票 05 端到端：真实宿主装配 + 打包后的连接器 CLI 子进程 + 假 GitHub 平台 + 临时裸仓库。
 * 覆盖「等CI」检查命令 wait-ci 的五条路径（等待→通过、无 CI、失败、超时、head 变化重置）与错误归类；
 * 回执块用 kit 的 parseReceiptBlock 解析（与 executor-command 的 applyReceiptBlock 同口径），
 * 卡片经内核 receiveRun 解析出 ask 卡与选项去向（tests/kernel/decide.card.test.ts 补脚本轮用例）。
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { parseReceiptBlock } from '@workbench/plugins-kit/receipt-block'

const bundleDir = mkdtempSync(join(tmpdir(), 'wb-code-host-wait-ci-cli-'))
const CLI = join(bundleDir, 'workbench-code-host.cjs')

beforeAll(async () => {
  const { buildCodeHostCliBundle } = (await import('../../scripts/build/code-host-cli.mjs')) as {
    buildCodeHostCliBundle: (outDir: string) => Promise<void>
  }
  await buildCodeHostCliBundle(bundleDir)
}, 60_000)

afterAll(() => {
  rmSync(bundleDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

interface Recorded {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: unknown
}

type Handler = (req: Recorded, res: ServerResponse) => void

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
  const root = mkdtempSync(join(tmpdir(), 'code-host-wait-ci-e2e-'))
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

async function fakeGitHub(
  table: Record<string, Handler>,
): Promise<{ url: string; requests: Recorded[] }> {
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
      const key = `${recorded.method} ${recorded.url}`
      const matched =
        table[key] ??
        Object.entries(table).find(([pattern]) => {
          if (!pattern.includes('*')) return false
          const escaped = pattern
            .split('*')
            .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
            .join('.*')
          return new RegExp(`^${escaped}$`).test(key)
        })?.[1]
      if (matched === undefined) json(res, 500, { message: `unexpected ${key}` })
      else matched(recorded, res)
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

const HEAD_SHA = '1111111111111111111111111111111111111111'
const HEAD_SHA2 = '3333333333333333333333333333333333333333'

function prFixture(headSha = HEAD_SHA): Record<string, unknown> {
  return {
    number: 12,
    html_url: 'https://github.com/acme/demo/pull/12',
    head: { ref: 'feat/x', sha: headSha },
    base: { ref: 'main' },
    mergeable: true,
    mergeable_state: 'clean',
  }
}

type CheckRun = { name: string; status: string; conclusion?: string | null; html_url?: string }

function platformTable(options: {
  headSha?: () => string
  checks?: () => CheckRun[]
  statuses?: () => Array<{ context: string; state: string; target_url?: string }>
  protection?: () => { status: number; body: unknown }
}): Record<string, Handler> {
  const headSha = options.headSha ?? (() => HEAD_SHA)
  const checks = options.checks ?? (() => [])
  const statuses = options.statuses ?? (() => [])
  const protection =
    options.protection ?? (() => ({ status: 404, body: { message: 'Branch not protected' } }))
  return {
    'GET /repos/acme/demo/pulls?*': (_req, res) => json(res, 200, [{ number: 12 }]),
    'GET /repos/acme/demo/pulls/12': (_req, res) => json(res, 200, prFixture(headSha())),
    'GET /repos/acme/demo/branches/main/protection/required_status_checks': (_req, res) => {
      const next = protection()
      json(res, next.status, next.body)
    },
    'GET /repos/acme/demo/commits/*/check-runs?per_page=100': (_req, res) =>
      json(res, 200, { check_runs: checks() }),
    'GET /repos/acme/demo/commits/*/status': (_req, res) =>
      json(res, 200, { statuses: statuses() }),
  }
}

/** 起一套真实宿主装配（startWorkbenchServer + createWorkbench），返回连接器地址、令牌与数据目录。 */
async function startHost(
  apiUrl: string,
  options: { ghToken?: string; cwd?: string } = {},
): Promise<{
  url: string
  token: string
  dataDir: string
  stop: () => Promise<void>
}> {
  const dataDir = mkdtempSync(join(tmpdir(), 'wb-code-host-wait-ci-e2e-'))
  cleanups.push(() =>
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }),
  )
  const ghToken = options.ghToken ?? 'platform-secret-token'
  const { createWorkbench } = await import('@workbench/bundle-base')
  const { startWorkbenchServer } = await import('@workbench/server/lifecycle')
  const { loadServerConfig } = await import('@workbench/server/config')
  const repo = makeRepo()
  let assembled: Awaited<ReturnType<typeof createWorkbench>> | undefined
  const server = await startWorkbenchServer({
    config: loadServerConfig({
      env: {
        WORKBENCH_PORT: '0',
        WORKBENCH_DATA_DIR: dataDir,
        WORKBENCH_UI: 'off',
        GITHUB_API_URL: apiUrl,
        PATH: failingGhBin(),
        ...(ghToken === '' ? {} : { GH_TOKEN: ghToken }),
      },
    }),
    log: () => undefined,
    assemble: async (assembleOptions) => {
      const assembleEnv: NodeJS.ProcessEnv = {
        ...cleanEnv(),
        GITHUB_API_URL: apiUrl,
        PATH: failingGhBin(),
        WORKBENCH_RECEIPT_TOOL: '0',
        WORKBENCH_GLOBAL_MCP: '0',
      }
      delete assembleEnv.GH_TOKEN
      delete assembleEnv.GITHUB_TOKEN
      if (ghToken !== '') assembleEnv.GH_TOKEN = ghToken
      assembled = await createWorkbench({ ...assembleOptions, env: assembleEnv })
      return assembled
    },
  })
  const tokens = (assembled as Awaited<ReturnType<typeof createWorkbench>> | undefined)?.connector
    ?.tokens
  expect(tokens).toBeDefined()
  const token = tokens!.issue({
    runId: 'run-ci',
    taskId: 'task-ci',
    stageId: 'stage-ci',
    leaseId: 'run-ci:1',
    cwd: options.cwd ?? repo.dir,
    mainBranch: 'main',
  })
  return { url: server.url, token, dataDir, stop: () => server.stop() }
}

function waitEnv(host: { url: string; token: string; dataDir: string }): Record<string, string> {
  return {
    WORKBENCH_CONNECTOR_URL: host.url,
    WORKBENCH_CONNECTOR_TOKEN: host.token,
    WORKBENCH_CONNECTOR_TASK_ID: 'task-ci',
    WORKBENCH_CONNECTOR_STAGE_ID: 'stage-ci',
    WORKBENCH_CONNECTOR_STATE_DIR: join(host.dataDir, 'connector-state'),
  }
}

function stateFile(host: { dataDir: string }): string {
  return join(host.dataDir, 'connector-state', 'ci-wait-task-ci-stage-ci.json')
}

describe('连接器 CLI 子进程端到端 · 等CI 检查命令 wait-ci', () => {
  it('等待→通过、无 CI（宽限后）、失败、超时、head 变化重置五条路径的输出回执', async () => {
    const repo = makeRepo()
    let mode: 'waiting' | 'passed' | 'none' | 'failed' = 'waiting'
    let currentHead = HEAD_SHA
    const api = await fakeGitHub(
      platformTable({
        headSha: () => currentHead,
        checks: () => {
          if (mode === 'passed')
            return [
              {
                name: 'build',
                status: 'completed',
                conclusion: 'success',
                html_url: 'https://github.com/acme/demo/runs/1',
              },
            ]
          if (mode === 'failed')
            return [
              {
                name: 'lint',
                status: 'completed',
                conclusion: 'failure',
                html_url: 'https://github.com/acme/demo/runs/2',
              },
            ]
          if (mode === 'none') return []
          return [
            {
              name: 'build',
              status: 'in_progress',
              conclusion: null,
              html_url: 'https://github.com/acme/demo/runs/1',
            },
          ]
        },
      }),
    )
    const host = await startHost(api.url)
    try {
      const env = waitEnv(host)

      // 1) 等待：输出 later 回执并落状态文件
      const waiting = await runCli(['wait-ci'], env, repo.dir)
      expect(waiting.code, waiting.stderr).toBe(0)
      const waitingBlock = parseReceiptBlock(waiting.stdout)
      expect(waitingBlock?.later).toBeDefined()
      expect(waitingBlock?.ask).toBeUndefined()
      expect(waiting.stdout).toContain('等待检查结果：build')
      const saved = JSON.parse(readFileSync(stateFile(host), 'utf8')) as {
        headSha: string
        startedAt: string
      }
      expect(saved.headSha).toBe(HEAD_SHA)
      expect(Number.isNaN(Date.parse(saved.startedAt))).toBe(false)
      expect(`${waiting.stdout}\n${waiting.stderr}`).not.toContain(host.token)
      expect(`${waiting.stdout}\n${waiting.stderr}`).not.toContain('platform-secret-token')

      // 2) 通过：纯文本成功摘要，无回执块，清状态
      mode = 'passed'
      const passed = await runCli(['wait-ci'], env, repo.dir)
      expect(passed.code, passed.stderr).toBe(0)
      expect(parseReceiptBlock(passed.stdout)).toBeNull()
      expect(passed.stdout).toContain('CI 通过')
      expect(passed.stdout).toContain('https://github.com/acme/demo/pull/12')
      expect(() => readFileSync(stateFile(host))).toThrow()

      // 3) 无 CI：首次（宽限内）输出 later；把首次检查时间回拨到宽限之外后再查，按通过（无 CI）
      mode = 'none'
      const noChecksFirst = await runCli(['wait-ci'], env, repo.dir)
      expect(noChecksFirst.code, noChecksFirst.stderr).toBe(0)
      expect(parseReceiptBlock(noChecksFirst.stdout)?.later).toBeDefined()
      expect(noChecksFirst.stdout).not.toContain('通过（无 CI）')
      const noChecksState = JSON.parse(readFileSync(stateFile(host), 'utf8')) as {
        headSha: string
        startedAt: string
      }
      writeFileSync(
        stateFile(host),
        JSON.stringify({
          ...noChecksState,
          startedAt: new Date(Date.now() - 31_000).toISOString(),
        }),
      )
      const noChecksAfter = await runCli(['wait-ci'], env, repo.dir)
      expect(noChecksAfter.code, noChecksAfter.stderr).toBe(0)
      expect(parseReceiptBlock(noChecksAfter.stdout)).toBeNull()
      expect(noChecksAfter.stdout).toContain('通过（无 CI）')
      expect(() => readFileSync(stateFile(host))).toThrow()

      // 4) 失败：带选项去向的失败卡回执块
      mode = 'failed'
      const failed = await runCli(['wait-ci', '--pr', '12'], env, repo.dir)
      expect(failed.code, failed.stderr).toBe(0)
      const failedBlock = parseReceiptBlock(failed.stdout)
      expect(failedBlock?.later).toBeUndefined()
      const ask = failedBlock?.ask?.[0]
      expect(ask?.title).toBe('CI 失败')
      expect(ask?.options).toEqual(['让智能体重修（推荐）', '重跑 CI', '暂不处理', '放弃'])
      expect(ask?.optionActions).toEqual([
        { do: 'goto', stage: '写代码' },
        { do: 'retry' },
        { do: 'await' },
        { do: 'goto', stage: '已阻塞' },
      ])
      expect(ask?.text).toContain('lint')
      expect(ask?.text).toContain('https://github.com/acme/demo/runs/2')
      expect(ask?.text).toContain('failure')
      expect(ask?.text).toContain('https://github.com/acme/demo/pull/12')

      // 5) 超时：写状态并回拨起点超过 --max-wait-minutes 后，输出超时卡
      mode = 'waiting'
      const timeoutStart = await runCli(['wait-ci', '--max-wait-minutes', '1'], env, repo.dir)
      expect(parseReceiptBlock(timeoutStart.stdout)?.later).toBeDefined()
      const timeoutState = JSON.parse(readFileSync(stateFile(host), 'utf8')) as {
        headSha: string
        startedAt: string
      }
      writeFileSync(
        stateFile(host),
        JSON.stringify({
          ...timeoutState,
          startedAt: new Date(Date.now() - 61_000).toISOString(),
        }),
      )
      const timedOut = await runCli(['wait-ci', '--max-wait-minutes', '1'], env, repo.dir)
      expect(timedOut.code, timedOut.stderr).toBe(0)
      const timeoutAsk = parseReceiptBlock(timedOut.stdout)?.ask?.[0]
      expect(timeoutAsk?.title).toBe('等 CI 超时')
      expect(timeoutAsk?.text).toContain('总等待上限 1 分钟')
      expect(timeoutAsk?.optionActions).toEqual([
        { do: 'goto', stage: '写代码' },
        { do: 'retry' },
        { do: 'await' },
        { do: 'goto', stage: '已阻塞' },
      ])

      // 6) head 变化重置计时：旧状态已超上限，新 head 到来后重新计时并继续 later
      const beforeHead = await runCli(['wait-ci'], env, repo.dir)
      expect(parseReceiptBlock(beforeHead.stdout)?.later).toBeDefined()
      const oldState = JSON.parse(readFileSync(stateFile(host), 'utf8')) as {
        headSha: string
        startedAt: string
      }
      writeFileSync(
        stateFile(host),
        JSON.stringify({
          ...oldState,
          startedAt: new Date(Date.now() - 61 * 60_000).toISOString(),
        }),
      )
      currentHead = HEAD_SHA2
      const reset = await runCli(['wait-ci'], env, repo.dir)
      expect(reset.code, reset.stderr).toBe(0)
      expect(parseReceiptBlock(reset.stdout)?.later).toBeDefined()
      expect(reset.stdout).toContain(HEAD_SHA2)
      const newState = JSON.parse(readFileSync(stateFile(host), 'utf8')) as {
        headSha: string
        startedAt: string
      }
      expect(newState.headSha).toBe(HEAD_SHA2)
      expect(Date.now() - Date.parse(newState.startedAt)).toBeLessThan(60_000)
    } finally {
      await host.stop()
    }
  }, 120_000)

  it('临时错误继续等待复查；鉴权失败、仓库不存在与凭据缺失直接发失败卡', async () => {
    const repo = makeRepo()
    let mode: 'ok' | 'rate' | 'auth' = 'ok'
    const api = await fakeGitHub({
      ...platformTable({
        checks: () => [
          {
            name: 'build',
            status: 'completed',
            conclusion: 'success',
            html_url: 'https://github.com/acme/demo/runs/1',
          },
        ],
      }),
      'GET /repos/acme/demo/pulls?*': (_req, res) => {
        if (mode === 'rate')
          json(res, 429, { message: 'API rate limit exceeded platform-secret-token' })
        else if (mode === 'auth')
          json(res, 401, { message: 'Bad credentials platform-secret-token' })
        else json(res, 200, [{ number: 12 }])
      },
    })
    const host = await startHost(api.url)
    try {
      const env = waitEnv(host)
      mode = 'rate'
      const rate = await runCli(['wait-ci'], env, repo.dir)
      expect(rate.code, rate.stderr).toBe(0)
      expect(parseReceiptBlock(rate.stdout)?.later).toBeDefined()
      expect(rate.stdout).toContain('临时错误 rate_limited')
      expect(rate.stdout).not.toContain('platform-secret-token')
      expect(JSON.parse(readFileSync(stateFile(host), 'utf8')).headSha).toBeNull()

      mode = 'auth'
      const auth = await runCli(['wait-ci'], env, repo.dir)
      expect(auth.code, auth.stderr).toBe(0)
      const authAsk = parseReceiptBlock(auth.stdout)?.ask?.[0]
      expect(authAsk?.title).toBe('CI 查询失败')
      expect(authAsk?.text).toContain('平台鉴权失败')
      expect(authAsk?.text).toContain('auth_failed')
      expect(authAsk?.optionActions).toEqual([
        { do: 'goto', stage: '写代码' },
        { do: 'retry' },
        { do: 'await' },
        { do: 'goto', stage: '已阻塞' },
      ])
      expect(auth.stdout).not.toContain('platform-secret-token')
      expect(auth.stdout).not.toContain(host.token)
      expect(() => readFileSync(stateFile(host))).toThrow()

      // 仓库不存在（假平台对 PR 列表返回 404）：确定性失败卡
      const notFoundApi = await fakeGitHub({
        'GET /repos/acme/demo/pulls?*': (_req, res) => json(res, 404, { message: 'Not Found' }),
      })
      const host404 = await startHost(notFoundApi.url)
      try {
        const notFound = await runCli(['wait-ci'], waitEnv(host404), repo.dir)
        expect(notFound.code, notFound.stderr).toBe(0)
        const notFoundAsk = parseReceiptBlock(notFound.stdout)?.ask?.[0]
        expect(notFoundAsk?.text).toContain('不存在')
        expect(notFoundAsk?.text).toContain('not_found')
      } finally {
        await host404.stop()
      }

      // 凭据缺失（宿主无 GH_TOKEN 且 gh 未登录）：确定性失败卡并说明缺什么
      const noCredHost = await startHost(api.url, { ghToken: '' })
      try {
        const noCred = await runCli(['wait-ci'], waitEnv(noCredHost), repo.dir)
        expect(noCred.code, noCred.stderr).toBe(0)
        const noCredAsk = parseReceiptBlock(noCred.stdout)?.ask?.[0]
        expect(noCredAsk?.title).toBe('CI 查询失败')
        expect(noCredAsk?.text).toContain('缺少平台凭据')
        expect(noCredAsk?.text).toContain('missing_credentials')
      } finally {
        await noCredHost.stop()
      }

      // 非 git 仓库目录：not_a_repo 确定性失败卡
      const notRepoDir = mkdtempSync(join(tmpdir(), 'not-a-repo-'))
      cleanups.push(() => rmSync(notRepoDir, { recursive: true, force: true }))
      const notRepoHost = await startHost(api.url, { cwd: notRepoDir })
      try {
        const notRepo = await runCli(['wait-ci'], waitEnv(notRepoHost), notRepoDir)
        expect(notRepo.code, notRepo.stderr).toBe(0)
        expect(parseReceiptBlock(notRepo.stdout)?.ask?.[0].text).toContain('not_a_repo')
      } finally {
        await notRepoHost.stop()
      }
    } finally {
      await host.stop().catch(() => undefined)
    }
  }, 120_000)
})
