// @vitest-environment node
/** 确认合并阶段的可复用卡片契约（常量、正文与 Ask 构造、确认项识别、阶段说明）。 */
import { describe, expect, it } from 'vitest'
import type { Card } from '@workbench/protocol/entities'
import type { MergeStatusResult } from '@workbench/protocol/connector'
import {
  CONFIRM_MERGE_STAGE_INSTRUCTIONS,
  CONFIRM_MERGE_STAGE_NAME,
  MERGE_BLOCKED_CARD_KEY,
  MERGE_BLOCKED_CARD_TITLE,
  MERGE_BLOCKED_CHOICE_INDEX,
  MERGE_BLOCKED_OPTIONS,
  MERGE_BLOCKED_OPTION_ACTIONS,
  MERGE_CONFIRM_CARD_KEY,
  MERGE_CONFIRM_CARD_TITLE,
  MERGE_CONFIRM_CHOICE,
  MERGE_CONFIRM_CHOICE_INDEX,
  MERGE_CONFIRM_OPTIONS,
  MERGE_CONFIRM_OPTION_ACTIONS,
  MERGE_FAILED_CARD_TITLE,
  MERGE_FAILED_OPTIONS,
  MERGE_FAILED_OPTION_ACTIONS,
  isMergeConfirmCard,
  mergeFailedAsk,
  mergeFailedCardText,
  parseMergeConfirmHeadSha,
  parseMergeConfirmPrUrl,
  mergeBlockedAsk,
  mergeBlockedCardText,
  mergeConfirmAsk,
  mergeConfirmCardText,
} from '@workbench/host-code-host/confirm-merge'
import { COMMAND_LIMITS, validateInput } from '@workbench/protocol/validate'
import { parseReceiptBlock } from '@workbench/plugins-kit/receipt-block'

const NOW = '2026-11-05T09:00:00.000Z'
const HEAD = '1111111111111111111111111111111111111111'

const confirmInput = (over: Partial<Parameters<typeof mergeConfirmAsk>[0]> = {}) => ({
  task: '加登录页',
  solution: 'OAuth 登录',
  impact: 'auth 模块与登录路由',
  review: 'pass，无阻断项',
  acceptance: '全部通过',
  prUrl: 'https://github.com/acme/demo/pull/12',
  ...over,
})

const blockedStatus = (over: Partial<MergeStatusResult> = {}): MergeStatusResult => ({
  platform: 'github',
  pr: {
    number: 12,
    url: 'https://github.com/acme/demo/pull/12',
    headSha: HEAD,
    head: 'feat/x',
    target: 'main',
  },
  mergeable: false,
  reasons: ['与目标分支存在冲突'],
  mergeableState: 'dirty',
  ...over,
})

const answeredCard = (over: Partial<Card> = {}): Card => ({
  id: 'card-1',
  runId: 'run-1',
  taskId: 'task-1',
  conversationId: null,
  title: MERGE_CONFIRM_CARD_TITLE,
  text: '',
  kind: 'ask',
  options: [...MERGE_CONFIRM_OPTIONS],
  optionActions: [...MERGE_CONFIRM_OPTION_ACTIONS],
  key: MERGE_CONFIRM_CARD_KEY,
  version: 1,
  status: 'answered',
  delivery: 'pending',
  deliveryRef: null,
  deliveryAttempts: 0,
  nextDeliveryAt: null,
  deliveryGivenUp: false,
  deliveryRefs: {},
  answeredByRef: null,
  optionIndex: 0,
  answeredBy: 'ui',
  answeredAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
})

