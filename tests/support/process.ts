// @vitest-environment node
/** 子进程测试夹具：干净环境（剔除 GIT_* / WORKBENCH_*）与 git 命令包装。 */
import { spawnSync } from 'node:child_process'

export interface GitResult {
  code: number
  stdout: string
  stderr: string
}

/** 测试里起子进程做「干净环境」断言：显式剔除 GIT_* 与 WORKBENCH_*，不假设父进程环境干净。 */
export function cleanEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_') || key.startsWith('WORKBENCH_')) delete env[key]
  }
  return env
}

export function git(cwd: string, args: string[]): GitResult {
  const result = spawnSync('git', args, {
    cwd,
    env: cleanEnv(),
    encoding: 'utf8',
    windowsHide: true,
  })
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

export function gitOk(cwd: string, args: string[]): string {
  const result = git(cwd, args)
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} 失败：${result.stderr}`)
  return result.stdout.trim()
}
