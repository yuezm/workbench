/**
 * 输入契约（M2）：`Input = Command | HostInput`。
 *
 * 内核唯一决策入口 `decide(view, input, now, env)` 的入参是 `Input`：命令来自
 * renderer / IPC（带 `commandId` 幂等键），宿主内部输入由调度器 / 定时器 / 对账发
 * （不经 IPC，也没有 `commandId`——幂等由租约与回执哈希保证，D9）。
 *
 * 事实名与输入名不是一回事：`run.heartbeat` 是输入，它产的事实叫
 * `run.lease_extended`（D1）；`run.cancel` 产 `run.cancel_requested`。
 *
 * `Receipt` 是执行器一轮执行的回报（SPEC-plugins-接口-source与executor.md「executor」），D15 要求它原样
 * 带回 `leaseId` 与 `turn`，内核据此拒绝迟到尝试。`Turn` 属于执行器端口契约，
 * 随 host 执行链（T9）落地，不在这里。
 */
import type { Command } from './commands'
import { COMMAND_NAMES } from './commands'
import type { EventIdentity } from './authority'
import type {
  GateCheck,
  GateVerdict,
  OptionAction,
  RunDeliverablesInput,
  RunErrorCode,
  RunEventRow,
  RunTerminalStatus,
  RunUsage,
} from './entities'
import type { FindingAddress, ReviewArtifact, ReviewFindingInput } from './review'

/** 宿主内部输入名全集：不经 IPC，只由宿主（scheduler / clock / reconcile / 通道 hub）发。 */
export const HOST_INPUT_NAMES = [
  'run.claim',
  'run.heartbeat',
  'run.receipt',
  'run.frames',
  'run.host_settled',
  'run.cancel',
  'clock.tick',
  'card.delivered',
  'card.delivery_failed',
  'event.received',
] as const

export type HostInputName = (typeof HOST_INPUT_NAMES)[number]

export const INPUT_NAMES = [...COMMAND_NAMES, ...HOST_INPUT_NAMES] as const

export type InputName = (typeof INPUT_NAMES)[number]

export interface Ask {
  title: string
  text?: string
  /** 可选项文案；回答时回传下标 */
  options: string[]
  /** 与 `options` 平行的选项去向；缺省表示全部选项无去向。 */
  optionActions?: (OptionAction | null)[]
  /** 稳定键；重复回执按它去重。 */
  key?: string
}

export interface RawEvent {
  source: string
  /** kebab-case，如 issues.opened */
  type: string
  /** 事项标识，用于合并 */
  subject: string
  /** 摘要（≤200 字） */
  summary?: string
  /** 全文，由宿主流资料文件 */
  detail?: string
  link?: string
  dedupeKey?: string
  /** 发起者身份（A1）：外部来源必填；回执派生事件由内核补 system */
  identity?: EventIdentity
}

/** 只声明拆成哪件事；派活目标、权限、目录与父任务均由内核推导，不接受指定。 */
export interface SpawnTask {
  /** 子任务标题（必填，≤200） */
  subject: string
  /** 描述 / 验收（≤2000；作资料，不拼指令） */
  summary?: string
  /** 落点阶段（可选；须属父任务工作流；缺省按阶段 `subtaskStageId` 或父任务当前阶段） */
  stageId?: string
  /** 批次号（1..999）；当前仅入账，不区分批次。 */
  batch?: number
  /** 幂等键（可选；同一父任务下相同 key 只建一次） */
  key?: string
}

/** 只用于诊断与补回执，不参与业务判定；判定仍只认 `verdict` / `checks`。 */
export interface ReceiptIssue {
  /** 被拒的键名（`RECEIPT_KEYS` 白名单内的名字） */
  key: string
  reason: string
}

