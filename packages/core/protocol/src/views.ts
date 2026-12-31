import type { Authority, Mandate } from './authority'
import type {
  Agent,
  Card,
  Conversation,
  DetectedRuntime,
  Message,
  Project,
  Run,
  RunEvent,
  RunRow,
  Runtime,
  RuntimeExecutorChoice,
  RuntimeModelOption,
  RuntimeStatus,
  Task,
  WorkflowTier,
  WorkflowWithStages,
} from './entities'
import type { RuleNextFire, RulePreview, RuleRuns, RuleSetView } from './rules'
import type { PluginSettingsView, PluginView } from './plugins'
import type { ThreadRow } from './thread'
import type { ReviewReport } from './review'
import type { TaskComment } from './task-comment'
import type { SystemDependency } from './system-deps'

/** 新增视图必须先登记在这里；命令与宿主不得传任意字符串。 */
export const VIEW_IDS = [
  'workflows.all',
  'agents.all',
  'runtimes.all',
  'projects.all',
  'tasks.byProject',
  'tasks.unassigned',
  'tasks.byWorkflow',
  'tasks.byParent',
  'task.byId',
  'runs.active-by-task',
  'conversations.all',
  'conversations.byProject',
  'conversations.unassigned',
  'messages.byConversation',
  'runs.active-by-conversation',
  'runs.byTask',
  'run.byId',
  'run.events',
  'run.last-event-seq',
  'runtimes.workloads',
  'runs.stale-chat',
  'cards.open',
  'cards.byRun',
  'cards.byTask',
  'runs.waiting',
  'tasks.executing',
  'projects.executing',
  'runtimes.statuses',
  'kernel.seq',
  'runtimes.executors',
  'runtimes.detected',
  'runtimes.models',
  'rules.all',
  'plugins.settings',
  'plugins.all',
  'thread.byId',
  'threads.open',
  'conversations.byThread',
  'comments.byTask',
  'reviews.byTask',
  'run.approvals',
  'runtimes.default-workdir',
  'workflow.stage-metrics',
  'usage.daily',
  'usage.byAgent',
  'rules.preview',
  'rules.next',
  'rules.runs',
  'authority.current',
  'mandates.byTask',
  'system.dependencies',
  'git.branches',
] as const

/** 宿主视图由装配根注入只读函数，不读投影、不写库、不发失效，与 DB 视图共用 `query`。 */
export const HOST_VIEW_IDS = [
  'runtimes.executors',
  'runtimes.detected',
  'runtimes.models',
  'plugins.all',
  'run.approvals',
  'runtimes.default-workdir',
  'system.dependencies',
  'git.branches',
] as const

export type HostViewId = (typeof HOST_VIEW_IDS)[number]

export type ViewId = (typeof VIEW_IDS)[number]

/** `mode='compat'` 表示规则集无准入块；其余字段为兼容缺省值，`policyVersion` 与规则集同源。 */
export interface AuthorityView {
  mode: Authority['mode'] | 'compat'
  sources: Authority['sources']
  assessorAgentId: Authority['assessorAgentId']
  assessBatch: Authority['assessBatch']
  assessWindowMs: Authority['assessWindowMs']
  policyVersion: number
}

/** `waiting` 已释放并发位但仍算执行中；聊天 run 不挂任务。 */
export interface ActiveRun {
  id: string
  taskId: string | null
  stageId: string | null
  status: 'queued' | 'running' | 'waiting'
  /** 聊天活跃 run 附带来源（定时 / 手动规则核对用）；任务阶段 run 不填。 */
  purpose?: 'chat'
  ruleId?: string | null
}

export interface RuntimeWorkload {
  runtimeId: string
  running: number
  queued: number
}

export interface StaleChatRun {
  id: string
  leaseId: string | null
  turn: number
}

/** 有 open 卡的 waiting 不能取消；无卡的由对账补 `run.host_settled{cancelled}`。 */
export interface WaitingRun {
  runId: string
  leaseId: string | null
  turn: number
  hasOpenCard: boolean
}

/** 项目有活跃 stage run 或未归档任务停在「已阻塞」即算执行中；默认目录用 `unassigned`。 */
export interface ExecutingProjects {
  /** 去重、按 id 升序。 */
  projectIds: string[]
  /** 默认目录下是否有执行中任务 */
  unassigned: boolean
}

