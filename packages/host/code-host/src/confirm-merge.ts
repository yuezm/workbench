/**
 * 「确认合并」阶段的卡片口径与阶段说明（共享常量，连接器脚本与工作流配置复用）。
 *
 * 确认卡是不过期的拍板卡（带选项去向），不可合并时改发失败卡说明原因。
 * 选项文案与去向按下标平行；确认项固定在 `MERGE_CONFIRM_CHOICE_INDEX`，合并护栏按 `isMergeConfirmCard` 识别。
 */
import type { Card } from '@workbench/protocol/entities'
import type { OptionAction } from '@workbench/protocol/entities'
import type { Ask } from '@workbench/protocol/inputs'
import type { MergeStatusResult } from '@workbench/protocol/connector'
import { CARD_TEXT_LIMIT, clipText, joinCapped } from './card-text'

export const CONFIRM_MERGE_STAGE_NAME = '确认合并'

/** 确认卡稳定键：同一 run 内重复发卡原地更新，合并护栏也按它找最近一张已答的确认卡。 */
export const MERGE_CONFIRM_CARD_KEY = 'merge'
export const MERGE_CONFIRM_CARD_TITLE = '确认合并'

export const MERGE_CONFIRM_OPTIONS = ['确认合并（推荐）', '暂不合并', '退回修改'] as const
export const MERGE_CONFIRM_OPTION_ACTIONS: readonly (OptionAction | null)[] = [
  { do: 'goto', stage: '合并' },
  { do: 'await' },
  { do: 'goto', stage: '写代码' },
]

/** 确认项文案与下标（推荐项恒在第一位）。 */
export const MERGE_CONFIRM_CHOICE = MERGE_CONFIRM_OPTIONS[0]
export const MERGE_CONFIRM_CHOICE_INDEX = 0

/** 不可合并卡（失败卡）：不占用确认卡的键，避免被合并护栏误认为确认卡。 */
export const MERGE_BLOCKED_CARD_KEY = 'merge-blocked'
export const MERGE_BLOCKED_CARD_TITLE = '不可合并'

export const MERGE_BLOCKED_OPTIONS = ['重新检查（推荐）', '退回写代码', '暂不处理'] as const
export const MERGE_BLOCKED_OPTION_ACTIONS: readonly (OptionAction | null)[] = [
  { do: 'retry' },
  { do: 'goto', stage: '写代码' },
  { do: 'await' },
]

export const MERGE_BLOCKED_CHOICE_INDEX = 0

export interface MergeConfirmCardInput {
  /** 任务标题与原始需求 */
  task: string
  /** 目的与解决方案 */
  solution: string
  /** 影响范围：文件 / 模块 / 行为变化 */
  impact: string
  /** 代码评审结论（verdict 与主要发现） */
  review: string
  /** 验收结论（verdict 与依据） */
  acceptance: string
  /** PR/MR 链接 */
  prUrl: string
  /** PR/MR 编号：给出时标题带编号 */
  prNumber?: number | null
  /** 确认时 PR/MR 的 head 提交号；给出时正文带「head 提交：<sha>」，合并护栏据此核对 head 未变。 */
  headSha?: string | null
}

const fieldOrMissing = (value: string): string => {
  const trimmed = value.trim()
  return trimmed === '' ? '（未提供）' : trimmed
}

/**
 * 确认卡正文：列齐任务、方案、影响范围、代码评审与验收结论、PR/MR 链接。
 *
 * 正文封顶到协议上限：短文本原样输出；超长时 head 提交行完整保留（合并护栏据此核对 head），
 * PR/MR 链接行优先保留，其余字段各截断并均分剩余预算。
 */
export function mergeConfirmCardText(input: MergeConfirmCardInput): string {
  const headSha = headShaOf(input)
  const fields = [
    `任务：${fieldOrMissing(input.task)}`,
    `方案：${fieldOrMissing(input.solution)}`,
    `影响范围：${fieldOrMissing(input.impact)}`,
    `代码评审结论：${fieldOrMissing(input.review)}`,
    `验收结论：${fieldOrMissing(input.acceptance)}`,
  ]
  const prLine = `PR/MR 链接：${fieldOrMissing(input.prUrl)}`
  const tail = headSha === null ? [] : [`head 提交：${headSha}`]
  const full = [...fields, prLine, ...tail].join('\n')
  if (full.length <= CARD_TEXT_LIMIT) return full
  const tailLen = tail.length === 0 ? 0 : tail[0].length + 1
  const budget = CARD_TEXT_LIMIT - tailLen
  const keptPr = clipText(prLine, Math.min(budget, 600))
  const rest = budget - keptPr.length - 1
  const cap = Math.max(1, Math.floor((rest - (fields.length - 1)) / fields.length))
  const clipped = fields.map((line) => clipText(line, cap))
  return [...clipped, keptPr, ...tail].join('\n')
}

