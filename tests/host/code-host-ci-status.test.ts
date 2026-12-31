// @vitest-environment node
/** GitHub 适配器（票 03）：查询 CI 状态、查询合并状态、合并；假 GitHub 平台 + 临时裸仓库覆盖归一规则与错误码。 */
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ConnectorError,
  createCodeHostService,
  createGitHubConnector,
  isTransientConnectorError,
  type ConnectorCallContext,
  type ConnectorContext,
} from '@workbench/host-code-host'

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

function makeRepo(branch = 'feat/x'): { dir: string; bare: string } {
  const root = mkdtempSync(join(tmpdir(), 'code-host-github-ci-'))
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
  gitOk(dir, ['checkout', '-b', branch])
  writeFileSync(join(dir, 'feature.txt'), 'x\n')
  gitOk(dir, ['add', '.'])
  gitOk(dir, ['commit', '-m', 'feat: add x'])
  return { dir, bare }
}

function json(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers?: Record<string, string>,
): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

/** 假 GitHub：路由表按「METHOD 路径」精确匹配，或以 * 结尾做前缀匹配；未命中回 500 unexpected。 */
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

function connectorEnv(apiUrl: string, bin: string, token?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...cleanEnv(), GITHUB_API_URL: apiUrl, PATH: bin }
  delete env.GH_TOKEN
  delete env.GITHUB_TOKEN
  if (token !== undefined) env.GH_TOKEN = token
  return env
}

const ctx: ConnectorContext = {
  runId: 'run-1',
  taskId: 'task-1',
  stageId: 'stage-1',
  leaseId: 'run-1:1',
  cwd: '',
  mainBranch: 'main',
}

function callCtx(cwd: string, mainBranch = 'main'): ConnectorCallContext {
  return {
    ...ctx,
    cwd,
    mainBranch,
    remote: { host: 'github.com', projectPath: 'acme/demo' },
  }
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

function run(
  name: string,
  status: string,
  conclusion: string | null,
  htmlUrl: string | null = null,
): Record<string, unknown> {
  return { name, status, conclusion, html_url: htmlUrl }
}

function status(
  context: string,
  state: string,
  targetUrl: string | null = null,
): Record<string, unknown> {
  return { context, state, target_url: targetUrl }
}

const PR_BY_NUMBER = 'GET /repos/acme/demo/pulls/12'
const MERGE = 'PUT /repos/acme/demo/pulls/12/merge'
const PR_LIST_PREFIX = 'GET /repos/acme/demo/pulls?*'
const PROTECTION = 'GET /repos/acme/demo/branches/main/protection/required_status_checks'
const CHECK_RUNS = `GET /repos/acme/demo/commits/${HEAD_SHA}/check-runs?per_page=100`
const STATUSES = `GET /repos/acme/demo/commits/${HEAD_SHA}/status`

/** 默认路由：PR 12 可合并、无分支保护、无检查；各用例覆盖自己关心的那几条。 */
function defaultTable(overrides: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    [PR_BY_NUMBER]: (_req, res) => json(res, 200, prFixture()),
    [PR_LIST_PREFIX]: (_req, res) => json(res, 200, [{ number: 12 }]),
    [PROTECTION]: (_req, res) => json(res, 404, { message: 'Branch not protected' }),
    [CHECK_RUNS]: (_req, res) => json(res, 200, { check_runs: [] }),
    [STATUSES]: (_req, res) => json(res, 200, { statuses: [] }),
    ...overrides,
  }
}

async function expectConnectorError(
  promise: Promise<unknown>,
  code: string,
): Promise<ConnectorError> {
  const failure = await promise.then(
    () => null,
    (error: unknown) => error,
  )
  expect(failure).toBeInstanceOf(ConnectorError)
  expect((failure as ConnectorError).code).toBe(code)
  return failure as ConnectorError
}

