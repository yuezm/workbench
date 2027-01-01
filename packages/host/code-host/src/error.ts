/** 连接器统一接口的错误归一：适配器与服务层只抛 ConnectorError，HTTP 层按 code 映射状态码。 */
export type ConnectorErrorCode =
  | 'unauthorized'
  | 'invalid_request'
  | 'missing_target'
  | 'same_branch'
  | 'not_a_repo'
  | 'missing_credentials'
  | 'not_found'
  | 'unsupported_platform'
  | 'unsupported_operation'
  | 'push_failed'
  | 'platform_error'
  | 'platform_unavailable'
  | 'rate_limited'
  | 'auth_failed'
  | 'merge_failed'
  | 'internal'

export class ConnectorError extends Error {
  constructor(
    readonly code: ConnectorErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ConnectorError'
  }
}

const STATUS: Record<ConnectorErrorCode, number> = {
  unauthorized: 401,
  invalid_request: 400,
  missing_target: 400,
  same_branch: 400,
  not_a_repo: 400,
  not_found: 404,
  missing_credentials: 412,
  unsupported_platform: 501,
  unsupported_operation: 501,
  push_failed: 502,
  platform_error: 502,
  platform_unavailable: 504,
  rate_limited: 503,
  auth_failed: 502,
  merge_failed: 502,
  internal: 500,
}

/** 平台临时错误（网络/限流/5xx）：调用方（如「等CI」）可继续等待复查，不必直接判失败。 */
const TRANSIENT_CODES: ReadonlySet<ConnectorErrorCode> = new Set([
  'platform_unavailable',
  'rate_limited',
])

export function isTransientConnectorError(code: string): boolean {
  return TRANSIENT_CODES.has(code as ConnectorErrorCode)
}

export function connectorHttpStatus(code: ConnectorErrorCode): number {
  return STATUS[code]
}
