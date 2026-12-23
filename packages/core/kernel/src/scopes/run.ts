/**
 * 运行领取、租约与回执（纯函数）：候选排序、按运行时开窗、`run.claimed` /
 * `run.lease_extended` / 终态 / `run.waiting` / `run.receipt_rejected` 事实。
 *
 * 内核不读时钟、不取随机数：`now` 与 `Limits` 由宿主注入，`leaseUntil` / `deadlineAt`
 * 只做「now + 时长」的纯算术（`new Date(iso)` 仅用于解析宿主传入的时刻，不读当前时间）。
 *
 * 排序口径见 SPEC-kernel-流程与调度.md「调度」：按 `notBefore` 升序、同序按 seq。`RunRow.queueSeq`
 * 是入队事实的 seq（由 `project` 在 `run.queued` 时回填），M1 存量导入的行没有
 * 各自的入队 seq，回退到 `createdAt` + `id` 保持稳定顺序。
 */
import type { GateVerdict, RunRow, RunTerminalStatus, Runtime } from '@workbench/protocol/entities'
import { normalizeDeliverables } from '@workbench/protocol/entities'
import type { Receipt, RunHostSettledInput } from '@workbench/protocol/inputs'
import type { Actor, FactDraft, Id, Iso, Limits, View } from '../core/types'

/** ISO 字符串比较（同格式时字典序即时间序；`now` 由宿主统一用 `toISOString` 产出）。 */
function compareIso(a: Iso, b: Iso): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

/** `now + ms` 的纯算术：`Date` 只解析注入的时刻，不读时钟。 */
export function plusMs(now: Iso, ms: number): Iso {
  return new Date(Date.parse(now) + ms).toISOString()
}

export function claimOrder(a: RunRow, b: RunRow): number {
  return (
    compareIso(a.notBefore ?? '', b.notBefore ?? '') ||
    a.queueSeq - b.queueSeq ||
    compareIso(a.createdAt, b.createdAt) ||
    compareIso(a.id, b.id)
  )
}

/** 领取候选：该运行时下 `queued` 且 `notBefore` 已到（null = 立即）的 run，已按 FIFO 排好。 */
export function claimCandidates(view: View, runtimeId: Id, now: Iso): RunRow[] {
  const candidates: RunRow[] = []
  for (const run of view.runs.values()) {
    if (run.runtimeId !== runtimeId || run.status !== 'queued') continue
    if (run.notBefore !== null && run.notBefore > now) continue
    candidates.push(run)
  }
  return candidates.sort(claimOrder)
}

/** 领取窗口按执行目标隔离（脚本按 runtimeId），并对线程并发闸门计数；waiting 已释放租约不占位。 */
export function pickClaims(view: View, runtime: Runtime, capacity: number, now: Iso): RunRow[] {
  const runningByAgent = new Map<Id, number>()
  const runningByConnection = new Map<string | null, number>()
  const runningByThread = new Map<Id, number>()
  for (const run of view.runs.values()) {
    if (run.status !== 'running') continue
    if (run.agentId === null) {
      runningByConnection.set(run.runtimeId, (runningByConnection.get(run.runtimeId) ?? 0) + 1)
    } else {
      runningByAgent.set(run.agentId, (runningByAgent.get(run.agentId) ?? 0) + 1)
    }
    if (run.threadId === null) continue
    runningByThread.set(run.threadId, (runningByThread.get(run.threadId) ?? 0) + 1)
  }
  const picked: RunRow[] = []
  for (const run of claimCandidates(view, runtime.id, now)) {
    if (picked.length >= capacity) break
    // 执行目标窗口：智能体按 maxConcurrent，脚本 / 脏行（agentId=null）按连接固定 1 个
    const withinWindow =
      run.agentId === null
        ? (runningByConnection.get(run.runtimeId) ?? 0) < 1
        : (runningByAgent.get(run.agentId) ?? 0) <
          (view.agents.get(run.agentId)?.maxConcurrent ?? 1)
    if (!withinWindow) continue
    // 线程闸门：同一个线程同时只跑 `thread.concurrency` 条（缺省 1）
    const threadId = run.threadId
    if (threadId !== null) {
      const concurrency = view.threads.get(threadId)?.concurrency ?? 1
      const used = runningByThread.get(threadId) ?? 0
      if (used >= concurrency) continue
      runningByThread.set(threadId, used + 1)
    }
    // 两道闸门都过了才占位：被线程闸门挡掉的候选不能吃掉并发位
    if (run.agentId === null) {
      runningByConnection.set(run.runtimeId, (runningByConnection.get(run.runtimeId) ?? 0) + 1)
    } else {
      runningByAgent.set(run.agentId, (runningByAgent.get(run.agentId) ?? 0) + 1)
    }
    picked.push(run)
  }
  return picked
}