/** 只读解析会话日志里的提权记录、不入库；桥接层自动放行，展示出来才能复核。 */
export interface RunApproval {
  /** 授权请求 id（`approval/asked` 的 `data.id`） */
  id: string
  /** 请求时刻（ISO；取自会话日志 `time`） */
  at: string
  tool: string
  /** 工具调用 id（与事件流对齐用；日志缺省时 null） */
  callId: string | null
  reason: string
  /** 结果：`allowed-once` / `rejected` / `cancelled` / `unavailable`；尚未落定时 null */
  outcome: string | null
}

export interface ViewArgs {
  'workflow.stage-metrics': { workflowId: string }
  'tasks.byProject': { projectId: string }
  'tasks.byWorkflow': { workflowId: string }
  'tasks.byParent': { taskId: string }
  'task.byId': { taskId: string }
  'runs.active-by-task': { taskId: string }
  'conversations.byProject': { projectId: string }
  'messages.byConversation': { conversationId: string }
  'runs.active-by-conversation': { conversationId: string }
  'runs.byTask': { taskId: string }
  'run.byId': { runId: string }
  'run.events': { runId: string }
  'run.last-event-seq': { runId: string }
  'cards.byRun': { runId: string }
  'cards.byTask': { taskId: string }
  'runtimes.models': { runtimeId: string }
  'thread.byId': { threadId: string }
  'conversations.byThread': { threadId: string }
  'comments.byTask': { taskId: string }
  'reviews.byTask': { taskId: string }
  'run.approvals': { runId: string }
  'usage.daily': UsageArgs
  'usage.byAgent': UsageArgs
  'rules.preview': RulePreviewArgs
  'rules.next': RuleNextArgs
  'mandates.byTask': { taskId: string }
  'git.branches': { path?: string }
}

/** 预演参数：一条事件样本（只用于匹配，不入账）。 */
export interface RulePreviewArgs {
  source: string
  type: string
  subject: string
  summary?: string
}

/** 下次触发参数：`now` 由调用方给，`timezone` 缺省取宿主时区（视图不读系统时钟本身）。 */
export interface RuleNextArgs {
  now?: string
  timezone?: string
}

/** 用量视图参数：`days` = 统计窗口（1–90，缺省 7）；`now` 由调用方给（视图不读系统时钟）。 */
export interface UsageArgs {
  days?: number
  now?: string
}

/** 线程内任务按创建序；`sessions` 由 `runs` 现算，取各智能体最近终态会话。 */
export interface ThreadDetail {
  thread: ThreadRow
  tasks: Task[]
  sessions: Record<string, string>
}

/** 指标由投影现算；评论按任务当前阶段归属，不做归因推断。 */
export interface StageMetric {
  stageId: string
  stageName: string
  runs: number
  /** 阶段评审报告的 `verdict` 计数；非闸门阶段恒 0。 */
  verdicts: { pass: number; fail: number }
  /** 任务标签里带 `gate:degraded` 且停在该阶段的条数 */
  degraded: number
  /** 该阶段 run 上发出的 ask 卡数量 */
  asks: number
  humanComments: number
  /** 固定 `quick / standard / full` 三档，缺项补 0；只分 `runs` / `verdicts` / `asks`，避免归属过碎。 */
  byTier: StageTierMetric[]
}

export interface StageTierMetric {
  tier: WorkflowTier
  runs: number
  verdicts: { pass: number; fail: number }
  asks: number
}

/** 按阶段 `position` 排序。 */
export interface WorkflowStageMetrics {
  workflowId: string
  stages: StageMetric[]
}

/** 仅登记单个必填 id；多字段视图由 `validate.ts` 的 `MULTI_PARAM_VIEWS` 校验，不得混入这里。 */
export const VIEW_PARAM_FIELDS: Partial<Record<ViewId, string>> = {
  'workflow.stage-metrics': 'workflowId',
  'tasks.byProject': 'projectId',
  'tasks.byWorkflow': 'workflowId',
  'tasks.byParent': 'taskId',
  'task.byId': 'taskId',
  'mandates.byTask': 'taskId',
  'runs.active-by-task': 'taskId',
  'conversations.byProject': 'projectId',
  'messages.byConversation': 'conversationId',
  'runs.active-by-conversation': 'conversationId',
  'runs.byTask': 'taskId',
  'run.byId': 'runId',
  'run.events': 'runId',
  'run.last-event-seq': 'runId',
  'cards.byRun': 'runId',
  'cards.byTask': 'taskId',
  'runtimes.models': 'runtimeId',
  'thread.byId': 'threadId',
  'conversations.byThread': 'threadId',
  'comments.byTask': 'taskId',
  'reviews.byTask': 'taskId',
  'run.approvals': 'runId',
}

