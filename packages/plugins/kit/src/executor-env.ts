/** 宿主进程环境里的平台凭据键：只在宿主连接器内解析使用，阶段子进程继承父进程环境时必须剔除。 */
export const PLATFORM_CREDENTIAL_ENV_KEYS: readonly string[] = [
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GITLAB_TOKEN',
]

/** 未显式指定时默认剔除全部平台凭据键；显式给出（含空数组）按调用方口径。 */
export const envUnsetOf = (envUnset?: readonly string[]): readonly string[] =>
  envUnset ?? PLATFORM_CREDENTIAL_ENV_KEYS
