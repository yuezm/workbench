// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  detectSystemDependencies,
  runCommand,
  type CommandResult,
  type CommandRunner,
} from '@workbench/host/system-deps'

const GIT_PATH = 'C:/Program Files/Git/cmd/git.exe'
const GH_PATH = 'C:/Program Files/GitHub CLI/gh.exe'
const NODE_PATH = 'C:/Program Files/nodejs/node.exe'

const ok = (stdout = ''): CommandResult => ({ code: 0, stdout, stderr: '', timedOut: false })

const resolveMap =
  (map: Record<string, string | null>): ((command: string) => string | null) =>
  (command) =>
    map[command] ?? null

const baseOptions = {
  platform: 'win32' as const,
  nodeVersion: 'v22.13.0',
  nodePath: NODE_PATH,
}

describe('detectSystemDependencies', () => {
  it('三者就绪：给出顺序、版本、路径与凭据来源，结果里没有 token', async () => {
    const run = vi.fn<CommandRunner>(async (file, args) => {
      if (file === GIT_PATH) return ok('git version 2.51.0.windows.1\n')
      if (args.join(' ') === 'auth token') return ok('gho_thisIsASecretToken\n')
      return ok('gh version 2.108.0 (2026-12-16)\nhttps://github.com/cli/cli/releases\n')
    })
    const rows = await detectSystemDependencies({
      ...baseOptions,
      env: {},
      resolve: resolveMap({ git: GIT_PATH, gh: GH_PATH }),
      run,
    })

    expect(rows.map((row) => row.id)).toEqual(['node', 'git', 'gh'])
    expect(rows[0]).toEqual({
      id: 'node',
      label: 'Node.js',
      purpose: '运行工作台服务与脚本',
      status: 'ok',
      version: '22.13.0',
      path: NODE_PATH,
      authSource: null,
      hint: null,
    })
    expect(rows[1]).toMatchObject({
      status: 'ok',
      version: '2.51.0',
      path: GIT_PATH,
      authSource: null,
      hint: null,
    })
    expect(rows[2]).toMatchObject({
      status: 'ok',
      version: '2.108.0',
      path: GH_PATH,
      authSource: 'gh',
      hint: null,
    })
    expect(JSON.stringify(rows)).not.toContain('gho_thisIsASecretToken')
  })

  it('缺 git 与 gh 且没有环境变量凭据：missing 给安装指引，不执行不存在的命令', async () => {
    const run = vi.fn<CommandRunner>()
    const rows = await detectSystemDependencies({
      ...baseOptions,
      env: {},
      resolve: resolveMap({ git: null, gh: null }),
      run,
    })

    expect(run).not.toHaveBeenCalled()
    expect(rows[1]).toMatchObject({
      status: 'missing',
      version: null,
      path: null,
      authSource: null,
    })
    expect(rows[1]?.hint).toContain('安装 Git')
    expect(rows[2]).toMatchObject({
      status: 'missing',
      version: null,
      path: null,
      authSource: null,
    })
    expect(rows[2]?.hint).toContain('gh auth login')
  })

  it.each([
    ['非零退出', { code: 1, stdout: '', stderr: 'not logged in', timedOut: false }],
    ['stdout 只有空白', { code: 0, stdout: ' \n', stderr: '', timedOut: false }],
    ['超时', { code: null, stdout: '', stderr: '', timedOut: true }],
  ])('gh 已安装但取不到 token（%s）→ needs_login，保留版本与路径', async (_name, auth) => {
    const run: CommandRunner = async (file, args) =>
      args.join(' ') === 'auth token'
        ? auth
        : ok(file === GH_PATH ? 'gh version 2.108.0\n' : 'git version 2.51.0\n')
    const rows = await detectSystemDependencies({
      ...baseOptions,
      env: {},
      resolve: resolveMap({ git: GIT_PATH, gh: GH_PATH }),
      run,
    })

    expect(rows[2]).toMatchObject({
      status: 'needs_login',
      version: '2.108.0',
      path: GH_PATH,
      authSource: null,
    })
    expect(rows[2]?.hint).toContain('gh auth login')
  })

  it.each([
    ['GH_TOKEN', { GH_TOKEN: 'token-a' }, 'GH_TOKEN'],
    ['GITHUB_TOKEN', { GITHUB_TOKEN: 'token-b' }, 'GITHUB_TOKEN'],
    ['两者同时存在时 GH_TOKEN 优先', { GH_TOKEN: 'token-a', GITHUB_TOKEN: 'token-b' }, 'GH_TOKEN'],
  ])('环境变量凭据 %s：优先于 gh 登录态，不再调用 gh auth token', async (_name, env, source) => {
    const run = vi.fn<CommandRunner>(async () => ok(''))
    const rows = await detectSystemDependencies({
      ...baseOptions,
      env: { ...env },
      resolve: resolveMap({ git: GIT_PATH, gh: GH_PATH }),
      run,
    })

    expect(rows[2]).toMatchObject({
      status: 'ok',
      version: null,
      path: GH_PATH,
      authSource: source,
      hint: null,
    })
    expect(run.mock.calls.some(([, args]) => args.join(' ') === 'auth token')).toBe(false)
    expect(JSON.stringify(rows)).not.toContain('token-a')
    expect(JSON.stringify(rows)).not.toContain('token-b')
  })

  it('gh 未安装但设置了 GH_TOKEN：凭据仍可用，路径为空', async () => {
    const rows = await detectSystemDependencies({
      ...baseOptions,
      env: { GITHUB_TOKEN: 'token-b' },
      resolve: resolveMap({ git: GIT_PATH, gh: null }),
      run: async (_file, args) => (args[0] === '--version' ? ok('git version 2.39.1') : ok('')),
    })

    expect(rows[2]).toMatchObject({
      status: 'ok',
      version: null,
      path: null,
      authSource: 'GITHUB_TOKEN',
      hint: null,
    })
  })

  it('版本从 stderr 兜底解析；命令超时只丢版本不改变可用状态', async () => {
    const run: CommandRunner = async (file, args) => {
      if (file === GIT_PATH)
        return { code: 0, stdout: '', stderr: 'git version 2.39.1', timedOut: false }
      if (args[0] === '--version') return { code: null, stdout: '', stderr: '', timedOut: true }
      return ok('token-from-gh\n')
    }
    const rows = await detectSystemDependencies({
      ...baseOptions,
      nodeVersion: '24.1.0-rc.1',
      env: {},
      resolve: resolveMap({ git: GIT_PATH, gh: GH_PATH }),
      run,
    })

    expect(rows[0]?.version).toBe('24.1.0-rc.1')
    expect(rows[1]?.version).toBe('2.39.1')
    expect(rows[2]).toMatchObject({ status: 'ok', version: null, authSource: 'gh' })

    const gitTimeout = await detectSystemDependencies({
      ...baseOptions,
      env: {},
      resolve: resolveMap({ git: GIT_PATH, gh: null }),
      run: async (file, args) =>
        file === GIT_PATH && args[0] === '--version'
          ? { code: null, stdout: '', stderr: '', timedOut: true }
          : ok(''),
    })
    expect(gitTimeout[1]).toMatchObject({ status: 'ok', version: null, path: GIT_PATH })
  })

  it('缺省选项：Node 用进程自身版本与路径，env 缺省读 process.env', async () => {
    const rows = await detectSystemDependencies({
      resolve: resolveMap({ git: null, gh: null }),
      run: async () => ok(''),
    })

    expect(rows[0]).toMatchObject({
      status: 'ok',
      version: process.version.replace(/^v/, ''),
      path: process.execPath,
    })
    expect(rows[1]?.status).toBe('missing')
    expect(['ok', 'missing']).toContain(rows[2]?.status)
  })
})

describe('runCommand', () => {
  it('真实子进程：成功读 stdout，非零退出保留退出码', async () => {
    const success = await runCommand(
      process.execPath,
      ['-e', 'process.stdout.write("hello")'],
      5000,
    )
    expect(success).toEqual({ code: 0, stdout: 'hello', stderr: '', timedOut: false })

    const failed = await runCommand(process.execPath, ['-e', 'process.exit(3)'], 5000)
    expect(failed.code).toBe(3)
    expect(failed.timedOut).toBe(false)
  })

  it('超时被终止并标记 timedOut；找不到可执行文件给空退出码', async () => {
    const slow = await runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], 100)
    expect(slow.timedOut).toBe(true)
    expect(slow.code).toBeNull()

    const missing = await runCommand('C:/definitely/not/here/no-such-cli.exe', [], 1000)
    expect(missing.code).toBeNull()
    expect(missing.timedOut).toBe(false)
  })
})
