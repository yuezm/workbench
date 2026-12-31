// @vitest-environment node
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const SCRIPT = resolve(ROOT, 'scripts/git/wt.mjs')

interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

interface Fixture {
  root: string
  repo: string
  initialSha: string
  latestSha: string
  worktree: (topic: string) => string
}

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

/** 测试里起子进程做干净环境断言：显式剔除 GIT_* 与 WORKBENCH_*，不假设父进程环境干净。 */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_') || key.startsWith('WORKBENCH_')) delete env[key]
  }
  return env
}

function git(cwd: string, args: string[]): ExecResult {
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

function configure(cwd: string): void {
  gitOk(cwd, ['config', 'user.email', 'test@example.com'])
  gitOk(cwd, ['config', 'user.name', 'Test'])
  gitOk(cwd, ['config', 'commit.gpgsign', 'false'])
}

/** 夹具：bare 远端 + 已推送新提交的 other 克隆 + 还停在旧 origin/main 的主仓。 */
function fixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'wt-'))
  cleanups.push(() =>
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  )
  const bare = join(root, 'origin.git')
  gitOk(root, ['init', '--bare', '-b', 'main', bare])

  const seed = join(root, 'seed')
  gitOk(root, ['clone', bare, seed])
  configure(seed)
  writeFileSync(join(seed, 'a.txt'), 'one\n')
  gitOk(seed, ['add', '.'])
  gitOk(seed, ['commit', '-m', 'chore: init'])
  gitOk(seed, ['push', '-u', 'origin', 'main'])
  const initialSha = gitOk(seed, ['rev-parse', 'HEAD'])

  const repo = join(root, 'repo')
  gitOk(root, ['clone', bare, repo])
  configure(repo)

  const other = join(root, 'other')
  gitOk(root, ['clone', bare, other])
  configure(other)
  writeFileSync(join(other, 'b.txt'), 'two\n')
  gitOk(other, ['add', '.'])
  gitOk(other, ['commit', '-m', 'feat: second'])
  gitOk(other, ['push', 'origin', 'main'])
  const latestSha = gitOk(other, ['rev-parse', 'HEAD'])

  return {
    root,
    repo,
    initialSha,
    latestSha,
    worktree: (topic) => join(dirname(repo), `repo-wt-${topic}`),
  }
}

function runWt(cwd: string, args: string[]): Promise<ExecResult> {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [SCRIPT, ...args],
      { cwd, env: cleanEnv(), timeout: 60_000, windowsHide: true },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1
        done({ code, stdout, stderr })
      },
    )
  })
}

describe('scripts/git/wt.mjs new 基线同步', () => {
  it('建树前先 fetch，新工作树基于远端最新提交', async () => {
    const f = fixture()
    expect(gitOk(f.repo, ['rev-parse', 'origin/main'])).toBe(f.initialSha)

    const result = await runWt(f.repo, ['new', 'sync', '--no-install'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('git fetch origin --prune')
    expect(result.stdout).toContain(f.latestSha.slice(0, 7))
    expect(gitOk(f.worktree('sync'), ['rev-parse', 'HEAD'])).toBe(f.latestSha)
    expect(gitOk(f.worktree('sync'), ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('feat/sync')
  })

  it('origin/HEAD 缺失时退回 origin/main，仍取到最新提交', async () => {
    const f = fixture()
    gitOk(f.repo, ['remote', 'set-head', 'origin', '-d'])
    expect(
      git(f.repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).code,
    ).not.toBe(0)

    const result = await runWt(f.repo, ['new', 'fallback', '--no-install'])

    expect(result.code).toBe(0)
    expect(gitOk(f.worktree('fallback'), ['rev-parse', 'HEAD'])).toBe(f.latestSha)
  })

  it('--no-fetch 不访问远端，按本地已有引用建树', async () => {
    const f = fixture()

    const result = await runWt(f.repo, ['new', 'offline', '--no-install', '--no-fetch'])

    expect(result.code).toBe(0)
    expect(result.stdout).not.toContain('git fetch')
    expect(gitOk(f.worktree('offline'), ['rev-parse', 'HEAD'])).toBe(f.initialSha)
  })

  it('fetch 失败时中止并提示 --no-fetch，不建树', async () => {
    const f = fixture()
    gitOk(f.repo, ['remote', 'set-url', 'origin', join(f.root, 'missing.git')])

    const failed = await runWt(f.repo, ['new', 'broken', '--no-install'])

    expect(failed.code).not.toBe(0)
    expect(failed.stderr).toContain('git fetch origin 失败')
    expect(failed.stderr).toContain('--no-fetch')
    expect(existsSync(f.worktree('broken'))).toBe(false)

    const forced = await runWt(f.repo, ['new', 'broken', '--no-install', '--no-fetch'])
    expect(forced.code).toBe(0)
    expect(gitOk(f.worktree('broken'), ['rev-parse', 'HEAD'])).toBe(f.initialSha)
  })

  it('没有 origin 远端时跳过同步，按本地基线建树', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wt-local-'))
    cleanups.push(() =>
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
    )
    const local = join(root, 'local')
    gitOk(root, ['init', '-b', 'main', local])
    configure(local)
    writeFileSync(join(local, 'a.txt'), 'one\n')
    gitOk(local, ['add', '.'])
    gitOk(local, ['commit', '-m', 'chore: init'])
    const sha = gitOk(local, ['rev-parse', 'HEAD'])

    const result = await runWt(local, ['new', 'solo', '--no-install'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain('没有 origin 远端，跳过同步')
    expect(gitOk(join(root, 'local-wt-solo'), ['rev-parse', 'HEAD'])).toBe(sha)
  })
})
