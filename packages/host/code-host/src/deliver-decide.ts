import type {
  MergeGuardRejectCode,
  MergeGuardResult,
  MergeStatusResult,
  MergeResult,
} from '@workbench/protocol/connector'
import type { OptionAction } from '@workbench/protocol/entities'
import type { Ask } from '@workbench/protocol/inputs'
import { mergeConfirmAsk, mergeFailedAsk } from './confirm-merge'

export const DELIVER_CONFIRM_OPTION_ACTIONS: readonly (OptionAction | null)[] = [
  { do: 'retry' },
  { do: 'await' },
  { do: 'goto', stage: '写代码' },
]

export const SUBMIT_FAILED_OPTIONS = ['重试提交（推荐）', '退回写代码', '原地等待'] as const

export const SUBMIT_FAILED_OPTION_ACTIONS: readonly (OptionAction | null)[] = [
  { do: 'retry' },
  { do: 'goto', stage: '写代码' },
  { do: 'await' },
]

const NEED_CONFIRM_CODES: ReadonlySet<MergeGuardRejectCode> = new Set([
  'no_confirm_card',
  'confirm_card_open',
  'confirm_card_not_approved',
  'confirm_head_unknown',
  'head_changed',
])

export type MergeGuardNextAction = 'confirm-or-blocked' | 'ci-changed' | 'failed-card'

/** 合并护栏拒绝结果 → 下一步分类（纯函数，供单测直接覆盖各类拒绝码）。 */
export function mergeGuardNextAction(
  result: Extract<MergeGuardResult, { decision: 'rejected' }>,
): MergeGuardNextAction {
  if (result.code === 'ci_not_passed') return 'ci-changed'
  if (NEED_CONFIRM_CODES.has(result.code)) return 'confirm-or-blocked'
  return 'failed-card'
}

export function deliverConfirmAsk(status: MergeStatusResult, title: string): Ask {
  return mergeConfirmAsk(
    {
      task: title,
      solution: '提交并合并本分支的代码变更',
      impact: `${status.pr.head} → ${status.pr.target}`,
      review: '前置检查、审代码与跑验收阶段已通过',
      acceptance: '前置跑验收阶段已通过；线上 CI 已通过',
      prUrl: status.pr.url,
      prNumber: status.pr.number,
      headSha: status.pr.headSha,
    },
    DELIVER_CONFIRM_OPTION_ACTIONS,
  )
}

export function deliverSubmitFailedAsk(reason: string): Ask {
  return {
    title: '提交 PR/MR 失败',
    text: mergeFailedAsk({ reasons: [reason], prUrl: null }).text,
    options: [...SUBMIT_FAILED_OPTIONS],
    optionActions: [...SUBMIT_FAILED_OPTION_ACTIONS],
  }
}

export function toMergedGuardResult(
  result: MergeResult,
): Extract<MergeGuardResult, { decision: 'merged' }> {
  return {
    decision: 'merged',
    platform: result.platform,
    pr: result.pr,
    prUrl: result.pr.url,
    code: null,
    reasons: [],
    detail: null,
    merge: result,
  }
}