/** 重试轮沿用上轮 sessionId 作 resumeSessionId，避免重复读仓与判断；首次领取不覆盖卡片已写好的续接。 */
export function claimFacts(
  claimed: readonly RunRow[],
  now: Iso,
  limits: Limits,
  actor: Actor,
  /** 本次超时（毫秒）；由调用方按阶段解析（`stageTimeoutOf`），不在这里兜底。 */
  timeoutOf: (run: RunRow) => number,
): FactDraft<'run.claimed'>[] {
  const leaseUntil = plusMs(now, limits.leaseMs)
  return claimed.map((run) => {
    const attempt = run.attempt + 1
    const leaseId = `${run.id}:${attempt}`
    const resumeSessionId = run.resumeSessionId ?? (run.attempts > 0 ? run.sessionId : null)
    const next: RunRow = {
      ...run,
      status: 'running',
      leaseId,
      attempt,
      leaseUntil,
      deadlineAt: plusMs(now, timeoutOf(run)),
      startedAt: run.startedAt ?? now,
      resumeSessionId,
    }
    return { type: 'run.claimed', actor, at: now, payload: { run: next } }
  })
}

/** 租约不匹配时静默零事实，避免定时心跳产 reject 噪音；心跳带回的新 sessionId 供重排后续接。 */
export function heartbeatFacts(
  view: View,
  runId: Id,
  leaseId: string,
  now: Iso,
  limits: Limits,
  actor: Actor,
  sessionId?: string,
): FactDraft<'run.lease_extended'>[] {
  const run = view.runs.get(runId)
  if (!run || run.leaseId !== leaseId) return []
  const next: RunRow = {
    ...run,
    leaseUntil: plusMs(now, limits.leaseMs),
    ...(sessionId === undefined || sessionId === run.sessionId ? {} : { sessionId }),
  }
  return [{ type: 'run.lease_extended', actor, at: now, payload: { run: next } }]
}

// ---------- 回执 ----------

/** verdict 属于本轮结论，只留在内存与 run.* 事实，不进入 runs 投影。 */
export type SettledRun = RunRow & { status: RunTerminalStatus; verdict?: GateVerdict }

/** 回执被拒原因（写进 `run.receipt_rejected.reason`，供 why 链审计）。 */
export type ReceiptRejectionReason = 'terminal' | 'lease_mismatch' | 'turn_mismatch'

const isTerminalStatus = (status: RunRow['status']): boolean =>
  status === 'succeeded' || status === 'failed' || status === 'cancelled'

/**
 * 回执校验（SPEC-kernel-流程与调度.md「调度」）：先看终态，再比租约，最后比轮次。
 * - `terminal`：run 已落终态，迟到 / 重复回执只审计；
 * - `lease_mismatch`：旧 attempt 或别的租约；
 * - `turn_mismatch`：上一轮的回执。
 */
export function receiptRejection(run: RunRow, receipt: Receipt): ReceiptRejectionReason | null {
  if (isTerminalStatus(run.status)) return 'terminal'
  if (run.leaseId !== receipt.leaseId) return 'lease_mismatch'
  if (run.turn !== receipt.turn) return 'turn_mismatch'
  return null
}

/** 迟到 / 重复 / 不匹配回执的审计事实：只记账，不覆盖终态（D10）。 */
export function rejectedReceiptFacts(
  run: RunRow,
  receipt: Receipt,
  reason: ReceiptRejectionReason,
  now: Iso,
  actor: Actor,
): FactDraft<'run.receipt_rejected'>[] {
  return [
    {
      type: 'run.receipt_rejected',
      actor,
      at: now,
      payload: { runId: run.id, leaseId: receipt.leaseId, turn: receipt.turn, reason },
    },
  ]
}

