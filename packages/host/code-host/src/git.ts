/** 连接器自己跑 git：剔除父进程 GIT_*（钩子/IDE 会重定向仓库）与 WORKBENCH_*。 */
import { spawnSync } from 'node:child_process'
import { ConnectorError } from './error'

export interface GitResult {
  code: number
  stdout: string
  stderr: string
}

export type GitRunner = (cwd: string, args: string[]) => GitResult

const GIT_REPO_ENV_KEYS = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_PREFIX',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
])

export function cleanGitEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(source)) {
    const upper = key.toUpperCase()
    if (GIT_REPO_ENV_KEYS.has(upper) || upper.startsWith('WORKBENCH_')) continue
    env[key] = value
  }
  return env
}

/** 失败统一为 code 1：调用方只关心成败与 stderr，不把平台退出码语义带出去。 */
export const runGit: GitRunner = (cwd, args) => {
  const result = spawnSync('git', args, {
    cwd,
    env: cleanGitEnv(process.env),
    encoding: 'utf8',
    windowsHide: true,
  })
  return {
    code: result.status === 0 ? 0 : 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

/** 当前 HEAD 的分支名；detached HEAD 或不是 git 仓库时报 not_a_repo。 */
export function currentBranchOf(git: GitRunner, cwd: string): string {
  const result = git(cwd, ['symbolic-ref', '--short', 'HEAD'])
  if (result.code !== 0) {
    throw new ConnectorError(
      'not_a_repo',
      `无法确定当前分支：${result.stderr.trim() || '不是 git 仓库'}`,
    )
  }
  return result.stdout.trim()
}
