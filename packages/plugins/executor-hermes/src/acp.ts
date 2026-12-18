/** ACP 为逐行 JSON-RPC：服务端请求必须回帧（未知方法回 -32601），请求超时即拒绝；词表以 acp/schema.py 为准。 */
import { parseFrame } from '@workbench/plugins-kit/jsonl'

export interface AcpFrame {
  jsonrpc?: string
  id?: number | string | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { code?: unknown; message?: unknown } | null
}

export interface AcpRequestError extends Error {
  method: string
  rpcCode: number | null
  timedOut: boolean
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const requestError = (
  method: string,
  message: string,
  rpcCode: number | null,
  timedOut = false,
): AcpRequestError => Object.assign(new Error(message), { method, rpcCode, timedOut })

export interface AcpHandlers {
  write: (frame: Record<string, unknown>) => boolean
  /** 服务端请求处理器；返回 null 时回 -32601。 */
  onRequest?: (method: string, params: Record<string, unknown>) => Record<string, unknown> | null
  onNotify?: (method: string, params: Record<string, unknown>) => void
}

export interface AcpClient {
  request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown>>
  notify(method: string, params: Record<string, unknown>): boolean
  feed(frame: AcpFrame): void
  /** 终止：拒绝全部等待中的请求，之后的新请求立即失败。 */
  dispose(reason: string): void
}

/** JSON-RPC 方法名，须与 acp/meta.py 的 AGENT_METHODS / CLIENT_METHODS 逐字一致。 */
export const ACP_METHODS = {
  initialize: 'initialize',
  sessionNew: 'session/new',
  sessionLoad: 'session/load',
  sessionPrompt: 'session/prompt',
  sessionCancel: 'session/cancel',
  sessionSetMode: 'session/set_mode',
  sessionSetModel: 'session/set_model',
  sessionUpdate: 'session/update',
  requestPermission: 'session/request_permission',
} as const

interface Pending {
  method: string
  resolve: (result: Record<string, unknown>) => void
  reject: (error: AcpRequestError) => void
  timer: ReturnType<typeof setTimeout>
}

export function createAcpClient(handlers: AcpHandlers): AcpClient {
  const pending = new Map<number, Pending>()
  let nextId = 1
  let disposed: string | null = null

  const request = (
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> => {
    if (disposed !== null) return Promise.reject(requestError(method, disposed, null))
    const id = nextId
    nextId += 1
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(requestError(method, `等待 ${method} 回帧超时（${timeoutMs}ms）`, null, true))
      }, timeoutMs)
      pending.set(id, { method, resolve, reject, timer })
      if (!handlers.write({ jsonrpc: '2.0', id, method, params })) {
        clearTimeout(timer)
        pending.delete(id)
        reject(requestError(method, `无法写入 ${method} 帧（子进程已退出）`, null))
      }
    })
  }

  const notify = (method: string, params: Record<string, unknown>): boolean =>
    handlers.write({ jsonrpc: '2.0', method, params })

  const feed = (frame: AcpFrame): void => {
    const id = frame.id
    const isResponse = 'result' in frame || 'error' in frame

    if (typeof id === 'number' && isResponse) {
      const entry = pending.get(id)
      if (entry === undefined) return
      pending.delete(id)
      clearTimeout(entry.timer)
      if (frame.error) {
        const code = typeof frame.error.code === 'number' ? frame.error.code : null
        const message = typeof frame.error.message === 'string' ? frame.error.message.trim() : ''
        const detail = message || 'JSON-RPC 错误'
        entry.reject(
          requestError(entry.method, code === null ? detail : `${code}: ${detail}`, code),
        )
        return
      }
      entry.resolve(isRecord(frame.result) ? frame.result : {})
      return
    }

    if (typeof frame.method !== 'string') return
    const params = isRecord(frame.params) ? frame.params : {}

    if (id === undefined || id === null) {
      handlers.onNotify?.(frame.method, params)
      return
    }

    const result = handlers.onRequest?.(frame.method, params) ?? null
    if (result === null) {
      handlers.write({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' } })
      return
    }
    handlers.write({ jsonrpc: '2.0', id, result })
  }

  const dispose = (reason: string): void => {
    if (disposed === null) disposed = reason
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer)
      pending.delete(id)
      entry.reject(requestError(entry.method, reason, null))
    }
  }

  return { request, notify, feed, dispose }
}

export function feedLine(client: AcpClient, line: string): void {
  const frame = parseFrame<AcpFrame>(line)
  if (frame) client.feed(frame)
}
