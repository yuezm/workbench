/**
 * 「合并」阶段合并护栏核心：最近一张已答确认卡 → 重新查询 CI → head 未变 → 当前可合并 → 平台合并。
 *
 * 任一项不满足或平台接口报错都返回 decision='rejected' 的结果（带原因码、中文原因与 PR 链接），
 * 绝不静默合并、不自动重排合并；由连接器服务经 `/api/connector/merge-guard` 路由暴露给 do-merge 命令。
 */
import {
  MERGE_CONFIRM_CARD_KEY,
  isMergeConfirmCard,
  parseMergeConfirmHeadSha,
  parseMergeConfirmPrUrl,
} from './confirm-merge'
import type {
  CiStatusResult,
  CodeHostPlatform,
  MergeGuardRejectCode,
  MergeGuardResult,
  MergeStatusResult,
  PrSelector,
  PullRequestRef,
} from '@workbench/protocol/connector'
import type { Card } from '@workbench/protocol/entities'
import { CARD_TEXT_LIMIT, clipText, fitInlineList } from './card-text'
import { ConnectorError } from './error'
import type { CodeHostConnector, ConnectorCallContext } from './types'

/** 取当前任务最近一张确认卡（键 `merge`）；按 createdAt 升序、同毫秒按 id 取最后一张，没有返回 null。 */
export function latestMergeConfirmCard(cards: readonly Card[]): Card | null {
  const confirms = cards
    .filter((card) => card.key === MERGE_CONFIRM_CARD_KEY)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  return confirms.length === 0 ? null : confirms[confirms.length - 1]
}

/**
 * 合并护栏的 CI 通过口径：明确通过，或平台没有任何检查（无 CI 仓库按通过处理，
 * 与「确认合并」阶段在无 CI 时也会发确认卡的口径一致）。
 */
export function ciPassedForMerge(result: CiStatusResult): boolean {
  return result.status === 'passed' || (result.status === 'waiting' && result.noChecks)
}

function errorMessage(error: unknown): string {
  if (error instanceof ConnectorError) return `${error.code}：${error.message}`
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error: unknown): string | null {
  return error instanceof ConnectorError ? error.code : null
}

interface CardRejection {
  code: MergeGuardRejectCode
  reason: string
}

/** 确认卡护栏：缺失、未答/已关闭、所选不是确认合并、正文缺 head 提交号都拒绝。 */
function cardRejection(card: Card | null, cardHead: string | null): CardRejection | null {
  if (card === null) {
    return {
      code: 'no_confirm_card',
      reason: '没有找到确认卡（键 merge），拒绝合并；请先在「确认合并」阶段发确认卡并等待作答。',
    }
  }
  if (card.status !== 'answered' || card.optionIndex === null) {
    return {
      code: 'confirm_card_open',
      reason: `确认卡尚未作答或已关闭（状态：${card.status}），拒绝合并。`,
    }
  }
  if (!isMergeConfirmCard(card)) {
    const chosen = card.options[card.optionIndex] ?? '未知选项'
    return {
      code: 'confirm_card_not_approved',
      reason: `确认卡所选选项不是「确认合并（推荐）」（实际：${chosen}），拒绝合并。`,
    }
  }
  if (cardHead === null) {
    return {
      code: 'confirm_head_unknown',
      reason: '确认卡正文缺少 head 提交号（head 提交：<sha>），无法核对 head 未变，拒绝合并。',
    }
  }
  return null
}

function ciRejectReason(result: CiStatusResult): string {
  if (result.status === 'failed') {
    const failed = result.checks
      .filter((check) => check.state === 'failed')
      .map((check) => check.name)
    if (failed.length === 0) return 'CI 不通过（平台结论为失败），拒绝合并。'
    const prefix = 'CI 不通过（失败检查：'
    const suffix = '），拒绝合并。'
    return `${prefix}${fitInlineList(failed, CARD_TEXT_LIMIT - prefix.length - suffix.length)}${suffix}`
  }
  if (result.status === 'timeout') return 'CI 未通过（结论：timeout），拒绝合并。'
  const pending = result.checks
    .filter((check) => check.state === 'waiting')
    .map((check) => check.name)
  if (pending.length === 0) return 'CI 尚未通过（仍在等待平台结论），拒绝合并。'
  const prefix = 'CI 尚未通过（仍在等待：'
  const suffix = '），拒绝合并。'
  return `${prefix}${fitInlineList(pending, CARD_TEXT_LIMIT - prefix.length - suffix.length)}${suffix}`
}

