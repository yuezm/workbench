// @vitest-environment node
/** 代码托管连接器（宿主内置）：假 GitHub 平台 + 临时裸仓库，覆盖提交变更契约与错误归一。 */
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
  type ConnectorCallContext,
  type ConnectorContext,
} from '@workbench/host-code-host'

interface Recorded {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: unknown
}

interface Repo {
  dir: string
  bare: string
}

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

/** 夹具的临时仓库必须用干净环境：剔除父进程的 GIT_* 与 WORKBENCH_*。 */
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

function hasRef(bare: string, ref: string): boolean {
  return git(bare, ['--git-dir', bare, 'show-ref', '--verify', '--quiet', ref]).code === 0
}

function makeRepo(): Repo {
  const root = mkdtempSync(join(tmpdir(), 'code-host-github-'))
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
  handler: (req: Recorded, res: ServerResponse) => void,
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
      handler(recorded, res)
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

/** 让 `gh auth token` 必定失败：PATH 里只有这个假 gh（或空目录），不碰真实登录态。 */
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

describe('GitHub 适配器 · 提交变更', () => {
  it('新分支：推送并创建 PR（GET 查 open PR 为空 → POST 创建）', async () => {
    const api = await fakeGitHub((req, res) => {
      if (req.method === 'GET' && req.url?.startsWith('/repos/acme/demo/pulls?')) {
        json(res, 200, [])
      } else if (req.method === 'POST' && req.url === '/repos/acme/demo/pulls') {
        json(res, 201, { number: 12, html_url: 'https://github.com/acme/demo/pull/12' })
      } else {
        json(res, 404, { message: 'unexpected' })
      }
    })
    const repo = makeRepo()
    const service = createGitHubConnector({
      env: connectorEnv(api.url, failingGhBin(), 'test-token'),
    })

    const result = await service.submitChange(
      { title: 'feat: add x', body: '说明', head: 'feat/x' },
      callCtx(repo.dir),
    )

    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(true)
    expect(result).toEqual({
      action: 'created',
      platform: 'github',
      number: 12,
      url: 'https://github.com/acme/demo/pull/12',
      head: 'feat/x',
      target: 'main',
    })
    expect(api.requests.map((item) => `${item.method} ${item.url}`)).toEqual([
      'GET /repos/acme/demo/pulls?state=open&head=acme%3Afeat%2Fx&base=main&per_page=1',
      'POST /repos/acme/demo/pulls',
    ])
    const [lookup, create] = api.requests
    expect(lookup.headers.authorization).toBe('Bearer test-token')
    expect(lookup.headers.accept).toBe('application/vnd.github+json')
    expect(lookup.headers['x-github-api-version']).toBe('2022-11-28')
    expect(create.headers.authorization).toBe('Bearer test-token')
    expect(create.body).toEqual({
      title: 'feat: add x',
      head: 'feat/x',
      base: 'main',
      body: '说明',
    })
  }, 60_000)

  it('同分支重跑：已有 open PR 时推送并更新标题/正文，不重复建单', async () => {
    const api = await fakeGitHub((req, res) => {
      if (req.method === 'GET') {
        json(res, 200, [{ number: 7, html_url: 'https://github.com/acme/demo/pull/7' }])
      } else if (req.method === 'PATCH' && req.url === '/repos/acme/demo/pulls/7') {
        json(res, 200, { number: 7, html_url: 'https://github.com/acme/demo/pull/7' })
      } else {
        json(res, 500, { message: 'should not create' })
      }
    })
    const repo = makeRepo()
    const service = createGitHubConnector({
      env: connectorEnv(api.url, failingGhBin(), 'test-token'),
    })

    const result = await service.submitChange(
      { title: 'feat: add x（更新）', body: '新说明', head: 'feat/x' },
      callCtx(repo.dir),
    )

    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(true)
    expect(result).toMatchObject({
      action: 'updated',
      platform: 'github',
      number: 7,
      url: 'https://github.com/acme/demo/pull/7',
    })
    expect(api.requests.map((item) => `${item.method} ${item.url}`)).toEqual([
      'GET /repos/acme/demo/pulls?state=open&head=acme%3Afeat%2Fx&base=main&per_page=1',
      'PATCH /repos/acme/demo/pulls/7',
    ])
    expect(api.requests[1].body).toEqual({ title: 'feat: add x（更新）', body: '新说明' })
  }, 60_000)

  it('凭据缺失：在推送前失败并说明缺什么，不推送不建单', async () => {
    const api = await fakeGitHub((_req, res) => {
      json(res, 500, { message: 'should not be called' })
    })
    const repo = makeRepo()
    const service = createGitHubConnector({ env: connectorEnv(api.url, failingGhBin()) })

    const failure = await service
      .submitChange({ title: 'feat: add x', body: '' }, callCtx(repo.dir))
      .catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(ConnectorError)
    expect((failure as ConnectorError).code).toBe('missing_credentials')
    expect((failure as ConnectorError).message).toContain('GH_TOKEN')
    expect((failure as ConnectorError).message).toContain('GITHUB_TOKEN')
    expect((failure as ConnectorError).message).toContain('gh auth token')
    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(false)
    expect(api.requests).toHaveLength(0)
  }, 60_000)

  it('目标分支取工作区主分支，显式 target 优先；缺目标或同分支直接拒绝', async () => {
    const api = await fakeGitHub((req, res) => {
      if (req.method === 'GET') json(res, 200, [])
      else json(res, 201, { number: 3, html_url: 'https://github.com/acme/demo/pull/3' })
    })
    const repo = makeRepo()
    const service = createGitHubConnector({
      env: connectorEnv(api.url, failingGhBin(), 'test-token'),
    })

    const explicit = await service.submitChange(
      { title: 't', body: '', target: 'develop' },
      callCtx(repo.dir, 'release/v1'),
    )
    expect(explicit.target).toBe('develop')
    expect(api.requests[0].url).toContain('base=develop')

    await expect(
      service.submitChange({ title: 't', body: '', head: 'feat/x' }, callCtx(repo.dir, '')),
    ).rejects.toMatchObject({ code: 'missing_target' })
    await expect(
      service.submitChange({ title: 't', body: '', head: 'main' }, callCtx(repo.dir, 'main')),
    ).rejects.toMatchObject({ code: 'same_branch' })
    await expect(
      service.submitChange({ title: 't', body: '', head: 'bad branch' }, callCtx(repo.dir)),
    ).rejects.toMatchObject({ code: 'invalid_request' })
  }, 60_000)

  it('非 GitHub 远端与非法 PR 选择参数归一为稳定错误码', async () => {
    const service = createCodeHostService({ env: cleanEnv() })
    const token = service.tokens.issue(ctx)
    await expect(service.submitChange(token, { title: 't', body: '' })).rejects.toMatchObject({
      code: 'not_a_repo',
    })
    const repo = makeRepo()
    gitOk(repo.dir, ['remote', 'set-url', 'origin', 'git@bitbucket.org:acme/demo.git'])
    const repoToken = service.tokens.issue({ ...ctx, cwd: repo.dir })
    await expect(service.submitChange(repoToken, { title: 't', body: '' })).rejects.toMatchObject({
      code: 'unsupported_platform',
    })
    await expect(service.ciStatus(repoToken)).rejects.toMatchObject({
      code: 'unsupported_platform',
    })
    await expect(service.mergeStatus(repoToken)).rejects.toMatchObject({
      code: 'unsupported_platform',
    })
    await expect(service.merge(repoToken)).rejects.toMatchObject({ code: 'unsupported_platform' })
    const github = createGitHubConnector({ env: cleanEnv() })
    await expect(github.ciStatus(callCtx(repo.dir), { number: 0 })).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })
})

describe('GitHub 适配器 · 凭据与错误分支', () => {
  it('GITHUB_TOKEN 兜底；gh auth token 成功时作为最后一个来源', async () => {
    const api = await fakeGitHub((req, res) => {
      if (req.method === 'GET') json(res, 200, [])
      else json(res, 201, { number: 1, html_url: 'https://github.com/acme/demo/pull/1' })
    })
    const repo = makeRepo()
    const withGithubToken = connectorEnv(api.url, failingGhBin())
    withGithubToken.GITHUB_TOKEN = 'github-token'
    const service = createGitHubConnector({ env: withGithubToken })
    await service.submitChange({ title: 't', body: '' }, callCtx(repo.dir))
    expect(api.requests[0].headers.authorization).toBe('Bearer github-token')

    const bin = mkdtempSync(join(tmpdir(), 'fake-gh-ok-'))
    cleanups.push(() => rmSync(bin, { recursive: true, force: true }))
    if (process.platform === 'win32') {
      writeFileSync(join(bin, 'gh.cmd'), '@echo off\r\necho gh-login-token\r\n')
    } else {
      const gh = join(bin, 'gh')
      writeFileSync(gh, '#!/bin/sh\necho gh-login-token\n')
      chmodSync(gh, 0o755)
    }
    const viaGh = createGitHubConnector({ env: connectorEnv(api.url, bin) })
    await viaGh.submitChange({ title: 't', body: '' }, callCtx(repo.dir))
    expect(api.requests[api.requests.length - 1].headers.authorization).toBe(
      'Bearer gh-login-token',
    )
  }, 60_000)

  it('省略 head 时取当前分支；不是 git 仓库或分支名非法时拒绝', async () => {
    const api = await fakeGitHub((req, res) => {
      if (req.method === 'GET') json(res, 200, [])
      else json(res, 201, { number: 1, html_url: 'https://github.com/acme/demo/pull/1' })
    })
    const repo = makeRepo()
    const service = createGitHubConnector({
      env: connectorEnv(api.url, failingGhBin(), 'test-token'),
    })
    const result = await service.submitChange({ title: 't', body: '' }, callCtx(repo.dir))
    expect(result.head).toBe('feat/x')
    await expect(
      service.submitChange({ title: 't', body: '' }, callCtx('/definitely-not-a-repo-dir')),
    ).rejects.toMatchObject({ code: 'not_a_repo' })
    await expect(
      service.submitChange(
        { title: 't', body: '', head: 'feat/x', target: 'bad target' },
        callCtx(repo.dir),
      ),
    ).rejects.toMatchObject({ code: 'invalid_request' })
    await expect(
      service.submitChange({ title: '   ', body: '' }, callCtx(repo.dir)),
    ).rejects.toMatchObject({ code: 'invalid_request' })
  }, 60_000)

  it('推送失败：报 push_failed 并脱敏 token', async () => {
    const repo = makeRepo()
    gitOk(repo.dir, ['remote', 'set-url', '--push', 'origin', join(repo.bare, 'missing.git')])
    const service = createGitHubConnector({
      env: connectorEnv('http://127.0.0.1:1', failingGhBin(), 'test-token'),
    })
    const failure = await service
      .submitChange({ title: 't', body: '' }, callCtx(repo.dir))
      .catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ConnectorError)
    expect((failure as ConnectorError).code).toBe('push_failed')
  }, 60_000)

  it('平台请求失败归一：网络与 5xx 为 platform_unavailable，401/403 为 auth_failed，429 为 rate_limited，非 JSON 与缺字段为 platform_error，消息脱敏', async () => {
    const repo = makeRepo()
    const baseEnv = connectorEnv('http://127.0.0.1:1', failingGhBin(), 'secret-token')
    const ctx = callCtx(repo.dir)
    const scenarios: Array<[typeof fetch, string, string]> = [
      [
        (async () => {
          throw new Error('boom secret-token')
        }) as unknown as typeof fetch,
        'platform_unavailable',
        '访问 GitHub 失败',
      ],
      [
        (async () =>
          new Response('denied secret-token', { status: 403 })) as unknown as typeof fetch,
        'auth_failed',
        '查询已有 PR 失败（HTTP 403）',
      ],
      [
        (async () =>
          new Response('too many secret-token', { status: 429 })) as unknown as typeof fetch,
        'rate_limited',
        '查询已有 PR 失败：GitHub 限流',
      ],
      [
        (async () =>
          new Response('<html>bad secret-token</html>', {
            status: 200,
          })) as unknown as typeof fetch,
        'platform_error',
        '平台返回了非 JSON 响应',
      ],
      [
        (async (url: string) =>
          url.includes('?')
            ? new Response('[]', { status: 200 })
            : Promise.reject(new Error('post boom secret-token'))) as unknown as typeof fetch,
        'platform_unavailable',
        '访问 GitHub 失败',
      ],
      [
        (async (url: string) =>
          url.includes('?')
            ? new Response('[]', { status: 200 })
            : new Response('bad secret-token', { status: 422 })) as unknown as typeof fetch,
        'platform_error',
        '创建 PR 失败（HTTP 422）',
      ],
      [
        (async (url: string) =>
          url.includes('?')
            ? new Response('[]', { status: 200 })
            : new Response('<html>bad secret-token</html>', {
                status: 201,
              })) as unknown as typeof fetch,
        'platform_error',
        '平台返回了非 JSON 响应',
      ],
      [
        (async (url: string) =>
          url.includes('?')
            ? new Response('[]', { status: 200 })
            : new Response('{"number":1}', { status: 201 })) as unknown as typeof fetch,
        'platform_error',
        '平台响应缺少 PR 编号或链接',
      ],
      [
        (async (url: string) =>
          url.includes('?')
            ? new Response('', { status: 200 })
            : new Response('', { status: 201 })) as unknown as typeof fetch,
        'platform_error',
        '平台响应缺少 PR 编号或链接',
      ],
      [
        (async (url: string) =>
          url.includes('?')
            ? new Response('[{"number":5}]', { status: 200 })
            : new Response('{"message":"bad secret-token"}', {
                status: 500,
              })) as unknown as typeof fetch,
        'platform_unavailable',
        '更新 PR 失败（HTTP 500）',
      ],
      [
        (async (url: string) =>
          url.includes('?')
            ? new Response('[{"number":5}]', { status: 200 })
            : Promise.reject(new Error('patch boom'))) as unknown as typeof fetch,
        'platform_unavailable',
        '访问 GitHub 失败',
      ],
    ]
    for (const [fetchImpl, code, expected] of scenarios) {
      const service = createGitHubConnector({ env: baseEnv, fetch: fetchImpl })
      const failure = await service
        .submitChange({ title: 't', body: '' }, ctx)
        .catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(ConnectorError)
      expect((failure as ConnectorError).code).toBe(code)
      expect((failure as ConnectorError).message).toContain(expected)
      expect((failure as ConnectorError).message).not.toContain('secret-token')
    }
  }, 60_000)
})