describe('GitHub 适配器 · 查询 CI 状态', () => {
  it('配置了必过检查：只看必过项；必过项失败即失败，可选检查失败不拦，附 head 提交号与失败检查名称链接', async () => {
    const api = await fakeGitHub(
      defaultTable({
        [PROTECTION]: (_req, res) =>
          json(res, 200, { contexts: ['build', 'test'], checks: [{ context: 'ignored' }] }),
        [CHECK_RUNS]: (_req, res) =>
          json(res, 200, {
            check_runs: [
              run('build', 'completed', 'success', 'https://github.com/acme/demo/runs/1'),
              run('test', 'completed', 'failure', 'https://github.com/acme/demo/runs/2'),
              run('lint', 'completed', 'failure', 'https://github.com/acme/demo/runs/3'),
            ],
          }),
        [STATUSES]: (_req, res) =>
          json(res, 200, {
            statuses: [status('legacy', 'failure', 'https://ci.example/legacy')],
          }),
      }),
    )
    const connector = createGitHubConnector({
      env: connectorEnv(api.url, failingGhBin(), 'secret-token'),
    })
    const result = await connector.ciStatus(callCtx(''), { number: 12 })

    expect(result).toEqual({
      platform: 'github',
      pr: {
        number: 12,
        url: 'https://github.com/acme/demo/pull/12',
        headSha: HEAD_SHA,
        head: 'feat/x',
        target: 'main',
      },
      status: 'failed',
      scope: 'required',
      noChecks: false,
      headSha: HEAD_SHA,
      checks: [
        {
          name: 'build',
          url: 'https://github.com/acme/demo/runs/1',
          state: 'passed',
          raw: 'success',
        },
        {
          name: 'test',
          url: 'https://github.com/acme/demo/runs/2',
          state: 'failed',
          raw: 'failure',
        },
      ],
    })
    expect(api.requests.map((item) => `${item.method} ${item.url}`)).toEqual([
      PR_BY_NUMBER,
      PROTECTION,
      CHECK_RUNS,
      STATUSES,
    ])
    expect(api.requests[0].headers.authorization).toBe('Bearer secret-token')
  })

  it('必过检查：checks[].context 写法同样生效；成功、中性、跳过视为通过；缺项按等待；同名取最坏', async () => {
    const api = await fakeGitHub(
      defaultTable({
        [PROTECTION]: (_req, res) =>
          json(res, 200, { contexts: [], checks: [{ context: 'build' }, { context: 'e2e' }] }),
        [CHECK_RUNS]: (_req, res) =>
          json(res, 200, {
            check_runs: [
              run('build', 'completed', 'skipped'),
              run('e2e', 'completed', 'neutral', 'https://github.com/acme/demo/runs/9'),
            ],
          }),
      }),
    )
    const connector = createGitHubConnector({ env: connectorEnv(api.url, failingGhBin(), 't') })
    const passed = await connector.ciStatus(callCtx(''), { number: 12 })
    expect(passed.status).toBe('passed')
    expect(passed.scope).toBe('required')
    expect(passed.checks.map((check) => `${check.name}:${check.state}`)).toEqual([
      'build:passed',
      'e2e:passed',
    ])

    // 必过项缺失（平台尚未上报）：等待；同名多条时失败优先于等待优先于通过
    const missingApi = await fakeGitHub(
      defaultTable({
        [PROTECTION]: (_req, res) => json(res, 200, { contexts: ['build', 'e2e'] }),
        [CHECK_RUNS]: (_req, res) =>
          json(res, 200, {
            check_runs: [
              run('build', 'completed', 'success'),
              run('build', 'in_progress', null),
              run('e2e', 'in_progress', null),
            ],
          }),
      }),
    )
    const missing = await createGitHubConnector({
      env: connectorEnv(missingApi.url, failingGhBin(), 't'),
    }).ciStatus(callCtx(''), { number: 12 })
    expect(missing.status).toBe('waiting')
    expect(missing.checks).toEqual([
      { name: 'build', url: null, state: 'waiting', raw: 'in_progress' },
      { name: 'e2e', url: null, state: 'waiting', raw: 'in_progress' },
    ])

    const absentApi = await fakeGitHub(
      defaultTable({
        [PROTECTION]: (_req, res) => json(res, 200, { contexts: ['build', 'e2e'] }),
        [CHECK_RUNS]: (_req, res) =>
          json(res, 200, { check_runs: [run('build', 'completed', 'success')] }),
      }),
    )
    const absent = await createGitHubConnector({
      env: connectorEnv(absentApi.url, failingGhBin(), 't'),
    }).ciStatus(callCtx(''), { number: 12 })
    expect(absent.status).toBe('waiting')
    expect(absent.checks[1]).toEqual({ name: 'e2e', url: null, state: 'waiting', raw: 'missing' })

    const failWinsApi = await fakeGitHub(
      defaultTable({
        [PROTECTION]: (_req, res) => json(res, 200, { contexts: ['build'] }),
        [CHECK_RUNS]: (_req, res) =>
          json(res, 200, {
            check_runs: [
              run('build', 'in_progress', null),
              run('build', 'completed', 'failure', 'https://github.com/acme/demo/runs/5'),
            ],
          }),
      }),
    )
    const failWins = await createGitHubConnector({
      env: connectorEnv(failWinsApi.url, failingGhBin(), 't'),
    }).ciStatus(callCtx(''), { number: 12 })
    expect(failWins.status).toBe('failed')
    expect(failWins.checks).toEqual([
      {
        name: 'build',
        url: 'https://github.com/acme/demo/runs/5',
        state: 'failed',
        raw: 'failure',
      },
    ])
  })

  it('没配置或读不到分支保护：看 PR head 全部检查运行与提交状态；各类结论归一', async () => {
    const cases: Array<
      [Array<Record<string, unknown>>, Array<Record<string, unknown>>, string, string]
    > = [
      // [check-runs, statuses, 期望状态, 说明]
      [[run('build', 'completed', 'success')], [status('legacy', 'success')], 'passed', '全部通过'],
      [
        [run('a', 'completed', 'neutral'), run('b', 'completed', 'skipped')],
        [],
        'passed',
        '中性/跳过',
      ],
      [[run('a', 'completed', 'success')], [status('s', 'success')], 'passed', '检查运行+提交状态'],
      [[run('a', 'completed', 'failure')], [status('s', 'success')], 'failed', '检查运行失败'],
      [[run('a', 'completed', 'cancelled')], [], 'failed', '取消'],
      [[run('a', 'completed', 'timed_out')], [], 'failed', '超时'],
      [[run('a', 'completed', 'action_required')], [], 'failed', '需人工操作'],
      [[run('a', 'completed', 'stale')], [], 'failed', '过期'],
      [[run('a', 'completed', 'startup_failure')], [], 'failed', '启动失败'],
      [[run('a', 'completed', 'success')], [status('s', 'failure')], 'failed', '提交状态失败'],
      [[run('a', 'completed', 'success')], [status('s', 'error')], 'failed', '提交状态出错'],
      [[run('a', 'queued', null), run('b', 'completed', 'success')], [], 'waiting', '排队'],
      [[run('a', 'in_progress', null)], [], 'waiting', '运行中'],
      [[run('a', 'completed', null)], [], 'waiting', '完成但无结论'],
      [[run('a', 'completed', 'success')], [status('s', 'pending')], 'waiting', '提交状态等待'],
    ]
    for (const [runs, statuses, expected, label] of cases) {
      const api = await fakeGitHub(
        defaultTable({
          [CHECK_RUNS]: (_req, res) => json(res, 200, { check_runs: runs }),
          [STATUSES]: (_req, res) => json(res, 200, { statuses }),
        }),
      )
      const connector = createGitHubConnector({ env: connectorEnv(api.url, failingGhBin(), 't') })
      const result = await connector.ciStatus(callCtx(''), { number: 12 })
      expect(result.status, label).toBe(expected)
      expect(result.scope, label).toBe('all')
      expect(result.noChecks, label).toBe(false)
    }

    // 失败项带出名称与链接（提交状态用 target_url）
    const detailApi = await fakeGitHub(
      defaultTable({
        [CHECK_RUNS]: (_req, res) =>
          json(res, 200, {
            check_runs: [
              run('unit', 'completed', 'failure', 'https://github.com/acme/demo/runs/7'),
            ],
          }),
        [STATUSES]: (_req, res) =>
          json(res, 200, { statuses: [status('legacy', 'error', 'https://ci.example/legacy')] }),
      }),
    )
    const detail = await createGitHubConnector({
      env: connectorEnv(detailApi.url, failingGhBin(), 't'),
    }).ciStatus(callCtx(''), { number: 12 })
    expect(detail.checks).toEqual([
      { name: 'unit', url: 'https://github.com/acme/demo/runs/7', state: 'failed', raw: 'failure' },
      { name: 'legacy', url: 'https://ci.example/legacy', state: 'failed', raw: 'error' },
    ])
  })

  it('读不到分支保护（404/403/5xx/网络错）回退全部检查；401 为鉴权失败、限流为临时错误', async () => {
    const fallbacks: Handler[] = [
      (_req, res) => json(res, 404, { message: 'Branch not protected' }),
      (_req, res) => json(res, 403, { message: 'Must have admin rights' }),
      (_req, res) => json(res, 502, { message: 'bad gateway' }),
      (_req, res) => json(res, 200, {}),
    ]
    for (const protection of fallbacks) {
      const api = await fakeGitHub(
        defaultTable({
          [PROTECTION]: protection,
          [CHECK_RUNS]: (_req, res) =>
            json(res, 200, { check_runs: [run('build', 'completed', 'success')] }),
        }),
      )
      const result = await createGitHubConnector({
        env: connectorEnv(api.url, failingGhBin(), 't'),
      }).ciStatus(callCtx(''), { number: 12 })
      expect(result.status).toBe('passed')
      expect(result.scope).toBe('all')
    }

    // 保护接口网络错误但后续检查接口正常：回退全部检查并给出结论
    const protectionNetDown = (async (url: string) => {
      if (url.includes('/protection/')) throw new Error('net down')
      if (url.includes('/check-runs'))
        return new Response(
          JSON.stringify({ check_runs: [run('build', 'completed', 'success')] }),
          { status: 200 },
        )
      if (url.includes('/status'))
        return new Response(JSON.stringify({ statuses: [] }), { status: 200 })
      return new Response(JSON.stringify(prFixture()), { status: 200 })
    }) as unknown as typeof fetch
    const fallbackOk = await createGitHubConnector({
      env: connectorEnv('http://127.0.0.1:1', failingGhBin(), 't'),
      fetch: protectionNetDown,
    }).ciStatus(callCtx(''), { number: 12 })
    expect(fallbackOk).toMatchObject({ status: 'passed', scope: 'all', noChecks: false })

    // 保护接口网络错误：回退全部检查；后续检查接口同样失败时暴露为临时错误
    const fetchImpl = (async (url: string) => {
      if (url.includes('/protection/')) throw new Error('net down')
      return new Response('{}', { status: 500 })
    }) as unknown as typeof fetch
    const fallbackConnector = createGitHubConnector({
      env: connectorEnv('http://127.0.0.1:1', failingGhBin(), 't'),
      fetch: fetchImpl,
    })
    await expectConnectorError(
      fallbackConnector.ciStatus(callCtx(''), { number: 12 }),
      'platform_unavailable',
    )

    const unauthorized = await fakeGitHub(
      defaultTable({ [PROTECTION]: (_req, res) => json(res, 401, { message: 'Bad credentials' }) }),
    )
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(unauthorized.url, failingGhBin(), 't') }).ciStatus(
        callCtx(''),
        { number: 12 },
      ),
      'auth_failed',
    )

    const limited = await fakeGitHub(
      defaultTable({
        [PROTECTION]: (_req, res) =>
          json(res, 403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' }),
      }),
    )
    const failure = await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(limited.url, failingGhBin(), 't') }).ciStatus(
        callCtx(''),
        { number: 12 },
      ),
      'rate_limited',
    )
    expect(isTransientConnectorError(failure.code)).toBe(true)
  })

  it('检查运行/提交状态响应缺少列表字段时按空数组处理', async () => {
    const bare = await fakeGitHub(
      defaultTable({
        [CHECK_RUNS]: (_req, res) => json(res, 200, {}),
        [STATUSES]: (_req, res) => json(res, 200, { statuses: [status('legacy', 'success')] }),
      }),
    )
    const onlyStatuses = await createGitHubConnector({
      env: connectorEnv(bare.url, failingGhBin(), 't'),
    }).ciStatus(callCtx(''), { number: 12 })
    expect(onlyStatuses).toMatchObject({ status: 'passed', scope: 'all', noChecks: false })
    expect(onlyStatuses.checks.map((check) => check.name)).toEqual(['legacy'])

    const bare2 = await fakeGitHub(defaultTable({ [STATUSES]: (_req, res) => json(res, 200, {}) }))
    const noStatuses = await createGitHubConnector({
      env: connectorEnv(bare2.url, failingGhBin(), 't'),
    }).ciStatus(callCtx(''), { number: 12 })
    expect(noStatuses).toMatchObject({
      status: 'waiting',
      noChecks: true,
      scope: 'none',
      checks: [],
    })
  })

  it('仓库没有任何检查：noChecks 标记、状态等待、范围 none；有检查在等待时 noChecks 为 false', async () => {
    const empty = await fakeGitHub(defaultTable())
    const none = await createGitHubConnector({
      env: connectorEnv(empty.url, failingGhBin(), 't'),
    }).ciStatus(callCtx(''), { number: 12 })
    expect(none).toMatchObject({ status: 'waiting', noChecks: true, scope: 'none', checks: [] })

    const pending = await fakeGitHub(
      defaultTable({
        [CHECK_RUNS]: (_req, res) => json(res, 200, { check_runs: [run('build', 'queued', null)] }),
      }),
    )
    const waiting = await createGitHubConnector({
      env: connectorEnv(pending.url, failingGhBin(), 't'),
    }).ciStatus(callCtx(''), { number: 12 })
    expect(waiting).toMatchObject({ status: 'waiting', noChecks: false, scope: 'all' })
    expect(waiting.checks).toHaveLength(1)
  })

  it('PR 定位：省略编号时按当前分支与工作区主分支查 open PR；参数非法或找不到给出稳定错误码', async () => {
    const api = await fakeGitHub(defaultTable())
    const repo = makeRepo()
    const connector = createGitHubConnector({ env: connectorEnv(api.url, failingGhBin(), 't') })
    const result = await connector.ciStatus(callCtx(repo.dir))
    expect(result.pr.number).toBe(12)
    expect(api.requests[0].url).toBe(
      '/repos/acme/demo/pulls?state=open&head=acme%3Afeat%2Fx&base=main&per_page=1',
    )

    // 显式 head/target 覆盖缺省值
    await connector.ciStatus(callCtx(repo.dir), { head: 'feat/y', target: 'develop' })
    const listed = api.requests.find((item) => item.url.includes('base=develop'))
    expect(listed?.url).toBe(
      '/repos/acme/demo/pulls?state=open&head=acme%3Afeat%2Fy&base=develop&per_page=1',
    )

    await expectConnectorError(connector.ciStatus(callCtx(repo.dir, '')), 'missing_target')
    await expectConnectorError(
      connector.ciStatus(callCtx(repo.dir), { head: 'bad branch' }),
      'invalid_request',
    )
    await expectConnectorError(
      connector.ciStatus(callCtx(repo.dir), { head: 'feat/x', target: 'bad target' }),
      'invalid_request',
    )
    await expectConnectorError(
      connector.ciStatus(callCtx('/definitely-not-a-repo-dir')),
      'not_a_repo',
    )

    const listFail = await fakeGitHub(
      defaultTable({ [PR_LIST_PREFIX]: (_req, res) => json(res, 404, { message: 'Not Found' }) }),
    )
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(listFail.url, failingGhBin(), 't') }).ciStatus(
        callCtx(repo.dir),
      ),
      'not_found',
    )
    const emptyList = await fakeGitHub(
      defaultTable({ [PR_LIST_PREFIX]: (_req, res) => json(res, 200, []) }),
    )
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(emptyList.url, failingGhBin(), 't') }).ciStatus(
        callCtx(repo.dir),
      ),
      'not_found',
    )
    const oddList = await fakeGitHub(
      defaultTable({ [PR_LIST_PREFIX]: (_req, res) => json(res, 200, [{}]) }),
    )
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(oddList.url, failingGhBin(), 't') }).ciStatus(
        callCtx(repo.dir),
      ),
      'not_found',
    )
    const oddPr = await fakeGitHub(
      defaultTable({ [PR_BY_NUMBER]: (_req, res) => json(res, 200, { number: 12 }) }),
    )
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(oddPr.url, failingGhBin(), 't') }).ciStatus(
        callCtx(''),
        { number: 12 },
      ),
      'platform_error',
    )
  })

  it('错误归一：网络/限流/5xx 为临时错误，401/403/404 与坏响应为确定性错误，消息脱敏', async () => {
    const scenarios: Array<[Handler, string, string]> = [
      [
        (_req, res) => json(res, 401, { message: 'Bad credentials secret-token' }),
        'auth_failed',
        '查询 PR 失败',
      ],
      [
        (_req, res) => json(res, 403, { message: 'Resource not accessible secret-token' }),
        'auth_failed',
        '查询 PR 失败',
      ],
      [(_req, res) => json(res, 404, { message: 'Not Found' }), 'not_found', '查询 PR 失败'],
      [
        (_req, res) => json(res, 429, { message: 'too many requests' }),
        'rate_limited',
        '查询 PR 失败',
      ],
      [
        (_req, res) =>
          json(
            res,
            403,
            { message: 'secondary rate limit secret-token' },
            { 'x-ratelimit-remaining': '0' },
          ),
        'rate_limited',
        '查询 PR 失败',
      ],
      [
        (_req, res) => json(res, 503, { message: 'unavailable secret-token' }),
        'platform_unavailable',
        '查询 PR 失败',
      ],
      [
        (_req, res) => json(res, 422, { message: 'unprocessable secret-token' }),
        'platform_error',
        '查询 PR 失败',
      ],
      [
        (_req, res) => {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end('<html>not json secret-token</html>')
        },
        'platform_error',
        '平台返回了非 JSON 响应',
      ],
    ]
    for (const [handler, code, expected] of scenarios) {
      const api = await fakeGitHub(defaultTable({ [PR_BY_NUMBER]: handler }))
      const failure = await expectConnectorError(
        createGitHubConnector({
          env: connectorEnv(api.url, failingGhBin(), 'secret-token'),
        }).ciStatus(callCtx(''), { number: 12 }),
        code,
      )
      expect(failure.message).toContain(expected)
      expect(failure.message).not.toContain('secret-token')
    }

    // 检查运行/提交状态接口各自的失败归一
    const runsFail = await fakeGitHub(
      defaultTable({ [CHECK_RUNS]: (_req, res) => json(res, 502, { message: 'x' }) }),
    )
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(runsFail.url, failingGhBin(), 't') }).ciStatus(
        callCtx(''),
        { number: 12 },
      ),
      'platform_unavailable',
    )
    const statusesFail = await fakeGitHub(
      defaultTable({ [STATUSES]: (_req, res) => json(res, 404, { message: 'x' }) }),
    )
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(statusesFail.url, failingGhBin(), 't') }).ciStatus(
        callCtx(''),
        { number: 12 },
      ),
      'not_found',
    )

    // 网络失败：临时错误；消息脱敏
    const network = createGitHubConnector({
      env: connectorEnv('http://127.0.0.1:1', failingGhBin(), 'secret-token'),
      fetch: (async () => {
        throw new Error('connect ECONNREFUSED secret-token')
      }) as unknown as typeof fetch,
    })
    const netFailure = await expectConnectorError(
      network.ciStatus(callCtx(''), { number: 12 }),
      'platform_unavailable',
    )
    expect(netFailure.message).not.toContain('secret-token')
    expect(isTransientConnectorError(netFailure.code)).toBe(true)
    expect(isTransientConnectorError('auth_failed')).toBe(false)
    expect(isTransientConnectorError('not_found')).toBe(false)

    // 缺凭据：在发请求前失败
    const noAuthApi = await fakeGitHub(defaultTable())
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(noAuthApi.url, failingGhBin()) }).ciStatus(
        callCtx(''),
        { number: 12 },
      ),
      'missing_credentials',
    )
    expect(noAuthApi.requests).toHaveLength(0)
  })
})

