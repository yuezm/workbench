/** 文本与工具通道共用校验：这里做更严的语义前置过滤，protocol 只兜形状；坏键只丢自身，不连坐同块其它键。 */
import type { GateCheck, GateVerdict, RunDeliverablesInput } from '@workbench/protocol/entities'
import {
  ACCEPTANCE_LIMITS,
  DELIVERABLE_LIMITS,
  GATE_VERDICTS,
  OPTION_ACTION_KINDS,
} from '@workbench/protocol/entities'
import type { Ask, RawEvent, Receipt, SpawnTask } from '@workbench/protocol/inputs'
import type { FindingAddress, ReviewFindingInput } from '@workbench/protocol/review'
import { FINDING_DISPOSITIONS, REVIEW_LIMITS, REVIEW_SEVERITIES } from '@workbench/protocol/review'
import { RECEIPT_KEYS } from '@workbench/protocol/receipt-keys'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'
import { THREAD_LIMITS } from '@workbench/protocol/thread'

export interface ReceiptBlock {
  ask?: Ask[]
  notices?: string[]
  resolves?: string[]
  later?: string
  events?: RawEvent[]
  spawn?: SpawnTask[]
  notes?: string[]
  verdict?: GateVerdict
  checks?: GateCheck[]
  findings?: ReviewFindingInput[]
  addresses?: FindingAddress[]
  deliverables?: RunDeliverablesInput
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max

const isOptionalText = (value: unknown, max: number): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.length <= max)

const isOptionalString = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'string'

const isEnum = (value: unknown, allowed: readonly string[]): boolean =>
  typeof value === 'string' && allowed.includes(value)

/** 单个选项去向：null 表示该选项无去向；goto 须带非空阶段名，其余动作不接受 stage。 */
const isOptionAction = (value: unknown): boolean => {
  if (value === null) return true
  if (!isRecord(value)) return false
  if (!isEnum(value.do, OPTION_ACTION_KINDS)) return false
  if (value.do === 'goto') return isText(value.stage, COMMAND_LIMITS.optionStage)
  return value.stage === undefined || value.stage === null
}

const parseAskList = (value: unknown): Ask[] | null => {
  if (!Array.isArray(value) || value.length > COMMAND_LIMITS.receiptItems) return null
  for (const entry of value) {
    if (!isRecord(entry)) return null
    if (!isText(entry.title, COMMAND_LIMITS.title)) return null
    if (!isOptionalText(entry.text, COMMAND_LIMITS.description)) return null
    if (!Array.isArray(entry.options)) return null
    // 空选项的 ask 无法拍板；协议层允许空数组，这里更严，只丢弃该键。
    if (entry.options.length === 0 || entry.options.length > COMMAND_LIMITS.askOptions) return null
    for (const option of entry.options) {
      if (!isText(option, COMMAND_LIMITS.title)) return null
    }
    if (entry.optionActions !== undefined && entry.optionActions !== null) {
      if (!Array.isArray(entry.optionActions)) return null
      if (entry.optionActions.length !== entry.options.length) return null
      if (!entry.optionActions.every(isOptionAction)) return null
    }
    if (!isOptionalText(entry.key, COMMAND_LIMITS.id)) return null
  }
  return value as Ask[]
}

const parseNotices = (value: unknown): string[] | null => {
  if (!Array.isArray(value) || value.length > COMMAND_LIMITS.receiptItems) return null
  for (const notice of value) {
    if (!isText(notice, COMMAND_LIMITS.description)) return null
  }
  return value as string[]
}

const parseResolves = (value: unknown): string[] | null => {
  if (!Array.isArray(value) || value.length > COMMAND_LIMITS.receiptItems) return null
  for (const id of value) {
    if (!isText(id, COMMAND_LIMITS.id)) return null
  }
  return value as string[]
}

