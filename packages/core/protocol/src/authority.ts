/**
 * 准入契约（A1）：来源身份、准入表、接受模式、上限与归一。
 *
 * 归属：`@workbench/protocol/authority`，只放类型、常量与**纯归一函数**——不读写文件、
 * 不读时钟、不认识具体产品。`Authority` 不单独成表：它作为 `RuleSetRow.authority` 的
 * 可选块随 `rules.replace` 整批替换，版本号就是 `rulesVersion`（见 SPEC-authority-概念与契约.md §概念）。
 *
 * 兼容口径：规则集里没有 `authority` 块时用 `compatAuthority()`，行为等价 M45
 * 「事件命中即建任务」；历史行、缺字段、非法值一律经 `normalizeAuthority` 收敛，
 * 让投影重建与实时写入走同一条路径。
 */

import type { Access } from './entities'

/** 来源种类：只影响缺省值推导，内核不认具体产品名。 */
export type SourceKey = 'manual' | 'app' | 'webhook' | 'feishu' | 'github'

export const IDENTITY_KINDS = ['human', 'bot', 'system'] as const
export type IdentityKind = (typeof IDENTITY_KINDS)[number]

export interface EventIdentity {
  kind: IdentityKind
  /** 来源内稳定标识：GitHub login、飞书 open_id、app id；system 用 `unknown` */
  id: string
  /** 是否直接点名智能体（mention / direct）；手工与系统事件恒 true */
  addressed: boolean
}

export type Strength = 'explicit' | 'inferred'

/** 强度依据：谁因为什么被准入。 */
export type AdmissionBasis = 'addressed' | 'followup' | 'table' | 'bot' | 'manual'

/** 接受模式：不接推断 / 只记「本来会接」/ 允许自动接单。 */
export const ACCEPT_MODES = ['off', 'observe', 'auto'] as const
export type AcceptMode = (typeof ACCEPT_MODES)[number]

export const ADMISSION_CELLS = ['explicit', 'inferred', 'ignore'] as const
export type AdmissionCell = (typeof ADMISSION_CELLS)[number]

/** 准入拒绝的原因码（写进 `event.denied.reason`，与 `event.skipped` 严格区分）。 */
export const ADMISSION_REASONS = [
  'not-listed',
  'mode-off',
  'bot-not-listed',
  'no-rule',
  'assess-failed',
] as const
export type AdmissionReason = (typeof ADMISSION_REASONS)[number]

export interface AdmissionTable {
  listedAddressed: AdmissionCell
  listedUnaddressed: AdmissionCell
  unlistedAddressed: AdmissionCell
  unlistedUnaddressed: AdmissionCell
  botAddressed: AdmissionCell
}

export interface SourcePolicy {
  /** 与 `event.source` 相等的键 */
  id: string
  /** 允许发起工作的身份（来源内 id） */
  allowed: string[]
  /** 允许产生推断候选的机器人 */
  bots: string[]
  /** 是否接收未点名消息，决定未点名那两格是否生效 */
  receiveAll: boolean
  admission: AdmissionTable
}

export interface Authority {
  mode: AcceptMode
  sources: SourcePolicy[]
  /** 研判用的智能体；null = 不做语义研判（A3） */
  assessorAgentId: string | null
  assessBatch: number
  assessWindowMs: number
}

/** 形状上限（`protocol/validate` 与内核同口径，超限拒收而不是截断）。 */
export const AUTHORITY_LIMITS = {
  sources: 32,
  identitiesPerSource: 200,
  sourceId: 64,
  identityId: 128,
  assessBatchMin: 1,
  assessBatchMax: 20,
  assessWindowMsMax: 60_000,
} as const

export const DEFAULT_ADMISSION_TABLE: AdmissionTable = {
  listedAddressed: 'explicit',
  listedUnaddressed: 'inferred',
  unlistedAddressed: 'ignore',
  unlistedUnaddressed: 'ignore',
  botAddressed: 'inferred',
}

const COMPAT_BATCH = 8
const COMPAT_WINDOW_MS = 5000

export const isAcceptMode = (value: unknown): value is AcceptMode =>
  typeof value === 'string' && (ACCEPT_MODES as readonly string[]).includes(value)

export const isAdmissionCell = (value: unknown): value is AdmissionCell =>
  typeof value === 'string' && (ADMISSION_CELLS as readonly string[]).includes(value)

export const isIdentityKind = (value: unknown): value is IdentityKind =>
  typeof value === 'string' && (IDENTITY_KINDS as readonly string[]).includes(value)

/** 规则集缺少 `authority` 块时的兼容值。 */
export function compatAuthority(): Authority {
  return {
    mode: 'auto',
    sources: [],
    assessorAgentId: null,
    assessBatch: COMPAT_BATCH,
    assessWindowMs: COMPAT_WINDOW_MS,
  }
}

function normalizeNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const name = item.trim()
    if (name === '' || name.length > AUTHORITY_LIMITS.identityId) continue
    seen.add(name)
    if (seen.size >= AUTHORITY_LIMITS.identitiesPerSource) break
  }
  return [...seen]
}

export function normalizeAdmissionTable(value: unknown): AdmissionTable {
  const source =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const cell = (key: keyof AdmissionTable): AdmissionCell => {
    const candidate = source[key]
    return isAdmissionCell(candidate) ? candidate : DEFAULT_ADMISSION_TABLE[key]
  }
  return {
    listedAddressed: cell('listedAddressed'),
    listedUnaddressed: cell('listedUnaddressed'),
    unlistedAddressed: cell('unlistedAddressed'),
    unlistedUnaddressed: cell('unlistedUnaddressed'),
    botAddressed: cell('botAddressed'),
  }
}

export function normalizeSourcePolicy(value: unknown): SourcePolicy | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  if (typeof raw.id !== 'string') return null
  const id = raw.id.trim().slice(0, AUTHORITY_LIMITS.sourceId)
  if (id === '') return null
  return {
    id,
    allowed: normalizeNames(raw.allowed),
    bots: normalizeNames(raw.bots),
    receiveAll: raw.receiveAll === true,
    admission: normalizeAdmissionTable(raw.admission),
  }
}

/** 实时写入与投影重建共用此归一，避免两条路径对同一份历史得出不同结论。 */
export function normalizeAuthority(value: unknown): Authority {
  if (typeof value !== 'object' || value === null) return compatAuthority()
  const raw = value as Record<string, unknown>
  const sources: SourcePolicy[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw.sources)) {
    for (const candidate of raw.sources) {
      const policy = normalizeSourcePolicy(candidate)
      if (policy === null || seen.has(policy.id)) continue
      seen.add(policy.id)
      sources.push(policy)
      if (sources.length >= AUTHORITY_LIMITS.sources) break
    }
  }
  const assessorAgentId =
    typeof raw.assessorAgentId === 'string' && raw.assessorAgentId.trim() !== ''
      ? raw.assessorAgentId.trim()
      : null
  return {
    mode: isAcceptMode(raw.mode) ? raw.mode : 'auto',
    sources,
    assessorAgentId,
    assessBatch: batchOf(raw.assessBatch),
    assessWindowMs: windowOf(raw.assessWindowMs),
  }
}

function batchOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return COMPAT_BATCH
  if (value < AUTHORITY_LIMITS.assessBatchMin || value > AUTHORITY_LIMITS.assessBatchMax) {
    return COMPAT_BATCH
  }
  return value
}

function windowOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return COMPAT_WINDOW_MS
  if (value < 0 || value > AUTHORITY_LIMITS.assessWindowMsMax) return COMPAT_WINDOW_MS
  return value
}

/** 授权撤销的三种原因：人叫停 / 恢复前重校验失败 / 换版后依据不再成立。 */
export const MANDATE_REVOKED_REASONS = ['stop', 'revalidate', 'policy'] as const
export type MandateRevokedReason = (typeof MANDATE_REVOKED_REASONS)[number]

/** `access` 是运行期权限上限：只能收紧、不能放宽。 */
export interface MandateScope {
  workflowId: string
  stageId: string | null
  projectId: string | null
  access: Access
  /** 最多再跑几轮；null = 不限 */
  maxRuns: number | null
  /** Token 上限；null = 不限 */
  maxTokens: number | null
  /** 到期时刻（ISO）；null = 不过期 */
  expiresAt: string | null
}

export type MandateBy =
  { kind: 'identity'; source: string; identity: EventIdentity } | { kind: 'manual'; via: 'ui' }

/** 任务完成不撤销授权；`revokedAt` 只记录叫停或重校验失败。 */
export interface Mandate {
  id: string
  taskId: string
  scope: MandateScope
  strength: Strength
  basis: AdmissionBasis
  /** 授予时的规则集版本（与 `rule_sets.version` 同一口径） */
  policyVersion: number
  ruleIds: string[]
  by: MandateBy
  grantedAt: string
  revokedAt: string | null
  revokedReason: MandateRevokedReason | null
  /** 存量任务不补发授权，只读展示。 */
  legacy: boolean
}

export interface AssessVerdict {
  ruleId: string
  match: boolean
  /** `match=true` 时必填：指向事件或线程里具体文字/链接的一句话证据（≤300 字） */
  evidence: string | null
}

/** `decision` 是折算后的结论；`wouldAccept` 记录 `observe` 模式下本来会接的结果。 */
export interface Assessment {
  id: string
  eventId: string
  policyVersion: number
  /** 本批判定覆盖的启用规则 id（顺序即规则集顺序） */
  ruleIds: string[]
  verdicts: AssessVerdict[]
  decision: 'accept' | 'ignore'
  wouldAccept: boolean
  via: 'assessor' | 'no-assessor' | 'failed'
}
