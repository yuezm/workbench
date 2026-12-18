/** 事实携带完整行供投影整行 upsert 与重建；runtime 凭据类字段不得进事实。 */
import type {
  Agent,
  Card,
  CardAnswerVia,
  CardResolveReason,
  ChatRole,
  Conversation,
  Message,
  OnChildrenSettled,
  Project,
  RunEventRow,
  RunRow,
  Runtime,
  Task,
  TierSignal,
  Workflow,
  WorkflowStage,
  WorkflowTier,
} from './entities'
import type { TaskComment } from './task-comment'
import type { RuleFireRow, RuleSetRow, EventSkipRow } from './rules'
import type { PluginSettingsRow } from './plugins'
import type { ReviewReport } from './review'
import type { ThreadCloseReason, ThreadNote, ThreadRow } from './thread'
import type {
  AdmissionBasis,
  AdmissionReason,
  AcceptMode,
  Assessment,
  EventIdentity,
  Mandate,
  Strength,
} from './authority'

export const FACT_TYPES = [
  'workflow.created',
  'workflow.updated',
  'workflow.removed',
  'stage.created',
  'stage.updated',
  'stage.deleted',
  'agent.created',
  'agent.updated',
  'agent.removed',
  'runtime.created',
  'runtime.updated',
  'runtime.removed',
  'runtime.probed',
  'project.created',
  'project.updated',
  'project.removed',
  'task.created',
  'task.updated',
  'task.moved',
  'task.finished',
  'task.archived',
  'task.tier_changed',
  /** 旧版「完成=归档」事实；只为重建老库保留读取，新代码不再产出。 */
  'task.completed',
  'task.removed',
  'task.comment_added',
  'task.children_settled',
  'run.queued',
  'run.claimed',
  'run.lease_extended',
  'run.waiting',
  'run.frames',
  'run.abandoned',
  'run.succeeded',
  'run.failed',
  'run.cancelled',
  'run.usage',
  'run.cancel_requested',
  'run.receipt_rejected',
  'run.removed',
  'card.opened',
  'card.updated',
  'card.delivered',
  'card.delivery_failed',
  'card.answered',
  'card.resolved',
  'event.received',
  'event.dropped',
  'event.admitted',
  'event.denied',
  'event.merged',
  'event.skipped',
  'mandate.granted',
  'mandate.revoked',
  'mandate.revalidated',
  'assess.decided',
  'thread.opened',
  'thread.event_attached',
  'thread.task_attached',
  'thread.note_appended',
  'thread.closed',
  'thread.reopened',
  'thread.bound',
  'thread.removed',
  'rules.replaced',
  'rule.fired',
  'rule.replayed',
  'plugins.replaced',
  'review.reported',
  'review.addressed',
  'stage.errored',
  'conversation.created',
  'conversation.updated',
  'conversation.removed',
  'message.appended',
  'snapshot.imported',
] as const

export type FactType = (typeof FACT_TYPES)[number]

export interface WorkflowCreatedPayload {
  workflow: Workflow
}

export interface WorkflowUpdatedPayload {
  workflow: Workflow
}

export interface WorkflowRemovedPayload {
  workflow: Workflow
}

export interface StageCreatedPayload {
  stage: WorkflowStage
}

export interface StageUpdatedPayload {
  stage: WorkflowStage
}

/** 删除前末态行；历史 run 的 stageId 据此仍可解释。 */
export interface StageDeletedPayload {
  stage: WorkflowStage
}

export interface AgentCreatedPayload {
  agent: Agent
}

export interface AgentUpdatedPayload {
  agent: Agent
}

export interface AgentRemovedPayload {
  agent: Agent
}

export interface RuntimeCreatedPayload {
  runtime: Runtime
}

export interface RuntimeUpdatedPayload {
  runtime: Runtime
}

export interface RuntimeRemovedPayload {
  runtime: Runtime
}

export interface RuntimeProbedPayload {
  runtime: Runtime
}

export interface ProjectCreatedPayload {
  project: Project
}

export interface ProjectUpdatedPayload {
  project: Project
}

/** 删除前末态行；历史任务的 `projectId` 据此仍可解释。 */
export interface ProjectRemovedPayload {
  project: Project
}

export interface TaskCreatedPayload {
  task: Task
}

/** 整行更新但不改阶段或完成态；也可把遗留任务移出已删项目，避免悬空 `projectId`。 */
export interface TaskUpdatedPayload {
  task: Task
}

export interface TaskMovedPayload {
  task: Task
  /** 移动前阶段；null = 无阶段 */
  from: string | null
  /** 移动后阶段；null = 无阶段 */
  to: string | null
}

/** 进入「已完成 / 已取消」阶段时与 `task.moved` 同批产出；`outcome` 区分完成与取消。 */
export interface TaskFinishedPayload {
  task: Task
  outcome: 'done' | 'cancelled'
}

