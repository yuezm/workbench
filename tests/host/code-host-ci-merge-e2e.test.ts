// @vitest-environment node
/** 票 03 端到端：真实宿主装配 + 打包后的连接器 CLI 子进程 + 假 GitHub 平台 + 临时裸仓库，覆盖查 CI、查合并状态、合并。 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createCodeHostService } from '@workbench/host-code-host'

const bundleDir = mkdtempSync(join(tmpdir(), 'wb-code-host-ci-cli-'))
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
  const root = mkdtempSync(join(tmpdir(), 'code-host-ci-e2e-'))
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
        Object.entries(table).find(
          ([pattern]) => pattern.endsWith('*') && key.startsWith(pattern.slice(0, -1)),
        )?.[1]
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
const MERGE_SHA = '2222222222222222222222222222222222222222'

function prFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number: 12,
    html_url: 'https://github.com/acme/demo/pull/12',
    head: { ref: 'feat/x', sha: HEAD_SHA },
    base: { ref: 'main' },
    mergeable: true,
    mergeable_state: 'clean',
    ...overrides,
  }
}

/** 假 GitHub 路由：按路径区分 PR 详情、open PR 列表、分支保护、检查运行、提交状态、合并与删分支。 */
function platformTable(overrides: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    'GET /repos/acme/demo/pulls/12': (_req, res) => json(res, 200, prFixture()),
    'GET /repos/acme/demo/pulls?*': (_req, res) => json(res, 200, [{ number: 12 }]),
    'GET /repos/acme/demo/branches/main/protection/required_status_checks': (_req, res) =>
      json(res, 404, { message: 'Branch not protected' }),
    [`GET /repos/acme/demo/commits/${HEAD_SHA}/check-runs?per_page=100`]: (_req, res) =>
      json(res, 200, { check_runs: [] }),
    [`GET /repos/acme/demo/commits/${HEAD_SHA}/status`]: (_req, res) =>
      json(res, 200, { statuses: [] }),
    'PUT /repos/acme/demo/pulls/12/merge': (_req, res) =>
      json(res, 200, { merged: true, sha: MERGE_SHA, message: 'Pull Request successfully merged' }),
    'DELETE /repos/acme/demo/git/refs/heads/feat/x': (_req, res) => {
      res.writeHead(204)
      res.end()
    },
    ...overrides,
  }
}

/** 起一套真实宿主装配（startWorkbenchServer + createWorkbench），返回连接器令牌与地址。 */
async function startHost(apiUrl: string): Promise<{
  url: string
  token: string
  stop: () => Promise<void>
}> {
  const dataDir = mkdtempSync(join(tmpdir(), 'wb-code-host-ci-e2e-'))
  cleanups.push(() =>
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }),
  )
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
        GH_TOKEN: 'platform-secret-token',
      },
    }),
    log: () => undefined,
    assemble: async (options) => {
      assembled = await createWorkbench({
        ...options,
        env: {
          ...cleanEnv(),
          GITHUB_API_URL: apiUrl,
          PATH: failingGhBin(),
          GH_TOKEN: 'platform-secret-token',
          WORKBENCH_RECEIPT_TOOL: '0',
          WORKBENCH_GLOBAL_MCP: '0',
        },
      })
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
    cwd: repo.dir,
    mainBranch: 'main',
  })
  return { url: server.url, token, stop: () => server.stop() }
}