describe('确认合并卡片契约常量', () => {
  it('确认卡：选项文案与去向平行，确认项为第一项（确认合并→合并、暂不合并→原地等待、退回修改→写代码）', () => {
    expect(CONFIRM_MERGE_STAGE_NAME).toBe('确认合并')
    expect(MERGE_CONFIRM_CARD_KEY).toBe('merge')
    expect(MERGE_CONFIRM_CARD_TITLE).toBe('确认合并')
    expect([...MERGE_CONFIRM_OPTIONS]).toEqual(['确认合并（推荐）', '暂不合并', '退回修改'])
    expect(MERGE_CONFIRM_OPTION_ACTIONS).toEqual([
      { do: 'goto', stage: '合并' },
      { do: 'await' },
      { do: 'goto', stage: '写代码' },
    ])
    expect(MERGE_CONFIRM_OPTIONS).toHaveLength(MERGE_CONFIRM_OPTION_ACTIONS.length)
    expect(MERGE_CONFIRM_CHOICE).toBe('确认合并（推荐）')
    expect(MERGE_CONFIRM_CHOICE_INDEX).toBe(0)
    expect(MERGE_CONFIRM_OPTIONS[MERGE_CONFIRM_CHOICE_INDEX]).toBe(MERGE_CONFIRM_CHOICE)
  })

  it('不可合并卡：选项文案与去向平行，推荐项为第一项（重新检查→原地重跑、退回写代码→写代码、暂不处理→原地等待）', () => {
    expect(MERGE_BLOCKED_CARD_KEY).toBe('merge-blocked')
    expect(MERGE_BLOCKED_CARD_TITLE).toBe('不可合并')
    expect([...MERGE_BLOCKED_OPTIONS]).toEqual(['重新检查（推荐）', '退回写代码', '暂不处理'])
    expect(MERGE_BLOCKED_OPTION_ACTIONS).toEqual([
      { do: 'retry' },
      { do: 'goto', stage: '写代码' },
      { do: 'await' },
    ])
    expect(MERGE_BLOCKED_OPTIONS).toHaveLength(MERGE_BLOCKED_OPTION_ACTIONS.length)
    expect(MERGE_BLOCKED_OPTIONS[MERGE_BLOCKED_CHOICE_INDEX]).toBe('重新检查（推荐）')
  })
})

describe('确认卡正文与 Ask', () => {
  it('正文列齐任务、方案、影响范围、代码评审结论、验收结论与 PR/MR 链接', () => {
    expect(mergeConfirmCardText(confirmInput())).toBe(
      [
        '任务：加登录页',
        '方案：OAuth 登录',
        '影响范围：auth 模块与登录路由',
        '代码评审结论：pass，无阻断项',
        '验收结论：全部通过',
        'PR/MR 链接：https://github.com/acme/demo/pull/12',
      ].join('\n'),
    )
  })

  it('空白字段写「（未提供）」，不留下空标签', () => {
    const text = mergeConfirmCardText(
      confirmInput({
        task: '  ',
        solution: '',
        impact: '\n',
        review: '  ',
        acceptance: '',
        prUrl: ' ',
      }),
    )
    expect(text).toBe(
      [
        '任务：（未提供）',
        '方案：（未提供）',
        '影响范围：（未提供）',
        '代码评审结论：（未提供）',
        '验收结论：（未提供）',
        'PR/MR 链接：（未提供）',
      ].join('\n'),
    )
  })

  it('Ask：带 PR 编号时标题带编号，固定选项/去向与键 merge；省略或 null 编号用基础标题', () => {
    const ask = mergeConfirmAsk(confirmInput({ prNumber: 12 }))
    expect(ask).toEqual({
      title: '确认合并 PR #12',
      text: mergeConfirmCardText(confirmInput({ prNumber: 12 })),
      options: [...MERGE_CONFIRM_OPTIONS],
      optionActions: [...MERGE_CONFIRM_OPTION_ACTIONS],
      key: MERGE_CONFIRM_CARD_KEY,
    })
    expect(mergeConfirmAsk(confirmInput({ prNumber: null })).title).toBe('确认合并')
    expect(mergeConfirmAsk(confirmInput()).title).toBe('确认合并')
  })
})