/** 归档 / 取消归档只改任务行，不产生其他业务后果。 */
export interface TaskArchivedPayload {
  task: Task
}

/** 档位只升不降；`signal` 记同时命中里最重的一条。 */
export interface TaskTierChangedPayload {
  task: Task
  from: WorkflowTier
  to: WorkflowTier
  signal: TierSignal
  /** 一句话说明（命中的路径 / 阈值），只作资料，不参与判定 */
  reason: string
}

export interface TaskCompletedPayload {
  task: Task
}

export interface TaskRemovedPayload {
  task: Task
}

/** 只追加评论行、不改任务行；正文只作资料，不得放进指令段。 */
export interface TaskCommentAddedPayload {
  comment: TaskComment
}

/** 审计事实，投影不写表；效果由同批 `run.queued` / `card.opened` / `task.finished` 表达。 */
export interface TaskChildrenSettledPayload {
  parentTaskId: string
  childIds: string[]
  batchNo: number | null
  action: OnChildrenSettled
}

/** `run.prompt` 随完整行入账供重建；`promptRef` 只是资料引用，`queueSeq` 由投影按事实 `seq` 回填。 */
export interface RunQueuedPayload {
  run: RunRow
}

/** 领取：`leaseId = '<runId>:<attempt>'`、`leaseUntil = now + leaseMs`、`deadlineAt = now + runTimeoutMs`。 */
export interface RunClaimedPayload {
  run: RunRow
}

/** 只在 `leaseId` 匹配当前租约时产生。 */
export interface RunLeaseExtendedPayload {
  run: RunRow
}

/** 回执带 `ask[]` 时挂起，同时释放租约与并发位。 */
export interface RunWaitingPayload {
  run: RunRow
  cardIds: string[]
}

/** 帧 `seq` 按 run 跨 turn 全局递增；单批超限分包而非丢弃。 */
export interface RunFramesPayload {
  runId: string
  turn: number
  frames: RunEventRow[]
}

/** 租约过期回 `queued` 并退避；`attempts` 达到 `maxAttempts` 由 `run.failed` 兜底。 */
export interface RunAbandonedPayload {
  run: RunRow
}

export interface RunSettledPayload {
  run: RunRow
}

/** 运行中增量用量；终态事实携带最终值覆盖。 */
export interface RunUsagePayload {
  run: RunRow
}

/** 取消请求：内核只记账，终止进程由宿主按取消时序执行 */
export interface RunCancelRequestedPayload {
  run: RunRow
  by: 'owner' | 'host'
}

/** 迟到、重复或不匹配回执的审计事实：只记账，不覆盖终态。 */
export interface RunReceiptRejectedPayload {
  runId: string
  leaseId: string | null
  turn: number | null
  reason: string
}

/** 任务删除时显式删除其 run 与 `run_events` 事实。 */
export interface RunRemovedPayload {
  runId: string
}

export interface CardOpenedPayload {
  card: Card
}

/** 同 run 同 `key` 的 open 卡再次出现时版本加一、投递重置为 `pending`；`changes` 记变更字段。 */
export interface CardUpdatedPayload {
  card: Card
  changes?: string[]
}

/** 按通道分别记账；`ref` 为通道消息引用，同 `(channel, cardId, version)` 重复回报不产事实。 */
export interface CardDeliveredPayload {
  card: Card
  channel: string
  ref: string
}

/** 本轮全部通道失败；卡片状态不变，重启按 `pending` 补投。 */
export interface CardDeliveryFailedPayload {
  card: Card
  /** 触发本次失败的通道（审计用）；聚合判定仍是本轮全部失败。 */
  channel?: string
  error: string
}

/** `note` 只留在事实日志并带入续接轮提示词，不进卡片行以避免为可选附言加列。 */
export interface CardAnsweredPayload {
  card: Card
  by: CardAnswerVia
  /** 通道回传的操作人标识；UI 回答不带。 */
  byRef?: string
  note?: string
}

export interface CardResolvedPayload {
  card: Card
  reason: CardResolveReason
}

/** 回执派生事件的 `hops` 为父 run 加 1；正文落资料文件，路径放 `detailRef`。 */
export interface EventReceivedPayload {
  eventId: string
  source: string
  type: string
  subject: string
  summary: string
  /** 资料文件路径（不是指令）；宿主未落盘时为 null */
  detailRef: string | null
  link: string | null
  hops: number
  /** 派生出该事件的 run；外部来源为 null。 */
  originRunId: string | null
  dedupeKey: string | null
  /** 内核为手工、app、回执派生事件补 system；历史缺失按 system 归一，不伪造真实发起者。 */
  identity?: EventIdentity
}

