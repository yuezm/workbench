// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  MERGE_BLOCKED_CARD_KEY,
  MERGE_BLOCKED_OPTIONS,
  MERGE_BLOCKED_OPTION_ACTIONS,
  MERGE_CONFIRM_CARD_KEY,
  MERGE_CONFIRM_OPTIONS,
  MERGE_CONFIRM_OPTION_ACTIONS,
  isMergeConfirmCard,
  mergeBlockedAsk,
  mergeConfirmAsk,
} from '@workbench/host-code-host/confirm-merge'
import type { Ask } from '@workbench/protocol/inputs'
import type { MergeStatusResult } from '@workbench/protocol/connector'
import { runCodeHostCli } from '@workbench/host-code-host/cli'
import { mergeToolReceiptBlock, stagedToolInput } from '@workbench/plugins-kit/mcp-tools'
import { parseReceiptBlock } from '@workbench/plugins-kit/receipt-block'

type FetchLike = typeof globalThis.fetch

const CLI_ENV = {
  WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001/',
  WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret',
}

const runMergeStatus = async (
  argv: string[],
  value: MergeStatusResult,
): Promise<{ code: number; out: string[]; err: string[] }> => {
  const out: string[] = []
  const err: string[] = []
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ ok: true, value }), { status: 200 }),
  )
  const code = await runCodeHostCli(argv, {
    env: CLI_ENV,
    fetch: fetchMock as unknown as FetchLike,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  })
  return { code, out, err }
}

const mergeableStatus: MergeStatusResult = {
  platform: 'github',
  pr: {
    number: 12,
    url: 'https://github.com/acme/demo/pull/12',
    headSha: 'abc123',
    head: 'feat/x',
    target: 'main',
  },
  mergeable: true,
  reasons: [],
  mergeableState: 'clean',
}

const blockedStatus: MergeStatusResult = {
  ...mergeableStatus,
  mergeable: false,
  reasons: ['ci 检查未通过', '存在冲突文件'],
  mergeableState: 'blocked',
}

/** 模拟智能体按阶段说明把 merge-status 的 stdout 交给卡片构造，再经 ask_user 工具发卡。 */
const askViaTool = (ask: Ask): ReturnType<typeof stagedToolInput> =>
  stagedToolInput('ask_user', {
    title: ask.title,
    text: ask.text,
    options: [...(ask.options ?? [])],
    optionActions: ask.optionActions,
    key: ask.key,
  })

const cardOf = (ask: Ask) => ({
  key: ask.key ?? null,
  status: 'answered' as const,
  optionIndex: 0,
  options: ask.options ?? [],
})

describe('确认合并阶段：merge-status 假平台输出与发卡组合', () => {
  it('可合并：CLI 输出 mergeable=true / reasons=[] / mergeableState / pr 链接，组装确认卡并经工具与回执解析原样透传', async () => {
    const result = await runMergeStatus(['merge-status', '--pr', '12'], mergeableStatus)
    expect(result.code).toBe(0)
    expect(result.err).toEqual([])
    const status = JSON.parse(result.out.join('\n')) as MergeStatusResult
    expect(status).toEqual(mergeableStatus)
    expect(`${result.out.join('\n')}`).not.toContain('wbc_secret')

    const ask = mergeConfirmAsk({
      task: '接入确认合并阶段',
      solution: '调用 merge-status 后发不过期确认卡',
      impact: 'packages/core/protocol、packages/host/code-host',
      review: '通过，无阻断项',
      acceptance: '通过，pnpm gate:edit 退出码 0',
      prUrl: status.pr.url,
      prNumber: status.pr.number,
    })
    expect(ask.key).toBe(MERGE_CONFIRM_CARD_KEY)
    expect(ask.title).toBe('确认合并 PR #12')
    expect(ask.text).toContain(status.pr.url)
    expect(ask.options).toEqual([...MERGE_CONFIRM_OPTIONS])
    expect(ask.optionActions).toEqual([...MERGE_CONFIRM_OPTION_ACTIONS])

    // ask_user 工具 → 回执块 → 回执解析：键、选项、去向逐字保留
    const staged = askViaTool(ask)
    expect(staged.dropped).toEqual([])
    const merged = mergeToolReceiptBlock({}, 'ask_user', staged.block ?? {})
    const parsed = parseReceiptBlock(['```json', JSON.stringify(merged), '```'].join('\n'))
    expect(parsed?.ask).toEqual([ask])
    // 合并护栏判据：选「确认合并（推荐）」才算确认
    expect(isMergeConfirmCard(cardOf(parsed?.ask?.[0] as Ask))).toBe(true)
  })

  it('不可合并：CLI 输出 mergeable=false / reasons / mergeableState / pr 链接，组装不可合并卡（不发确认卡）并透传', async () => {
    const result = await runMergeStatus(['merge-status', '--pr', '12'], blockedStatus)
    expect(result.code).toBe(0)
    const status = JSON.parse(result.out.join('\n')) as MergeStatusResult
    expect(status).toEqual(blockedStatus)
    expect(status.mergeable).toBe(false)
    expect(status.reasons).toEqual(['ci 检查未通过', '存在冲突文件'])
    expect(status.mergeableState).toBe('blocked')

    const ask = mergeBlockedAsk(status)
    expect(ask.key).toBe(MERGE_BLOCKED_CARD_KEY)
    expect(ask.key).not.toBe(MERGE_CONFIRM_CARD_KEY)
    expect(ask.title).toBe('不可合并')
    expect(ask.text).toContain(status.pr.url)
    expect(ask.text).toContain('- ci 检查未通过')
    expect(ask.text).toContain('- 存在冲突文件')
    expect(ask.text).toContain('平台可合并状态：blocked')
    expect(ask.options).toEqual([...MERGE_BLOCKED_OPTIONS])
    expect(ask.optionActions).toEqual([...MERGE_BLOCKED_OPTION_ACTIONS])

    const staged = askViaTool(ask)
    expect(staged.dropped).toEqual([])
    const merged = mergeToolReceiptBlock({}, 'ask_user', staged.block ?? {})
    const parsed = parseReceiptBlock(['```json', JSON.stringify(merged), '```'].join('\n'))
    expect(parsed?.ask).toEqual([ask])
    // 不可合并卡不是确认卡：即使已答也不算确认项
    expect(isMergeConfirmCard(cardOf(parsed?.ask?.[0] as Ask))).toBe(false)
  })
})