/** 缺 token 计数的轮次单独计数；把缺失当 0 会让用量合计显得完整。 */
export interface UsageTotals {
  /** 已结束的轮数 */
  rounds: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  /** 缺 token 计数的轮数 */
  missingTokens: number
}

/** 按 `endedAt` 的 UTC 日期（`YYYY-MM-DD`）聚合。 */
export interface UsageDailyRow extends UsageTotals {
  date: string
}

/** 按智能体聚合；`agentId=null` 表示没有智能体的轮次。 */
export interface UsageAgentRow extends UsageTotals {
  agentId: string | null
}
export interface ViewResults {
  'workflows.all': WorkflowWithStages[]
  'agents.all': Agent[]
  'runtimes.all': Runtime[]
  /** 全部项目，按创建时间升序。 */
  'projects.all': Project[]
  /** 某项目下的任务，按创建时间升序。 */
  'tasks.byProject': Task[]
  'tasks.unassigned': Task[]
  'tasks.byWorkflow': Task[]
  'tasks.byParent': Task[]
  'task.byId': Task | null
  'runs.active-by-task': ActiveRun[]
  'conversations.all': Conversation[]
  'conversations.byProject': Conversation[]
  'conversations.unassigned': Conversation[]
  'messages.byConversation': Message[]
  'runs.active-by-conversation': ActiveRun[]
  'runs.byTask': Run[]
  'run.byId': RunRow | null
  'run.events': RunEvent[]
  'run.last-event-seq': number
  'runtimes.workloads': RuntimeWorkload[]
  'runs.stale-chat': StaleChatRun[]
  /** 全部 open 卡，按 `createdAt` 升序。 */
  'cards.open': Card[]
  /** 某个 run 的全部卡片（含已答、已关闭），按 `createdAt` 升序。 */
  'cards.byRun': Card[]
  /** 某个任务（含其各 run）的全部卡片，按 createdAt 升序。 */
  'cards.byTask': Card[]
  'runs.waiting': WaitingRun[]
  /** 存在 queued/running/waiting run 的 taskId 去重集合。 */
  'tasks.executing': string[]
  'projects.executing': ExecutingProjects
  'runtimes.statuses': RuntimeStatus[]
  /** 事实日志最大 seq；无事实时为 0。 */
  'kernel.seq': number
  'runtimes.executors': RuntimeExecutorChoice[]
  'runtimes.detected': DetectedRuntime[]
  'runtimes.models': RuntimeModelOption[]
  /** 当前规则集；无规则时为 `{ version: 0, rules: [] }`。 */
  'rules.all': RuleSetView
  /** 插件设置快照；无快照时 version 为 0、replacedAt 为 null。 */
  'plugins.settings': PluginSettingsView
  /** 磁盘插件、设置与运行状态；secret 只回键名。 */
  'plugins.all': PluginView[]
  'thread.byId': ThreadDetail | null
  /** 全部 `open` 线程，按 `lastActivityAt` 倒序；已收口的不出现。 */
  'threads.open': ThreadRow[]
  /** 某个话题下的会话，按 `updatedAt` 倒序。 */
  'conversations.byThread': Conversation[]
  /** 任务反馈，按追加顺序（`createdAt` 升序）。 */
  'comments.byTask': TaskComment[]
  /** 任务评审报告，按 `rev` 升序；没有评审时为空数组。 */
  'reviews.byTask': ReviewReport[]
  /** 提权记录按请求时刻升序，最多 50 条；无记录或日志缺席时为空数组。 */
  'run.approvals': RunApproval[]
  /** `WORKBENCH_WORKDIR` 优先于 `~/.workbench`；默认目录任务使用，启动时确保存在。 */
  'runtimes.default-workdir': string
  'workflow.stage-metrics': WorkflowStageMetrics
  'usage.daily': UsageDailyRow[]
  'usage.byAgent': UsageAgentRow[]
  'rules.preview': RulePreview
  'rules.next': RuleNextFire[]
  'rules.runs': RuleRuns[]
  'authority.current': AuthorityView
  /** 任务未授予授权时为 null。 */
  'mandates.byTask': Mandate | null
  /** 宿主现场探测 Node / Git / GitHub CLI 的安装与登录状态；不落库、不含 token。 */
  'system.dependencies': SystemDependency[]
  /** 指定目录所在 git 仓库的本地分支（排序去重）；非 git 仓库或 git 不可用时为空数组。 */
  'git.branches': string[]
}

export type ViewParams<T extends ViewId> = T extends keyof ViewArgs ? ViewArgs[T] : undefined

export type ViewResult<T extends ViewId> = ViewResults[T]

export type { RuleRunSummary, RuleRuns } from './rules'
