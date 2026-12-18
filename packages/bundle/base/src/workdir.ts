/** 默认目录优先级 workdir > WORKBENCH_WORKDIR > ~/.workbench；须为存在的绝对路径，不能回落到打包后的 process.cwd()。 */
import { mkdirSync } from 'node:fs'
import path from 'node:path'

export const WORKDIR_ENV = 'WORKBENCH_WORKDIR'
export const DEFAULT_WORKDIR_NAME = '.workbench'

export interface WorkdirInput {
  env: NodeJS.ProcessEnv
  home: string
  fallback: string
}

/** 只展开 ~ 前缀；~user/ 原样返回交给 path.resolve 判相对。 */
export function expandHome(raw: string, home: string): string {
  if (raw === '~') return home
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(home, raw.slice(2))
  return raw
}

/** 相对路径按 fallback 解析；建目录失败时降级到 fallback 并记日志，避免所有运行起不来。 */
export function resolveWorkdir(
  input: WorkdirInput,
  log: (line: string) => void = () => {},
): string {
  const raw = (input.env[WORKDIR_ENV] ?? '').trim()
  const wanted =
    raw === '' ? path.join(input.home, DEFAULT_WORKDIR_NAME) : expandHome(raw, input.home)
  const resolved = path.resolve(input.fallback, wanted)
  try {
    mkdirSync(resolved, { recursive: true })
    return resolved
  } catch (error) {
    log(
      `默认工作目录不可用（${resolved}）：${error instanceof Error ? error.message : String(error)}；` +
        `退回 ${input.fallback}`,
    )
    return input.fallback
  }
}