const parseEvents = (value: unknown): RawEvent[] | null => {
  if (!Array.isArray(value) || value.length > COMMAND_LIMITS.receiptItems) return null
  for (const entry of value) {
    if (!isRecord(entry)) return null
    if (!isText(entry.source, COMMAND_LIMITS.name)) return null
    if (!isText(entry.type, COMMAND_LIMITS.name)) return null
    if (!isText(entry.subject, COMMAND_LIMITS.title)) return null
    if (!isOptionalText(entry.summary, COMMAND_LIMITS.summary)) return null
    if (!isOptionalString(entry.detail)) return null
    if (!isOptionalText(entry.link, COMMAND_LIMITS.workdir)) return null
    if (!isOptionalText(entry.dedupeKey, COMMAND_LIMITS.id)) return null
  }
  return value as RawEvent[]
}

const parseNotes = (value: unknown): string[] | null => {
  if (!Array.isArray(value) || value.length > COMMAND_LIMITS.receiptItems) return null
  for (const note of value) {
    if (!isText(note, THREAD_LIMITS.noteText)) return null
  }
  return value as string[]
}

const parseSpawnList = (value: unknown): SpawnTask[] | null => {
  if (!Array.isArray(value) || value.length > COMMAND_LIMITS.spawnItems) return null
  for (const entry of value) {
    if (!isRecord(entry)) return null
    if (!isText(entry.subject, COMMAND_LIMITS.title)) return null
    if (!isOptionalText(entry.summary, COMMAND_LIMITS.description)) return null
    if (!isOptionalText(entry.stageId, COMMAND_LIMITS.id)) return null
    const batch = entry.batch
    if (batch !== undefined && batch !== null) {
      if (
        typeof batch !== 'number' ||
        !Number.isInteger(batch) ||
        batch < 1 ||
        batch > COMMAND_LIMITS.spawnBatchMax
      ) {
        return null
      }
    }
    if (!isOptionalText(entry.key, COMMAND_LIMITS.id)) return null
  }
  return value as SpawnTask[]
}

const parseLater = (value: unknown): string | null => {
  if (!isText(value, COMMAND_LIMITS.iso)) return null
  // later 非 ISO 会让调度拿到无效时刻；只丢弃该键。
  return Number.isNaN(Date.parse(value)) ? null : value
}

const parseVerdict = (value: unknown): GateVerdict | null =>
  typeof value === 'string' && (GATE_VERDICTS as readonly string[]).includes(value)
    ? (value as GateVerdict)
    : null

const parseChecks = (value: unknown): GateCheck[] | null => {
  if (!Array.isArray(value) || value.length > COMMAND_LIMITS.gateChecks) return null
  for (const entry of value) {
    if (!isRecord(entry)) return null
    if (!isText(entry.cmd, COMMAND_LIMITS.gateCmd)) return null
    if (typeof entry.exitCode !== 'number' || !Number.isInteger(entry.exitCode)) return null
    if (entry.exitCode < -1_000_000 || entry.exitCode > 1_000_000) return null
    // acceptance 可省略，表示与验收无关的环境检查；出现时必须是整数。
    if (entry.acceptance !== undefined && entry.acceptance !== null) {
      if (typeof entry.acceptance !== 'number' || !Number.isInteger(entry.acceptance)) return null
      if (entry.acceptance < 1 || entry.acceptance > ACCEPTANCE_LIMITS.maxItems) return null
    }
  }
  return value as GateCheck[]
}

/** 形状与宿主 checkDeliverables 同口径；gates 与闸门 checks 同形。 */
const parseDeliverables = (value: unknown): RunDeliverablesInput | null => {
  if (!isRecord(value)) return null
  const textOf = (field: unknown): boolean =>
    field === undefined ||
    field === null ||
    (typeof field === 'string' && field.length <= DELIVERABLE_LIMITS.maxChars)
  if (!textOf(value.branch) || !textOf(value.base) || !textOf(value.worktree)) return null
  const listOf = (field: unknown, max: number): boolean => {
    if (field === undefined || field === null) return true
    if (!Array.isArray(field) || field.length > max) return false
    return field.every((item) => isText(item, DELIVERABLE_LIMITS.maxChars))
  }
  if (!listOf(value.commits, DELIVERABLE_LIMITS.maxCommits)) return null
  if (!listOf(value.files, DELIVERABLE_LIMITS.maxFiles)) return null
  if (value.gates !== undefined && value.gates !== null && parseChecks(value.gates) === null) {
    return null
  }
  return value as RunDeliverablesInput
}

