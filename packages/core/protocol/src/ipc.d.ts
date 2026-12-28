/** 事实摘要只供客户端失效视图；命令实体值放 `value`，避免组件从事实猜 id。 */
import type { Command } from './commands'
import type {
  Agent,
  Card,
  Conversation,
  Project,
  RunEvent,
  Runtime,
  RuntimeProbe,
  Task,
  WorkflowWithStages,
} from './entities'
import type { FactType } from './facts'
import type { RuleSetView } from './rules'
import type { PluginSettingsView, PluginView } from './plugins'
import type { TaskComment } from './task-comment'

/** 提交后回给 renderer 的事实摘要（不带 payload；顺序即 seq 顺序）。 */
export interface FactSummary {
  seq: number
  type: FactType
  at: string
}

/** 命令结果：本次提交的事实 + 命令对应的实体值（无实体时为 null）。 */
export interface DispatchResult<T = unknown> {
  facts: FactSummary[]
  value: T | null
}

export interface CommandResults {
  'workflow.create': WorkflowWithStages
  'workflow.update': WorkflowWithStages
  'workflow.remove': null
  'agent.create': Agent
  'agent.update': Agent
  'agent.remove': null
  'runtime.create': Runtime
  'runtime.update': Runtime
  'runtime.remove': null
  'runtime.probe': RuntimeProbe
  'runtime.probed': RuntimeProbe
  'project.create': Project
  'project.update': Project
  'project.remove': null
  'task.create': Task
  'task.move': Task
  'task.update': Task
  'task.archive': Task
  'task.stop': null
  'task.remove': null
  'task.comment': TaskComment
  'task.rerun': null
  'task.reask': null
  'card.answer': Card
  'card.resolve': Card
  'chat.create': Conversation
  'chat.send': null
  'chat.remove': null
  'chat.cancel': null
  'chat.archive': null
  'app.event': null
  'rules.replace': RuleSetView
  'rule.trigger': Task | null
  'rule.replay': { replayed: number; created: number }
  'plugins.replace': PluginSettingsView
  'plugin.set': PluginView
  'thread.open': null
  'thread.note': null
  'thread.close': null
  'thread.bind': null
  'thread.remove': null
  /** M14：提升为文档后返回落盘路径（`<项目>/docs/reviews/<文件名>`） */
  'review.export': { path: string }
}

export type CommandValue<T extends Command['type']> = CommandResults[T]

export type CommandDispatchResult<C extends Command> = DispatchResult<CommandValue<C['type']>>

/** `seq` 为批内最后一条事实的 seq，`types` 去重，供 renderer 失效视图。 */
export interface FactsEvent {
  kind: 'facts'
  seq: number
  types: FactType[]
}

/** 聊天流旁路只用于实时显示；事实仍是数据源，`conversationId` 供 UI 过滤。 */
export interface StreamEvent {
  kind: 'stream'
  runId: string
  conversationId: string | null
  event: RunEvent
}

export interface StreamEndEvent {
  kind: 'stream-end'
  runId: string
  conversationId: string | null
}

export type KernelEvent = FactsEvent | StreamEvent | StreamEndEvent

/** 只描述落点不描述动作；`cardId` 有值时渲染层需滚到并高亮该卡。 */
export interface OpenTarget {
  appId: string
  cardId?: string
  taskId?: string
  conversationId?: string
}

/** 不含 `appId`；由装配根补发通知的 app，host 与插件无需知道产品名。 */
export type NotifyTarget = Omit<OpenTarget, 'appId'>

/** 错误载荷（只传 code + message；前端按 message 展示，按 code 分支）。 */
export interface IpcError {
  code: string
  message: string
}

/** 成功带 value，失败带可读错误；不把异常栈发给浏览器。 */
export type IpcResponse<T> = { ok: true; value: T } | { ok: false; error: IpcError }

/** app secret 只在添加时单向传入，不经返回值、日志或视图回传。 */

/** profile 可见信息，不含 secret。 */
export interface LarkProfileView {
  name: string
  appId: string
  brand: string
  active: boolean
  user: string | null
  tokenStatus: string | null
}

/** 探测结果：工作台会用哪套凭据、本机还有哪些 profile、是否和别的 agent 撞车。 */
export interface LarkStatusView {
  ok: boolean
  /** 解析到的 lark-cli 可执行文件（找不到为 null） */
  program: string | null
  /** 探测失败原因（`ok=false` 时给） */
  error: string | null
  /** 本程序（剔除别的 agent 变量后）落到的 CLI 工作区 */
  workspace: string | null
  /** 本程序实际用的应用 appId */
  appId: string | null
  /** bot / user 身份与可用性 */
  identity: string | null
  available: boolean
  tokenStatus: string | null
  /** 本机全部 profile（同一工作区） */
  profiles: LarkProfileView[]
  /** 宿主环境里别的 agent 绑定的工作区与应用（没有就是 null） */
  foreign: { workspace: string | null; appId: string | null } | null
  /** 本程序目前用的 appId 与别的 agent 相同：两边会抢同一个应用的事件长连接 */
  conflict: boolean
  /** 给人看的一句话建议（没有为 null） */
  hint: string | null
}

/** `verificationUrl` 须原样展示，二维码也由调用方据此生成。 */
export interface LarkLoginStart {
  ok: boolean
  verificationUrl?: string
  deviceCode?: string
  expiresIn?: number
  error?: string
}

export interface LarkActionResult {
  ok: boolean
  error?: string
}

export type LarkAdminAction =
  | { action: 'status' }
  | {
      action: 'add-profile'
      name: string
      appId: string
      secret: string
      brand?: string
    }
  | { action: 'login-start'; profile?: string; domain?: string }
  | { action: 'login-poll'; profile?: string; deviceCode: string }
  | { action: 'logout'; profile?: string }
  /** 删掉本机的 profile（连带它的 app secret 与登录 token，不可撤销） */
  | { action: 'remove-profile'; name: string }

export interface LarkAdminResults {
  status: LarkStatusView
  'add-profile': LarkActionResult
  'login-start': LarkLoginStart
  'login-poll': LarkActionResult
  logout: LarkActionResult
  'remove-profile': LarkActionResult
}

export type LarkAdminResult<A extends LarkAdminAction> = LarkAdminResults[A['action']]
