import { runCommand, type CommandRunner } from './system-deps'

const LIST_TIMEOUT_MS = 3000

/** 列出目录所属 git 仓库的本地分支（去重排序）；非 git 仓库、目录不存在或 git 不可用都返回空数组。 */
export async function listLocalBranches(
  target: string | undefined,
  run: CommandRunner = runCommand,
): Promise<string[]> {
  const cwd = (target ?? '').trim()
  if (cwd === '') return []
  try {
    const result = await run(
      'git',
      ['-C', cwd, 'branch', '--list', '--format=%(refname:short)'],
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