/** 护栏可用的平台目标：已解析远端并选定适配器为 ready；无法定位仓库或平台为 unavailable（也走失败卡）。 */
export type MergeGuardTarget =
  | { kind: 'ready'; adapter: CodeHostConnector; call: ConnectorCallContext }
  | { kind: 'unavailable'; reason: string; detail: string | null }

export interface MergeGuardRunInput {
  selector: PrSelector
  card: Card | null
  target: MergeGuardTarget
}

/** 执行一次合并护栏；只读查询失败与平台合并失败都归为拒绝结果，不抛异常。 */
export async function runMergeGuard(input: MergeGuardRunInput): Promise<MergeGuardResult> {
  const { selector, card, target } = input
  const cardHead = card === null ? null : parseMergeConfirmHeadSha(card.text)
  const cardPrUrl = card === null ? null : parseMergeConfirmPrUrl(card.text)

  const cardReject = cardRejection(card, cardHead)
  if (cardReject !== null) {
    // 失败卡需要 PR/MR 链接：只读查询平台合并状态，失败不影响拒绝结论（退回确认卡正文里的链接）。
    let pr: PullRequestRef | null = null
    let platform: CodeHostPlatform | null = null
    if (target.kind === 'ready') {
      try {
        const status = await target.adapter.mergeStatus(target.call, selector)
        pr = status.pr
        platform = status.platform
      } catch {
        // 平台不可用：失败卡退回确认卡正文里的链接（没有则写未提供）。
      }
    }
    return {
      decision: 'rejected',
      platform,
      pr,
      prUrl: pr?.url ?? cardPrUrl,
      code: cardReject.code,
      reasons: [cardReject.reason],
      detail: null,
      merge: null,
    }
  }
  if (target.kind === 'unavailable') {
    return {
      decision: 'rejected',
      platform: null,
      pr: null,
      prUrl: cardPrUrl,
      code: 'platform_error',
      reasons: [target.reason],
      detail: target.detail,
      merge: null,
    }
  }
  const { adapter, call } = target

  // 走到这里确认卡已答、所选为确认合并且带 head 提交号。
  const confirmedHead = cardHead as string
  let platform: CodeHostPlatform | null = null
  let pr: PullRequestRef | null = null
  const rejected = (
    code: MergeGuardRejectCode,
    reason: string,
    detail: string | null = null,
  ): MergeGuardResult => ({
    decision: 'rejected',
    platform,
    pr,
    prUrl: pr?.url ?? cardPrUrl,
    code,
    reasons: [reason],
    detail,
    merge: null,
  })

  let ci: CiStatusResult
  try {
    ci = await adapter.ciStatus(call, selector)
  } catch (error) {
    return rejected('ci_error', `重新查询 CI 状态失败：${errorMessage(error)}`, errorCode(error))
  }
  platform = ci.platform
  pr = ci.pr
  if (!ciPassedForMerge(ci)) return rejected('ci_not_passed', ciRejectReason(ci))
  if (ci.headSha !== confirmedHead) {
    return rejected(
      'head_changed',
      `head 提交已变化（确认时 ${confirmedHead}，当前 ${ci.headSha}），拒绝合并；请重新确认后再合并。`,
    )
  }

  let status: MergeStatusResult
  try {
    status = await adapter.mergeStatus(call, selector)
  } catch (error) {
    return rejected('platform_error', `查询合并状态失败：${errorMessage(error)}`, errorCode(error))
  }
  platform = status.platform
  pr = status.pr
  if (status.pr.headSha !== confirmedHead) {
    return rejected(
      'head_changed',
      `head 提交已变化（确认时 ${confirmedHead}，当前 ${status.pr.headSha}），拒绝合并；请重新确认后再合并。`,
    )
  }
  if (!status.mergeable) {
    const reasons = status.reasons.map((reason) => reason.trim()).filter((reason) => reason !== '')
    const state = clipText(status.mergeableState === null ? '未提供' : status.mergeableState, 200)
    const prefix = '平台报告当前不可合并：'
    const suffix = `（平台状态：${state}），拒绝合并。`
    const budget = CARD_TEXT_LIMIT - prefix.length - suffix.length
    const joined = reasons.length > 0 ? fitInlineList(reasons, budget, '；') : '未给出具体原因'
    return rejected('not_mergeable', `${prefix}${joined}${suffix}`)
  }

  try {
    const merge = await adapter.merge(call, { ...selector, headSha: confirmedHead })
    return {
      decision: 'merged',
      platform: merge.platform,
      pr: merge.pr,
      prUrl: merge.pr.url,
      code: null,
      reasons: [],
      detail: null,
      merge,
    }
  } catch (error) {
    return rejected('merge_failed', `平台合并接口报错：${errorMessage(error)}`, errorCode(error))
  }
}