/** 小标 key 不得重复，否则 <reportId>#<key> 撞车导致逐条闭环断裂；任一条非法只丢弃 findings 键。 */
const parseFindings = (value: unknown): ReviewFindingInput[] | null => {
  if (!Array.isArray(value) || value.length > REVIEW_LIMITS.maxFindings) return null
  const seen = new Set<string>()
  for (const entry of value) {
    if (!isRecord(entry)) return null
    if (!isText(entry.key, REVIEW_LIMITS.key)) return null
    if (!isEnum(entry.severity, REVIEW_SEVERITIES)) return null
    if (!isOptionalText(entry.location, REVIEW_LIMITS.location)) return null
    if (!isText(entry.claim, REVIEW_LIMITS.claim)) return null
    if (!isOptionalText(entry.evidence, REVIEW_LIMITS.evidence)) return null
    if (!isText(entry.requiredAction, REVIEW_LIMITS.requiredAction)) return null
    const key = entry.key.trim()
    if (seen.has(key)) return null
    seen.add(key)
  }
  return value as ReviewFindingInput[]
}

/** fixed 必须带 checkRef（指向同块退出码 0 的 checks，由内核交叉核对）；rejected/deferred 必须写理由。 */
const parseAddresses = (value: unknown): FindingAddress[] | null => {
  if (!Array.isArray(value) || value.length > REVIEW_LIMITS.maxAddresses) return null
  for (const entry of value) {
    if (!isRecord(entry)) return null
    if (!isEnum(entry.disposition, FINDING_DISPOSITIONS)) return null
    if (!isText(entry.findingId, COMMAND_LIMITS.id)) return null
    if (!isOptionalText(entry.checkRef, COMMAND_LIMITS.gateCmd)) return null
    if (!isOptionalText(entry.note, REVIEW_LIMITS.note)) return null
    if (entry.disposition === 'fixed' && (entry.checkRef ?? '') === '') return null
    if (entry.disposition !== 'fixed' && (entry.note ?? '') === '') return null
  }
  return value as FindingAddress[]
}

export interface ReceiptDrop {
  key: (typeof RECEIPT_KEYS)[number]
  reason: string
}

export interface ReceiptParse {
  block: ReceiptBlock | null
  dropped: ReceiptDrop[]
}

/** 仅用于诊断文案，不参与校验：优先给该键自己的口径，否则通用说明。 */
function dropReason(key: (typeof RECEIPT_KEYS)[number], value: unknown): string {
  switch (key) {
    case 'verdict':
      return `${key}: 只能是 pass / fail`
    case 'checks':
      return `${key}: 每条需要 cmd（非空且 ≤${COMMAND_LIMITS.gateCmd} 字符）与 exitCode（整数；acceptance 1–12 可选）`
    case 'findings':
      return `${key}: severity 只能是 blocker / high / medium / low（Critical / Required / Optional / Nit 不认）`
    case 'addresses':
      return `${key}: disposition 只能是 fixed / rejected / deferred；fixed 带 checkRef（≤${COMMAND_LIMITS.gateCmd} 字符），其余带 note（≤${REVIEW_LIMITS.note} 字符）`
    case 'ask':
      return `${key}: 需要 title 与非空 options（≤20 项，每项 ≤200 字）`
    case 'events':
      return `${key}: source / type / subject 必填`
    case 'spawn':
      return `${key}: subject 必填；batch 1–20 的整数`
    case 'later':
      return `${key}: 需要 ISO 8601 时刻`
    case 'deliverables':
      return `${key}: 需要对象（branch / base / worktree / commits / files / gates）`
    default:
      return `${key}: 形状或长度超出上限（${Array.isArray(value) ? '数组' : typeof value}）`
  }
}

