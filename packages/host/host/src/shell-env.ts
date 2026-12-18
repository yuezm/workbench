/** 继承环境必须显式且补齐必需键：Windows 会丢 PATHEXT，Path 与 PATH 也需大小写不敏感归一。 */
import type { EnvPatch } from '@workbench/capabilities/types'

/** 未知平台按 POSIX 处理。 */
export type ShellPlatform = 'win32' | 'darwin' | 'linux'

const PATH_KEYS: Record<ShellPlatform, readonly string[]> = {
  win32: ['PATH', 'PATHEXT'],
  darwin: ['PATH'],
  linux: ['PATH'],
}

/** 只收缺了就真的跑不起来的键，避免把 LANG 等偏好变成噪声。 */
const REQUIRED: Record<ShellPlatform, readonly string[]> = {
  win32: ['PATH', 'PATHEXT', 'SystemRoot', 'COMSPEC', 'TEMP', 'USERPROFILE'],
  darwin: ['PATH', 'HOME'],
  linux: ['PATH', 'HOME'],
}

/** Windows 默认值；libuv 不会替子进程补 PATHEXT。 */
export const WINDOWS_DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC;.CPL'

export interface EnvReport {
  ok: boolean
  platform: ShellPlatform
  missing: string[]
  /** PATH 中重复段，表示有人在反复追加。 */
  pathDuplicates: string[]
  pathSegments: number
}

export function shellPlatformOf(platform: string): ShellPlatform {
  if (platform === 'win32') return 'win32'
  if (platform === 'darwin') return 'darwin'
  return 'linux'
}

export function pathSeparatorOf(platform: ShellPlatform): ';' | ':' {
  return platform === 'win32' ? ';' : ':'
}

/** Windows 键名大小写不敏感并保留实际键名，避免 Path 与 PATH 并存。 */
function envKeyOf(env: NodeJS.ProcessEnv, wanted: string, platform: ShellPlatform): string | null {
  if (platform !== 'win32') {
    return Object.prototype.hasOwnProperty.call(env, wanted) ? wanted : null
  }
  const upper = wanted.toUpperCase()
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === upper) return key
  }
  return null
}

export function envValue(
  env: NodeJS.ProcessEnv,
  wanted: string,
  platform: ShellPlatform = shellPlatformOf(process.platform),
): string | undefined {
  const key = envKeyOf(env, wanted, platform)
  const value = key === null ? undefined : env[key]
  return value === undefined || value === '' ? undefined : value
}

/** 优先写回已存在的原键名，Windows 上不能制造 PATH 副本。 */
export function setEnvValue(
  env: NodeJS.ProcessEnv,
  wanted: string,
  value: string,
  platform: ShellPlatform = shellPlatformOf(process.platform),
): void {
  env[envKeyOf(env, wanted, platform) ?? wanted] = value
}

/** Windows 段尾的反斜杠归一，但保留盘符根（`C:\` 不能变成 `C:`——那是相对路径）。 */
function stripTrailingSeparator(segment: string): string {
  if (/^[A-Za-z]:[\\/]$/u.test(segment)) return `${segment.slice(0, 2)}\\`
  return segment.replace(/[\\/]+$/u, '')
}

/** 保序去重，Windows 大小写不敏感去重；POSIX 的 /Bin 与 /bin 是两个目录。 */
export function normalizePath(value: string, platform: ShellPlatform): string {
  const seen = new Set<string>()
  const kept: string[] = []
  for (const raw of value.split(pathSeparatorOf(platform))) {
    const unquoted = raw
      .trim()
      .replace(/^"(.*)"$/u, '$1')
      .trim()
    if (unquoted === '' || unquoted === '.') continue
    const segment = platform === 'win32' ? stripTrailingSeparator(unquoted) : unquoted
    const dedupeKey = platform === 'win32' ? segment.toLowerCase() : segment
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    kept.push(segment)
  }
  return kept.join(pathSeparatorOf(platform))
}

/** 补齐必需键只在缺失或为空时发生，调用方显式给的值优先。 */
export function buildChildEnv(
  base: NodeJS.ProcessEnv,
  patch: NodeJS.ProcessEnv = {},
  rawPlatform: string = process.platform,
): NodeJS.ProcessEnv {
  const platform = shellPlatformOf(rawPlatform)
  const env: NodeJS.ProcessEnv = { ...base, ...patch }

  for (const key of REQUIRED[platform]) {
    if (envValue(env, key, platform) !== undefined) continue
    const inherited = envValue(base, key, platform)
    if (inherited !== undefined) setEnvValue(env, key, inherited, platform)
  }

  // Windows 上没有 PATHEXT 等于命令解析全线失效；补标准值而不是留空
  if (platform === 'win32' && envValue(env, 'PATHEXT', platform) === undefined) {
    setEnvValue(env, 'PATHEXT', WINDOWS_DEFAULT_PATHEXT, platform)
  }

  for (const key of PATH_KEYS[platform]) {
    const value = envValue(env, key, platform)
    if (value !== undefined) setEnvValue(env, key, normalizePath(value, platform), platform)
  }
  return env
}

/** 在 `base` 上按 `EnvPatch` 增删（键名按平台归一：Windows 上删 `PATH` 等于删 `Path`）。 */
export function applyEnvPatchOn(
  base: NodeJS.ProcessEnv,
  patch: EnvPatch,
  rawPlatform: string = process.platform,
): NodeJS.ProcessEnv {
  const platform = shellPlatformOf(rawPlatform)
  const merged: NodeJS.ProcessEnv = { ...base }
  for (const wanted of patch.unset ?? []) {
    const key = envKeyOf(merged, wanted, platform)
    if (key !== null) delete merged[key]
  }
  for (const [key, value] of Object.entries(patch.set ?? {})) {
    setEnvValue(merged, key, value, platform)
  }
  return merged
}

/** 只读报告；PATH 重复段只报告不判失败，判失败只看必需键。 */
export function verifyEnv(
  env: NodeJS.ProcessEnv,
  rawPlatform: string = process.platform,
): EnvReport {
  const platform = shellPlatformOf(rawPlatform)
  const missing = REQUIRED[platform].filter((key) => envValue(env, key, platform) === undefined)
  const rawPath = envValue(env, 'PATH', platform) ?? ''
  const separator = pathSeparatorOf(platform)
  const segments = rawPath.split(separator).filter((segment) => segment !== '')
  const seen = new Set<string>()
  const duplicates: string[] = []
  for (const segment of segments) {
    const key = platform === 'win32' ? segment.toLowerCase() : segment
    if (seen.has(key)) duplicates.push(segment)
    else seen.add(key)
  }
  return {
    ok: missing.length === 0,
    platform,
    missing,
    pathDuplicates: duplicates,
    pathSegments: seen.size,
  }
}
