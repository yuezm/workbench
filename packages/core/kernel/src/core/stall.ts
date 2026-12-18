/** 与 next-wake 共用停机判据，避免扫描认定该醒而唤醒计算不到，导致宿主定时器不再醒。 */
import type { Task } from '@workbench/protocol/entities'
import type { Iso, View } from './types'

/** 静默 10 分钟才判停机，给回执到续跑和重启对账留抖动余量，避免误报假卡。 */
export const STALL_SILENCE_MS = 10 * 60_000

export interface StallWatch {
  task: Task
  /** 停住的阶段（`task.currentStageId` 的快照，判据已确认存在） */
  stageId: string
  /** 最近一轮终态 run 的 id（停机事实与评论用它做稳定键） */
  runId: string
  /** 最近一轮的结束时刻：静默时长从这一刻算 */
  endedAt: Iso
}

function latestSettledRun(view: View, taskId: string): { id: string; endedAt: Iso } | null {
  let best: { id: string; endedAt: Iso } | null = null
  for (const run of view.runs.values()) {
    if (run.taskId !== taskId) continue
    if (run.status !== 'succeeded' && run.status !== 'failed' && run.status !== 'cancelled')
      continue
    if (run.endedAt === null) continue
    if (best === null || run.endedAt > best.endedAt) best = { id: run.id, endedAt: run.endedAt }
  }
  return best
}

/** 已有开着的卡说明已经叫过人，不重复判停机。 */
function hasOpenCard(view: View, taskId: string): boolean {
  for (const card of view.cards.values()) {
    if (card.taskId === taskId && card.status === 'open') return true
  }
  return false
}

/** 按任务 id 排序，保证扫描产事实的顺序可复现。 */
export function stallWatchList(view: View): StallWatch[] {
  const watches: StallWatch[] = []
  for (const task of [...view.tasks.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (task.archivedAt !== null) continue
    const stage = task.currentStageId === null ? undefined : view.stages.get(task.currentStageId)
    if (stage === undefined || stage.builtin !== null) continue
    if (stage.entryMode !== 'agent' && stage.entryMode !== 'script') continue
    if (view.activeTaskIds.has(task.id)) continue
    if (hasOpenCard(view, task.id)) continue
    const last = latestSettledRun(view, task.id)
    if (last === null) continue
    watches.push({ task, stageId: stage.id, runId: last.id, endedAt: last.endedAt })
  }
  return watches
}

export function stallDueAt(watch: StallWatch): Iso {
  return new Date(Date.parse(watch.endedAt) + STALL_SILENCE_MS).toISOString()
}

/** 返回最早待判时刻；≤ now 也返回，由调用方先 tick 再重算。 */
export function nextStallAt(view: View): Iso | null {
  let earliest: Iso | null = null
  for (const watch of stallWatchList(view)) {
    const at = stallDueAt(watch)
    if (earliest === null || at < earliest) earliest = at
  }
  return earliest
}
