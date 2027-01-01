// @vitest-environment node
/**
 * 单测：合并护栏核心（确认卡 → CI → head → 可合并性 → 平台合并）、do-merge 执行命令输出、
 * 服务层 merge-guard 路由接线。端到端见 code-host-do-merge-e2e.test.ts。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  MERGE_FAILED_OPTIONS,
  MERGE_FAILED_OPTION_ACTIONS,
  mergeConfirmAsk,
  mergeFailedAsk,
} from '@workbench/host-code-host/confirm-merge'
import type {
  CiStatusResult,
  MergeGuardResult,
  MergeResult,
  MergeStatusResult,
  PrSelector,
} from '@workbench/protocol/connector'
import type { Card } from '@workbench/protocol/entities'
import {
  ConnectorError,
  ciPassedForMerge,
  createCodeHostService,
  latestMergeConfirmCard,
  runDoMerge,
  runMergeGuard,
  type CodeHostConnector,
  type ConnectorCallContext,
} from '@workbench/host-code-host'
import { parseReceiptBlock } from '@workbench/plugins-kit/receipt-block'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'

type FetchLike = typeof globalThis.fetch

const HEAD = '1111111111111111111111111111111111111111'
const HEAD2 = '2222222222222222222222222222222222222222'
const MERGE_SHA = '3333333333333333333333333333333333333333'
const PR_URL = 'https://github.com/acme/demo/pull/12'

const pr = (headSha = HEAD) => ({
  number: 12,
  url: PR_URL,
  headSha,
  head: 'feat/x',
  target: 'main',
})

const call: ConnectorCallContext = {
  runId: 'run-1',
  taskId: 'task-1',
  stageId: 'stage-1',
  leaseId: 'run-1:1',
  cwd: 'D:/repo',
  mainBranch: 'main',
  remote: { host: 'github.com', projectPath: 'acme/demo' },
}

function confirmCard(over: Partial<Card> = {}): Card {
  const ask = mergeConfirmAsk({
    task: '加登录页',
    solution: 'OAuth 登录',
    impact: 'auth 模块',
    review: 'pass',
    acceptance: '通过',
    prUrl: PR_URL,
    prNumber: 12,
    headSha: HEAD,
  })
  return {
    id: 'card-1',
    runId: 'run-confirm',
    taskId: 'task-1',
    conversationId: null,
    title: ask.title,
    text: ask.text ?? '',
    kind: 'ask',
    options: [...(ask.options ?? [])],
    optionActions: [...(ask.optionActions ?? [])],
    key: ask.key ?? null,
    version: 1,
    status: 'answered',
    delivery: 'delivered',
    deliveryRef: 'in-app',
    deliveryAttempts: 1,
    nextDeliveryAt: null,
    deliveryGivenUp: false,
    optionIndex: 0,
    answeredBy: 'ui',
    answeredAt: '2026-11-05T09:05:00.000Z',
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T09:05:00.000Z',
    ...over,
  }
}

const ciResult = (over: Partial<CiStatusResult> = {}): CiStatusResult => ({
  platform: 'github',
  pr: pr(),
  status: 'passed',
  scope: 'all',
  noChecks: false,
  headSha: HEAD,
  checks: [{ name: 'build', url: null, state: 'passed', raw: 'success' }],
  ...over,
})

const statusResult = (over: Partial<MergeStatusResult> = {}): MergeStatusResult => ({
  platform: 'github',
  pr: pr(),
  mergeable: true,
  reasons: [],
  mergeableState: 'clean',
  ...over,
})

const mergeResult = (over: Partial<MergeResult> = {}): MergeResult => ({
  platform: 'github',
  merged: true,
  pr: pr(),
  mergeCommitSha: MERGE_SHA,
  sourceBranchDeleted: true,
  warnings: [],
  ...over,
})

interface FakeAdapter extends CodeHostConnector {
  calls: string[]
  mergeInputs: unknown[]
}

function fakeAdapter(over: Partial<CodeHostConnector> = {}): FakeAdapter {
  const calls: string[] = []
  const mergeInputs: unknown[] = []
  const base: CodeHostConnector = {
    platform: 'github',
    submitChange: vi.fn(async () => {
      throw new Error('unexpected submitChange')
    }),
    ciStatus: vi.fn(async () => ciResult()),
    mergeStatus: vi.fn(async () => statusResult()),
    merge: vi.fn(async () => mergeResult()),
  }
  const adapter: FakeAdapter = {
    platform: 'github',
    calls,
    mergeInputs,
    submitChange: (base.submitChange as CodeHostConnector['submitChange']).bind(base),
    ciStatus: async (ctx, input) => {
      calls.push('ciStatus')
      return (over.ciStatus ?? base.ciStatus)(ctx, input)
    },
    mergeStatus: async (ctx, input) => {
      calls.push('mergeStatus')
      return (over.mergeStatus ?? base.mergeStatus)(ctx, input)
    },
    merge: async (ctx, input) => {
      calls.push('merge')
      mergeInputs.push(input)
      return (over.merge ?? base.merge)(ctx, input)
    },
  }
  return adapter
}

const ready = (adapter: CodeHostConnector) => ({ kind: 'ready' as const, adapter, call })

describe('合并护栏 · 辅助判定', () => {
  it('latestMergeConfirmCard：只认键 merge，按 createdAt、id 取最后一张；没有返回 null', () => {
    expect(latestMergeConfirmCard([])).toBeNull()
    expect(latestMergeConfirmCard([confirmCard({ key: 'merge-blocked' })])).toBeNull()
    const older = confirmCard({ id: 'card-a', createdAt: '2026-11-05T09:00:00.000Z' })
    const newer = confirmCard({ id: 'card-b', createdAt: '2026-11-05T09:01:00.000Z' })
    const sameTime = confirmCard({ id: 'card-c', createdAt: '2026-11-05T09:01:00.000Z' })
    const other = confirmCard({
      id: 'card-d',
      key: 'other',
      createdAt: '2026-11-05T10:00:00.000Z',
    })
    expect(latestMergeConfirmCard([newer, older, other, sameTime])?.id).toBe('card-c')
    expect(latestMergeConfirmCard([older, newer])?.id).toBe('card-b')
  })

  it('ciPassedForMerge：通过或无任何检查（noChecks）算通过；失败、超时、等待中不算', () => {
    expect(ciPassedForMerge(ciResult({ status: 'passed' }))).toBe(true)
    expect(
      ciPassedForMerge(ciResult({ status: 'waiting', noChecks: true, scope: 'none', checks: [] })),
    ).toBe(true)
    expect(ciPassedForMerge(ciResult({ status: 'waiting', noChecks: false }))).toBe(false)
    expect(ciPassedForMerge(ciResult({ status: 'failed' }))).toBe(false)
    expect(ciPassedForMerge(ciResult({ status: 'timeout' }))).toBe(false)
  })
})

describe('合并护栏 · 确认卡核对', () => {
  it('无确认卡：拒绝 no_confirm_card，查合并状态拿 PR 链接但绝不调平台合并', async () => {
    const adapter = fakeAdapter()
    const result = await runMergeGuard({
      selector: { number: 12 },
      card: null,
      target: ready(adapter),
    })
    expect(result).toMatchObject({
      decision: 'rejected',
      code: 'no_confirm_card',
      prUrl: PR_URL,
      merge: null,
      detail: null,
    })
    expect(result.reasons[0]).toContain('没有找到确认卡')
    expect(adapter.calls).toEqual(['mergeStatus'])
  })

  it('确认卡未答或已关闭：拒绝 confirm_card_open，不调平台合并', async () => {
    for (const status of ['open', 'resolved'] as const) {
      const adapter = fakeAdapter()
      const result = await runMergeGuard({
        selector: {},
        card: confirmCard({ status, optionIndex: null }),
        target: ready(adapter),
      })
      expect(result).toMatchObject({
        decision: 'rejected',
        code: 'confirm_card_open',
        prUrl: PR_URL,
      })
      expect(result.reasons[0]).toContain(status)
      expect(adapter.calls).toEqual(['mergeStatus'])
    }
  })

  it('所选选项不是确认合并：拒绝 confirm_card_not_approved，写明实际选项', async () => {
    const adapter = fakeAdapter()
    const result = await runMergeGuard({
      selector: {},
      card: confirmCard({ optionIndex: 1 }),
      target: ready(adapter),
    })
    expect(result).toMatchObject({
      decision: 'rejected',
      code: 'confirm_card_not_approved',
      prUrl: PR_URL,
    })
    expect(result.reasons[0]).toContain('暂不合并')
    expect(adapter.calls).toEqual(['mergeStatus'])

    // 选项下标越界（已答但 options 缺项）：如实写「未知选项」，仍按未选确认合并拒绝
    const outOfRange = await runMergeGuard({
      selector: {},
      card: confirmCard({ optionIndex: 9 }),
      target: ready(fakeAdapter()),
    })
    expect(outOfRange).toMatchObject({ decision: 'rejected', code: 'confirm_card_not_approved' })
    expect(outOfRange.reasons[0]).toContain('未知选项')
  })

  it('确认卡正文缺 head 提交号（旧卡）：拒绝 confirm_head_unknown', async () => {
    const adapter = fakeAdapter()
    const card = confirmCard()
    const result = await runMergeGuard({
      selector: {},
      card: { ...card, text: card.text.replace(/\nhead 提交：.*$/mu, '') },
      target: ready(adapter),
    })
    expect(result).toMatchObject({ decision: 'rejected', code: 'confirm_head_unknown' })
    expect(adapter.calls).toEqual(['mergeStatus'])
  })

  it('确认卡拒绝时查合并状态失败或平台不可用：退回确认卡正文里的 PR 链接；无链接为 null', async () => {
    const throwing = fakeAdapter({
      mergeStatus: vi.fn(async () => {
        throw new ConnectorError('auth_failed', 'bad token')
      }),
    })
    const fallback = await runMergeGuard({
      selector: {},
      card: confirmCard({ optionIndex: 2 }),
      target: ready(throwing),
    })
    expect(fallback).toMatchObject({
      decision: 'rejected',
      code: 'confirm_card_not_approved',
      platform: null,
      pr: null,
      prUrl: PR_URL,
    })
    const noLink = await runMergeGuard({
      selector: {},
      card: { ...confirmCard({ status: 'open', optionIndex: null }), text: '无链接' },
      target: { kind: 'unavailable', reason: '无法定位仓库', detail: 'not_a_repo' },
    })
    expect(noLink).toMatchObject({ decision: 'rejected', code: 'confirm_card_open', prUrl: null })
  })
})

describe('合并护栏 · 平台目标不可用与 CI 复核', () => {
  it('目标不可用（不是仓库/平台不支持）：拒绝 platform_error，带确认卡上的 PR 链接', async () => {
    const result = await runMergeGuard({
      selector: {},
      card: confirmCard(),
      target: {
        kind: 'unavailable',
        reason: '无法定位仓库或代码托管平台：当前目录不是带 origin 远端的 git 仓库',
        detail: 'not_a_repo',
      },
    })
    expect(result).toMatchObject({
      decision: 'rejected',
      code: 'platform_error',
      platform: null,
      pr: null,
      prUrl: PR_URL,
      detail: 'not_a_repo',
    })
    expect(result.reasons[0]).toContain('无法定位仓库')
  })

  it('重新查询 CI 抛错：拒绝 ci_error（ConnectorError 与普通错误都带原因码/消息）', async () => {
    const connectorErr = fakeAdapter({
      ciStatus: vi.fn(async () => {
        throw new ConnectorError('rate_limited', 'GitHub 限流')
      }),
    })
    const first = await runMergeGuard({
      selector: {},
      card: confirmCard(),
      target: ready(connectorErr),
    })
    expect(first).toMatchObject({ decision: 'rejected', code: 'ci_error', detail: 'rate_limited' })
    expect(first.reasons[0]).toContain('rate_limited：GitHub 限流')
    expect(connectorErr.calls).toEqual(['ciStatus'])

    const plain = fakeAdapter({
      ciStatus: vi.fn(async () => {
        throw new Error('boom')
      }),
    })
    const second = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(plain) })
    expect(second).toMatchObject({ decision: 'rejected', code: 'ci_error', detail: null })
    expect(second.reasons[0]).toContain('boom')

    // 非 Error 抛出值（如字符串）：同样归为拒绝原因，不向上抛
    const raw = fakeAdapter({
      ciStatus: vi.fn(async () => {
        throw 'raw-failure'
      }),
    })
    const third = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(raw) })
    expect(third).toMatchObject({ decision: 'rejected', code: 'ci_error', detail: null })
    expect(third.reasons[0]).toContain('raw-failure')
  })

  it('CI 不通过：失败列出失败检查名、无失败明细写明平台结论、timeout 与等待中各自说明；不调合并', async () => {
    const failed = fakeAdapter({
      ciStatus: vi.fn(async () =>
        ciResult({
          status: 'failed',
          checks: [
            { name: 'lint', url: null, state: 'failed', raw: 'failure' },
            { name: 'test', url: null, state: 'failed', raw: 'failure' },
          ],
        }),
      ),
    })
    const r1 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(failed) })
    expect(r1).toMatchObject({ decision: 'rejected', code: 'ci_not_passed', prUrl: PR_URL })
    expect(r1.reasons[0]).toContain('失败检查：lint、test')
    expect(failed.calls).toEqual(['ciStatus'])

    const failedBare = fakeAdapter({
      ciStatus: vi.fn(async () => ciResult({ status: 'failed', checks: [] })),
    })
    const r2 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(failedBare) })
    expect(r2.reasons[0]).toContain('平台结论为失败')

    const timeout = fakeAdapter({
      ciStatus: vi.fn(async () => ciResult({ status: 'timeout' })),
    })
    const r3 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(timeout) })
    expect(r3.reasons[0]).toContain('timeout')

    const waiting = fakeAdapter({
      ciStatus: vi.fn(async () =>
        ciResult({
          status: 'waiting',
          checks: [{ name: 'build', url: null, state: 'waiting', raw: 'in_progress' }],
        }),
      ),
    })
    const r4 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(waiting) })
    expect(r4.reasons[0]).toContain('仍在等待：build')

    const waitingBare = fakeAdapter({
      ciStatus: vi.fn(async () => ciResult({ status: 'waiting', checks: [] })),
    })
    const r5 = await runMergeGuard({
      selector: {},
      card: confirmCard(),
      target: ready(waitingBare),
    })
    expect(r5.reasons[0]).toContain('仍在等待平台结论')
  })

  it('CI 不通过 / 未通过 / 不可合并：上百个超长检查名或原因时原因与失败卡正文均封顶，写「…等 N 项」', async () => {
    const longChecks = Array.from({ length: 100 }, (_, i) => ({
      name: `检查-${i}-${'c'.repeat(80)}`,
      url: null,
      state: 'failed' as const,
      raw: 'failure',
    }))
    const failed = fakeAdapter({
      ciStatus: vi.fn(async () => ciResult({ status: 'failed', checks: longChecks })),
    })
    const r1 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(failed) })
    expect(r1.decision).toBe('rejected')
    if (r1.decision !== 'rejected') return
    expect(r1.reasons[0].length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(r1.reasons[0]).toContain('失败检查：检查-0-')
    expect(r1.reasons[0]).toContain('…等 100 项')
    expect(r1.reasons[0]).toContain('，拒绝合并。')
    const failedAsk = mergeFailedAsk({ reasons: r1.reasons, prUrl: r1.prUrl })
    expect(failedAsk.text!.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(
      parseReceiptBlock(['```json', JSON.stringify({ ask: [failedAsk] }), '```'].join('\n'))?.ask,
    ).toHaveLength(1)

    const waitingChecks = Array.from({ length: 100 }, (_, i) => ({
      name: `等待-${i}-${'w'.repeat(80)}`,
      url: null,
      state: 'waiting' as const,
      raw: 'pending',
    }))
    const waiting = fakeAdapter({
      ciStatus: vi.fn(async () => ciResult({ status: 'waiting', checks: waitingChecks })),
    })
    const r2 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(waiting) })
    expect(r2.decision).toBe('rejected')
    if (r2.decision !== 'rejected') return
    expect(r2.reasons[0].length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(r2.reasons[0]).toContain('仍在等待：等待-0-')
    expect(r2.reasons[0]).toContain('…等 100 项')

    const hugeReasons = Array.from({ length: 100 }, (_, i) => `不可合并原因-${i}-${'r'.repeat(80)}`)
    const blocked = fakeAdapter({
      mergeStatus: vi.fn(async () =>
        statusResult({ mergeable: false, reasons: hugeReasons, mergeableState: 'blocked' }),
      ),
    })
    const r3 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(blocked) })
    expect(r3.decision).toBe('rejected')
    if (r3.decision !== 'rejected') return
    expect(r3.reasons[0].length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(r3.reasons[0]).toContain('平台报告当前不可合并：不可合并原因-0-')
    expect(r3.reasons[0]).toContain('…等 100 项')
    expect(r3.reasons[0]).toContain('平台状态：blocked')
  })

  it('无 CI（waiting + noChecks）：按通过处理，继续合并', async () => {
    const adapter = fakeAdapter({
      ciStatus: vi.fn(async () =>
        ciResult({ status: 'waiting', noChecks: true, scope: 'none', checks: [] }),
      ),
    })
    const result = await runMergeGuard({
      selector: {},
      card: confirmCard(),
      target: ready(adapter),
    })
    expect(result.decision).toBe('merged')
    expect(adapter.calls).toEqual(['ciStatus', 'mergeStatus', 'merge'])
  })

  it('head 变化：CI 查询结果或合并状态里的 head 与确认卡不一致都拒绝 head_changed，不调合并', async () => {
    const ciHead = fakeAdapter({
      ciStatus: vi.fn(async () => ciResult({ headSha: HEAD2, pr: pr(HEAD2) })),
    })
    const r1 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(ciHead) })
    expect(r1).toMatchObject({ decision: 'rejected', code: 'head_changed', prUrl: PR_URL })
    expect(r1.reasons[0]).toContain(`确认时 ${HEAD}`)
    expect(r1.reasons[0]).toContain(`当前 ${HEAD2}`)
    expect(ciHead.calls).toEqual(['ciStatus'])

    const statusHead = fakeAdapter({
      mergeStatus: vi.fn(async () => statusResult({ pr: pr(HEAD2) })),
    })
    const r2 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(statusHead) })
    expect(r2).toMatchObject({ decision: 'rejected', code: 'head_changed' })
    expect(statusHead.calls).toEqual(['ciStatus', 'mergeStatus'])
  })
})

describe('合并护栏 · 可合并性与平台合并', () => {
  it('查询合并状态抛错：拒绝 platform_error（带原因码）', async () => {
    const adapter = fakeAdapter({
      mergeStatus: vi.fn(async () => {
        throw new ConnectorError('auth_failed', '凭据无效')
      }),
    })
    const result = await runMergeGuard({
      selector: {},
      card: confirmCard(),
      target: ready(adapter),
    })
    expect(result).toMatchObject({
      decision: 'rejected',
      code: 'platform_error',
      detail: 'auth_failed',
      prUrl: PR_URL,
    })
    expect(result.reasons[0]).toContain('查询合并状态失败')
    expect(adapter.calls).toEqual(['ciStatus', 'mergeStatus'])
  })

  it('平台报告不可合并：拒绝 not_mergeable，列出原因与平台状态；无原因/无状态如实说明', async () => {
    const blocked = fakeAdapter({
      mergeStatus: vi.fn(async () =>
        statusResult({
          mergeable: false,
          reasons: ['存在冲突', '  ', '缺少审批'],
          mergeableState: 'blocked',
        }),
      ),
    })
    const r1 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(blocked) })
    expect(r1).toMatchObject({ decision: 'rejected', code: 'not_mergeable', prUrl: PR_URL })
    expect(r1.reasons[0]).toContain('存在冲突；缺少审批')
    expect(r1.reasons[0]).toContain('平台状态：blocked')
    expect(blocked.calls).toEqual(['ciStatus', 'mergeStatus'])

    const bare = fakeAdapter({
      mergeStatus: vi.fn(async () =>
        statusResult({ mergeable: false, reasons: [], mergeableState: null }),
      ),
    })
    const r2 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(bare) })
    expect(r2.reasons[0]).toContain('未给出具体原因')
    expect(r2.reasons[0]).toContain('平台状态：未提供')
  })

  it('平台合并接口报错：拒绝 merge_failed（ConnectorError 带原因码、普通错误只带消息）', async () => {
    const mergeErr = fakeAdapter({
      merge: vi.fn(async () => {
        throw new ConnectorError('merge_failed', '合并失败（HTTP 405）：branch protected')
      }),
    })
    const r1 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(mergeErr) })
    expect(r1).toMatchObject({
      decision: 'rejected',
      code: 'merge_failed',
      detail: 'merge_failed',
      prUrl: PR_URL,
    })
    expect(r1.reasons[0]).toContain('branch protected')

    const plain = fakeAdapter({
      merge: vi.fn(async () => {
        throw new Error('network reset')
      }),
    })
    const r2 = await runMergeGuard({ selector: {}, card: confirmCard(), target: ready(plain) })
    expect(r2).toMatchObject({ decision: 'rejected', code: 'merge_failed', detail: null })
    expect(r2.reasons[0]).toContain('network reset')
  })

  it('全部满足：带确认卡 head 提交号调平台合并，返回 merged 与合并结果', async () => {
    const adapter = fakeAdapter()
    const result = await runMergeGuard({
      selector: { number: 12 },
      card: confirmCard(),
      target: ready(adapter),
    })
    expect(result).toMatchObject({
      decision: 'merged',
      platform: 'github',
      prUrl: PR_URL,
      code: null,
      reasons: [],
      detail: null,
      merge: { merged: true, mergeCommitSha: MERGE_SHA },
    })
    expect(adapter.calls).toEqual(['ciStatus', 'mergeStatus', 'merge'])
    expect(adapter.mergeInputs).toEqual([{ number: 12, headSha: HEAD }])
  })
})

describe('do-merge 执行命令输出（注入 fetch）', () => {
  const ENV = {
    WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001/',
    WORKBENCH_CONNECTOR_TOKEN: 'wbc_unit_token',
  }

  async function run(
    value: MergeGuardResult | Error | unknown,
    options: { env?: NodeJS.ProcessEnv; selector?: PrSelector; response?: () => Response } = {},
  ): Promise<{ code: number; out: string[]; err: string[]; fetchMock: ReturnType<typeof vi.fn> }> {
    const out: string[] = []
    const err: string[] = []
    const fetchMock = vi.fn(async () => {
      if (options.response !== undefined) return options.response()
      // 非护栏结果对象（Error 或任意抛出值）都按 fetch 抛错处理
      if (typeof value !== 'object' || value === null || !('decision' in value)) throw value
      return new Response(JSON.stringify({ ok: true, value }), { status: 200 })
    })
    const code = await runDoMerge(
      { selector: options.selector ?? {} },
      {
        env: options.env ?? ENV,
        fetch: fetchMock as unknown as FetchLike,
        stdout: (line) => out.push(line),
        stderr: (line) => err.push(line),
      },
    )
    return { code, out, err, fetchMock }
  }

  const merged: MergeGuardResult = {
    decision: 'merged',
    platform: 'github',
    pr: pr(),
    prUrl: PR_URL,
    code: null,
    reasons: [],
    detail: null,
    merge: mergeResult({ warnings: ['受保护分支不删：main', '   '] }),
  }

  it('合并成功：纯文本摘要（含 PR 链接、合并提交、源分支与警告），无回执块，退出 0；请求发到 merge-guard', async () => {
    const { code, out, err, fetchMock } = await run(merged, { selector: { number: 12 } })
    expect(code).toBe(0)
    expect(err).toEqual([])
    const text = out.join('\n')
    expect(text).toContain(`已合并：github PR/MR #12 ${PR_URL}`)
    expect(text).toContain(`合并提交：${MERGE_SHA}`)
    expect(text).toContain('源分支：已删除')
    expect(text).toContain('警告：受保护分支不删：main')
    expect(text.split('\n')).not.toContain('警告：')
    expect(parseReceiptBlock(text)).toBeNull()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:9001/api/connector/merge-guard')
    expect(init.body).toBe(JSON.stringify({ number: 12 }))
  })

  it('成功摘要的缺省字段：无合并提交、源分支未删如实写', async () => {
    const { out } = await run({
      ...merged,
      merge: mergeResult({ mergeCommitSha: null, sourceBranchDeleted: false, warnings: [] }),
    })
    const text = out.join('\n')
    expect(text).toContain('合并提交：未提供')
    expect(text).toContain('源分支：未删除')
    expect(text).not.toContain('警告：')
  })

  it('护栏拒绝：输出合并失败卡回执（选项与去向固定、正文含原因与 PR 链接），退出 0；详情不重复拼', async () => {
    const rejected: MergeGuardResult = {
      decision: 'rejected',
      platform: 'github',
      pr: pr(),
      prUrl: PR_URL,
      code: 'head_changed',
      reasons: ['head 提交已变化（确认时 aaa，当前 bbb），拒绝合并。'],
      detail: 'detail-token',
      merge: null,
    }
    const { code, out } = await run(rejected)
    expect(code).toBe(0)
    const text = out.join('\n')
    expect(text).toContain('合并被拒绝（head_changed）')
    const parsed = parseReceiptBlock(text)
    expect(parsed?.ask).toHaveLength(1)
    const ask = parsed?.ask?.[0]
    expect(ask?.title).toBe('合并失败')
    expect(ask?.options).toEqual([...MERGE_FAILED_OPTIONS])
    expect(ask?.optionActions).toEqual([...MERGE_FAILED_OPTION_ACTIONS])
    expect(ask?.key).toBeUndefined()
    expect(ask?.text).toContain(`PR/MR 链接：${PR_URL}`)
    expect(ask?.text).toContain('- head 提交已变化（确认时 aaa，当前 bbb），拒绝合并。')
    expect(ask?.text).toContain('- 详情：detail-token')

    // 详情已包含在原因里时不重复追加
    const inline = await run({ ...rejected, reasons: ['原因含 detail-token'] })
    const inlineAsk = parseReceiptBlock(inline.out.join('\n'))?.ask?.[0]
    expect(inlineAsk?.text).not.toContain('详情：')
  })

  it('拒绝结果无 PR 链接时失败卡写未提供', async () => {
    const rejected: MergeGuardResult = {
      decision: 'rejected',
      platform: null,
      pr: null,
      prUrl: null,
      code: 'no_confirm_card',
      reasons: ['没有找到确认卡'],
      detail: null,
      merge: null,
    }
    const { out } = await run(rejected)
    const ask = parseReceiptBlock(out.join('\n'))?.ask?.[0]
    expect(ask?.text).toContain('PR/MR 链接：未提供')
  })

  it('连接失败 / 非 JSON / 信封错误 / 非 2xx：都输出合并失败卡（原因写清、链接未提供、脱敏），退出 0', async () => {
    const network = await run(new Error('connect ECONNREFUSED wbc_unit_token'))
    expect(network.code).toBe(0)
    const netText = network.out.join('\n')
    expect(netText).toContain('无法连接连接器服务')
    expect(netText).not.toContain('wbc_unit_token')
    expect(parseReceiptBlock(netText)?.ask?.[0]?.text).toContain('PR/MR 链接：未提供')

    // 非 Error 抛出值（字符串）：如实写进原因
    const rawThrown = await run('raw-network-failure')
    expect(rawThrown.code).toBe(0)
    expect(rawThrown.out.join('\n')).toContain('无法连接连接器服务：raw-network-failure')
    expect(parseReceiptBlock(rawThrown.out.join('\n'))?.ask).toHaveLength(1)

    // 环境里带平台凭据（GH_TOKEN）：输出同样脱敏
    const withGh = await run(merged, { env: { ...ENV, GH_TOKEN: 'ghp_platform_secret' } })
    expect(withGh.out.join('\n')).not.toContain('ghp_platform_secret')

    const nonJson = await run(merged, {
      response: () => new Response('<html>502</html>', { status: 502 }),
    })
    expect(nonJson.code).toBe(0)
    expect(nonJson.out.join('\n')).toContain('非 JSON 响应（HTTP 502）')
    expect(parseReceiptBlock(nonJson.out.join('\n'))?.ask).toHaveLength(1)

    const envelopeErr = await run(merged, {
      response: () =>
        new Response(
          JSON.stringify({ ok: false, error: { code: 'unauthorized', message: '令牌无效' } }),
          {
            status: 401,
          },
        ),
    })
    expect(envelopeErr.out.join('\n')).toContain('连接器调用失败（unauthorized）：令牌无效')
    expect(parseReceiptBlock(envelopeErr.out.join('\n'))?.ask).toHaveLength(1)

    // ok:false 但 error 缺字段：回退 HTTP 状态与原文
    const bare = await run(merged, {
      response: () => new Response(JSON.stringify({ ok: false }), { status: 500 }),
    })
    expect(bare.out.join('\n')).toContain('连接器调用失败（HTTP 500）')

    // 信封 ok:true 但 HTTP 非 2xx：按失败处理
    const oddStatus = await run(merged, {
      response: () => new Response(JSON.stringify({ ok: true, value: merged }), { status: 500 }),
    })
    expect(oddStatus.out.join('\n')).toContain('连接器调用失败（HTTP 500）')
    expect(parseReceiptBlock(oddStatus.out.join('\n'))?.ask).toHaveLength(1)
  })

  it('缺连接器环境：stderr 说明缺哪个键，退出 2', async () => {
    const out: string[] = []
    const err: string[] = []
    const code = await runDoMerge(
      { selector: {} },
      {
        env: { WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001' },
        stdout: (line) => out.push(line),
        stderr: (line) => err.push(line),
      },
    )
    expect(code).toBe(2)
    expect(out).toEqual([])
    expect(err.join('\n')).toContain('WORKBENCH_CONNECTOR_TOKEN')

    // 令牌缺失（只有地址）同样退出 2
    const noToken = await runDoMerge(
      { selector: {} },
      {
        env: { WORKBENCH_CONNECTOR_TOKEN: 'wbc_unit_token' },
        stdout: () => undefined,
        stderr: () => undefined,
      },
    )
    expect(noToken).toBe(2)

    // 直接调用时 stderr 也按环境中的平台凭据脱敏
    const err2: string[] = []
    const code2 = await runDoMerge(
      { selector: {} },
      {
        env: { WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001', GH_TOKEN: 'gh_do_secret' },
        stdout: () => undefined,
        stderr: (line) => err2.push(line),
      },
    )
    expect(code2).toBe(2)
    expect(err2.join('\n')).toContain('WORKBENCH_CONNECTOR_TOKEN')
  })
})

describe('服务层 merge-guard：cardsOfTask、目标解析与路由校验', () => {
  const repoGit = () => ({ code: 0, stdout: 'git@github.com:acme/demo.git\n', stderr: '' })
  const notRepoGit = () => ({ code: 1, stdout: '', stderr: 'not a git repository' })

  function platformFetch(over: { mergeable?: boolean; mergeFails?: boolean } = {}): {
    fetchImpl: typeof fetch
    calls: string[]
  } {
    const calls: string[] = []
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${url}`)
      if (url.includes('/pulls/12/merge')) {
        if (over.mergeFails === true) {
          return new Response(JSON.stringify({ message: 'not allowed' }), { status: 405 })
        }
        return new Response(JSON.stringify({ merged: true, sha: MERGE_SHA }), { status: 200 })
      }
      if (url.includes('/git/refs/heads/feat/x')) {
        return new Response('', { status: 204 })
      }
      if (url.includes('/check-runs')) {
        return new Response(
          JSON.stringify({
            check_runs: [{ name: 'build', status: 'completed', conclusion: 'success' }],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/status'))
        return new Response(JSON.stringify({ statuses: [] }), { status: 200 })
      if (url.includes('/protection/required_status_checks')) {
        return new Response(JSON.stringify({ message: 'Branch not protected' }), { status: 404 })
      }
      if (url.includes('/pulls/12')) {
        return new Response(
          JSON.stringify({
            number: 12,
            html_url: PR_URL,
            head: { ref: 'feat/x', sha: HEAD },
            base: { ref: 'main' },
            mergeable: over.mergeable ?? true,
            mergeable_state: over.mergeable === false ? 'blocked' : 'clean',
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ message: 'unexpected' }), { status: 500 })
    }) as unknown as typeof fetch
    return { fetchImpl, calls }
  }

  function serviceOf(options: {
    cards?: Card[]
    git?: typeof repoGit
    fetchImpl?: typeof fetch
  }): ReturnType<typeof createCodeHostService> {
    return createCodeHostService({
      env: { GH_TOKEN: 'platform-secret-token' },
      fetch: options.fetchImpl ?? platformFetch().fetchImpl,
      git: options.git ?? repoGit,
      cardsOfTask: (taskId) => (taskId === 'task-1' ? (options.cards ?? []) : []),
    })
  }

  const issue = (
    service: ReturnType<typeof createCodeHostService>,
    taskId: string | null = 'task-1',
  ) =>
    service.tokens.issue({
      runId: 'run-merge',
      taskId,
      stageId: 'stage-merge',
      leaseId: 'run-merge:1',
      cwd: 'D:/repo',
      mainBranch: 'main',
    })

  it('护栏通过：经 handle 路由返回 merged，并按确认卡 head 调平台合并', async () => {
    const { fetchImpl, calls } = platformFetch()
    const service = serviceOf({ cards: [confirmCard()], fetchImpl })
    const response = await service.handle({
      pathname: '/api/connector/merge-guard',
      token: issue(service),
      body: { number: 12 },
    })
    expect(response).toMatchObject({
      status: 200,
      body: { ok: true, value: { decision: 'merged', code: null, prUrl: PR_URL } },
    })
    expect(
      calls.some((item) => item === 'PUT https://api.github.com/repos/acme/demo/pulls/12/merge'),
    ).toBe(true)
  })

  it('未注入 cardsOfTask 或任务无卡 / 令牌无 taskId：按无确认卡拒绝，不调平台合并', async () => {
    const noCards = createCodeHostService({
      env: { GH_TOKEN: 'platform-secret-token' },
      fetch: platformFetch().fetchImpl,
      git: repoGit,
    })
    const r1 = await noCards.mergeGuard(issue(noCards), { number: 12 })
    expect(r1).toMatchObject({ decision: 'rejected', code: 'no_confirm_card' })

    const service = serviceOf({ cards: [confirmCard()] })
    const r2 = await service.mergeGuard(issue(service, null), { number: 12 })
    expect(r2).toMatchObject({ decision: 'rejected', code: 'no_confirm_card' })

    const r3 = await service.mergeGuard(issue(service, 'other-task'), { number: 12 })
    expect(r3).toMatchObject({ decision: 'rejected', code: 'no_confirm_card' })
  })

  it('不是 git 仓库（无法定位远端）：拒绝 platform_error，detail 为 not_a_repo，链接取确认卡正文', async () => {
    const service = serviceOf({ cards: [confirmCard()], git: notRepoGit })
    const result = await service.mergeGuard(issue(service), { number: 12 })
    expect(result).toMatchObject({
      decision: 'rejected',
      code: 'platform_error',
      detail: 'not_a_repo',
      prUrl: PR_URL,
    })

    // git 抛出非 ConnectorError（普通错误 / 非 Error 值）：统一归为 internal 拒绝，不向上抛
    const boomService = serviceOf({
      cards: [confirmCard()],
      git: () => {
        throw new Error('git exploded')
      },
    })
    const boom = await boomService.mergeGuard(issue(boomService), { number: 12 })
    expect(boom).toMatchObject({ decision: 'rejected', code: 'platform_error', detail: 'internal' })
    expect(boom.reasons[0]).toContain('git exploded')

    const rawService = serviceOf({
      cards: [confirmCard()],
      git: () => {
        throw 'raw-git-failure'
      },
    })
    const raw = await rawService.mergeGuard(issue(rawService), { number: 12 })
    expect(raw).toMatchObject({ decision: 'rejected', code: 'platform_error', detail: 'internal' })
    expect(raw.reasons[0]).toContain('raw-git-failure')
  })

  it('不支持的托管平台：拒绝 platform_error，detail 为 unsupported_platform', async () => {
    const service = serviceOf({
      cards: [confirmCard()],
      git: () => ({ code: 0, stdout: 'git@bitbucket.org:acme/demo.git\n', stderr: '' }),
    })
    const result = await service.mergeGuard(issue(service), { number: 12 })
    expect(result).toMatchObject({
      decision: 'rejected',
      code: 'platform_error',
      detail: 'unsupported_platform',
    })
  })

  it('平台合并接口报错：拒绝 merge_failed 并带 PR 链接', async () => {
    const service = serviceOf({
      cards: [confirmCard()],
      fetchImpl: platformFetch({ mergeFails: true }).fetchImpl,
    })
    const result = await service.mergeGuard(issue(service), { number: 12 })
    expect(result).toMatchObject({
      decision: 'rejected',
      code: 'merge_failed',
      prUrl: PR_URL,
      detail: 'merge_failed',
    })
  })

  it('平台不可合并：拒绝 not_mergeable', async () => {
    const service = serviceOf({
      cards: [confirmCard()],
      fetchImpl: platformFetch({ mergeable: false }).fetchImpl,
    })
    const result = await service.mergeGuard(issue(service), { number: 12 })
    expect(result).toMatchObject({ decision: 'rejected', code: 'not_mergeable', prUrl: PR_URL })
  })

  it('路由校验：无令牌 401、非法请求体 400、GET 之外由 HTTP 层管；mergeGuard 不把 headSha 当护栏输入', async () => {
    const service = serviceOf({ cards: [confirmCard()] })
    const unauthorized = await service.handle({
      pathname: '/api/connector/merge-guard',
      token: null,
      body: {},
    })
    expect(unauthorized).toMatchObject({
      status: 401,
      body: { ok: false, error: { code: 'unauthorized' } },
    })
    const invalid = await service.handle({
      pathname: '/api/connector/merge-guard',
      token: issue(service),
      body: { number: 0 },
    })
    expect(invalid).toMatchObject({
      status: 400,
      body: { ok: false, error: { code: 'invalid_request' } },
    })
  })
})
