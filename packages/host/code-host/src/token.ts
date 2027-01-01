/** 短期连接器令牌：只存摘要与绑定上下文；同一运行重新签发会作废旧令牌。 */
import { createHash, randomBytes } from 'node:crypto'
import { CONNECTOR_TOKEN_PREFIX } from '@workbench/protocol/connector'
import type { ConnectorContext } from './types'

export interface TokenRegistry {
  issue(ctx: ConnectorContext): string
  verify(token: string): ConnectorContext | null
  revokeRun(runId: string): void
  revokeAll(): void
}

const digestOf = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex')

export function createTokenRegistry(): TokenRegistry {
  const byDigest = new Map<string, ConnectorContext>()
  const byRun = new Map<string, string>()
  return {
    issue(ctx) {
      const previous = byRun.get(ctx.runId)
      if (previous !== undefined) byDigest.delete(previous)
      const issued = `${CONNECTOR_TOKEN_PREFIX}${randomBytes(24).toString('hex')}`
      const digest = digestOf(issued)
      byDigest.set(digest, { ...ctx })
      byRun.set(ctx.runId, digest)
      return issued
    },
    verify(token) {
      if (!token.startsWith(CONNECTOR_TOKEN_PREFIX)) return null
      return byDigest.get(digestOf(token)) ?? null
    },
    revokeRun(runId) {
      const digest = byRun.get(runId)
      if (digest !== undefined) {
        byDigest.delete(digest)
        byRun.delete(runId)
      }
    },
    revokeAll() {
      byDigest.clear()
      byRun.clear()
    },
  }
}