describe('不可合并卡正文与 Ask', () => {
  it('正文写清不可合并原因（逐条）、平台可合并状态与 PR/MR 链接', () => {
    const text = mergeBlockedCardText(blockedStatus())
    expect(text).toContain('PR/MR 链接：https://github.com/acme/demo/pull/12')
    expect(text).toContain('平台可合并状态：dirty')
    expect(text).toContain('不可合并原因：')
    expect(text).toContain('- 与目标分支存在冲突')
  })

  it('多条原因逐条列出并跳过空白项；无原因或读不到状态时如实说明', () => {
    const multi = mergeBlockedCardText(
      blockedStatus({ reasons: ['冲突', '   ', '缺少必需审批'], mergeableState: 'blocked' }),
    )
    expect(multi).toContain('- 冲突\n- 缺少必需审批')
    expect(multi).not.toContain('-   ')
    expect(multi).toContain('平台可合并状态：blocked')
    const empty = mergeBlockedCardText(blockedStatus({ reasons: [], mergeableState: null }))
    expect(empty).toContain('- 平台未给出具体原因')
    expect(empty).toContain('平台可合并状态：未提供')
  })

  it('Ask：标题「不可合并」、固定选项/去向与键 merge-blocked', () => {
    expect(mergeBlockedAsk(blockedStatus())).toEqual({
      title: MERGE_BLOCKED_CARD_TITLE,
      text: mergeBlockedCardText(blockedStatus()),
      options: [...MERGE_BLOCKED_OPTIONS],
      optionActions: [...MERGE_BLOCKED_OPTION_ACTIONS],
      key: MERGE_BLOCKED_CARD_KEY,
    })
  })
})

describe('确认项识别（供合并护栏复用）', () => {
  it('键 merge 且已答且所选选项为确认合并才算确认项', () => {
    expect(isMergeConfirmCard(answeredCard())).toBe(true)
    // 键不是 merge
    expect(isMergeConfirmCard(answeredCard({ key: MERGE_BLOCKED_CARD_KEY }))).toBe(false)
    // 未答
    expect(isMergeConfirmCard(answeredCard({ status: 'open', optionIndex: null }))).toBe(false)
    // 已答但没有选项下标
    expect(isMergeConfirmCard(answeredCard({ optionIndex: null }))).toBe(false)
    // 选了暂不合并 / 退回修改 / 越界下标
    expect(isMergeConfirmCard(answeredCard({ optionIndex: 1 }))).toBe(false)
    expect(isMergeConfirmCard(answeredCard({ optionIndex: 2 }))).toBe(false)
    expect(isMergeConfirmCard(answeredCard({ optionIndex: 9 }))).toBe(false)
  })
})

describe('确认合并阶段说明', () => {
  it('覆盖读取任务与评审/验收上下文、调用 merge-status、按结果发卡、不自行合并不改历史', () => {
    const text = CONFIRM_MERGE_STAGE_INSTRUCTIONS
    for (const keyword of [
      '任务',
      '方案',
      '影响范围',
      '评审',
      '验收',
      'WORKBENCH_CONNECTOR_CLI',
      'merge-status',
      'mergeable',
      'reasons',
      'ask_user',
      '确认合并（推荐）',
      '暂不合并',
      '退回修改',
      '不可合并',
      '重新检查（推荐）',
      '退回写代码',
      '暂不处理',
      '不自行合并',
      '不改写历史',
      'force push',
    ]) {
      expect(text, keyword).toContain(keyword)
    }
    expect(text).toContain('"merge"')
    expect(text).toContain('"merge-blocked"')
    expect(text).toContain('"goto"')
    expect(text).toContain('"retry"')
    expect(text).toContain('"await"')
    expect(Array.from(text).length).toBeLessThanOrEqual(COMMAND_LIMITS.stageInstructions)
  })

  it('生成的确认卡与不可合并卡 Ask 通过协议回执校验', () => {
    for (const ask of [
      mergeConfirmAsk(confirmInput({ prNumber: 12 })),
      mergeBlockedAsk(blockedStatus()),
    ]) {
      const result = validateInput({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'succeeded', leaseId: 'run-1:1', turn: 1, ask: [ask] },
      })
      expect(result.ok).toBe(true)
    }
  })
})

