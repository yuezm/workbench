import type {
  Agent,
  Card,
  Conversation,
  Message,
  Project,
  RunEventRow,
  RunRow,
  Runtime,
  Task,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { FactPayload, FactType } from '@workbench/protocol/facts'
import type { Input } from '@workbench/protocol/inputs'
import type { AutomationRule, RuleFireRow, RuleSetRow } from '@workbench/protocol/rules'
import type { Assessment, Authority, Mandate } from '@workbench/protocol/authority'
import type { EventSkipRow } from '@workbench/protocol/rules'
import type { PluginSettingsRow } from '@workbench/protocol/plugins'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { ReviewReport } from '@workbench/protocol/review'

export type Seq = number
export type Id = string
export type Iso = string

/** 参与投影指纹；投影形状或归一行为变更时递增，启动会触发重建。 */
export const KERNEL_VERSION = 'M60.0.0'

export type Actor =
  | { kind: 'owner'; via: 'ui' | 'channel' }
  | {
      kind: 'host'
      /** channel 是通道 hub 回写投递状态，不是调度器决策，不复用 scheduler 语义。 */
      via: 'timer' | 'scheduler' | 'reconcile' | 'timeout' | 'cancel' | 'channel'
    }
  | { kind: 'kernel' }

/** 只有这些表可由事实重建，宿主清空白名单与投影指纹必须与之一致。 */
export const PROJECTION_TABLES = [
  'tasks',
  'workflows',
  'workflow_stages',
  'agents',
  'runtimes',
  'projects',
  'runs',
  'run_events',
  'conversations',
  'messages',
  'cards',
  'rule_sets',
  'rule_fires',
  'threads',
  'plugin_settings',
  'task_comments',
  'review_reports',
  'events',
  'event_skips',
  'mandates',
  'assessments',
] as const

export type ProjectionTable = (typeof PROJECTION_TABLES)[number]

export type ProjectionRow =
  | Task
  | Workflow
  | WorkflowStage
  | Agent
  | Runtime
  | Project
  | RunRow
  | RunEventRow
  | Conversation
  | Message
  | Card
  | RuleSetRow
  | RuleFireRow
  | ThreadRow
  | PluginSettingsRow
  | TaskComment
  | ReviewReport
  | EventRow
  | EventSkipRow
  | Mandate
  | Assessment

export interface FactDraft<T extends FactType = FactType> {
  type: T
  actor: Actor
  at: Iso
  cause?: Seq
  hops?: number
  payload: FactPayload<T>
}

export interface Fact<T extends FactType = FactType> extends FactDraft<T> {
  seq: Seq
}

export interface Change {
  table: ProjectionTable
  key: Id
  row: ProjectionRow | null
}

export interface EventRow {
  id: Id
  source: string
  type: string
  subject: string
  summary: string
  /** 资料落盘引用，不是指令；宿主未落盘时为 null。 */
  detailRef: string | null
  link: string | null
  hops: number
  /** 派生该事件时所在的 run；外部事件为 null。 */
  originRunId: Id | null
  dedupeKey: string | null
  receivedAt: Iso
}

export interface RuleSkip {
  ruleId: Id
  eventId: Id
  /** 跳过时的规则集版本 */
  version: number
  skippedAt: Iso
}
export interface View {
  seq: Seq
  workflows: Map<Id, Workflow>
  stages: Map<Id, WorkflowStage>
  agents: Map<Id, Agent>
  runtimes: Map<Id, Runtime>
  projects: Map<Id, Project>
  tasks: Map<Id, Task>
  runs: Map<Id, RunRow>
  cards: Map<Id, Card>
  conversations: Map<Id, Conversation>
  messages: Map<Id, Message>
  threads: Map<Id, ThreadRow>
  /** 产物落盘根，由宿主注入；内核只拼路径不读文件，null 时索引只给 runId。 */
  artifactsRoot?: string | null
  taskComments: Map<Id, TaskComment>
  reviewReports: Map<Id, ReviewReport>
  /** 存在 queued/running/waiting run 的任务；「执行中」只认它，不由 UI 推导。 */
  activeTaskIds: Set<Id>
  rules: AutomationRule[]
  rulesVersion: number
  /** 本版规则集的替换时刻（cron 规则首次触发的基线）；无规则集为 null */
  ruleSetReplacedAt: Iso | null
  /** 缺省或 null 按兼容模式处理：无该配置块，事件命中即建任务。 */
  authority?: Authority | null
  /** 规则 id → 最近一次 cron 的触发计划时刻，用于去重与只补最近一次。 */
  ruleFiredAt: Map<Id, Iso>
  /** taskId → 当前授权；裁片可缺省，缺省按没有授权处理。 */
  mandates?: Map<Id, Mandate>
  events: Map<Id, EventRow>
  ruleSkips: RuleSkip[]
  pluginSettings: PluginSettingsRow['settings']
  pluginSettingsVersion: number
}

/**
 * 内核限制：容量 / 租约 / 退避 / 超时 / 帧批次。
 *
 * `maxStagesPerWorkflow` 与 `maxArrayLength` 是 M1 留下的边界保护（阶段数量、
 * 事实 payload 数组长度）；其余取 SPEC-kernel-契约与输入.md「类型契约」的原值，宿主可注入缩短
 * （测试用），但语义不变。
 */
export interface Limits {
  /** 工作流阶段数上限（与 `protocol/validate` 的 stages 上限一致） */
  maxStagesPerWorkflow: number
  /** 事实 payload 里数组字段的上限（重建/装载的边界保护） */
  maxArrayLength: number
  /** 跳数熔断：`hops > maxHops` 只记 `event.dropped` */
  maxHops: number
  leaseMs: number
  /** 心跳间隔（小于 leaseMs，留出续租失败的重试窗口） */
  heartbeatMs: number
  /** 累计失败次数上限：达到后落 `run.failed{executor_lost}` */
  maxAttempts: number
  /** 退避基数：`backoffBaseMs × 2^(attempts-1)` */
  backoffBaseMs: number
  /** 退避封顶（1 h） */
  backoffCapMs: number
  /** 单次运行超时缺省 60 min，到期产 run.failed{timeout}，阶段可覆盖。 */
  runTimeoutMs: number
  /** 取消宽限：cancel 帧后等待回执的时长 */
  cancelGraceMs: number
  /** SIGTERM 之后到 SIGKILL 的时长 */
  killAfterMs: number
  /** 单条 `run.frames` 事实的帧数上限，超出分包（不丢弃） */
  maxFramesPerBatch: number
  /** 单条回执 spawn[] 上限；缺省取 32。 */
  maxSpawnItems?: number
  /** 派生子任务深度上限；缺省取 8。 */
  maxSpawnDepth?: number
}

export type IdKind =
  | 'workflow'
  | 'stage'
  | 'agent'
  | 'runtime'
  | 'project'
  | 'task'
  | 'run'
  | 'message'
  | 'conversation'
  | 'card'
  | 'event'
  | 'rule-fire'
  | 'thread'
  | 'thread-note'
  | 'task-comment'
  | 'mandate'

export interface Environment {
  timezone: string
  limits: Limits
  nextId: (kind: IdKind) => Id
}

export type Reason = 'invalid_input' | 'not_found' | 'conflict' | 'forbidden' | 'unsupported'

/** 唯一决策结果；非法输入走 `reject`，不抛异常。 */
export interface Decision {
  facts: FactDraft[]
  reject?: { code: Reason; message: string }
}

/** 用方法签名保留输入收窄检查；宿主只依赖此门面，不直连具体实现。 */
export interface KernelPort {
  decide(view: View, input: Input, now: Iso, env: Environment): Decision
  project(fact: Fact): Change[]
  viewSpec(input: Input): ProjectionTable[]
  /** 可选；未注入时下一跳返回 null，宿主不排期。 */
  nextWakeAt?(view: View, now: Iso, env: Environment): Iso | null
}