export interface Receipt {
  status: RunTerminalStatus
  /** 原样回传 `Turn.leaseId`：内核据此拒绝迟到尝试 */
  leaseId: string
  /** 原样回传 `Turn.turn` */
  turn: number
  output?: string
  sessionId?: string
  usage?: RunUsage
  /** 给人看的失败文案；`errorCode` 是归类。 */
  error?: string
  ask?: Ask[]
  notices?: string[]
  /** 关掉的旧卡片 id */
  resolves?: string[]
  /** 约时间复查（ISO） */
  later?: string
  events?: RawEvent[]
  /** 内核直接建 `origin='spawn'` 子任务，不依赖规则。 */
  spawn?: SpawnTask[]
  /** 线程笔记；每条 ≤2000 字，run 挂在线程上时由内核记 `thread.note_appended`。 */
  notes?: string[]
  errorCode?: RunErrorCode
  exitCode?: number
  durationMs?: number
  /** 续接失败：执行器已按新会话重试过一次仍被拒 */
  resumeRejected?: boolean
  /** 仅闸门阶段有意义；缺省表示原地等待，既不白过也不消耗预算。 */
  verdict?: GateVerdict
  /** 闸门证据；内核用退出码交叉校验 `verdict`。 */
  checks?: GateCheck[]
  /** 插件逐键丢弃坏字段；随回执带原因，下一轮才能一轮纠正而不是误报缺失。 */
  receiptIssues?: ReceiptIssue[]
  /** `checks` 是判定证据，`deliverables` 是下游定位产物的坐标；缺项由内核补齐。 */
  deliverables?: RunDeliverablesInput
  /** 给定即产评审报告；`id` 由内核派生，修复阶段须逐条回应。 */
  findings?: ReviewFindingInput[]
  /** 仍有 `open` 条目且处于该报告打回的目标阶段时，任务不得推进。 */
  addresses?: FindingAddress[]
  /** 宿主落盘后回填；内核只抄引用、不读文件，缺省表示正文未落盘。 */
  artifact?: ReviewArtifact
}

/** 领取：宿主按运行时发起；`capacity` 是本次最多领取数（1–8，且不超过剩余并发窗口）。 */
export interface RunClaimInput {
  type: 'run.claim'
  runtimeId: string
  capacity: number
}

/** 租约须匹配，否则不产事实；上报 `sessionId` 让回收重排的领取能续接原会话。 */
export interface RunHeartbeatInput {
  type: 'run.heartbeat'
  runId: string
  leaseId: string
  sessionId?: string
}

/** 回执：run 属于该运行时、`leaseId` 与 `turn` 匹配当前轮，否则只记 `run.receipt_rejected` */
export interface RunReceiptInput {
  type: 'run.receipt'
  runId: string
  receipt: Receipt
}

/** 帧 `seq` 由宿主按 run 跨 turn 全局递增；单批超限由宿主分包，权威来源仍是 `run.frames`。 */
export interface RunFramesInput {
  type: 'run.frames'
  runId: string
  turn: number
  frames: RunEventRow[]
}

/** 执行器不可达、超时或取消无回执时由宿主兜底写终态；仅宿主可发。 */
export interface RunHostSettledInput {
  type: 'run.host_settled'
  runId: string
  leaseId?: string
  turn?: number
  status: RunTerminalStatus
  errorCode?: RunErrorCode
  error?: string
  output?: string
  sessionId?: string
  usage?: RunUsage
  exitCode?: number
  durationMs?: number
}

/** 取消请求：只对 queued/running/waiting 有效；终止进程由宿主按取消时序执行 */
export interface RunCancelInput {
  type: 'run.cancel'
  runId: string
}

/** 唯一定时器到点：内核据此产出租约过期 / 退避到期 / 超时等事实 */
export interface ClockTickInput {
  type: 'clock.tick'
  /** 宿主停机后恢复的补时：在跑 run 的 deadlineAt 顺延这么久（不续租，租约照常过期重领） */
  downtimeMs?: number
}

/** 版本已变化或该版本已送达时，迟到回调不产生事实。 */
export interface CardDeliveredInput {
  type: 'card.delivered'
  cardId: string
  /** 卡片版本（1 基）；只有「被投递的那一版」才算数 */
  version: number
  /** 通道注册键；投递记录按通道分别记账。 */
  channel: string
  /** 该通道侧的引用（消息 id 等）：只作平台参数，不拼命令 / 模板 */
  ref: string
}

/** 本轮所有通道投递失败（D9）：只把 `delivery` 置 failed，不改卡片状态，重启按 pending 补投。 */
export interface CardDeliveryFailedInput {
  type: 'card.delivery_failed'
  cardId: string
  version: number
  /** 触发本次失败的通道（审计用）；聚合判定仍是本轮全部通道失败。 */
  channel?: string
  error: string
}

export type HostInput =
  | RunClaimInput
  | RunHeartbeatInput
  | RunReceiptInput
  | RunFramesInput
  | RunHostSettledInput
  | RunCancelInput
  | ClockTickInput
  | CardDeliveredInput
  | CardDeliveryFailedInput
  | EventReceivedInput

/** 外部事件立即按规则集建任务；回执派生事件走 `events[]`，不经过此处。 */
export interface EventReceivedInput {
  type: 'event.received'
  event: RawEvent
  /** 跳数（缺省 1；宿主 / 测试可显式给） */
  hops?: number
  /** 派生出该事件的 run（外部来源为 null） */
  originRunId?: string | null
  /** 资料文件路径（不是指令） */
  detailRef?: string | null
}

export type Input = Command | HostInput
