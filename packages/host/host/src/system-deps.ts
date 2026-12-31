/** 系统依赖体检：现场解析命令、读版本与 gh 登录态；只读，不写库，结果不含 token。 */
import { execFile } from 'node:child_process'
import type { SystemDependency } from '@workbench/protocol/system-deps'
import { resolveExecutable } from './executable'

export interface CommandResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export type CommandRunner = (
  file: string,
  args: string[],
  timeoutMs: number,
  env?: NodeJS.ProcessEnv,
) => Promise<CommandResult>

export interface SystemDepsOptions {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  resolve?: (command: string) => string | null
  run?: CommandRunner
  nodeVersion?: string
  nodePath?: string
}

const PROBE_TIMEOUT_MS = 3000
const VERSION_PATTERN = /\d+\.\d+\.\d+/
const GH_MISSING_HINT =
  '安装 GitHub CLI 并执行 gh auth login --hostname github.com --git-protocol ssh，或设置 GH_TOKEN。'
const GH_LOGIN_HINT =
  '执行 gh auth login --hostname github.com --git-protocol ssh，或设置 GH_TOKEN。'

/** execFile 带超时；只用于探测，不经过 shell，参数是固定清单。 */
export const runCommand: CommandRunner = (file, args, timeoutMs, env) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, windowsHide: true, encoding: 'utf8', env: env ?? process.env },
      (error, stdout, stderr) => {
        resolve({
          code: error === null ? 0 : typeof error.code === 'number' ? error.code : null,
          stdout,
          stderr,
          timedOut: error !== null && error.killed === true,
        })
      },
    )
  })

function versionOf(text: string): string | null {
  return VERSION_PATTERN.exec(text)?.[0] ?? null
}

function envToken(env: NodeJS.ProcessEnv): 'GH_TOKEN' | 'GITHUB_TOKEN' | null {
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN'] as const) {
    if ((env[key] ?? '').trim() !== '') return key
  }
  return null
}

async function probeGit(
  resolveCommand: (command: string) => string | null,
  run: CommandRunner,
): Promise<SystemDependency> {
  const base = {
    id: 'git' as const,
    label: 'Git',
    purpose: '推送分支、创建任务工作树',
    authSource: null,
  }
  const path = resolveCommand('git')
  if (path === null) {
    return {
      ...base,
      status: 'missing',
      version: null,
      path: null,
      hint: '安装 Git 并重启工作台，确保 git 在 PATH 中。',
    }
  }
  const result = await run(path, ['--version'], PROBE_TIMEOUT_MS)
  return {
    ...base,
    status: 'ok',
    version: result.timedOut ? null : versionOf(result.stdout || result.stderr),
    path,
    hint: null,
  }
}

async function probeGh(
  resolveCommand: (command: string) => string | null,
  run: CommandRunner,
  env: NodeJS.ProcessEnv,
): Promise<SystemDependency> {
  const base = {
    id: 'gh' as const,
    label: 'GitHub CLI',
    purpose: '为 git:mr 自动创建 GitHub PR 提供凭据',
  }
  const path = resolveCommand('gh')
  let version: string | null = null
  if (path !== null) {
    const result = await run(path, ['--version'], PROBE_TIMEOUT_MS)
    version = result.timedOut ? null : versionOf(result.stdout || result.stderr)
  }
  const fromEnv = envToken(env)
  if (fromEnv !== null)
    return { ...base, status: 'ok', version, path, authSource: fromEnv, hint: null }
  if (path === null) {
    return {
      ...base,
      status: 'missing',
      version: null,
      path: null,
      authSource: null,
      hint: GH_MISSING_HINT,
    }
  }
  const auth = await run(path, ['auth', 'token'], PROBE_TIMEOUT_MS)
  if (!auth.timedOut && auth.code === 0 && auth.stdout.trim() !== '') {
    return { ...base, status: 'ok', version, path, authSource: 'gh', hint: null }
  }
  return {
    ...base,
    status: 'needs_login',
    version,
    path,
    authSource: null,
    hint: GH_LOGIN_HINT,
  }
}

function nodeDependency(version: string, path: string): SystemDependency {
  return {
    id: 'node',
    label: 'Node.js',
    purpose: '运行工作台服务与脚本',
    status: 'ok',
    version: version.replace(/^v/, ''),
    path,
    authSource: null,
    hint: null,
  }
}

/** 顺序固定 node → git → gh；每次查询现场探测，不落库。 */
export async function detectSystemDependencies(
  options: SystemDepsOptions = {},
): Promise<SystemDependency[]> {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const resolveCommand =
    options.resolve ?? ((command: string) => resolveExecutable(command, { platform, env }).path)
  const run = options.run ?? runCommand
  const node = nodeDependency(
    options.nodeVersion ?? process.version,
    options.nodePath ?? process.execPath,
  )
  const git = await probeGit(resolveCommand, run)
  const gh = await probeGh(resolveCommand, run, env)
  return [node, git, gh]
}