const headShaOf = (input: MergeConfirmCardInput): string | null => {
  const sha = (input.headSha ?? '').trim()
  return sha === '' ? null : sha
}

/** 从确认卡正文解析「head 提交：<sha>」；没有该行或格式不对返回 null（合并护栏按无法核对拒绝）。 */
export function parseMergeConfirmHeadSha(text: string): string | null {
  const match = /^head 提交：([0-9a-fA-F]{7,64})\s*$/mu.exec(text)
  return match === null ? null : match[1].toLowerCase()
}

/** 确认卡 Ask：标题带 PR 编号（如有），键固定 `merge`，选项与去向固定（调用方可覆盖去向以适配单阶段重跑）。 */
export function mergeConfirmAsk(
  input: MergeConfirmCardInput,
  optionActions?: readonly (OptionAction | null)[],
): Ask {
  const title =
    input.prNumber === undefined || input.prNumber === null
      ? MERGE_CONFIRM_CARD_TITLE
      : `${MERGE_CONFIRM_CARD_TITLE} PR #${input.prNumber}`
  return {
    title,
    text: mergeConfirmCardText(input),
    options: [...MERGE_CONFIRM_OPTIONS],
    optionActions:
      optionActions === undefined ? [...MERGE_CONFIRM_OPTION_ACTIONS] : [...optionActions],
    key: MERGE_CONFIRM_CARD_KEY,
  }
}

/** 不可合并卡正文：逐条列不可合并原因与平台可合并状态，并附 PR/MR 链接。 */
export function mergeBlockedCardText(status: MergeStatusResult): string {
  const reasons = status.reasons.map((reason) => reason.trim()).filter((reason) => reason !== '')
  const lines = [
    `PR/MR 链接：${clipText(status.pr.url, 500)}`,
    `平台可合并状态：${clipText(status.mergeableState === null ? '未提供' : status.mergeableState, 200)}`,
    '不可合并原因：',
  ]
  const items =
    reasons.length > 0 ? reasons.map((reason) => `- ${reason}`) : ['- 平台未给出具体原因']
  return joinCapped(lines, items)
}

/** 不可合并卡 Ask：键固定 `merge-blocked`，选项与去向固定（推荐项为原地重跑）。 */
export function mergeBlockedAsk(status: MergeStatusResult): Ask {
  return {
    title: MERGE_BLOCKED_CARD_TITLE,
    text: mergeBlockedCardText(status),
    options: [...MERGE_BLOCKED_OPTIONS],
    optionActions: [...MERGE_BLOCKED_OPTION_ACTIONS],
    key: MERGE_BLOCKED_CARD_KEY,
  }
}

/** 从确认卡正文解析「PR/MR 链接：<url>」；没有该行或写着（未提供）返回 null。 */
export function parseMergeConfirmPrUrl(text: string): string | null {
  const match = /^PR\/MR 链接：(\S+)\s*$/mu.exec(text)
  if (match === null) return null
  const url = match[1]
  return /^https?:\/\//u.test(url) ? url : null
}

/** 合并失败卡：合并护栏拒绝或平台合并报错时由「合并」脚本阶段发出，选项去向与不可合并卡不同。 */
export const MERGE_FAILED_CARD_TITLE = '合并失败'
export const MERGE_FAILED_OPTIONS = ['重试合并（推荐）', '退回写代码', '原地等待'] as const
export const MERGE_FAILED_OPTION_ACTIONS: readonly (OptionAction | null)[] = [
  { do: 'retry' },
  { do: 'goto', stage: '写代码' },
  { do: 'await' },
]

export interface MergeFailedCardInput {
  /** 拒绝或报错原因（中文可读），逐条列出 */
  reasons: readonly string[]
  /** PR/MR 链接；尚未查到时为 null */
  prUrl: string | null
}

/** 合并失败卡正文：逐条写清失败原因并附 PR/MR 链接。 */
export function mergeFailedCardText(input: MergeFailedCardInput): string {
  const reasons = input.reasons.map((reason) => reason.trim()).filter((reason) => reason !== '')
  const rawUrl = input.prUrl === null ? '' : input.prUrl.trim()
  const url = rawUrl === '' ? '未提供' : clipText(rawUrl, 500)
  const items = reasons.length > 0 ? reasons.map((reason) => `- ${reason}`) : ['- 未给出具体原因']
  return joinCapped([`PR/MR 链接：${url}`, '失败原因：'], items)
}

