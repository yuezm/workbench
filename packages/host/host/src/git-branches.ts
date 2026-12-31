import { runCommand, type CommandRunner } from './system-deps'

const LIST_TIMEOUT_MS = 3000
// 父进程带 GIT_DIR / GIT_WORK_TREE（git 钩子、IDE 集成）时 `git -C` 会被重定向到别的仓库，列出前须剔除。
const GIT_REPO_ENV_KEYS = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_PREFIX',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
])

/** 剔除会把 git 指向父进程仓库的环境变量（Windows 键名大小写不敏感）。 */
export function gitTargetEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(source)) {
    if (!GIT_REPO_ENV_KEYS.has(key.toUpperCase())) env[key] = value
  }
  return env
}

const runGit: CommandRunner = (file, args, timeoutMs) =>
  runCommand(file, args, timeoutMs, gitTargetEnv(process.env))

/** 列出目录所属 git 仓库的本地分支（去重排序）；非 git 仓库、目录不存在或 git 不可用都返回空数组。 */
export async function listLocalBranches(
  target: string | undefined,
  run: CommandRunner = runGit,
): Promise<string[]> {
  const cwd = (target ?? '').trim()
  if (cwd === '') return []
  try {
    // 用 for-each-ref 只取 refs/heads，避免 `git branch` 在分离 HEAD 时混入「(HEAD detached at …)」伪条目。
    const result = await run(
      'git',
      ['-C', cwd, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'],
      LIST_TIMEOUT_MS,
    )
    if (result.code !== 0) return []
    return [
      ...new Set(
        result.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line !== ''),
      ),
    ].sort()
  } catch {
    return []
  }
}
