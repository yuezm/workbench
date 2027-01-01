/** 只返回晚于 now 的最早到期时刻；已到期项由 clock.tick 处理，避免定时器空转。 */
import type { Environment, Iso, View } from './types'
import { isCronRule } from '@workbench/protocol/rules'
import { STALL_REMIND_DELAYS_MS } from '@workbench/protocol/channels'
import { CARD_TIMEOUT_MS } from '@workbench/protocol/entities'
import { nextCronTime, parseCron } from './cron'
import { nextStallAt } from './stall'
import { hasOptionExit, runHasOptionExitCard } from './option-exit'

const plusMs = (at: Iso, ms: number): Iso => new Date(Date.parse(at) + ms).toISOString()

export function nextWakeAt(view: View, now: Iso, env: Environment): Iso | null {
  let earliest: Iso | null = null
  const consider = (at: Iso | null): void => {
    if (at === null || at <= now) return
    if (earliest === null || at < earliest) earliest = at
  }

  for (const run of view.runs.values()) {
    if (run.status === 'running') {
      consider(run.leaseUntil)
      consider(run.deadlineAt)
    } else if (run.status === 'queued') {
      consider(run.notBefore)
    }
  }

  for (const rule of view.rules) {
    if (!rule.enabled || !isCronRule(rule)) continue
    const spec = parseCron(rule.when.cron)
    if (spec === null) continue
    consider(nextCronTime(spec, now, env.timezone))
  }

  for (const card of view.cards.values()) {
    consider(card.nextDeliveryAt)
    // 超时续跑只在 clock.tick 发生：不把 open ask 卡的到期时刻排进唤醒，等待中的 run 会永久沉睡。
    if (card.kind !== 'ask' || card.status !== 'open' || card.runId === null) continue
    if (hasOptionExit(card)) continue
    const run = view.runs.get(card.runId)
    if (!run || run.status !== 'waiting' || run.purpose !== 'stage') continue
    if (runHasOptionExitCard(view.cards.values(), card.runId)) continue
    consider(plusMs(card.createdAt, CARD_TIMEOUT_MS))
  }

  // 缺少停机卡的下一档提醒时，宿主定时器会在停住后永久沉睡。
  for (const card of view.cards.values()) {
    if (card.kind !== 'stall' || card.status !== 'open') continue
    const delay = STALL_REMIND_DELAYS_MS[card.version - 1]
    if (delay === undefined) continue
    consider(plusMs(card.updatedAt, delay))
  }

  // 静默哨兵缺失时，无 run、无卡的停住任务会令 nextWakeAt 返回 null，宿主沉睡。
  consider(nextStallAt(view))

  return earliest
}
