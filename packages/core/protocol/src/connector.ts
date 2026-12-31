/** 代码托管连接器与阶段子进程之间的协议：环境键、令牌前缀与各操作的请求/应答形状。 */
export const CONNECTOR_ENV_KEYS = {
  url: 'WORKBENCH_CONNECTOR_URL',
  tokenKey: 'WORKBENCH_CONNECTOR_TOKEN',
} as const

/** 阶段子进程环境里宿主注入的两个键：子进程自带同名键一律剔除。 */
export const CONNECTOR_RESERVED_ENV_KEYS: readonly string[] = [
  CONNECTOR_ENV_KEYS.url,
  CONNECTOR_ENV_KEYS.tokenKey,
]

/** 短期令牌前缀；服务端据此与主 API 口令区分，令牌本身只经 Authorization 头传递。 */
export const CONNECTOR_TOKEN_PREFIX = 'wbc_'

/** 连接器路由公共前缀：HTTP 层据此把整组路由交给连接器独立鉴权。 */
export const CONNECTOR_PATH_PREFIX = '/api/connector/'

export const CONNECTOR_PATHS = {
  submitChange: '/api/connector/submit-change',
  ciStatus: '/api/connector/ci-status',
  mergeStatus: '/api/connector/merge-status',
  merge: '/api/connector/merge',
} as const

export interface SubmitChangeRequest {
  title: string
  body: string
  /** 源分支；省略时取当前仓库 HEAD 的分支名。 */
  head?: string
  /** 目标分支；省略时取工作区主分支。 */
  target?: string
}

export interface SubmitChangeResult {
  action: 'created' | 'updated'
  platform: 'github' | 'gitlab'
  number: number
  url: string
  head: string
  target: string
}