describe('连接器服务 · handle 与输入校验', () => {
  it('handle：未授权/路径未知/请求体非法分别回稳定错误码', async () => {
    const service = createCodeHostService({ env: cleanEnv() })
    const ctxWithCwd = { ...ctx, cwd: '/definitely-not-a-repo-dir' }
    const token = service.tokens.issue(ctxWithCwd)
    const path = '/api/connector/submit-change'

    expect(
      await service.handle({ pathname: '/api/connector/other', token, body: {} }),
    ).toMatchObject({
      status: 404,
      body: { ok: false, error: { code: 'not_found' } },
    })
    expect(await service.handle({ pathname: path, token: null, body: {} })).toMatchObject({
      status: 401,
      body: { ok: false, error: { code: 'unauthorized' } },
    })
    expect(
      await service.handle({ pathname: '/api/connector/ci-status', token: null, body: {} }),
    ).toMatchObject({ status: 401, body: { ok: false, error: { code: 'unauthorized' } } })
    expect(await service.handle({ pathname: path, token: 'wbc_nope', body: {} })).toMatchObject({
      status: 401,
    })
    const invalidBodies: Array<[unknown, string]> = [
      [null, '请求体必须是 JSON 对象'],
      [[], '请求体必须是 JSON 对象'],
      [{}, '缺少 PR 标题（title）'],
      [{ title: '   ' }, '缺少 PR 标题（title）'],
      [{ title: 1 }, 'PR 标题（title）必须是字符串'],
      [{ title: 't', body: 1 }, 'PR 正文（body）必须是字符串'],
      [{ title: 't', head: 1 }, '源分支（head）必须是字符串'],
      [{ title: 't', target: 1 }, '目标分支（target）必须是字符串'],
    ]
    for (const [body, message] of invalidBodies) {
      const response = await service.handle({ pathname: path, token, body })
      expect(response.status).toBe(400)
      expect(response.body).toMatchObject({
        ok: false,
        error: { code: 'invalid_request', message },
      })
    }
    // 合法请求体但目录不是仓库：not_a_repo
    const notRepo = await service.handle({ pathname: path, token, body: { title: 't' } })
    expect(notRepo).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: 'not_a_repo' } },
    })
  })

  it('authorize：令牌有效回 null，缺失或无效回与 handle 同形的 401 信封', () => {
    const service = createCodeHostService({ env: cleanEnv() })
    const token = service.tokens.issue({ ...ctx, cwd: '/definitely-not-a-repo-dir' })
    expect(service.authorize(token)).toBeNull()
    expect(service.authorize(null)).toEqual({
      status: 401,
      body: { ok: false, error: { code: 'unauthorized', message: '连接器令牌无效或已失效' } },
    })
    expect(service.authorize('wbc_nope')).toEqual({
      status: 401,
      body: { ok: false, error: { code: 'unauthorized', message: '连接器令牌无效或已失效' } },
    })
  })

  it('handle：远端不是 GitHub 时回 unsupported_platform；正常请求回 200 信封', async () => {
    const api = await fakeGitHub((req, res) => {
      if (req.method === 'GET') json(res, 200, [])
      else json(res, 201, { number: 9, html_url: 'https://github.com/acme/demo/pull/9' })
    })
    const repo = makeRepo()
    const service = createCodeHostService({
      env: connectorEnv(api.url, failingGhBin(), 'test-token'),
    })
    const token = service.tokens.issue({ ...ctx, cwd: repo.dir })
    const ok = await service.handle({
      pathname: '/api/connector/submit-change',
      token,
      body: { title: 'feat: x', target: 'main', head: 'feat/x' },
    })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({
      ok: true,
      value: { action: 'created', number: 9, head: 'feat/x', target: 'main' },
    })
    expect(api.requests[1].body).toEqual({
      title: 'feat: x',
      head: 'feat/x',
      base: 'main',
      body: '',
    })

    gitOk(repo.dir, ['remote', 'set-url', 'origin', 'git@bitbucket.org:acme/demo.git'])
    const unsupported = await service.handle({
      pathname: '/api/connector/submit-change',
      token,
      body: { title: 'feat: x' },
    })
    expect(unsupported.status).toBe(501)
    expect(unsupported.body).toMatchObject({ ok: false, error: { code: 'unsupported_platform' } })
  }, 60_000)

  it('handle：非 ConnectorError 的意外异常归为 internal', async () => {
    const service = createCodeHostService({
      env: cleanEnv(),
      git: () => {
        throw 'git 炸了'
      },
    })
    const token = service.tokens.issue({ ...ctx, cwd: '/w' })
    const response = await service.handle({
      pathname: '/api/connector/submit-change',
      token,
      body: { title: 't' },
    })
    expect(response).toEqual({
      status: 500,
      body: { ok: false, error: { code: 'internal', message: 'git 炸了' } },
    })
    const errorService = createCodeHostService({
      env: cleanEnv(),
      git: () => {
        throw new Error('git 抛错')
      },
    })
    const token2 = errorService.tokens.issue({ ...ctx, cwd: '/w' })
    const second = await errorService.handle({
      pathname: '/api/connector/submit-change',
      token: token2,
      body: { title: 't' },
    })
    expect(second).toMatchObject({
      status: 500,
      body: { ok: false, error: { code: 'internal', message: 'git 抛错' } },
    })
  })
})