/** 终态 error 存给用户看的文案，errorCode 作归类；成功终态即使回执带 error 也归一为 null。 */
export function settledRun(run: RunRow, receipt: Receipt, now: Iso): SettledRun {
  const status = receipt.status
  const errorCode =
    status === 'succeeded'
      ? null
      : (receipt.errorCode ?? (status === 'failed' ? 'run_failed' : 'cancelled'))
  return {
    ...run,
    status,
    output: receipt.output ?? run.output,
    error: status === 'succeeded' ? null : (receipt.error ?? null),
    errorCode,
    exitCode: receipt.exitCode ?? null,
    // 本轮判定证据随行落库（闸门读一次就丢，事后看不见哪一步没过）。
    // 空证据不写这个键——不让每一轮 run 事实都多一条 `checks: []`；投影侧统一补 []。
    ...(receipt.checks === undefined || receipt.checks.length === 0
      ? {}
      : { checks: receipt.checks }),
    sessionId: receipt.sessionId ?? run.sessionId,
    usage: receipt.usage ?? run.usage,
    durationMs: receipt.durationMs ?? null,
    endedAt: now,
    leaseId: null,
    leaseUntil: null,
    deadlineAt: null,
    // 本轮回执声明的交付物（没声明就保留上一轮的值，续接轮不必重复声明）。
    // 回执侧允许省略项，落库前补齐——下游（线程上下文）按五项都在读，不能让
    // `{branch}` 这种合法形状把自己的 `items.commits.length` 打成 undefined。
    deliverables:
      receipt.deliverables === undefined
        ? (run.deliverables ?? null)
        : normalizeDeliverables(receipt.deliverables),
    ...(receipt.verdict === undefined ? {} : { verdict: receipt.verdict }),
  }
}

/** 终态事实：按归一后的 status 产 `run.succeeded` / `run.failed` / `run.cancelled`。 */
export function settlementFacts(
  run: SettledRun,
  now: Iso,
  actor: Actor,
): FactDraft<'run.succeeded' | 'run.failed' | 'run.cancelled'>[] {
  switch (run.status) {
    case 'succeeded':
      return [{ type: 'run.succeeded', actor, at: now, payload: { run } }]
    case 'failed':
      return [{ type: 'run.failed', actor, at: now, payload: { run } }]
    case 'cancelled':
      return [{ type: 'run.cancelled', actor, at: now, payload: { run } }]
  }
}

/** 回执 ask[] 挂起等回答并释放租约与超时时刻；cardIds 仅收 ask 卡，不含信息卡。 */
export function waitingRun(run: RunRow, receipt: Receipt): RunRow & { status: 'waiting' } {
  return {
    ...run,
    status: 'waiting',
    sessionId: receipt.sessionId ?? run.sessionId,
    leaseId: null,
    leaseUntil: null,
    deadlineAt: null,
  }
}

export function waitingFacts(
  run: RunRow & { status: 'waiting' },
  cardIds: readonly Id[],
  now: Iso,
  actor: Actor,
): FactDraft<'run.waiting'>[] {
  return [{ type: 'run.waiting', actor, at: now, payload: { run, cardIds: [...cardIds] } }]
}

// ---------- 时间与宿主兜底 ----------

/** 租约是否已过期（只有 running 持有租约）。 */
export function leaseExpired(run: RunRow, now: Iso): boolean {
  return run.status === 'running' && run.leaseUntil !== null && run.leaseUntil <= now
}

/** 运行是否已到单次超时时刻（只有 running 有 deadline）。 */
export function deadlineReached(run: RunRow, now: Iso): boolean {
  return run.status === 'running' && run.deadlineAt !== null && run.deadlineAt <= now
}

/** 宿主停机恢复的补时：只顺延在跑 run 的 deadlineAt，不续 leaseUntil（旧进程已死，交给租约过期重领）。 */
export function downtimeGraceFacts(
  run: RunRow,
  downtimeMs: number,
  now: Iso,
  actor: Actor,
): FactDraft<'run.lease_extended'>[] {
  if (downtimeMs <= 0 || run.status !== 'running' || run.deadlineAt === null) return []
  const next: RunRow = { ...run, deadlineAt: plusMs(run.deadlineAt, downtimeMs) }
  return [{ type: 'run.lease_extended', actor, at: now, payload: { run: next } }]
}