describe('GitHub 适配器 · 查询合并状态', () => {
  it('可合并与各类不可合并原因归一为中文；合并状态取 PR 字段', async () => {
    const cases: Array<[Record<string, unknown>, boolean, string | null, string | null]> = [
      [{ mergeable: true, mergeable_state: 'clean' }, true, null, 'clean'],
      [{ mergeable: false, mergeable_state: 'dirty' }, false, '冲突', 'dirty'],
      [{ mergeable: false, mergeable_state: 'blocked' }, false, '保护规则', 'blocked'],
      [{ mergeable: false, mergeable_state: 'draft' }, false, '草稿', 'draft'],
      [{ mergeable: false, mergeable_state: 'behind' }, false, '落后', 'behind'],
      [{ mergeable: false, mergeable_state: 'unstable' }, false, '检查未通过', 'unstable'],
      [{ mergeable: false, mergeable_state: 'unknown' }, false, 'unknown', 'unknown'],
      [{ mergeable: true, mergeable_state: 'has_hooks' }, true, null, 'has_hooks'],
      [{ mergeable: true, mergeable_state: null }, true, null, null],
      [{ mergeable: false, mergeable_state: null }, false, '未给出原因', null],
    ]
    for (const [overrides, mergeable, reasonPart, state] of cases) {
      const api = await fakeGitHub(
        defaultTable({ [PR_BY_NUMBER]: (_req, res) => json(res, 200, prFixture(overrides)) }),
      )
      const result = await createGitHubConnector({
        env: connectorEnv(api.url, failingGhBin(), 't'),
      }).mergeStatus(callCtx(''), { number: 12 })
      expect(result.platform).toBe('github')
      expect(result.pr.number).toBe(12)
      expect(result.mergeable, JSON.stringify(overrides)).toBe(mergeable)
      expect(result.mergeableState).toBe(state)
      if (reasonPart === null) expect(result.reasons).toEqual([])
      else expect(result.reasons.join('\n')).toContain(reasonPart)
    }
  })

  it('mergeable 首次为 null 时重取一次；仍为 null 报告尚未算出；PR 不存在报 not_found', async () => {
    let calls = 0
    const api = await fakeGitHub(
      defaultTable({
        [PR_BY_NUMBER]: (_req, res) => {
          calls += 1
          json(
            res,
            200,
            calls === 1 ? prFixture({ mergeable: null, mergeable_state: 'unknown' }) : prFixture(),
          )
        },
      }),
    )
    const connector = createGitHubConnector({ env: connectorEnv(api.url, failingGhBin(), 't') })
    const resolved = await connector.mergeStatus(callCtx(''), { number: 12 })
    expect(resolved.mergeable).toBe(true)
    expect(calls).toBe(2)

    const stillNull = await fakeGitHub(
      defaultTable({
        [PR_BY_NUMBER]: (_req, res) =>
          json(res, 200, prFixture({ mergeable: null, mergeable_state: null })),
      }),
    )
    const pending = await createGitHubConnector({
      env: connectorEnv(stillNull.url, failingGhBin(), 't'),
    }).mergeStatus(callCtx(''), { number: 12 })
    expect(pending.mergeable).toBe(false)
    expect(pending.reasons.join('\n')).toContain('尚未算出可合并性')
    expect(pending.mergeableState).toBeNull()

    const missing = await fakeGitHub(
      defaultTable({ [PR_BY_NUMBER]: (_req, res) => json(res, 404, { message: 'Not Found' }) }),
    )
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(missing.url, failingGhBin(), 't') }).mergeStatus(
        callCtx(''),
        { number: 12 },
      ),
      'not_found',
    )
  })
})