/** 逐键容错：坏键只丢自身，不连坐同块 ask；未知键与 null 忽略，空数组视为未提供；无有效键时 block 为 null。 */
export function receiptFromObject(parsed: unknown): ReceiptParse {
  if (!isRecord(parsed)) return { block: null, dropped: [] }

  const block: ReceiptBlock = {}
  const dropped: ReceiptDrop[] = []
  let fields = 0

  const drop = (key: (typeof RECEIPT_KEYS)[number], value: unknown): void => {
    dropped.push({ key, reason: dropReason(key, value) })
  }

  for (const key of RECEIPT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(parsed, key)) continue
    const value = parsed[key]
    if (value === null || value === undefined) continue
    switch (key) {
      case 'ask': {
        const ask = parseAskList(value)
        if (!ask) drop(key, value)
        else if (ask.length > 0) {
          block.ask = ask
          fields += 1
        }
        break
      }
      case 'notices': {
        const notices = parseNotices(value)
        if (!notices) drop(key, value)
        else if (notices.length > 0) {
          block.notices = notices
          fields += 1
        }
        break
      }
      case 'resolves': {
        const resolves = parseResolves(value)
        if (!resolves) drop(key, value)
        else if (resolves.length > 0) {
          block.resolves = resolves
          fields += 1
        }
        break
      }
      case 'later': {
        const later = parseLater(value)
        if (!later) drop(key, value)
        else {
          block.later = later
          fields += 1
        }
        break
      }
      case 'events': {
        const events = parseEvents(value)
        if (!events) drop(key, value)
        else if (events.length > 0) {
          block.events = events
          fields += 1
        }
        break
      }
      case 'spawn': {
        const spawn = parseSpawnList(value)
        if (!spawn) drop(key, value)
        else if (spawn.length > 0) {
          block.spawn = spawn
          fields += 1
        }
        break
      }
      case 'notes': {
        const notes = parseNotes(value)
        if (!notes) drop(key, value)
        else if (notes.length > 0) {
          block.notes = notes
          fields += 1
        }
        break
      }
      case 'verdict': {
        const verdict = parseVerdict(value)
        if (!verdict) drop(key, value)
        else {
          block.verdict = verdict
          fields += 1
        }
        break
      }
      case 'checks': {
        const checks = parseChecks(value)
        if (!checks) drop(key, value)
        else if (checks.length > 0) {
          block.checks = checks
          fields += 1
        }
        break
      }
      case 'deliverables': {
        const deliverables = parseDeliverables(value)
        if (!deliverables) drop(key, value)
        else {
          block.deliverables = deliverables
          fields += 1
        }
        break
      }
      case 'findings': {
        const findings = parseFindings(value)
        if (!findings) drop(key, value)
        else if (findings.length > 0) {
          block.findings = findings
          fields += 1
        }
        break
      }
      case 'addresses': {
        const addresses = parseAddresses(value)
        if (!addresses) drop(key, value)
        else if (addresses.length > 0) {
          block.addresses = addresses
          fields += 1
        }
        break
      }
    }
  }

  return { block: fields > 0 ? block : null, dropped }
}

export function applyReceiptFields(receipt: Receipt, block: ReceiptBlock): void {
  if (block.ask !== undefined) receipt.ask = block.ask
  if (block.notices !== undefined) receipt.notices = block.notices
  if (block.resolves !== undefined) receipt.resolves = block.resolves
  if (block.later !== undefined) receipt.later = block.later
  if (block.events !== undefined) receipt.events = block.events
  if (block.spawn !== undefined) receipt.spawn = block.spawn
  if (block.notes !== undefined) receipt.notes = block.notes
  if (block.verdict !== undefined) receipt.verdict = block.verdict
  if (block.checks !== undefined) receipt.checks = block.checks
  if (block.deliverables !== undefined) receipt.deliverables = block.deliverables
  if (block.findings !== undefined) receipt.findings = block.findings
  if (block.addresses !== undefined) receipt.addresses = block.addresses
}