/** 与 `task.created` 分记：后者说明建了什么，这里说明凭什么建；同事件可命中多规则。 */
export interface EventAdmittedPayload {
  eventId: string
  ruleId: string
  strength: Strength
  basis: AdmissionBasis
  mode: AcceptMode
  /** 判定时的规则集版本。 */
  policyVersion: number
}

/** 与停用规则跳过区分：这里拒的是准入；`ruleId=null` 表示尚未匹配规则。 */
export interface EventDeniedPayload {
  eventId: string
  ruleId: string | null
  reason: AdmissionReason
  policyVersion: number
}

/** 跳数超过上限时只写这条，不派活、不建卡。 */
export interface EventDroppedPayload {
  eventId: string
  hops: number
  reason: string
}

export interface ThreadOpenedPayload {
  thread: ThreadRow
}

export interface ThreadEventAttachedPayload {
  thread: ThreadRow
  eventId: string
  summary?: string
}

export interface ThreadTaskAttachedPayload {
  thread: ThreadRow
  taskId: string
  ruleId?: string | null
}

export interface ThreadNoteAppendedPayload {
  thread: ThreadRow
  note: ThreadNote
}

export interface ThreadClosedPayload {
  thread: ThreadRow
  reason: ThreadCloseReason
}

/** 关闭后新事件到达时自动重开；`eventId=null` 表示非事件路径的重开。 */
export interface ThreadReopenedPayload {
  thread: ThreadRow
  eventId: string | null
}

/** 把隐式线程绑定到外部入口 `(source, externalRef)`。 */
export interface ThreadBoundPayload {
  thread: ThreadRow
  source: string
  externalRef: string
}

/** 删除线程行；线程内执行记录由同批 `run.removed` 逐条删除。 */
export interface ThreadRemovedPayload {
  thread: ThreadRow
}

export interface EventMergedPayload {
  run: RunRow
  eventId: string
}

/** 跳过是每条规则各自的结论，单独记账才能保留同一事件的一对多关系。 */
export interface EventSkippedPayload {
  eventId: string
  ruleId: string
  /** 跳过时的规则集版本；补跑时据此判断规则是否换过。 */
  version: number
  reason: 'rule-disabled'
}

export interface RulesReplacedPayload {
  ruleSet: RuleSetRow
}

export interface RuleFiredPayload {
  fire: RuleFireRow
}

/** 携带已标记补跑的整行；`taskId=null` 表示目标已失效。 */
export interface RuleReplayedPayload {
  ruleId: string
  eventId: string
  taskId: string | null
  skipped: EventSkipRow
}

/** 整批替换插件设置；secret 值不得进入此事实。 */
export interface PluginsReplacedPayload {
  pluginSettings: PluginSettingsRow
}

/** 报告整行入账；改版生成新 `rev` 与 id，旧版本保留。 */
export interface ReviewReportedPayload {
  report: ReviewReport
}

/** 处置后仍携带完整报告行，整行 upsert，不做局部合并。 */
export interface ReviewAddressedPayload {
  report: ReviewReport
  /** 本轮实际处置的 finding id（审计用）。 */
  addressed: string[]
}

/** 阶段无法推进但 run 正常结束，不标 `run.failed`，避免扭曲成功率与失败原因。 */
export interface StageErroredPayload {
  task: Task
  /** 任务已不在这个阶段上，不能从 `task.currentStageId` 反推。 */
  stage: string
  /** 阶段名快照，知会与时间线直接使用，无需回查投影。 */
  stageName: string
  /** `receipt_invalid` 是缺少可机检结论而非业务失败，不进 `fail` 分支，只交人接手。 */
  reason: 'review_unaddressed' | 'budget_exhausted' | 'stalled' | 'receipt_invalid'
  reportId: string | null
  /** 仍未处置的阻断项 id；最多 10 条，超出由 `blockedChars` 另行计数。 */
  findings: string[]
}

export interface ConversationCreatedPayload {
  conversation: Conversation
}

export interface ConversationUpdatedPayload {
  conversation: Conversation
}

/** 删除对话时一并删除其消息。 */
export interface ConversationRemovedPayload {
  conversation: Conversation
}

/** `createdAt` 取事实的 `at`；`runId` 只标所属轮次，不进投影行。 */
export interface MessageAppendedPayload {
  conversationId: string
  messageId: string
  role: ChatRole
  content: string
  runId?: string
  error?: string | null
}

/** v2 存量按表分批导入；`timeline` 标注「迁移导入」。 */
export type SnapshotImportedPayload =
  | { table: 'tasks'; rows: Task[]; importedFrom: 'v2' }
  | { table: 'workflows'; rows: Workflow[]; importedFrom: 'v2' }
  | { table: 'workflow_stages'; rows: WorkflowStage[]; importedFrom: 'v2' }
  | { table: 'agents'; rows: Agent[]; importedFrom: 'v2' }
  | { table: 'runtimes'; rows: Runtime[]; importedFrom: 'v2' }
  | { table: 'runs'; rows: RunRow[]; importedFrom: 'v2' }
  | { table: 'run_events'; rows: RunEventRow[]; importedFrom: 'v2' }
  | { table: 'conversations'; rows: Conversation[]; importedFrom: 'v2' }
  | { table: 'messages'; rows: Message[]; importedFrom: 'v2' }