describe('GitHub 适配器 · 合并', () => {
  it('使用平台默认 merge commit（不 squash），合并后删源分支；不传 headSha 时请求体只有 merge_method', async () => {
    const api = await fakeGitHub(
      defaultTable({
        [MERGE]: (_req, res) =>
          json(res, 200, {
            merged: true,
            sha: MERGE_SHA,
            message: 'Pull Request successfully merged',
          }),
        'DELETE /repos/acme/demo/git/refs/heads/feat/x': (_req, res) => {
          res.writeHead(204)
          res.end()
        },
      }),
    )
    const result = await createGitHubConnector({
      env: connectorEnv(api.url, failingGhBin(), 'secret-token'),
    }).merge(callCtx(''), { number: 12 })
    expect(result).toEqual({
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
    expect(api.requests.map((item) => `${item.method} ${item.url}`)).toEqual([
      PR_BY_NUMBER,
      MERGE,
      'DELETE /repos/acme/demo/git/refs/heads/feat/x',
    ])
    expect(api.requests[1].body).toEqual({ merge_method: 'merge' })
    expect(api.requests[2].headers.authorization).toBe('Bearer secret-token')
  })

  it('给出 headSha 时随合并请求传给平台核对；响应无 sha 时 mergeCommitSha 为 null；嵌套分支分段编码', async () => {
    const api = await fakeGitHub(
      defaultTable({
        [PR_BY_NUMBER]: (_req, res) =>
          json(res, 200, prFixture({ head: { ref: 'feat/a/b', sha: HEAD_SHA } })),
        [MERGE]: (_req, res) => json(res, 200, { merged: true }),
        'DELETE /repos/acme/demo/git/refs/heads/feat/a/b': (_req, res) => {
          res.writeHead(204)
          res.end()
        },
      }),
    )
    const result = await createGitHubConnector({
      env: connectorEnv(api.url, failingGhBin(), 't'),
    }).merge(callCtx(''), { number: 12, headSha: HEAD_SHA })
    expect(api.requests[1].body).toEqual({ merge_method: 'merge', sha: HEAD_SHA })
    expect(result.mergeCommitSha).toBeNull()
    expect(result.sourceBranchDeleted).toBe(true)
    expect(result.warnings).toEqual([])
  })

  it('受保护分支（main/master/develop/release/*）合并后不删，只记警告；trunk 等不在保护名单内仍会删', async () => {
    for (const branch of ['main', 'master', 'develop', 'release/v1.2']) {
      const api = await fakeGitHub(
        defaultTable({
          [PR_BY_NUMBER]: (_req, res) =>
            json(res, 200, prFixture({ head: { ref: branch, sha: HEAD_SHA } })),
          [MERGE]: (_req, res) => json(res, 200, { merged: true, sha: MERGE_SHA }),
        }),
      )
      const result = await createGitHubConnector({
        env: connectorEnv(api.url, failingGhBin(), 't'),
      }).merge(callCtx(''), { number: 12 })
      expect(result.merged).toBe(true)
      expect(result.sourceBranchDeleted).toBe(false)
      expect(result.warnings).toHaveLength(1)
      expect(result.warnings[0]).toContain(branch)
      expect(result.warnings[0]).toContain('受保护')
      expect(api.requests.map((item) => item.method)).toEqual(['GET', 'PUT'])
    }

    const trunk = await fakeGitHub(
      defaultTable({
        [PR_BY_NUMBER]: (_req, res) =>
          json(res, 200, prFixture({ head: { ref: 'trunk', sha: HEAD_SHA } })),
        [MERGE]: (_req, res) => json(res, 200, { merged: true, sha: MERGE_SHA }),
        'DELETE /repos/acme/demo/git/refs/heads/trunk': (_req, res) => {
          res.writeHead(204)
          res.end()
        },
      }),
    )
    const trunkResult = await createGitHubConnector({
      env: connectorEnv(trunk.url, failingGhBin(), 't'),
    }).merge(callCtx(''), { number: 12 })
    expect(trunkResult.sourceBranchDeleted).toBe(true)
  })

  it('删分支失败只在 warnings 里记警告，不改变已合并结论，且警告脱敏', async () => {
    const api = await fakeGitHub(
      defaultTable({
        [MERGE]: (_req, res) => json(res, 200, { merged: true, sha: MERGE_SHA }),
        'DELETE /repos/acme/demo/git/refs/heads/feat/x': (_req, res) =>
          json(res, 422, { message: 'Reference does not exist secret-token' }),
      }),
    )
    const result = await createGitHubConnector({
      env: connectorEnv(api.url, failingGhBin(), 'secret-token'),
    }).merge(callCtx(''), { number: 12 })
    expect(result.merged).toBe(true)
    expect(result.sourceBranchDeleted).toBe(false)
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toContain('删除源分支 feat/x 失败')
    expect(result.warnings[0]).toContain('HTTP 422')
    expect(result.warnings[0]).not.toContain('secret-token')

    // 删除时网络抛错同样只记警告
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') throw new Error('net down secret-token')
      if (url.endsWith('/merge'))
        return new Response(JSON.stringify({ merged: true, sha: MERGE_SHA }), { status: 200 })
      return new Response(JSON.stringify(prFixture()), { status: 200 })
    }) as unknown as typeof fetch
    const network = await createGitHubConnector({
      env: connectorEnv('http://127.0.0.1:1', failingGhBin(), 'secret-token'),
      fetch: fetchImpl,
    }).merge(callCtx(''), { number: 12 })
    expect(network.merged).toBe(true)
    expect(network.sourceBranchDeleted).toBe(false)
    expect(network.warnings[0]).toContain('删除源分支 feat/x 失败')
    expect(network.warnings[0]).not.toContain('secret-token')
  })

  it('合并接口报错归一为错误（供合并失败卡）：405/409/422 → merge_failed；401 → auth_failed；限流/5xx/网络为临时错误', async () => {
    const scenarios: Array<[Handler, string]> = [
      [(_req, res) => json(res, 405, { message: 'Pull Request is not mergeable' }), 'merge_failed'],
      [(_req, res) => json(res, 409, { message: 'Head branch was modified' }), 'merge_failed'],
      [(_req, res) => json(res, 422, { message: 'Validation Failed' }), 'merge_failed'],
      [
        (_req, res) => json(res, 200, { merged: false, message: 'not merged secret-token' }),
        'merge_failed',
      ],
      [(_req, res) => json(res, 200, {}), 'merge_failed'],
      [(_req, res) => json(res, 401, { message: 'Bad credentials secret-token' }), 'auth_failed'],
      [(_req, res) => json(res, 429, { message: 'too many requests' }), 'rate_limited'],
      [(_req, res) => json(res, 500, { message: 'boom secret-token' }), 'platform_unavailable'],
      [(_req, res) => json(res, 400, { message: 'bad request secret-token' }), 'platform_error'],
    ]
    for (const [handler, code] of scenarios) {
      const api = await fakeGitHub(defaultTable({ [MERGE]: handler }))
      const failure = await expectConnectorError(
        createGitHubConnector({ env: connectorEnv(api.url, failingGhBin(), 'secret-token') }).merge(
          callCtx(''),
          { number: 12 },
        ),
        code,
      )
      expect(failure.message).not.toContain('secret-token')
      // 合并失败后绝不调用删分支
      expect(api.requests.map((item) => item.method)).toEqual(['GET', 'PUT'])
    }

    // 200 但非 JSON：platform_error；缺 message 的 merged:false 也有可读原因
    const badJson = await fakeGitHub(
      defaultTable({
        [MERGE]: (_req, res) => {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end('<html>')
        },
      }),
    )
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(badJson.url, failingGhBin(), 't') }).merge(
        callCtx(''),
        { number: 12 },
      ),
      'platform_error',
    )
    const noMessage = await fakeGitHub(
      defaultTable({ [MERGE]: (_req, res) => json(res, 200, { merged: false }) }),
    )
    const noMessageFailure = await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(noMessage.url, failingGhBin(), 't') }).merge(
        callCtx(''),
        { number: 12 },
      ),
      'merge_failed',
    )
    expect(noMessageFailure.message).toContain('平台未返回合并成功')

    // 网络失败：临时错误
    const network = createGitHubConnector({
      env: connectorEnv('http://127.0.0.1:1', failingGhBin(), 't'),
      fetch: (async () => {
        throw new Error('net down')
      }) as unknown as typeof fetch,
    })
    await expectConnectorError(network.merge(callCtx(''), { number: 12 }), 'platform_unavailable')

    // 缺凭据：不调平台
    const noAuthApi = await fakeGitHub(defaultTable())
    await expectConnectorError(
      createGitHubConnector({ env: connectorEnv(noAuthApi.url, failingGhBin()) }).merge(
        callCtx(''),
        { number: 12 },
      ),
      'missing_credentials',
    )
    expect(noAuthApi.requests).toHaveLength(0)
  })
})