describe('确认卡 head 提交与合并失败卡', () => {
  it('给出 headSha 时确认卡正文追加「head 提交：<sha>」行；省略或空白时不加（旧卡正文不变）', () => {
    const withHead = mergeConfirmCardText(confirmInput({ headSha: HEAD }))
    expect(withHead).toBe(`${mergeConfirmCardText(confirmInput())}\nhead 提交：${HEAD}`)
    expect(parseMergeConfirmHeadSha(withHead)).toBe(HEAD)
    expect(mergeConfirmCardText(confirmInput({ headSha: null }))).toBe(
      mergeConfirmCardText(confirmInput()),
    )
    expect(mergeConfirmCardText(confirmInput({ headSha: '   ' }))).toBe(
      mergeConfirmCardText(confirmInput()),
    )
  })

  it('parseMergeConfirmHeadSha：无该行、格式不对返回 null；大写归一为小写', () => {
    expect(parseMergeConfirmHeadSha(mergeConfirmCardText(confirmInput()))).toBeNull()
    expect(parseMergeConfirmHeadSha('head 提交：not-a-sha')).toBeNull()
    expect(parseMergeConfirmHeadSha('head 提交：abc123')).toBeNull()
    expect(parseMergeConfirmHeadSha('head 提交：ABCDEF1234567')).toBe('abcdef1234567')
    expect(parseMergeConfirmHeadSha(`x\nhead 提交：${HEAD}\ny`)).toBe(HEAD)
  })

  it('合并失败卡：选项与去向平行（重试合并→原地重跑、退回写代码→写代码、原地等待→原地等待），正文含原因与 PR 链接', () => {
    expect(MERGE_FAILED_CARD_TITLE).toBe('合并失败')
    expect([...MERGE_FAILED_OPTIONS]).toEqual(['重试合并（推荐）', '退回写代码', '原地等待'])
    expect(MERGE_FAILED_OPTION_ACTIONS).toEqual([
      { do: 'retry' },
      { do: 'goto', stage: '写代码' },
      { do: 'await' },
    ])
    expect(MERGE_FAILED_OPTIONS).toHaveLength(MERGE_FAILED_OPTION_ACTIONS.length)
    const text = mergeFailedCardText({
      reasons: ['确认卡未选择确认合并', '  ', 'CI 不通过'],
      prUrl: 'https://github.com/acme/demo/pull/12',
    })
    expect(text).toContain('PR/MR 链接：https://github.com/acme/demo/pull/12')
    expect(text).toContain('失败原因：')
    expect(text).toContain('- 确认卡未选择确认合并\n- CI 不通过')
    expect(text).not.toContain('-   ')
    const ask = mergeFailedAsk({
      reasons: ['确认卡未选择确认合并'],
      prUrl: 'https://github.com/acme/demo/pull/12',
    })
    expect(ask).toEqual({
      title: MERGE_FAILED_CARD_TITLE,
      text: mergeFailedCardText({
        reasons: ['确认卡未选择确认合并'],
        prUrl: 'https://github.com/acme/demo/pull/12',
      }),
      options: [...MERGE_FAILED_OPTIONS],
      optionActions: [...MERGE_FAILED_OPTION_ACTIONS],
    })
    expect(ask.key).toBeUndefined()
    // 无原因 / 无 PR 链接时如实说明
    const bare = mergeFailedCardText({ reasons: [], prUrl: null })
    expect(bare).toContain('- 未给出具体原因')
    expect(bare).toContain('PR/MR 链接：未提供')
    // 空白 PR 链接按未提供处理；首尾空白被去掉
    const blank = mergeFailedCardText({ reasons: ['CI 未通过'], prUrl: '   ' })
    expect(blank).toContain('PR/MR 链接：未提供')
    const padded = mergeFailedCardText({
      reasons: ['CI 未通过'],
      prUrl: '  https://github.com/acme/demo/pull/12  ',
    })
    expect(padded).toContain('PR/MR 链接：https://github.com/acme/demo/pull/12')
  })

  it('合并失败卡 Ask 通过协议回执校验', () => {
    const result = validateInput({
      type: 'run.receipt',
      runId: 'run-1',
      receipt: {
        status: 'succeeded',
        leaseId: 'run-1:1',
        turn: 1,
        ask: [
          mergeFailedAsk({
            reasons: ['head 已变化'],
            prUrl: 'https://github.com/acme/demo/pull/12',
          }),
        ],
      },
    })
    expect(result.ok).toBe(true)
  })
})

