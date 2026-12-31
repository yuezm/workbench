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
  if (token !== undefined) env.GH_TOKEN = token
  delete env.GITHUB_TOKEN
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

  it('非 GitHub 远端与未实现操作归一为稳定错误码', async () => {
    const service = createCodeHostService({ env: cleanEnv() })
    const token = service.tokens.issue(ctx)
    await expect(service.submitChange(token, { title: 't', body: '' })).rejects.toMatchObject({
      code: 'not_a_repo',
    })
    const repo = makeRepo()
    gitOk(repo.dir, ['remote', 'set-url', 'origin', 'git@gitlab.com:acme/demo.git'])
    const repoToken = service.tokens.issue({ ...ctx, cwd: repo.dir })
    await expect(service.submitChange(repoToken, { title: 't', body: '' })).rejects.toMatchObject({
      code: 'unsupported_platform',
    })
    const gitlab = createGitHubConnector({ env: cleanEnv() })
    await expect(gitlab.ciStatus(callCtx(repo.dir))).rejects.toMatchObject({
      code: 'unsupported_operation',
    })
    await expect(gitlab.mergeStatus(callCtx(repo.dir))).rejects.toMatchObject({
      code: 'unsupported_operation',
    })
    await expect(gitlab.merge(callCtx(repo.dir))).rejects.toMatchObject({
      code: 'unsupported_operation',
    })
  })
})
