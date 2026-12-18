/** 报告正文只作资料；修复阶段按阶段图定位打回自己的评审，不取最后一条 run。 */
import type { GateCheck, GateVerdict } from './entities'

/** `blocker` / `high` 阻断推进；`medium` / `low` 只留痕，不要求处置。 */
export const REVIEW_SEVERITIES = ['blocker', 'high', 'medium', 'low'] as const

export type ReviewSeverity = (typeof REVIEW_SEVERITIES)[number]

/** 判定收在内核一处，UI 与提示词共用，避免各层各自比较严重度。 */
export const BLOCKING_SEVERITIES = ['blocker', 'high'] as const

export type BlockingSeverity = (typeof BLOCKING_SEVERITIES)[number]

export function isBlockingSeverity(severity: ReviewSeverity): severity is BlockingSeverity {
  return severity === 'blocker' || severity === 'high'
}

/** `fixed` 必须带指向退出码 0 的 `checkRef`；`rejected` / `deferred` 必须写理由。 */
export const FINDING_DISPOSITIONS = ['fixed', 'rejected', 'deferred'] as const

export type FindingDisposition = (typeof FINDING_DISPOSITIONS)[number]

/** 只有 `open` 且严重度属于 `BLOCKING_SEVERITIES` 才阻断推进。 */
export const FINDING_STATUSES = ['open', 'addressed', 'rejected', 'deferred'] as const

export type FindingStatus = (typeof FINDING_STATUSES)[number]

/** 回执声明的待改项；`id` 由内核派生，不接受自报。 */
export interface ReviewFindingInput {
  /** 本轮内稳定的小标（如 `R1` / `R2`），内核拼成 `id = <reportId>#<key>` */
  key: string
  severity: ReviewSeverity
  /** 位置：`path:line` 或空 */
  location?: string
  /** 一句话断言（问题是什么） */
  claim: string
  /** 可核验的证据（命令 / 输出片段 / 引用） */
  evidence?: string
  /** 可判定的验收条件：写成「复跑哪条命令 / 看到什么即算修好」 */
  requiredAction: string
}

export interface ReviewFinding {
  /** `<reportId>#<key>`：跨版本稳定可引用的唯一 id */
  id: string
  key: string
  severity: ReviewSeverity
  location: string | null
  claim: string
  evidence: string | null
  requiredAction: string
  status: FindingStatus
  /** 处置理由（`rejected` / `deferred` 必填，`fixed` 可选） */
  note: string | null
  addressedByRunId: string | null
  updatedAt: string
}

export interface ReviewArtifact {
  path: string
  sha256: string
  bytes: number
}

export interface ReviewReport {
  /** `<runId>:<rev>`：同一轮 run 只会有一次产报告，改版是新的 rev */
  id: string
  taskId: string
  /** 评审阶段 id（定位修复阶段时的锚点） */
  stageId: string
  runId: string
  threadId: string | null
  /** 同一 `(taskId, stageId)` 内递增，从 1 开始 */
  rev: number
  /** 闸门判定；非闸门阶段评审可以没有（只给清单） */
  verdict: GateVerdict | null
  /** 判定证据由回执复制而来，索引与详情读取时无需解析文本。 */
  checks: GateCheck[]
  findings: ReviewFinding[]
  /** 正文引用；宿主没落盘时为 null */
  artifact: ReviewArtifact | null
  createdAt: string
  updatedAt: string
}

export interface FindingAddress {
  findingId: string
  disposition: FindingDisposition
  /** 处置理由（`rejected` / `deferred` 必填） */
  note?: string
  /** `fixed` 必填：指向同回执 `checks[]` 里的 `cmd` */
  checkRef?: string
}

/** 评审清单的字段上限（校验层、提示词渲染、卡片文案共用同一口径）。 */
export const REVIEW_LIMITS = {
  /** 单次评审的清单条数上限；超出整条拒绝（不静默截断） */
  maxFindings: 200,
  key: 32,
  claim: 500,
  evidence: 2_000,
  requiredAction: 500,
  location: 300,
  note: 500,
  maxAddresses: 200,
  /** 提示词索引段中 `claim` 的码点截断长度。 */
  promptClaimChars: 200,
  /** 索引段内联条数上限（超出折叠成计数，`blocker` / `high` 优先） */
  promptFindings: 40,
} as const