describe('连接器服务 · handle 与路由（ci-status / merge-status / merge）', () => {
  it('handle 按路径分派并透传选择参数；空请求体等价于空对象；合并透传 headSha', async () => {
    const api = await fakeGitHub(
      defaultTable({
        [MERGE]: (_req, res) => json(res, 200, { merged: true, sha: MERGE_SHA }),
        'DELETE /repos/acme/demo/git/refs/heads/feat/x': (_req, res) => {
          res.writeHead(204)
          res.end()
        },
      }),
    )
    const service = createCodeHostService({ env: connectorEnv(api.url, failingGhBin(), 't') })
    const repo = makeRepo()
    const token = service.tokens.issue({ ...ctx, cwd: repo.dir })

    const ci = await service.handle({ pathname: '/api/connector/ci-status', token, body: {} })
    expect(ci).toMatchObject({
      status: 200,
      body: {
        ok: true,
        value: { status: 'waiting', noChecks: true, scope: 'none', headSha: HEAD_SHA },
      },
    })
    // ci-status 的请求体里带 headSha 也不影响查询
    const ciWithSha = await service.handle({
      pathname: '/api/connector/ci-status',
      token,
      body: { number: 12, headSha: 'ignored' },
    })
    expect(ciWithSha.status).toBe(200)
    expect(api.requests.filter((item) => item.url === '/repos/acme/demo/pulls/12')).toHaveLength(2)

    const ms = await service.handle({
      pathname: '/api/connector/merge-status',
      token,
      body: { number: 12 },
    })
    expect(ms).toMatchObject({
      status: 200,
      body: { ok: true, value: { mergeable: true, reasons: [], mergeableState: 'clean' } },
    })

    const merged = await service.handle({
      pathname: '/api/connector/merge',
      token,
      body: { number: 12, headSha: HEAD_SHA },
    })
    expect(merged).toMatchObject({
      status: 200,
      body: {
        ok: true,
        value: { merged: true, mergeCommitSha: MERGE_SHA, sourceBranchDeleted: true, warnings: [] },
      },
    })
    const mergeRequest = api.requests.find((item) => item.method === 'PUT')
    expect(mergeRequest?.body).toEqual({ merge_method: 'merge', sha: HEAD_SHA })

    // 请求体里同时给 number 与 head/target：number 优先，其余字段保留
    const byNumber = await service.handle({
      pathname: '/api/connector/ci-status',
      token,
      body: { number: 12, head: 'feat/ignored', target: 'main' },
    })
    expect(byNumber.status).toBe(200)
    const mergeByHead = await service.handle({
      pathname: '/api/connector/merge',
      token,
      body: { number: 12, head: 'feat/x', target: 'main' },
    })
    expect(mergeByHead.status).toBe(200)

    // 直接调用服务方法（供阶段命令复用）
    expect((await service.ciStatus(token, { number: 12 })).headSha).toBe(HEAD_SHA)
    expect((await service.mergeStatus(token, { number: 12 })).mergeable).toBe(true)
    expect((await service.merge(token)).merged).toBe(true)
    await expectConnectorError(service.ciStatus(null), 'unauthorized')
    await expectConnectorError(service.mergeStatus('bad'), 'unauthorized')
    await expectConnectorError(service.merge(null), 'unauthorized')
  })

  it('handle 请求体校验：非对象、非正整数编号、非字符串字段都回 invalid_request；错误信封带状态码', async () => {
    const service = createCodeHostService({ env: cleanEnv() })
    const token = service.tokens.issue({ ...ctx, cwd: '/definitely-not-a-repo-dir' })
    for (const pathname of [
      '/api/connector/ci-status',
      '/api/connector/merge-status',
      '/api/connector/merge',
    ]) {
      const invalid: Array<[unknown, string]> = [
        [null, '请求体必须是 JSON 对象'],
        [[], '请求体必须是 JSON 对象'],
        ['text', '请求体必须是 JSON 对象'],
        [{ number: '12' }, 'PR 编号（number）必须是正整数'],
        [{ number: 0 }, 'PR 编号（number）必须是正整数'],
        [{ number: 1.5 }, 'PR 编号（number）必须是正整数'],
        [{ head: 1 }, '源分支（head）必须是字符串'],
        [{ target: 1 }, '目标分支（target）必须是字符串'],
        [{ headSha: 1 }, '期望的 head 提交号（headSha）必须是字符串'],
      ]
      for (const [body, message] of invalid) {
        const response = await service.handle({ pathname, token, body })
        expect(response.status, `${pathname} ${JSON.stringify(body)}`).toBe(400)
        expect(response.body).toEqual({ ok: false, error: { code: 'invalid_request', message } })
      }
      // 合法请求体但目录不是仓库：not_a_repo
      const notRepo = await service.handle({ pathname, token, body: {} })
      expect(notRepo).toMatchObject({
        status: 400,
        body: { ok: false, error: { code: 'not_a_repo' } },
      })
    }

    // 平台错误经 handle 映射为状态码与信封
    const unauthorized = await fakeGitHub(
      defaultTable({
        [PR_BY_NUMBER]: (_req, res) => json(res, 401, { message: 'Bad credentials' }),
      }),
    )
    const repo = makeRepo()
    const service2 = createCodeHostService({
      env: connectorEnv(unauthorized.url, failingGhBin(), 't'),
    })
    const token2 = service2.tokens.issue({ ...ctx, cwd: repo.dir })
    const denied = await service2.handle({
      pathname: '/api/connector/ci-status',
      token: token2,
      body: { number: 12 },
    })
    expect(denied).toMatchObject({
      status: 502,
      body: { ok: false, error: { code: 'auth_failed' } },
    })
  })
})
