// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseReceiptBlock } from '@workbench/plugins-kit/receipt-block'
import {
  parseReceiptToolInput,
  parseReceiptToolInputWithIssues,
  RECEIPT_TOOL_NAMES,
  receiptToolDefinition,
} from '@workbench/plugins-kit/receipt-tool'
import { RECEIPT_KEYS } from '@workbench/protocol/receipt-keys'
import { REVIEW_SEVERITIES } from '@workbench/protocol/review'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'

/** 一个各键齐全的合法回执对象 */
const fullReceipt = {
  ask: [{ title: '选一个', text: '用哪个方案？', options: ['A', 'B'], key: 'plan' }],
  notices: ['依赖已装好'],
  resolves: ['card-0'],
  later: '2026-11-06T09:00:00.000Z',
  events: [{ source: 'agent', type: 'issues.opened', subject: 'issue-1', summary: '新问题' }],
  spawn: [{ subject: '实现登录页', summary: '含校验', stageId: 'st-2', key: 'login' }],
  notes: ['先跑测试再提交'],
  verdict: 'fail',
  checks: [{ cmd: 'pnpm check', exitCode: 1 }],
  findings: [
    {
      key: 'R1',
      severity: 'blocker',
      location: 'src/a.ts:42',
      claim: '越界没校验',
      requiredAction: '复跑 pnpm check 不红即算修好',
    },
  ],
  addresses: [{ findingId: 'rpt-1#R1', disposition: 'deferred', note: '下轮再改' }],
}

const toolCall = (value: unknown): string => JSON.stringify(value)

describe('receiptToolDefinition', () => {
  it('工具名取自常量；schema 的键与 RECEIPT_KEYS 同源', () => {
    const definition = receiptToolDefinition()
    expect(definition.name).toBe('receipt')
    const properties = definition.inputSchema.properties as Record<string, unknown>
    expect(Object.keys(properties)).toEqual([...RECEIPT_KEYS])
    // 未知键不该让整次调用失败（校验层本来就会忽略）
    expect(definition.inputSchema.additionalProperties).toBe(true)
  })

  it('verdict 只认 pass / fail；其余键给到类型', () => {
    const properties = receiptToolDefinition().inputSchema.properties as Record<
      string,
      { type?: string; enum?: string[] }
    >
    expect(properties.verdict).toMatchObject({ type: 'string', enum: ['pass', 'fail'] })
    for (const key of ['ask', 'notices', 'resolves', 'events', 'spawn', 'notes']) {
      expect(properties[key].type).toBe('array')
    }
    expect(properties.later.type).toBe('string')
  })

  // R3：severity 只在示例里出现过一次，schema 里没有枚举——模型照 review skill 的
  // Critical/Required/Optional/Nit 写，整条 findings 被丢。枚举必须进 schema。
  it('findings[].severity 的枚举与协议同源；checks[].exitCode 是整数', () => {
    const properties = receiptToolDefinition().inputSchema.properties as Record<
      string,
      { items?: { properties?: Record<string, { type?: string; enum?: string[] }> } }
    >
    const finding = properties.findings.items?.properties ?? {}
    expect(finding.severity.enum).toEqual([...REVIEW_SEVERITIES])
    expect(finding.key.type).toBe('string')
    expect(finding.requiredAction.type).toBe('string')

    const check = properties.checks.items?.properties ?? {}
    expect(check.cmd.type).toBe('string')
    expect(check.exitCode.type).toBe('integer')

    const ask = properties.ask.items?.properties ?? {}
    expect(ask.options.type).toBe('array')
  })
})

describe('parseReceiptToolInput', () => {
  it('两种公开名都认：workbench.receipt / mcp__workbench__receipt', () => {
    for (const name of RECEIPT_TOOL_NAMES) {
      expect(parseReceiptToolInput(name, toolCall({ notices: ['工具回执'] }))).toEqual({
        notices: ['工具回执'],
      })
    }
  })

  it('不认识的工具名 / 缺参数 / 空参数：null（不猜前缀，不把别的工具当回执）', () => {
    for (const name of [
      'receipt',
      'workbench.receipts',
      'mcp__other__receipt',
      'workbench.receipt.extra',
      undefined,
    ]) {
      expect(parseReceiptToolInput(name, toolCall({ notices: ['n'] }))).toBeNull()
    }
    expect(parseReceiptToolInput('workbench.receipt', undefined)).toBeNull()
    expect(parseReceiptToolInput('workbench.receipt', '   ')).toBeNull()
  })

  it('参数不是 JSON / 不是对象 / 字段非法：null（整块忽略，交给文本通道）', () => {
    expect(parseReceiptToolInput('workbench.receipt', '{坏 JSON')).toBeNull()
    expect(parseReceiptToolInput('workbench.receipt', '[1,2]')).toBeNull()
    expect(parseReceiptToolInput('workbench.receipt', 'null')).toBeNull()
    expect(parseReceiptToolInput('workbench.receipt', toolCall({ ask: 1 }))).toBeNull()
    expect(parseReceiptToolInput('workbench.receipt', toolCall({ verdict: 'maybe' }))).toBeNull()
    // 十一键全无（只有未知键）也算没有回执
    expect(parseReceiptToolInput('workbench.receipt', toolCall({ foo: 1 }))).toBeNull()
  })

  it('键齐全时全量解析（含 M14 的评审键）', () => {
    const block = parseReceiptToolInput('workbench.receipt', toolCall(fullReceipt))
    expect(block).toEqual(fullReceipt)
  })

  it('废弃的 acceptance 键被忽略，不连累同块 verdict', () => {
    expect(
      parseReceiptToolInput(
        'workbench.receipt',
        toolCall({
          verdict: 'pass',
          checks: [{ cmd: 'pnpm check', exitCode: 0, acceptance: 1 }],
          acceptance: [{ no: 1, met: true }],
        }),
      ),
    ).toEqual({ verdict: 'pass', checks: [{ cmd: 'pnpm check', exitCode: 0, acceptance: 1 }] })
  })

  it('超长 checkRef / checks.cmd：合法键保留，被拒键进 dropped 且原因点明上限', () => {
    const long = 'x'.repeat(COMMAND_LIMITS.gateCmd + 1)
    const parsed = parseReceiptToolInputWithIssues(
      'workbench.receipt',
      toolCall({
        notices: ['仍生效'],
        checks: [{ cmd: long, exitCode: 0 }],
        addresses: [{ findingId: 'rpt-1#R1', disposition: 'fixed', checkRef: long }],
      }),
    )
    expect(parsed.block).toEqual({ notices: ['仍生效'] })
    expect(parsed.dropped.map((drop) => drop.key)).toEqual(['checks', 'addresses'])
    for (const drop of parsed.dropped) expect(drop.reason).toContain(String(COMMAND_LIMITS.gateCmd))
  })

  it('两条传输同口径：同一对象的工具解析与围栏解析结果一致', () => {
    const fence = ['```json', JSON.stringify(fullReceipt), '```'].join('\n')
    expect(parseReceiptToolInput('workbench.receipt', toolCall(fullReceipt))).toEqual(
      parseReceiptBlock(fence),
    )
  })
})
