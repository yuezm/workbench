/** 描述字段化并序列化进 description；字段行首 # 降级防伪造内核段 */
import { COMMAND_LIMITS } from '@workbench/protocol/validate'

export type BriefMode = 'free' | 'requirement' | 'bug'

export type BriefPresetId = Exclude<BriefMode, 'free'>

export interface BriefField {
  key: string
  label: string
  hint: string
  /** 建议字段：只提示不阻断提交 */
  recommended: boolean
  maxLength: number
}

export const BRIEF_FIELDS: Readonly<Record<BriefPresetId, readonly BriefField[]>> = {
  requirement: [
    {
      key: 'need',
      label: '需求描述',
      hint: '一两句说清要做什么',
      recommended: true,
      maxLength: 400,
    },
    {
      key: 'goal',
      label: '目标',
      hint: '可观察的结果，不是动作',
      recommended: true,
      maxLength: 400,
    },
    {
      key: 'scope',
      label: '不做什么',
      hint: '明确排除的范围',
      recommended: true,
      maxLength: 400,
    },
    {
      key: 'refs',
      label: '参考',
      hint: '文件路径 / 链接 / 相关任务编号',
      recommended: false,
      maxLength: 400,
    },
  ],
  bug: [
    {
      key: 'symptom',
      label: '现象',
      hint: '现在实际发生了什么',
      recommended: true,
      maxLength: 300,
    },
    {
      key: 'expected',
      label: '期望行为',
      hint: '应该是什么样',
      recommended: true,
      maxLength: 300,
    },
    {
      key: 'steps',
      label: '复现步骤',
      hint: '1. … 2. … 3. …，能稳定复现',
      recommended: true,
      maxLength: 600,
    },
    {
      key: 'env',
      label: '环境',
      hint: '版本 / commit、操作系统、依赖',
      recommended: false,
      maxLength: 300,
    },
    {
      key: 'evidence',
      label: '证据',
      hint: '日志、报错堆栈、截图路径',
      recommended: false,
      maxLength: 400,
    },
    {
      key: 'impact',
      label: '影响面',
      hint: '影响范围与严重度',
      recommended: false,
      maxLength: 300,
    },
  ],
}

export const BRIEF_MODES: readonly { value: BriefMode; label: string }[] = [
  { value: 'free', label: '自由文本' },
  { value: 'requirement', label: '需求' },
  { value: 'bug', label: 'BUG' },
]

export const briefModeLabel = (mode: BriefMode): string =>
  BRIEF_MODES.find((option) => option.value === mode)?.label ?? mode

export const BRIEF_TOTAL_LIMIT = COMMAND_LIMITS.description

export const briefFields = (mode: BriefMode): readonly BriefField[] =>
  mode === 'free' ? [] : BRIEF_FIELDS[mode]

/** 字段值行首 # 降级为全角，防止伪造内核标题；正文中间的 # 保留 */
export function escapeHeadingLines(value: string): string {
  return value
    .split('\n')
    .map((line) =>
      line.replace(
        /^(\s*)(#+)/,
        (_match, space: string, hashes: string) => `${space}${'＃'.repeat(hashes.length)}`,
      ),
    )
    .join('\n')
}

export function serializeBrief(mode: BriefMode, values: Readonly<Record<string, string>>): string {
  const sections: string[] = []
  for (const field of briefFields(mode)) {
    const raw = (values[field.key] ?? '').trim()
    if (raw === '') continue
    sections.push(`## ${field.label}\n${escapeHeadingLines(raw)}`)
  }
  return sections.join('\n\n')
}

export const briefLength = (text: string): number => Array.from(text).length

/** 超长必须提交前拦截：宿主会整条拒绝 */
export const briefOverflow = (text: string): number =>
  Math.max(0, briefLength(text) - BRIEF_TOTAL_LIMIT)

export function missingRecommended(
  mode: BriefMode,
  values: Readonly<Record<string, string>>,
): string[] {
  return briefFields(mode)
    .filter((field) => field.recommended && (values[field.key] ?? '').trim() === '')
    .map((field) => field.label)
}

/** 仅按工作流与阶段名提示字段模式，绝不自动切组；分不出时返回 null */
const BUG_HINTS = ['缺陷', '故障', 'bug', 'issue', '复现', '回归', '线上问题'] as const
const REQUIREMENT_HINTS = ['需求', '交付', '研发', '产品', '方案', '立项', '功能'] as const

const hits = (text: string, hints: readonly string[]): number =>
  hints.reduce((sum, hint) => (text.includes(hint) ? sum + 1 : sum), 0)

export function suggestBriefMode(input: {
  workflowName: string
  stageName: string
}): BriefPresetId | null {
  const text = `${input.workflowName} ${input.stageName}`.toLowerCase()
  const bug = hits(text, BUG_HINTS)
  const requirement = hits(text, REQUIREMENT_HINTS)
  if (bug > requirement) return 'bug'
  if (requirement > bug) return 'requirement'
  return null
}
