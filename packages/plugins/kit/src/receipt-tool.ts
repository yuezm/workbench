/** 工具通道避免文本围栏歧义与截断；只认 mcp__workbench__receipt 或 workbench.receipt，不能把其它工具输出当回执。 */
import type { ReceiptBlock, ReceiptParse } from './receipt-fields'
import { receiptFromObject } from './receipt-fields'
import { RECEIPT_KEYS, RECEIPT_KEY_DOCS } from '@workbench/protocol/receipt-keys'
import { GATE_VERDICTS } from '@workbench/protocol/entities'
import { FINDING_DISPOSITIONS, REVIEW_SEVERITIES } from '@workbench/protocol/review'

export const RECEIPT_TOOL_SERVER = 'workbench'
export const RECEIPT_TOOL_NAME = 'receipt'

/** 精确匹配可识别工具名；顺序即展示优先级，不做模糊或后缀匹配，裸 receipt 易与其它工具撞名。 */
export const RECEIPT_TOOL_NAMES = [
  `${RECEIPT_TOOL_SERVER}.${RECEIPT_TOOL_NAME}`,
  `mcp__${RECEIPT_TOOL_SERVER}__${RECEIPT_TOOL_NAME}`,
] as const

export interface ReceiptToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** 每键 schema 内嵌枚举与必需字段，让客户端调用前拦住错误值；枚举取自协议常量，不另抄。 */
const SCHEMA_OF: Record<(typeof RECEIPT_KEYS)[number], Record<string, unknown>> = {
  ask: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        text: { type: 'string' },
        options: { type: 'array', items: { type: 'string' } },
        key: { type: 'string' },
      },
      required: ['title', 'options'],
    },
  },
  notices: { type: 'array', items: { type: 'string' } },
  resolves: { type: 'array', items: { type: 'string' } },
  later: { type: 'string' },
  events: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        source: { type: 'string' },
        type: { type: 'string' },
        subject: { type: 'string' },
        summary: { type: 'string' },
      },
      required: ['source', 'type', 'subject'],
    },
  },
  spawn: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        subject: { type: 'string' },
        summary: { type: 'string' },
        stageId: { type: 'string' },
        key: { type: 'string' },
      },
      required: ['subject'],
    },
  },
  notes: { type: 'array', items: { type: 'string' } },
  verdict: { type: 'string', enum: [...GATE_VERDICTS] },
  checks: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        cmd: { type: 'string' },
        exitCode: { type: 'integer' },
        acceptance: { type: 'integer' },
      },
      required: ['cmd', 'exitCode'],
    },
  },
  deliverables: {
    type: 'object',
    properties: {
      branch: { type: 'string' },
      base: { type: 'string' },
      worktree: { type: 'string' },
      commits: { type: 'array', items: { type: 'string' } },
      files: { type: 'array', items: { type: 'string' } },
      gates: {
        type: 'array',
        items: {
          type: 'object',
          properties: { cmd: { type: 'string' }, exitCode: { type: 'integer' } },
          required: ['cmd', 'exitCode'],
        },
      },
    },
  },
  findings: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        key: { type: 'string', maxLength: 32 },
        severity: { type: 'string', enum: [...REVIEW_SEVERITIES] },
        location: { type: 'string', maxLength: 300 },
        claim: { type: 'string', maxLength: 500 },
        evidence: { type: 'string', maxLength: 2000 },
        requiredAction: { type: 'string', maxLength: 500 },
      },
      required: ['key', 'severity', 'claim', 'requiredAction'],
    },
  },
  addresses: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        findingId: { type: 'string' },
        disposition: { type: 'string', enum: [...FINDING_DISPOSITIONS] },
        checkRef: { type: 'string' },
        note: { type: 'string' },
      },
      required: ['findingId', 'disposition'],
    },
  },
}

/** additionalProperties: true 是有意的：未知键由校验层忽略，不应让整次调用失败。 */
export const receiptToolDefinition = (): ReceiptToolDefinition => ({
  name: RECEIPT_TOOL_NAME,
  description:
    '向工作台提交本轮回执：要人拍板（ask）、知会（notices）、闸门判定（verdict/checks，闸门阶段用它逐条覆盖验收）、评审清单（findings/addresses）等。与在回复末尾写 ```json 回执块等价；用哪个键写哪个。',
  inputSchema: {
    type: 'object',
    additionalProperties: true,
    properties: Object.fromEntries(
      RECEIPT_KEYS.map((key) => [
        key,
        { ...SCHEMA_OF[key], description: RECEIPT_KEY_DOCS[key].text },
      ]),
    ),
  },
})

/** 工具名或参数形状不合法按没有回执处理；合法对象交 receiptFromObject 逐键过滤并保留 dropped 原因。 */
export function parseReceiptToolInputWithIssues(
  name: string | undefined,
  input: string | undefined,
): ReceiptParse {
  if (name === undefined || !(RECEIPT_TOOL_NAMES as readonly string[]).includes(name)) {
    return { block: null, dropped: [] }
  }
  if (input === undefined || input.trim() === '') return { block: null, dropped: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(input)
  } catch {
    return { block: null, dropped: [] }
  }
  return receiptFromObject(parsed)
}

/** 工具名或参数形状不合法返回 null；只取可用块，需要被拒原因时用 WithIssues。 */
export function parseReceiptToolInput(
  name: string | undefined,
  input: string | undefined,
): ReceiptBlock | null {
  return parseReceiptToolInputWithIssues(name, input).block
}