export interface FactPayloads {
  'workflow.created': WorkflowCreatedPayload
  'workflow.updated': WorkflowUpdatedPayload
  'workflow.removed': WorkflowRemovedPayload
  'stage.created': StageCreatedPayload
  'stage.updated': StageUpdatedPayload
  'stage.deleted': StageDeletedPayload
  'agent.created': AgentCreatedPayload
  'agent.updated': AgentUpdatedPayload
  'agent.removed': AgentRemovedPayload
  'runtime.created': RuntimeCreatedPayload
  'runtime.updated': RuntimeUpdatedPayload
  'runtime.removed': RuntimeRemovedPayload
  'runtime.probed': RuntimeProbedPayload
  'project.created': ProjectCreatedPayload
  'project.updated': ProjectUpdatedPayload
  'project.removed': ProjectRemovedPayload
  'task.created': TaskCreatedPayload
  'task.updated': TaskUpdatedPayload
  'task.moved': TaskMovedPayload
  'task.finished': TaskFinishedPayload
  'task.archived': TaskArchivedPayload
  'task.tier_changed': TaskTierChangedPayload
  'task.completed': TaskCompletedPayload
  'task.removed': TaskRemovedPayload
  'task.comment_added': TaskCommentAddedPayload
  'task.children_settled': TaskChildrenSettledPayload
  'run.queued': RunQueuedPayload
  'run.claimed': RunClaimedPayload
  'run.lease_extended': RunLeaseExtendedPayload
  'run.waiting': RunWaitingPayload
  'run.frames': RunFramesPayload
  'run.abandoned': RunAbandonedPayload
  'run.succeeded': RunSettledPayload
  'run.failed': RunSettledPayload
  'run.cancelled': RunSettledPayload
  'run.usage': RunUsagePayload
  'run.cancel_requested': RunCancelRequestedPayload
  'run.receipt_rejected': RunReceiptRejectedPayload
  'run.removed': RunRemovedPayload
  'card.opened': CardOpenedPayload
  'card.updated': CardUpdatedPayload
  'card.delivered': CardDeliveredPayload
  'card.delivery_failed': CardDeliveryFailedPayload
  'card.answered': CardAnsweredPayload
  'card.resolved': CardResolvedPayload
  'event.received': EventReceivedPayload
  'event.dropped': EventDroppedPayload
  'event.admitted': EventAdmittedPayload
  'event.denied': EventDeniedPayload
  'mandate.granted': MandateGrantedPayload
  'mandate.revoked': MandateRevokedPayload
  'mandate.revalidated': MandateRevalidatedPayload
  'assess.decided': AssessDecidedPayload
  'event.merged': EventMergedPayload
  'event.skipped': EventSkippedPayload
  'thread.opened': ThreadOpenedPayload
  'thread.event_attached': ThreadEventAttachedPayload
  'thread.task_attached': ThreadTaskAttachedPayload
  'thread.note_appended': ThreadNoteAppendedPayload
  'thread.closed': ThreadClosedPayload
  'thread.reopened': ThreadReopenedPayload
  'thread.bound': ThreadBoundPayload
  'thread.removed': ThreadRemovedPayload
  'rules.replaced': RulesReplacedPayload
  'rule.fired': RuleFiredPayload
  'rule.replayed': RuleReplayedPayload
  'plugins.replaced': PluginsReplacedPayload
  'review.reported': ReviewReportedPayload
  'review.addressed': ReviewAddressedPayload
  'stage.errored': StageErroredPayload
  'conversation.created': ConversationCreatedPayload
  'conversation.updated': ConversationUpdatedPayload
  'conversation.removed': ConversationRemovedPayload
  'message.appended': MessageAppendedPayload
  'snapshot.imported': SnapshotImportedPayload
}

export type FactPayload<T extends FactType> = FactPayloads[T]

export interface MandateGrantedPayload {
  mandate: Mandate
}

export interface MandateRevokedPayload {
  mandate: Mandate
}

/** 只作审计，不改授权行；`ok=false` 时另产 `mandate.revoked`，`reason` 不参与判断。 */
export interface MandateRevalidatedPayload {
  mandateId: string
  taskId: string
  ok: boolean
  reason: string | null
  policyVersion: number
}

/** 整行携带研判结论；`wouldAccept` 用于复盘 `observe` 期本来会接的结果。 */
export interface AssessDecidedPayload {
  assessment: Assessment
}