/** 合并失败卡 Ask：不设键（避免被护栏误认成确认卡），选项与去向固定。 */
export function mergeFailedAsk(input: MergeFailedCardInput): Ask {
  return {
    title: MERGE_FAILED_CARD_TITLE,
    text: mergeFailedCardText(input),
    options: [...MERGE_FAILED_OPTIONS],
    optionActions: [...MERGE_FAILED_OPTION_ACTIONS],
  }
}

/**
 * 合并护栏判据：键为 `merge`、已作答、所选选项正是确认合并项。
 *
 * 双判据取舍：以所选选项**文案**（`MERGE_CONFIRM_CHOICE`）为准，而不是下标
 * `MERGE_CONFIRM_CHOICE_INDEX`——卡片经通道回传后选项顺序可能被调整，文案才是「确认合并」
 * 的语义本身；下标常量只用于构造卡片（确认项固定在第一位）与测试断言。
 */
export function isMergeConfirmCard(
  card: Pick<Card, 'key' | 'status' | 'optionIndex' | 'options'>,
): boolean {
  if (card.key !== MERGE_CONFIRM_CARD_KEY) return false
  if (card.status !== 'answered' || card.optionIndex === null) return false
  return card.options[card.optionIndex] === MERGE_CONFIRM_CHOICE
}

/** 「确认合并」阶段的说明文本（目标 / 产出 / 边界三段，按工作流阶段配置口径写）。 */
export const CONFIRM_MERGE_STAGE_INSTRUCTIONS = `### 目标
在真正合并之前把这次交付讲清楚，向平台确认 PR/MR 当前可合并，再请人拍板是否合并。

### 产出
- 先读齐上下文：任务标题与需求、方案与影响范围、代码评审结论、验收结论、PR/MR 链接与编号。
- 用连接器命令查询合并状态（宿主已注入连接器环境变量，不要手写地址与令牌）：
  \`node "$WORKBENCH_CONNECTOR_CLI" merge-status [--pr <编号>] [--head <源分支>] [--target <目标分支>]\`（PowerShell 写 \`$env:WORKBENCH_CONNECTOR_CLI\`；路径由宿主注入，不要手写相对路径）
  stdout 输出 JSON：\`mergeable\`（是否可合并）、\`reasons\`（不可合并原因）、\`mergeableState\`（平台原始状态）、\`pr\`（\`number\` / \`url\` / \`headSha\` / \`head\` / \`target\`）。
- 可合并（\`mergeable\` 为 true）：调用 \`ask_user\` 发不过期的确认卡——\`key\` 为 \`"merge"\`，标题如「确认合并 PR #12」，\`text\` 分行列出：任务、方案、影响范围、代码评审结论、验收结论、PR/MR 链接、\`head 提交：<pr.headSha>\`（取自 merge-status 输出的 \`pr.headSha\`，合并护栏据此核对 head 未变）；选项固定三个：\`确认合并（推荐）\`、\`暂不合并\`、\`退回修改\`；\`optionActions\` 与之一一对应：\`{"do":"goto","stage":"合并"}\`、\`{"do":"await"}\`、\`{"do":"goto","stage":"写代码"}\`。
- 不可合并（\`mergeable\` 为 false）：不要发确认卡，改发「不可合并」失败卡——\`key\` 为 \`"merge-blocked"\`，标题「不可合并」，\`text\` 逐条写出 \`reasons\` 与 \`mergeableState\` 并附 PR/MR 链接；选项固定三个：\`重新检查（推荐）\`、\`退回写代码\`、\`暂不处理\`；\`optionActions\` 依次为 \`{"do":"retry"}\`、\`{"do":"goto","stage":"写代码"}\`、\`{"do":"await"}\`。
- 连接器报错或凭据不足时不要猜结果：把错误原样写进正文，走本阶段失败出口或发卡说明。

### 边界
- 只查询与发卡，不自行合并、不调用合并接口、不删分支、不 force push、不改写历史；实际合并由人在卡片上确认后交给「合并」阶段执行。
- 不重写评审或验收结论，只转述已有结论；缺失的写「未提供」并说明原因。
- 不修改代码、测试或阈值；需要返工时让卡片上的「退回修改 / 退回写代码」把人送到「写代码」。
- 参考做法（可合并、可跳过）：用文本回执的 \`ask\` 块发同样形状的卡。`
