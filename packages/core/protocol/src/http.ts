/** 服务端与浏览器共用的 Web 契约；协议层是双方唯一允许的共同上游。 */
import type { Command } from './commands'
import type { CommandDispatchResult, IpcResponse, KernelEvent, NotifyTarget } from './ipc'
import type { LarkAdminAction, LarkAdminResult } from './ipc'
import type { ViewId, ViewParams, ViewResult } from './views'

export const API_PATHS = {
  /** 存活探测：不鉴权（容器/K8s 探针与启动自检用） */
  health: '/api/health',
  /** 建立会话：`{token}` → HttpOnly cookie（浏览器拿不到 token 本身） */
  session: '/api/session',
  info: '/api/info',
  dispatch: '/api/dispatch',
  query: '/api/query',
  lark: '/api/lark',
  notify: '/api/notify',
  /** 目录浏览：Web 端的「选择项目文件夹」用它（浏览器读不到本机文件系统） */
  dirs: '/api/fs/dirs',
  events: '/api/events',
} as const

/** 只回目录，文件对项目选择没有意义。 */
export interface DirEntryRow {
  name: string
  path: string
}

/** `parent` 为 null 表示已到根。 */
export interface DirListing {
  path: string
  parent: string | null
  /** 可直接跳转的盘符或 POSIX 根；仅靠 `parent` 会困在当前盘，跨盘需要这些入口。 */
  roots: string[]
  entries: DirEntryRow[]
}

export interface ServerInfo {
  name: string
  version: string
  kernelVersion: string
  dataDir: string
  /** 运行时表单里 workdir 留空时实际使用的目录 */
  defaultWorkdir: string
  startedAt: string
  /** 当前在线的事件流客户端数 */
  clients: number
  pid: number
}

export interface NoticeEvent {
  kind: 'notice'
  title: string
  body: string
  /** 点这条知会去哪儿（`appId` 由装配根补，与 `AppPlugin.id` 同名） */
  target?: NotifyTarget & { appId: string }
}

export type ServerEvent = KernelEvent | NoticeEvent

export interface DispatchRequest {
  command: Command
}

export type DispatchResponse<C extends Command = Command> = IpcResponse<CommandDispatchResult<C>>

export interface QueryRequest<T extends ViewId = ViewId> {
  view: T
  params?: ViewParams<T>
}

export type QueryResponse<T extends ViewId = ViewId> = IpcResponse<ViewResult<T>>

/** 飞书连接管理的请求与应答；连接管理不写事实日志。 */
export interface LarkRequest {
  action: LarkAdminAction
}

export type LarkResponse<A extends LarkAdminAction = LarkAdminAction> = IpcResponse<
  LarkAdminResult<A>
>

export interface NotifyRequest {
  title: string
  body?: string
}

export interface SessionRequest {
  token: string
}

/** 超限请求直接返回 413。 */
export const MAX_BODY_BYTES = 1024 * 1024
