/** 白名单构造环境：第三方插件不继承敏感变量，secret 只经 welcome 下发。 */
/** 允许继承的环境变量（大小写不敏感匹配，输出保留原键名）。 */
export const PLUGIN_ENV_ALLOWLIST = [
  'PATH',
  'SystemRoot',
  'SystemDrive',
  'COMSPEC',
  'PATHEXT',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'HOME',
  'SHELL',
  'LANG',
] as const

export const PLUGIN_ENV_PREFIXES = ['LC_'] as const

const allowlistKeys = new Set(PLUGIN_ENV_ALLOWLIST.map((key) => key.toUpperCase()))

const isAllowed = (key: string): boolean => {
  const upper = key.toUpperCase()
  if (allowlistKeys.has(upper)) return true
  return PLUGIN_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix.toUpperCase()))
}

export function buildPluginEnv(
  overrides: NodeJS.ProcessEnv = {},
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || !isAllowed(key)) continue
    env[key] = value
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) continue
    env[key] = value
  }
  return env
}