describe('卡片正文封顶（不超过协议 ask.text 上限，回执解析不丢 ask）', () => {
  const receiptOf = (ask: ReturnType<typeof mergeFailedAsk>): string =>
    ['```json', JSON.stringify({ ask: [ask] }), '```'].join('\n')

  it('确认卡：字段超长时正文封顶到上限，仍保留 PR/MR 链接行与 head 提交行（可解析）', () => {
    const ask = mergeConfirmAsk(
      confirmInput({
        task: '任务'.repeat(600),
        solution: '方案'.repeat(600),
        impact: '影响'.repeat(600),
        review: '评审'.repeat(600),
        acceptance: '验收'.repeat(600),
        headSha: HEAD,
      }),
    )
    expect(ask.text!.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(ask.text).toContain('PR/MR 链接：https://github.com/acme/demo/pull/12')
    expect(parseMergeConfirmHeadSha(ask.text!)).toBe(HEAD)
    expect(parseMergeConfirmPrUrl(ask.text!)).toBe('https://github.com/acme/demo/pull/12')
    const parsed = parseReceiptBlock(receiptOf(ask))
    expect(parsed?.ask).toHaveLength(1)
    expect(parsed?.ask?.[0].text).toBe(ask.text)

    // 无 head 提交且字段超长：同样封顶，链接行保留
    const noHead = mergeConfirmAsk(
      confirmInput({
        task: '任务'.repeat(600),
        solution: '方案'.repeat(600),
        impact: '影响'.repeat(600),
        review: '评审'.repeat(600),
        acceptance: '验收'.repeat(600),
      }),
    )
    expect(noHead.text!.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(noHead.text).toContain('PR/MR 链接：https://github.com/acme/demo/pull/12')
    expect(noHead.text).not.toContain('head 提交：')
    expect(parseReceiptBlock(receiptOf(noHead))?.ask).toHaveLength(1)

    // 超长 PR 链接也被截断到上限内，head 行仍可解析
    const longUrl = mergeConfirmAsk(
      confirmInput({ prUrl: `https://example.com/${'p'.repeat(3000)}`, headSha: HEAD }),
    )
    expect(longUrl.text!.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(parseMergeConfirmHeadSha(longUrl.text!)).toBe(HEAD)
    expect(parseReceiptBlock(receiptOf(longUrl))?.ask).toHaveLength(1)
  })

  it('不可合并卡：上百条超长原因时正文封顶，写「…等 N 项」，保留链接与状态', () => {
    const reasons = Array.from({ length: 100 }, (_, i) => `原因 ${i} ${'x'.repeat(40)}`)
    const status = blockedStatus({ reasons, mergeableState: 'blocked' })
    const ask = mergeBlockedAsk(status)
    expect(ask.text!.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(ask.text).toContain('PR/MR 链接：https://github.com/acme/demo/pull/12')
    expect(ask.text).toContain('平台可合并状态：blocked')
    expect(ask.text).toContain('…等 100 项')
    expect(parseReceiptBlock(receiptOf(ask))?.ask).toHaveLength(1)
  })

  it('合并失败卡：上百条超长原因时正文封顶，写「…等 N 项」，保留链接行与失败原因行', () => {
    const reasons = Array.from({ length: 100 }, (_, i) => `失败 ${i} ${'y'.repeat(60)}`)
    const ask = mergeFailedAsk({ reasons, prUrl: 'https://github.com/acme/demo/pull/12' })
    expect(ask.text!.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(ask.text).toContain('PR/MR 链接：https://github.com/acme/demo/pull/12')
    expect(ask.text).toContain('失败原因：')
    expect(ask.text).toContain('- 失败 0')
    expect(ask.text).toContain('…等 100 项')
    expect(parseReceiptBlock(receiptOf(ask))?.ask).toHaveLength(1)
    // 单条超长原因也封顶
    const single = mergeFailedAsk({ reasons: ['z'.repeat(5000)], prUrl: null })
    expect(single.text!.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(parseReceiptBlock(receiptOf(single))?.ask).toHaveLength(1)
  })
})

describe('确认卡正文解析 PR 链接', () => {
  it('解析「PR/MR 链接：<url>」；未提供或非链接返回 null', () => {
    expect(parseMergeConfirmPrUrl(mergeConfirmCardText(confirmInput()))).toBe(
      'https://github.com/acme/demo/pull/12',
    )
    expect(parseMergeConfirmPrUrl(mergeConfirmCardText(confirmInput({ prUrl: '' })))).toBeNull()
    expect(parseMergeConfirmPrUrl('PR/MR 链接：not-a-url')).toBeNull()
    expect(parseMergeConfirmPrUrl('没有任何链接')).toBeNull()
  })
})