/** 退避时长：`backoffBaseMs × 2^(attempts-1)`，封顶 `backoffCapMs`（SPEC-kernel-流程与调度.md「调度」）。 */
export function backoffMs(attempts: number, limits: Limits): number {
  return Math.min(limits.backoffBaseMs * 2 ** (attempts - 1), limits.backoffCapMs)
}

/** 终态 run 行（失败/取消）：清租约与超时时刻、写 endedAt，其余按调用方覆盖。 */
function terminalRow(run: RunRow, now: Iso, over: Partial<RunRow>): RunRow {
  return {
    ...run,
    endedAt: now,
    leaseId: null,
    leaseUntil: null,
    deadlineAt: null,
    ...over,
  }
}

export function abandonedFacts(
  run: RunRow,
  now: Iso,
  limits: Limits,
  actor: Actor,
): FactDraft<'run.abandoned' | 'run.failed' | 'run.cancelled'>[] {
  // 已请求取消但宿主没来得及落终态（取消后崩溃 / 强杀）：不再重排执行，
  // 直接补取消终态，否则重新领取后 `run.cancel` 幂等返回零事实，run 会不可取消地执行完。
  if (run.cancelRequested) {
    return [
      {
        type: 'run.cancelled',
        actor,
        at: now,
        payload: {
          run: terminalRow(run, now, {
            status: 'cancelled',
            error: '已取消',
            errorCode: 'cancelled',
          }),
        },
      },
    ]
  }
  const attempts = run.attempts + 1
  if (attempts >= limits.maxAttempts) {
    const failed = terminalRow(run, now, {
      status: 'failed',
      error: null,
      errorCode: 'executor_lost',
      attempts,
    })
    return [{ type: 'run.failed', actor, at: now, payload: { run: failed } }]
  }
  const next: RunRow = {
    ...run,
    status: 'queued',
    attempts,
    notBefore: plusMs(now, backoffMs(attempts, limits)),
    leaseId: null,
    leaseUntil: null,
    deadlineAt: null,
  }
  return [{ type: 'run.abandoned', actor, at: now, payload: { run: next } }]
}

/** 单次运行超时（D5）：`deadlineAt` 到期 → `run.failed{errorCode:'timeout'}`，actor 由调用方给 host/timeout。 */
export function timeoutFacts(run: RunRow, now: Iso, actor: Actor): FactDraft<'run.failed'>[] {
  const durationMs =
    run.startedAt === null ? null : Math.max(0, Date.parse(now) - Date.parse(run.startedAt))
  const failed = terminalRow(run, now, {
    status: 'failed',
    error: null,
    errorCode: 'timeout',
    durationMs,
  })
  return [{ type: 'run.failed', actor, at: now, payload: { run: failed } }]
}

/** 宿主仅在 run 非终态且租约/轮次匹配时兜底终态；重复或迟到调用幂等零事实，且不产成功终态。 */
export function hostSettledFacts(
  run: RunRow,
  input: RunHostSettledInput,
  now: Iso,
  actor: Actor,
): FactDraft<'run.failed' | 'run.cancelled'>[] {
  if (isTerminalStatus(run.status) || input.status === 'succeeded') return []
  if (input.leaseId !== undefined && run.leaseId !== input.leaseId) return []
  if (input.turn !== undefined && run.turn !== input.turn) return []
  const status = input.status
  const next = terminalRow(run, now, {
    status,
    error: input.error ?? null,
    errorCode: input.errorCode ?? (status === 'failed' ? 'executor_lost' : 'cancelled'),
    output: input.output ?? run.output,
    sessionId: input.sessionId ?? run.sessionId,
    usage: input.usage ?? run.usage,
    exitCode: input.exitCode ?? null,
    durationMs: input.durationMs ?? null,
  })
  return status === 'failed'
    ? [{ type: 'run.failed', actor, at: now, payload: { run: next } }]
    : [{ type: 'run.cancelled', actor, at: now, payload: { run: next } }]
}