describe('连接器 CLI 子进程端到端 · 查询 CI 状态 / 查询合并状态 / 合并', () => {
  it('ci-status：真实宿主装配 + 打包 CLI 子进程，必过检查与全部检查两种判定、无 CI、失败检查带名称链接', async () => {
    let protectionConfigured = true
    const api = await fakeGitHub(
      platformTable({
        'GET /repos/acme/demo/branches/main/protection/required_status_checks': (_req, res) => {
          if (!protectionConfigured) json(res, 404, { message: 'Branch not protected' })
          else json(res, 200, { contexts: ['build'] })
        },
        [`GET /repos/acme/demo/commits/${HEAD_SHA}/check-runs?per_page=100`]: (_req, res) =>
          json(res, 200, {
            check_runs: [
              {
                name: 'build',
                status: 'completed',
                conclusion: 'success',
                html_url: 'https://github.com/acme/demo/runs/1',
              },
              {
                name: 'lint',
                status: 'completed',
                conclusion: 'failure',
                html_url: 'https://github.com/acme/demo/runs/2',
              },
            ],
          }),
        [`GET /repos/acme/demo/commits/${HEAD_SHA}/status`]: (_req, res) =>
          json(res, 200, { statuses: [] }),
      }),
    )
    const host = await startHost(api.url)
    try {
      const env = {
        WORKBENCH_CONNECTOR_URL: host.url,
        WORKBENCH_CONNECTOR_TOKEN: host.token,
      }
      const repo = makeRepo()
      // 必过检查只配置了 build：可选检查 lint 失败不拦
      const required = await runCli(['ci-status'], env, repo.dir)
      expect(required.code, required.stderr).toBe(0)
      expect(JSON.parse(required.stdout)).toMatchObject({
        platform: 'github',
        status: 'passed',
        scope: 'required',
        noChecks: false,
        headSha: HEAD_SHA,
        pr: { number: 12, url: 'https://github.com/acme/demo/pull/12' },
      })
      expect(`${required.stdout}\n${required.stderr}`).not.toContain(host.token)
      expect(`${required.stdout}\n${required.stderr}`).not.toContain('platform-secret-token')

      // 读不到分支保护：看全部检查，lint 失败即失败，失败项带名称与链接
      protectionConfigured = false
      const all = await runCli(['ci-status', '--pr', '12'], env, repo.dir)
      expect(all.code, all.stderr).toBe(0)
      const parsed = JSON.parse(all.stdout) as {
        status: string
        scope: string
        headSha: string
        checks: Array<{ name: string; url: string; state: string }>
      }
      expect(parsed).toMatchObject({ status: 'failed', scope: 'all', headSha: HEAD_SHA })
      expect(parsed.checks.find((check) => check.state === 'failed')).toEqual({
        name: 'lint',
        url: 'https://github.com/acme/demo/runs/2',
        state: 'failed',
        raw: 'failure',
      })
      const failed = api.requests.filter((item) => item.method === 'GET')
      expect(
        failed.some((item) => item.url.includes('/commits/') && item.url.includes('check-runs')),
      ).toBe(true)
    } finally {
      await host.stop()
    }
  }, 60_000)

  it('ci-status：仓库没有任何检查返回 noChecks；平台 401 报 auth_failed、限流报 rate_limited（退出 1 且脱敏）', async () => {
    let mode: 'none' | 'auth' | 'rate' = 'none'
    const api = await fakeGitHub(
      platformTable({
        'GET /repos/acme/demo/pulls/12': (_req, res) => {
          if (mode === 'auth') json(res, 401, { message: 'Bad credentials platform-secret-token' })
          else if (mode === 'rate')
            json(res, 429, { message: 'API rate limit exceeded platform-secret-token' })
          else json(res, 200, prFixture())
        },
      }),
    )
    const host = await startHost(api.url)
    try {
      const env = {
        WORKBENCH_CONNECTOR_URL: host.url,
        WORKBENCH_CONNECTOR_TOKEN: host.token,
      }
      const repo = makeRepo()
      const none = await runCli(['ci-status'], env, repo.dir)
      expect(none.code, none.stderr).toBe(0)
      expect(JSON.parse(none.stdout)).toMatchObject({
        status: 'waiting',
        noChecks: true,
        scope: 'none',
        checks: [],
      })

      mode = 'auth'
      const auth = await runCli(['ci-status'], env, repo.dir)
      expect(auth.code).toBe(1)
      expect(auth.stderr).toContain('auth_failed')
      expect(auth.stderr).not.toContain(host.token)
      expect(auth.stderr).not.toContain('platform-secret-token')

      mode = 'rate'
      const rate = await runCli(['ci-status'], env, repo.dir)
      expect(rate.code).toBe(1)
      expect(rate.stderr).toContain('rate_limited')
      expect(rate.stderr).not.toContain('platform-secret-token')
    } finally {
      await host.stop()
    }
  }, 60_000)

  it('merge-status 与 merge：可合并性原因、merge commit 请求形状（不 squash）、删源分支与受保护分支不删', async () => {
    let state: Record<string, unknown> = { mergeable: false, mergeable_state: 'blocked' }
    const api = await fakeGitHub(
      platformTable({
        'GET /repos/acme/demo/pulls/12': (_req, res) => json(res, 200, prFixture(state)),
      }),
    )
    const host = await startHost(api.url)
    try {
      const env = {
        WORKBENCH_CONNECTOR_URL: host.url,
        WORKBENCH_CONNECTOR_TOKEN: host.token,
      }
      const repo = makeRepo()
      const blocked = await runCli(['merge-status'], env, repo.dir)
      expect(blocked.code, blocked.stderr).toBe(0)
      const blockedResult = JSON.parse(blocked.stdout) as {
        mergeable: boolean
        reasons: string[]
        mergeableState: string
      }
      expect(blockedResult).toMatchObject({ mergeable: false, mergeableState: 'blocked' })
      expect(blockedResult.reasons[0]).toContain('保护规则')

      state = { mergeable: true, mergeable_state: 'clean' }
      const ok = await runCli(['merge-status', '--pr', '12'], env, repo.dir)
      expect(JSON.parse(ok.stdout)).toMatchObject({ mergeable: true, reasons: [] })

      const merged = await runCli(['merge', '--pr', '12', '--head-sha', HEAD_SHA], env, repo.dir)
      expect(merged.code, merged.stderr).toBe(0)
      expect(JSON.parse(merged.stdout)).toEqual({
        platform: 'github',
        merged: true,
        pr: {
          number: 12,
          url: 'https://github.com/acme/demo/pull/12',
          headSha: HEAD_SHA,
          head: 'feat/x',
          target: 'main',
        },
        mergeCommitSha: MERGE_SHA,
        sourceBranchDeleted: true,
        warnings: [],
      })
      const mergeCall = api.requests.find((item) => item.method === 'PUT')
      expect(mergeCall?.url).toBe('/repos/acme/demo/pulls/12/merge')
      expect(mergeCall?.body).toEqual({ merge_method: 'merge', sha: HEAD_SHA })
      const deleteCall = api.requests.find((item) => item.method === 'DELETE')
      expect(deleteCall?.url).toBe('/repos/acme/demo/git/refs/heads/feat/x')
      expect(`${merged.stdout}\n${merged.stderr}`).not.toContain('platform-secret-token')
    } finally {
      await host.stop()
    }
  }, 60_000)

  it('merge：受保护分支不删且只记警告；删分支失败不改变已合并结论；合并接口失败退出 1 并给出原因', async () => {
    let headRef = 'release/v1'
    let mergeStatus = 200
    const api = await fakeGitHub(
      platformTable({
        'GET /repos/acme/demo/pulls/12': (_req, res) =>
          json(res, 200, prFixture({ head: { ref: headRef, sha: HEAD_SHA } })),
        'PUT /repos/acme/demo/pulls/12/merge': (_req, res) => {
          if (mergeStatus === 200) json(res, 200, { merged: true, sha: MERGE_SHA })
          else
            json(res, mergeStatus, {
              message: 'Pull Request is not mergeable platform-secret-token',
            })
        },
        'DELETE /repos/acme/demo/git/refs/heads/feat/y': (_req, res) =>
          json(res, 422, { message: 'Reference does not exist platform-secret-token' }),
      }),
    )
    const host = await startHost(api.url)
    try {
      const env = {
        WORKBENCH_CONNECTOR_URL: host.url,
        WORKBENCH_CONNECTOR_TOKEN: host.token,
      }
      const repo = makeRepo()
      const protectedBranch = await runCli(['merge', '--pr', '12'], env, repo.dir)
      expect(protectedBranch.code, protectedBranch.stderr).toBe(0)
      const protectedResult = JSON.parse(protectedBranch.stdout) as {
        merged: boolean
        sourceBranchDeleted: boolean
        warnings: string[]
      }
      expect(protectedResult.merged).toBe(true)
      expect(protectedResult.sourceBranchDeleted).toBe(false)
      expect(protectedResult.warnings[0]).toContain('受保护')
      expect(api.requests.some((item) => item.method === 'DELETE')).toBe(false)

      headRef = 'feat/y'
      const deleteFailed = await runCli(['merge', '--pr', '12'], env, repo.dir)
      expect(deleteFailed.code, deleteFailed.stderr).toBe(0)
      const deleteFailedResult = JSON.parse(deleteFailed.stdout) as {
        merged: boolean
        sourceBranchDeleted: boolean
        warnings: string[]
      }
      expect(deleteFailedResult.merged).toBe(true)
      expect(deleteFailedResult.sourceBranchDeleted).toBe(false)
      expect(deleteFailedResult.warnings[0]).toContain('删除源分支 feat/y 失败')
      expect(deleteFailedResult.warnings[0]).not.toContain('platform-secret-token')

      mergeStatus = 405
      const failed = await runCli(['merge', '--pr', '12'], env, repo.dir)
      expect(failed.code).toBe(1)
      expect(failed.stdout).toBe('')
      expect(failed.stderr).toContain('merge_failed')
      expect(failed.stderr).toContain('Pull Request is not mergeable')
      expect(failed.stderr).not.toContain('platform-secret-token')
      expect(failed.stderr).not.toContain(host.token)
    } finally {
      await host.stop()
    }
  }, 60_000)
})

