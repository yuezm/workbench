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
  | 'platform_auth_failed'
  | 'platform_rate_limited'
  | 'platform_unavailable'
  | 'merge_rejected'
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
  platform_auth_failed: 502,
  platform_rate_limited: 429,
  platform_unavailable: 503,
  merge_rejected: 409,
  internal: 500,
}

export function connectorHttpStatus(code: ConnectorErrorCode): number {
  return STATUS[code]
}
