/** app 只认 WorkbenchApi 契约；HTTP/SSE 传输细节集中在本模块。 */
import {
  API_PATHS,
  type DirListing,
  type LarkRequest,
  type NoticeEvent,
  type NotifyRequest,
  type QueryRequest,
  type ServerInfo,
  type SessionRequest,
} from '@workbench/protocol/http'
import type {
  CommandDispatchResult,
  IpcResponse,
  KernelEvent,
  LarkAdminAction,
  LarkAdminResult,
} from '@workbench/protocol/ipc'
import type { Command } from '@workbench/protocol/commands'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'
import type { WorkbenchApi } from '@workbench/contract-api'

export interface FetchResponseLike {
  ok: boolean
  status: number
  json(): Promise<unknown>
}

export type FetchLike = (
  url: string,
  init: {
    method: string
    headers?: Record<string, string>
    body?: string
    credentials?: 'same-origin' | 'include' | 'omit'
  },
) => Promise<FetchResponseLike>

export interface EventSourceLike {
  addEventListener(type: 'message', handler: (event: { data: string }) => void): void
  close(): void
  onerror: ((event: unknown) => void) | null
}

export interface BridgeOptions {
  baseUrl?: string
  fetch?: FetchLike
  createEventSource?: (url: string) => EventSourceLike
}

/** 失败抛 Error，供 app 的 catch 直接展示文案。 */
async function unwrap<T>(response: Promise<FetchResponseLike>): Promise<T> {
  const result = await response
  let payload: unknown
  try {
    payload = await result.json()
  } catch {
    throw new Error(`服务返回了无法解析的响应（HTTP ${result.status}）`)
  }
  const envelope = payload as IpcResponse<T> | null
  if (envelope !== null && typeof envelope === 'object' && 'ok' in envelope) {
    if (envelope.ok) return envelope.value
    throw new Error(envelope.error.message)
  }
  throw new Error(`服务返回了意外响应（HTTP ${result.status}）`)
}

export function createWebBridge(options: BridgeOptions = {}): WorkbenchApi {
  const base = options.baseUrl ?? ''
  const doFetch: FetchLike =
    options.fetch ?? ((url, init) => fetch(url, init) as unknown as Promise<FetchResponseLike>)

  const post = <T>(path: string, body: unknown): Promise<T> =>
    unwrap<T>(
      doFetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin',
      }),
    )

  const get = <T>(path: string): Promise<T> =>
    unwrap<T>(doFetch(base + path, { method: 'GET', credentials: 'same-origin' }))

  const kernelHandlers = new Set<(event: KernelEvent) => void>()
  const noticeHandlers = new Set<(notice: NoticeEvent) => void>()
  let source: EventSourceLike | null = null

  const ensureSource = (): void => {
    if (source !== null) return
    const factory =
      options.createEventSource ??
      ((url: string) => new EventSource(url) as unknown as EventSourceLike)
    source = factory(base + API_PATHS.events)
    source.addEventListener('message', (event) => {
      let parsed: KernelEvent | NoticeEvent
      try {
        parsed = JSON.parse(event.data) as KernelEvent | NoticeEvent
      } catch {
        return
      }
      if (parsed.kind === 'notice') {
        for (const handler of noticeHandlers) handler(parsed)
        return
      }
      for (const handler of kernelHandlers) handler(parsed)
    })
    // EventSource 自行重连；空处理器只用来吞掉未捕获错误。
    source.onerror = () => undefined
  }

  return {
    dispatch: <C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      post<CommandDispatchResult<C>>(API_PATHS.dispatch, { command }),
    query: <T extends ViewId>(view: T, params?: ViewParams<T>): Promise<ViewResult<T>> => {
      const body: QueryRequest = { view, ...(params === undefined ? {} : { params }) }
      return post<ViewResult<T>>(API_PATHS.query, body)
    },
    subscribe: (handler) => {
      kernelHandlers.add(handler)
      ensureSource()
      return () => {
        kernelHandlers.delete(handler)
      }
    },
    onNotice: (handler) => {
      noticeHandlers.add(handler)
      ensureSource()
      return () => {
        noticeHandlers.delete(handler)
      }
    },
    listDirs: (path) =>
      get<DirListing>(
        path === undefined ? API_PATHS.dirs : `${API_PATHS.dirs}?path=${encodeURIComponent(path)}`,
      ),
    info: () => get<ServerInfo>(API_PATHS.info),
    lark: <A extends LarkAdminAction>(action: A): Promise<LarkAdminResult<A>> => {
      const body: LarkRequest = { action }
      return post<LarkAdminResult<A>>(API_PATHS.lark, body)
    },
    notify: (title, body) => {
      const payload: NotifyRequest = { title, ...(body === undefined ? {} : { body }) }
      // 知会失败不打断调用方。
      void post<unknown>(API_PATHS.notify, payload).catch(() => undefined)
    },
  }
}

/** 无 token 时也探测一次，仅回环服务据此免弹登录框。 */
export async function establishSession(
  token: string | null,
  options: BridgeOptions = {},
): Promise<boolean> {
  const base = options.baseUrl ?? ''
  const doFetch: FetchLike =
    options.fetch ?? ((url, init) => fetch(url, init) as unknown as Promise<FetchResponseLike>)
  const body: SessionRequest = { token: token ?? '' }
  try {
    await unwrap<{ established: boolean }>(
      doFetch(base + API_PATHS.session, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin',
      }),
    )
    return true
  } catch {
    return false
  }
}
