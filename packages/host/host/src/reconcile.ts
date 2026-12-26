/** 启动对账必须在 scheduler.wake 前运行：此刻本机没有在跑的 run，登记行只可能是崩溃残留。 */
import type { RunStatus } from '@workbench/protocol/entities'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'
import { killPidTree } from './process'
import type { ProcessRegistry } from './process-registry'
import type { DispatchResult } from '@workbench/host-store/index'

const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ['running', 'waiting']

export interface WaitingRunState {
  id: string
  leaseId: string | null
  turn: number
  /** 该 run 是否还有 `status='open'` 的卡片（有卡说明有人可答，不能兜底取消） */
  hasOpenCard: boolean
}

export interface ReconcileDeps {
  registry: Pick<ProcessRegistry, 'list' | 'clear' | 'owner'>
  dispatch: (input: unknown) => DispatchResult
  runStatus: (runId: string) => RunStatus | null
  /** 聊天 run 兜底为 failed，让内核补错误消息；阶段 run 仍走 clock.tick 的租约/超时回收。 */
  staleChatRuns?: () => ReadonlyArray<{ id: string; leaseId: string | null; turn: number }>
  waitingRuns?: () => ReadonlyArray<WaitingRunState>
  killPid?: (pid: number) => boolean
  /** 宿主停机后恢复的补时：先给在跑 run 顺延 deadlineAt，再按原规则结算租约。 */
  downtimeMs?: number
}

export interface ReconcileSummary {
  killed: number
  cleared: number
  settledChats: number
  settledWaitings: number
  facts: number
}

const MISSING_CARD_ERROR = '等待中的卡片缺失，已取消（重建后无对应卡片）'

export function reconcile(deps: ReconcileDeps): ReconcileSummary {
  const killPid = deps.killPid ?? killPidTree
  const rows = deps.registry.list()
  const owner = deps.registry.owner

  let killed = 0
  for (const row of rows) {
    // 别的数据目录（如复制出来的副本库）的登记指向别的实例的进程，不归本次对账管。
    if (row.owner !== owner) continue
    if (row.pid === null) continue
    const status = deps.runStatus(row.runId)
    // 已终态或 run 已删只清表：pid 可能已被复用，误杀无关进程。
    if (status === null || !ACTIVE_RUN_STATUSES.includes(status)) continue
    if (killPid(row.pid)) killed += 1
  }
  const cleared = deps.registry.clear()

  // 聊天轮次先落失败终态，再让 clock.tick 只回收阶段 run 的租约与超时。
  let settledChats = 0
  for (const run of deps.staleChatRuns?.() ?? []) {
    const facts = deps.dispatch({
      type: 'run.host_settled',
      runId: run.id,
      leaseId: run.leaseId ?? undefined,
      turn: run.turn,
      status: 'failed',
      errorCode: 'executor_lost',
      error: '应用中断，本轮已结束',
    }).facts
    if (facts.length > 0) settledChats += 1
  }

  // 无卡可答的 waiting run 必须兜底取消，否则看板永久显示「执行中」；有 open 卡则继续等待。
  let settledWaitings = 0
  for (const run of deps.waitingRuns?.() ?? []) {
    if (run.hasOpenCard) continue
    const settled = deps.dispatch({
      type: 'run.host_settled',
      runId: run.id,
      leaseId: run.leaseId ?? undefined,
      turn: run.turn,
      status: 'cancelled',
      errorCode: 'cancelled',
      error: MISSING_CARD_ERROR,
    }).facts
    if (settled.length > 0) settledWaitings += 1
  }

  let facts = 0
  const downtimeMs = deps.downtimeMs ?? 0
  if (downtimeMs > 0) {
    facts += deps.dispatch({ type: 'clock.tick', downtimeMs }).facts.length
  }
  facts += deps.dispatch({ type: 'clock.tick' }).facts.length
  return { killed, cleared, settledChats, settledWaitings, facts }
}

/** 停机补时的时长：最后一条事实到启动之间整机没有活着（负值或非法归零，封顶 `clock.tick` 入参上限）。 */
export function bootDowntimeMs(
  source: { factsCount(): number; factsSince(seq: number): ReadonlyArray<{ at: string }> },
  startedAt: string,
): number {
  const count = source.factsCount()
  if (count === 0) return 0
  const value = Date.parse(startedAt) - Date.parse(source.factsSince(count - 1)[0].at)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(value, COMMAND_LIMITS.elapsedMs)
}