describe('连接器服务直调 · 供阶段命令复用（无 HTTP 层）', () => {
  it('createCodeHostService 的 ciStatus / mergeStatus / merge 与 handle 同一口径', async () => {
    const api = await fakeGitHub(
      platformTable({
        [`GET /repos/acme/demo/commits/${HEAD_SHA}/check-runs?per_page=100`]: (_req, res) =>
          json(res, 200, {
            check_runs: [
              { name: 'build', status: 'completed', conclusion: 'success', html_url: null },
            ],
          }),
      }),
    )
    const repo = makeRepo()
    const service = createCodeHostService({
      env: { ...cleanEnv(), GITHUB_API_URL: api.url, PATH: failingGhBin(), GH_TOKEN: 't' },
    })
    const token = service.tokens.issue({
      runId: 'r',
      taskId: null,
      stageId: null,
      leaseId: 'r:1',
      cwd: repo.dir,
      mainBranch: 'main',
    })
    const ci = await service.ciStatus(token, { head: 'feat/x', target: 'main' })
    expect(ci).toMatchObject({ status: 'passed', scope: 'all', noChecks: false, headSha: HEAD_SHA })
    expect(ci.checks).toEqual([{ name: 'build', url: null, state: 'passed', raw: 'success' }])
    expect((await service.mergeStatus(token)).mergeable).toBe(true)
    const merged = await service.merge(token)
    expect(merged).toMatchObject({ merged: true, sourceBranchDeleted: true, warnings: [] })
  }, 60_000)
})
