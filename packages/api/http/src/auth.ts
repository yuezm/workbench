/** 浏览器用 HttpOnly;SameSite=Strict cookie 传 token，避免 token 进 URL/日志并被 XSS 窃取；比较一律常数时间。 */
import { createHash, timingSafeEqual } from 'node:crypto'

export const SESSION_COOKIE = 'wb_session'
export const TOKEN_HEADER = 'x-workbench-token'

/** 先摘要再比较：长度不同也能用只接受等长 Buffer 的 timingSafeEqual。 */
export function tokenDigest(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest()
}

/** 常数时间比较；空口令一律 false，没带不等于口令对。 */
export function tokenMatches(expected: string, provided: string | null | undefined): boolean {
  if (expected === '' || provided === null || provided === undefined || provided === '')
    return false
  return timingSafeEqual(tokenDigest(expected), tokenDigest(provided))
}

/** 只认第一段同名 cookie；畸形百分号编码按原文处理，不抛错。 */
export function parseCookie(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (header === null || header === undefined) return out
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const name = part.slice(0, index).trim()
    if (name === '' || name in out) continue
    const raw = part.slice(index + 1).trim()
    try {
      out[name] = decodeURIComponent(raw)
    } catch {
      out[name] = raw
    }
  }
  return out
}

export function bearerToken(header: string | null | undefined): string | null {
  if (header === null || header === undefined) return null
  const match = /^Bearer\s+(.+)$/iu.exec(header.trim())
  return match?.[1]?.trim() ?? null
}

export interface AuthHeaders {
  cookie?: string | string[] | undefined
  authorization?: string | string[] | undefined
  [TOKEN_HEADER]?: string | string[] | undefined
}

export interface Authenticator {
  /** false 表示未配置 token；仅回环监听会走到这里（见 loadServerConfig）。 */
  readonly enabled: boolean
  readonly token: string | null
  check(headers: AuthHeaders): boolean
  verify(value: unknown): boolean
  sessionCookie(): string | null
  expiredCookie(): string
}

const first = (value: string | string[] | undefined): string | null => {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

/** 故意不加 Secure：回环 HTTP 下浏览器会丢弃 cookie；HTTPS 代理补 HSTS，SameSite=Strict 挡跨站。 */
const cookieValue = (name: string, value: string, maxAgeSeconds: number): string =>
  `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}`

export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

export function createAuthenticator(
  token: string | null,
  options: { cookieName?: string } = {},
): Authenticator {
  const name = options.cookieName ?? SESSION_COOKIE
  return {
    enabled: token !== null,
    token,
    check: (headers) => {
      if (token === null) return true
      const header = first(headers[TOKEN_HEADER])
      if (tokenMatches(token, header)) return true
      const bearer = bearerToken(first(headers.authorization))
      if (tokenMatches(token, bearer)) return true
      return tokenMatches(token, parseCookie(first(headers.cookie))[name] ?? null)
    },
    verify: (value) => token !== null && typeof value === 'string' && tokenMatches(token, value),
    sessionCookie: () =>
      token === null ? null : cookieValue(name, token, SESSION_MAX_AGE_SECONDS),
    expiredCookie: () => cookieValue(name, '', 0),
  }
}
