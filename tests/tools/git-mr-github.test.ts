// @vitest-environment node
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const SCRIPT = resolve(ROOT, 'scripts/git/submit-mr.mjs')

interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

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

/** 提交钩子里会带 GIT_DIR / GIT_INDEX_FILE 等变量；夹具的临时仓库必须用干净环境。 */
function cleanGitEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key]
  return env
}

function git(cwd: string, args: string[]): ExecResult {
  const result = spawnSync('git', args, {
    cwd,
    env: cleanGitEnv(),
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
  const root = mkdtempSync(join(tmpdir(), 'git-mr-github-'))
  cleanups.push(() =>
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  )
  const bare = join(root, 'origin.git')
  execFileSync('git', ['init', '--bare', bare], {
    env: cleanGitEnv(),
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

function envWith(apiUrl: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...cleanGitEnv(), GITHUB_API_URL: apiUrl, WB_LARK_TO: '' }
  delete env.GH_TOKEN
  delete env.GITHUB_TOKEN
  return env
}

function runMr(cwd: string, args: string[], env: NodeJS.ProcessEnv): Promise<ExecResult> {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [SCRIPT, ...args],
      { cwd, env, timeout: 60_000, windowsHide: true },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1
        done({ code, stdout, stderr })
      },
    )
  })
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

function receiptOf(stdout: string): {
  notices: string[]
  deliverables: { branch: string; base: string; commits: string[] }
} {
  const match = /```json\n([\s\S]*?)\n```/.exec(stdout)
  if (match === null) throw new Error(`没有回执块：\n${stdout}`)
  return JSON.parse(match[1]) as ReturnType<typeof receiptOf>
}

describe('scripts/git/submit-mr.mjs · GitHub 通道', () => {
  it('带 GH_TOKEN 时走 REST 创建 PR，不向 GitHub 传 GitLab push options', async () => {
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
    const env = envWith(api.url)
    env.GH_TOKEN = 'test-token'

    const result = await runMr(repo.dir, ['--target', 'main', '--no-fetch', '--no-notify'], env)

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(true)
    expect(api.requests).toHaveLength(2)
    const [lookup, create] = api.requests
    expect(lookup.method).toBe('GET')
    expect(lookup.url).toBe(
      '/repos/acme/demo/pulls?state=open&head=acme%3Afeat%2Fx&base=main&per_page=1',
    )
    expect(lookup.headers.authorization).toBe('Bearer test-token')
    expect(lookup.headers.accept).toBe('application/vnd.github+json')
    expect(lookup.headers['x-github-api-version']).toBe('2022-11-28')
    expect(create.method).toBe('POST')
    expect(create.url).toBe('/repos/acme/demo/pulls')
    expect(create.headers.authorization).toBe('Bearer test-token')
    expect(create.body).toEqual({
      title: 'feat: add x',
      head: 'feat/x',
      base: 'main',
      body: 'workbench 提交与推送：feat/x → main（1 个提交）',
    })
    expect(result.stdout).toContain(
      'PR #12 已创建（feat/x → main）：https://github.com/acme/demo/pull/12',
    )
    expect(result.stdout).not.toContain('merge_request.create')
    const receipt = receiptOf(result.stdout)
    expect(receipt.notices[0]).toContain('PR #12 已创建')
    expect(receipt.deliverables.branch).toBe('feat/x')
    expect(receipt.deliverables.base).toBe('main')
    expect(receipt.deliverables.commits).toHaveLength(1)
  }, 60_000)

  it('已有 open PR 时只推送并复用 PR 链接，不重复创建', async () => {
    const api = await fakeGitHub((req, res) => {
      if (req.method === 'GET')
        json(res, 200, [{ number: 7, html_url: 'https://github.com/acme/demo/pull/7' }])
      else json(res, 500, { message: 'should not create' })
    })
    const repo = makeRepo()
    const env = envWith(api.url)
    env.GITHUB_TOKEN = 'existing-token'

    const result = await runMr(repo.dir, ['--target', 'main', '--no-fetch', '--no-notify'], env)

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(true)
    expect(api.requests.map((item) => item.method)).toEqual(['GET'])
    expect(api.requests[0].headers.authorization).toBe('Bearer existing-token')
    expect(result.stdout).toContain(
      'PR #7 已更新（feat/x → main）：https://github.com/acme/demo/pull/7',
    )
    expect(result.stdout).not.toContain('已创建')
  }, 60_000)

  it('没有环境变量且 gh 未登录时在推送前失败，不产生半完成状态', async () => {
    const api = await fakeGitHub((_req, res) => {
      json(res, 500, { message: 'should not be called' })
    })
    const fakeBin = mkdtempSync(join(tmpdir(), 'fake-gh-'))
    cleanups.push(() => rmSync(fakeBin, { recursive: true, force: true }))
    if (process.platform === 'win32') {
      writeFileSync(
        join(fakeBin, 'gh.cmd'),
        '@echo off\r\necho not logged in 1>&2\r\nexit /b 1\r\n',
      )
    } else {
      const gh = join(fakeBin, 'gh')
      writeFileSync(gh, '#!/bin/sh\necho "not logged in" >&2\nexit 1\n')
      chmodSync(gh, 0o755)
    }
    const repo = makeRepo()
    const env = envWith(api.url)
    const pathValue = `${fakeBin}${delimiter}${process.env.PATH ?? process.env.Path ?? ''}`
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key]
    env.PATH = pathValue

    const result = await runMr(repo.dir, ['--target', 'main', '--no-fetch', '--no-notify'], env)

    expect(result.code).toBe(2)
    expect(result.stdout).toContain('GitHub 通道需要凭据才能创建 PR')
    expect(result.stdout).toContain('本轮没有推送，也没有建 PR')
    expect(api.requests).toHaveLength(0)
    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(false)
  }, 60_000)

  it('环境变量缺省时用已登录 gh 的 token 走同一 REST 通道', async () => {
    const api = await fakeGitHub((req, res) => {
      if (req.method === 'GET') json(res, 200, [])
      else if (req.method === 'POST')
        json(res, 201, { number: 21, html_url: 'https://github.com/acme/demo/pull/21' })
      else json(res, 404, { message: 'unexpected' })
    })
    const fakeBin = mkdtempSync(join(tmpdir(), 'fake-gh-ok-'))
    cleanups.push(() => rmSync(fakeBin, { recursive: true, force: true }))
    if (process.platform === 'win32') {
      writeFileSync(join(fakeBin, 'gh.cmd'), '@echo off\r\necho gh-cli-token\r\n')
    } else {
      const gh = join(fakeBin, 'gh')
      writeFileSync(gh, '#!/bin/sh\necho gh-cli-token\n')
      chmodSync(gh, 0o755)
    }
    const repo = makeRepo()
    const env = envWith(api.url)
    const pathValue = `${fakeBin}${delimiter}${process.env.PATH ?? process.env.Path ?? ''}`
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key]
    env.PATH = pathValue

    const result = await runMr(repo.dir, ['--target', 'main', '--no-fetch', '--no-notify'], env)

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(api.requests.map((item) => item.method)).toEqual(['GET', 'POST'])
    expect(api.requests[0].headers.authorization).toBe('Bearer gh-cli-token')
    expect(api.requests[1].headers.authorization).toBe('Bearer gh-cli-token')
    expect(result.stdout).toContain('PR #21 已创建（feat/x → main）')
    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(true)
  }, 60_000)

  it('--dry-run 只打印纯 git push 与 GitHub API 动作，不推送也不调用 API', async () => {
    const api = await fakeGitHub((_req, res) => {
      json(res, 200, [])
    })
    const repo = makeRepo()
    const env = envWith(api.url)
    env.GH_TOKEN = 'dry-run-token'

    const result = await runMr(
      repo.dir,
      ['--target', 'main', '--no-fetch', '--no-notify', '--dry-run'],
      env,
    )

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('git push origin HEAD:refs/heads/feat/x')
    expect(result.stdout).not.toContain('-o merge_request.create')
    expect(result.stdout).toContain(`GitHub API：POST ${api.url}/repos/acme/demo/pulls`)
    expect(result.stdout).toContain('feat/x → main，标题：feat: add x')
    expect(api.requests.map((item) => item.method)).toEqual(['GET'])
    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(false)
  }, 60_000)

  it('接受 pnpm 透传的 `--` 分隔符（pnpm git:mr -- --target main）', async () => {
    const api = await fakeGitHub((_req, res) => {
      json(res, 200, [])
    })
    const repo = makeRepo()
    const env = envWith(api.url)
    env.GH_TOKEN = 'dry-run-token'

    const result = await runMr(
      repo.dir,
      ['--', '--target', 'main', '--no-fetch', '--no-notify', '--dry-run'],
      env,
    )

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('feat/x → main，标题：feat: add x')
    expect(result.stdout).not.toContain('未知参数')
  }, 60_000)

  it('同分支直接推送时给 GitHub commit 链接，不拼 GitLab 的 /-/commits', async () => {
    const api = await fakeGitHub((_req, res) => {
      json(res, 500, { message: 'should not be called' })
    })
    const repo = makeRepo()
    gitOk(repo.dir, ['checkout', 'main'])
    writeFileSync(join(repo.dir, 'main.txt'), 'main\n')
    gitOk(repo.dir, ['add', '.'])
    gitOk(repo.dir, ['commit', '-m', 'feat: main direct'])
    const head = gitOk(repo.dir, ['rev-parse', 'main'])

    const result = await runMr(
      repo.dir,
      ['--target', 'main', '--no-fetch', '--no-notify'],
      envWith(api.url),
    )

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(hasRef(repo.bare, 'refs/heads/main')).toBe(true)
    expect(api.requests).toHaveLength(0)
    expect(result.stdout).toContain(`https://github.com/acme/demo/commit/${head}`)
    expect(result.stdout).not.toContain('/-/commits/')
  }, 60_000)

  it('GitHub 通道显式拒绝 --auto-merge / --merge-now', async () => {
    const api = await fakeGitHub((_req, res) => {
      json(res, 500, { message: 'should not be called' })
    })
    const repo = makeRepo()
    const result = await runMr(
      repo.dir,
      ['--target', 'main', '--no-fetch', '--no-notify', '--auto-merge'],
      envWith(api.url),
    )
    expect(result.code).toBe(2)
    expect(result.stdout).toContain('--auto-merge / --merge-now 仅 GitLab 支持')
    expect(api.requests).toHaveLength(0)
    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(false)
  }, 60_000)
})
