import type { RunRow, Task, WorkflowStage } from '@workbench/protocol/entities'
import { isTaskOver, taskPhaseOf, terminalOutcomeOf } from '@workbench/protocol/entities'
import type { EventReceivedPayload } from '@workbench/protocol/facts'
import type { Input, Receipt } from '@workbench/protocol/inputs'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { Decision, Environment, FactDraft, Id, Iso, Limits, View } from '../../core/types'
import type { SettledRun } from '../run'
import type { GateOutcome } from '../gate-receipt'
import { gateVerdictOf, noConclusionCommentText, receiptRetryFacts } from '../gate-receipt'

export { gateVerdictOf, noConclusionCommentText, receiptRetryFacts } from '../gate-receipt'
export type { GateNoConclusion, GateOutcome } from '../gate-receipt'
import { cardsFromReceipt, expiredCardFacts, resumedRun, stallReminderFacts } from '../cards'
import { handoffOnExit } from '../handoff'
import { handoffGuardOf } from '../workflow/stage-handoffs'
import { laterPrompt } from '../prompt'
import {
  abandonedFacts,
  claimFacts,
  deadlineReached,
  downtimeGraceFacts,
  heartbeatFacts,
  hostSettledFacts,
  leaseExpired,
  pickClaims,
  receiptRejection,
  rejectedReceiptFacts,
  settledRun,
  settlementFacts,
  timeoutFacts,
  waitingFacts,
  waitingRun,
} from '../run'
import { cronTaskFacts, eventThreadFacts, UNATTENDED_DERIVED_SOURCE_PREFIX } from '../rules'
import { childrenSettledFacts, spawnFacts } from '../spawn'
import { entryRunFacts } from '../task-effects'
import { reviewFactsOf } from '../review'
import { taskTier, tierFloorFromSignals, tierRank } from '../workflow/tier'
import { blockedTransition, defaultFailureBlockedFacts, stallSweepFacts } from '../stall'

export { addressRepairFacts, stageErroredFacts } from '../stall'
import {
  batchTaskPhases,
  closeIfAllDone,
  finishedPhaseOf,
  inactivityFacts,
  makeNote,
  noteFacts,
  threadWithBatchTasks,
  withNote,
} from '../threads'
import { stageRoundCount } from '../threads'
import { moveTask } from '../workflow/stage-machine'
import {
  chatMessageFacts,
  CONCURRENCY_CAP,
  CONCURRENCY_FLOOR,
  done,
  HOST_CANCEL,
  HOST_SCHEDULER,
  HOST_TIMER,
  HOST_TIMEOUT,
  hostDraft,
  ownerDraft,
  reject,
  truncateSummary,
  workflowWithStages,
} from './common'
import { revalidateMandate, revokeMandate } from '../mandate'

/** 脚本闸门失败评论里最多列出的失败用例数，超出只报数量，不给评论塞长清单。 */
const GATE_FAIL_CASE_LIMIT = 10

const VITEST_FILE_LINE = /^\s*[❯>]\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?)\b/
const VITEST_FAIL_LINE = /^\s*[×✕]\s+(\S.*?)\s*$/
const VITEST_DURATION = /\s+\d+(?:\.\d+)?\s*(?:ms|s|m|h)$/

/** 闸门输出是终端着色文本：只提炼人能看懂的失败用例名，原始终端内容留在本轮运行记录。 */
function gateFailDigest(value: string): string {
  const ansi = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g')
  const plain = value.replace(ansi, '')
  const failed: string[] = []
  let currentFile = ''
  for (const line of plain.split(/\r?\n/)) {
    const file = VITEST_FILE_LINE.exec(line)
    if (file !== null) {
      currentFile = file[1]
      continue
    }
    const fail = VITEST_FAIL_LINE.exec(line)
    if (fail === null) continue
    const name = fail[1].replace(VITEST_DURATION, '').trim()
    failed.push(currentFile === '' ? name : `${currentFile}：${name}`)
  }
  if (failed.length === 0) return '本轮有失败输出，完整内容见本轮运行记录。'
  const shown = failed.slice(0, GATE_FAIL_CASE_LIMIT)
  const rest = failed.length - shown.length
  return [
    `失败用例（${failed.length} 个）：`,
    ...shown.map((name) => `- ${name}`),
    ...(rest > 0 ? [`- …另有 ${rest} 个失败用例`] : []),
    '完整输出见本轮运行记录。',
  ].join('\n')
}

/** 定时任务触发的聊天 run 无人值守：不允许回执挂起、重排或建无落点卡。 */
const isUnattendedChat = (run: RunRow): boolean => run.purpose === 'chat' && run.ruleId !== null

/** 剥离依赖人工应答 / 线程 / 任务落点的回执字段，强制按 status 落终态。 */
function unattendedReceipt(receipt: Receipt): Receipt {
  const normalized = { ...receipt }
  delete normalized.ask
  delete normalized.later
  delete normalized.notices
  delete normalized.resolves
  delete normalized.spawn
  return normalized
}

function eventFacts(run: RunRow, receipt: Receipt, now: Iso, env: Environment): FactDraft[] {
  const events = receipt.events ?? []
  if (events.length === 0) return []
  const hops = run.hops + 1
  const unattended = isUnattendedChat(run)
  return events.map((event) => {
    const eventId = env.nextId('event')
    if (hops > env.limits.maxHops) {
      return {
        type: 'event.dropped',
        actor: HOST_SCHEDULER,
        at: now,
        payload: { eventId, hops, reason: 'max_hops' },
      }
    }
    return {
      type: 'event.received',
      actor: HOST_SCHEDULER,
      at: now,
      payload: {
        eventId,
        source: unattended ? `${UNATTENDED_DERIVED_SOURCE_PREFIX}${event.source}` : event.source,
        type: event.type,
        subject: event.subject,
        summary: truncateSummary(event.summary ?? ''),
        detailRef: null,
        link: event.link ?? null,
        hops,
        originRunId: run.id,
        dedupeKey: event.dedupeKey ?? null,
      },
    }
  })
}

/** 闸门预算耗尽后仍放行时打在任务上的标签，供看板筛选。 */
export const GATE_DEGRADED_LABEL = 'gate:degraded'

/** 闸门脚本的非零退出是业务未通过，要归一为 succeeded 才能走出口表；普通脚本仍是执行失败。 */
function scriptGateSettled(
  run: RunRow,
  receipt: Receipt,
  stage: WorkflowStage | undefined,
  now: Iso,
): SettledRun {
  const settled = settledRun(run, receipt, now)
  const gated = (run.script ?? null) !== null && stage !== undefined && stage.judge !== null
  if (gated && settled.status === 'failed' && settled.errorCode === 'exit_nonzero') {
    return { ...settled, status: 'succeeded', error: null, errorCode: null }
  }
  return settled
}

export { stageRoundCount }

/** 文案里的预算次数取自闸门配置，脏数据缺省为 0。 */
export function degradedCommentText(
  stageName: string,
  maxFails: number | null | undefined,
): string {
  return `闸门「${stageName}」已连续 ${maxFails ?? 0} 次未通过，按配置放行（任务已打 ${GATE_DEGRADED_LABEL} 标签）。已重置各闸门评审预算，下游验收须按事实重新判定，不得因本闸门降级而跳过。`
}

function withLabel(labels: readonly string[], label: string): string[] {
  return labels.includes(label) ? [...labels] : [...labels, label]
}

/** 从最近一轮向前数连续执行失败，遇成功/取消即停并跳过无结论的排队轮次。 */
export function consecutiveRunFails(view: View, taskId: Id, stageId: Id): number {
  const rows = [...view.runs.values()]
    .filter((run) => run.taskId === taskId && run.stageId === stageId)
    .sort((a, b) => a.queueSeq - b.queueSeq)
  let count = 0
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const status = rows[index].status
    if (status === 'queued' || status === 'running' || status === 'waiting') continue
    if (status !== 'failed') break
    count += 1
  }
  return count
}

export function spawnedChildren(view: View, runId: Id): number {
  let count = 0
  for (const task of view.tasks.values()) {
    if (task.spawnedByRunId === runId) count += 1
  }
  return count
}

/** 阶段结算的结果：要落的事实 + 需要立刻入队入口 run 的任务（流转 / 原地重跑）。 */
interface StageTransition {
  facts: FactDraft[]
  enter?: Task
}

function stageTransitionFacts(
  view: View,
  run: SettledRun,
  outcome: GateOutcome | undefined,
  now: Iso,
  env: Environment,
): StageTransition {
  if (run.status === 'cancelled' || run.taskId === null) return { facts: [] }
  const task = view.tasks.get(run.taskId)
  if (!task) return { facts: [] }
  const workflow = view.workflows.get(task.workflowId)
  if (!workflow) return { facts: [] }
  const flow = workflowWithStages(view, workflow)
  const current = flow.stages.find((stage) => stage.id === task.currentStageId)
  if (!current) return { facts: [] }
  // 任务已经停在终态阶段（完成 / 取消）时，迟到的结算只落 run 终态，不再流转
  if (isTaskOver(taskPhaseOf(current))) return { facts: [] }
  const succeeded = run.status === 'succeeded'
  const verdict = outcome !== undefined && 'verdict' in outcome ? outcome.verdict : undefined
  const noConclusion =
    outcome !== undefined && 'noConclusion' in outcome ? outcome.noConclusion : undefined
  const event = succeeded
    ? ({ type: 'RUN_SUCCEEDED', runId: run.id, verdict } as const)
    : ({ type: 'RUN_FAILED', runId: run.id } as const)
  /** 必须在 moveTask 之前按回执信号抬档，否则会按旧档解析出口而跳过本该进入的闸门。 */
  const raised = tierFloorFromSignals({
    text: `${task.title}\n${task.description}`,
    description: task.description,
    files: run.deliverables?.files ?? [],
    gateFails: Math.max(0, ...Object.values(task.gateFailsByStage ?? {})),
    runFails: consecutiveRunFails(view, task.id, current.id),
    spawnCount: spawnedChildren(view, run.id),
  })
  const raising =
    raised !== null && tierRank(raised.tier) > tierRank(taskTier(task)) ? raised : null
  const base: Task = raising === null ? task : { ...task, tier: raising.tier }
  const moved = moveTask(base, event, flow)
  const tierFacts = (): FactDraft[] =>
    raising === null
      ? []
      : [
          hostDraft(
            'task.tier_changed',
            {
              task: { ...base, updatedAt: now },
              from: taskTier(task),
              to: raising.tier,
              signal: raising.signal,
              reason: raising.reason,
            },
            now,
          ),
        ]
  const next = moved.gateExhausted
    ? { ...moved.task, labels: withLabel(moved.task.labels, GATE_DEGRADED_LABEL) }
    : moved.task
  const targetStage =
    next.currentStageId === null ? undefined : flow.stages.find((s) => s.id === next.currentStageId)
  const finishOutcome = terminalOutcomeOf(targetStage)
  const leftStage =
    moved.archive === true ||
    (next.currentStageId !== null && next.currentStageId !== task.currentStageId)
  /** 本次离开命中的派单触发器；null 表示未离开或该离开不派单（取消/无结论）。 */
  const guard = leftStage
    ? handoffGuardOf(current, {
        kind: 'run',
        status: run.status,
        verdict,
        gateExhausted: moved.gateExhausted === true,
      })
    : null
  const handoffFacts = (): FactDraft[] =>
    handoffOnExit(view, task, current, guard, now, env, HOST_SCHEDULER, {
      runId: run.id,
    })
  /** 预算耗尽放行时的留痕：任务评论（详情页可见，不改状态） */
  const degradedFacts = (): FactDraft[] => {
    if (moved.gateExhausted !== true) return []
    const comment: TaskComment = {
      id: env.nextId('task-comment'),
      taskId: task.id,
      author: 'system',
      text: degradedCommentText(current.name, current.judge?.maxFails),
      createdAt: now,
    }
    return [hostDraft('task.comment_added', { comment }, now)]
  }
  /** 脚本闸门失败时把输出尾部写成评论，因返工提示词跳过脚本轮拿不到 stdout；仅业务未通过且未放行时产。 */
  const gateFailFacts = (): FactDraft[] => {
    if (current.judge === null || run.script === null) return []
    if (verdict !== 'fail' || moved.gateExhausted === true) return []
    const output = run.output.trim()
    const error = (run.error ?? '').trim()
    const tail = output !== '' ? gateFailDigest(output) : error === '' ? '' : `失败原因：${error}`
    const failedChecks = (run.checks ?? []).filter((check) => check.exitCode !== 0)
    const stepLine =
      failedChecks.length === 0
        ? ''
        : `\n失败步骤：${failedChecks
            .map((check) => `${check.cmd || '未命名步骤'}（退出码 ${check.exitCode}）`)
            .join('、')}`
    const target = flow.stages.find((item) => item.id === next.currentStageId)
    const backText =
      target?.builtin === 'blocked'
        ? `已进入「${target.name}」`
        : target !== undefined && target.id !== current.id
          ? `已退回「${target.name}」返工`
          : '退回返工'
    const head = `闸门「${current.name}」未通过（退出码 ${run.exitCode ?? '未知'}），${backText}`
    const text =
      tail === '' ? `${head}${stepLine}；这一轮没有可回流的输出。` : `${head}。${stepLine}\n${tail}`
    const comment: TaskComment = {
      id: env.nextId('task-comment'),
      taskId: task.id,
      author: 'system',
      text,
      createdAt: now,
    }
    return [hostDraft('task.comment_added', { comment }, now)]
  }
  /** 缺省失败去向进入已阻塞：补系统评论与停机卡。 */
  const failureDefaultFacts = (): FactDraft[] => {
    if (moved.failureDefault === undefined) return []
    return defaultFailureBlockedFacts(
      view,
      {
        task: { ...next, updatedAt: now },
        stage: current,
        guard: moved.failureDefault,
        runId: run.id,
      },
      now,
      env,
    )
  }
  /** 闸门无结论且确实停在此处时留一句说明；因 errored 出口离开时不重复加噪音。 */
  const noConclusionFacts = (retrying: boolean): FactDraft[] => {
    if (leftStage || current.judge === null || noConclusion === undefined) return []
    const comment: TaskComment = {
      id: env.nextId('task-comment'),
      taskId: task.id,
      author: 'system',
      text: noConclusionCommentText(current, noConclusion, { retrying }),
      createdAt: now,
    }
    return [hostDraft('task.comment_added', { comment }, now)]
  }
  if (finishOutcome !== null || moved.archive === true) {
    const settled: Task = { ...next, updatedAt: now }
    /** 阶段真变了才产 task.moved：close 原地结束，不留 from===to 的移动记录。 */
    const movedStage = settled.currentStageId !== task.currentStageId
    return {
      facts: [
        ...tierFacts(),
        ...handoffFacts(),
        ...(movedStage
          ? [
              hostDraft(
                'task.moved',
                { task: settled, from: task.currentStageId, to: settled.currentStageId },
                now,
              ),
            ]
          : []),
        hostDraft('task.finished', { task: settled, outcome: finishOutcome ?? 'done' }, now),
        ...(moved.archive === true
          ? [hostDraft('task.archived', { task: { ...settled, archivedAt: now } }, now)]
          : []),
        ...degradedFacts(),
        ...gateFailFacts(),
      ],
    }
  }
  if (leftStage) {
    return {
      facts: [
        ...tierFacts(),
        ...handoffFacts(),
        hostDraft(
          'task.moved',
          {
            task: { ...next, updatedAt: now },
            from: task.currentStageId,
            to: next.currentStageId,
          },
          now,
        ),
        ...degradedFacts(),
        ...gateFailFacts(),
        ...failureDefaultFacts(),
      ],
      enter: next,
    }
  }
  // 闸门没结论或回执结构不对时自动补一轮，仍不行则转已阻塞交人。
  const retry = receiptRetryFacts(view, run, current, noConclusion, now, env, {
    worktree: run.deliverables?.worktree ?? null,
    branch: run.deliverables?.branch ?? null,
  })
  return {
    facts: [
      ...tierFacts(),
      ...degradedFacts(),
      ...noConclusionFacts(retry.some((fact) => fact.type === 'run.queued')),
      ...retry,
    ],
  }
}

/** 下一轮 prompt 要从「本批事实已生效」的视图取材，否则刚写的闸门评论与刚结算的 run 都不在上下文里。 */
function transitionPromptView(
  view: View,
  settled: SettledRun,
  transition: StageTransition,
  enter: Task,
): View {
  const next: View = {
    ...view,
    runs: new Map(view.runs).set(settled.id, settled),
    tasks: new Map(view.tasks).set(enter.id, enter),
    taskComments: new Map(view.taskComments),
  }
  for (const fact of transition.facts) {
    if (fact.type !== 'task.comment_added') continue
    const comment = (fact.payload as { comment: TaskComment }).comment
    next.taskComments.set(comment.id, comment)
  }
  return next
}

export function claimRun(
  view: View,
  input: Extract<Input, { type: 'run.claim' }>,
  now: Iso,
  env: Environment,
): Decision {
  const runtime = view.runtimes.get(input.runtimeId)
  if (!runtime) return reject('not_found', '运行时不存在: ' + input.runtimeId)
  if (!runtime.enabled) return reject('conflict', '运行时未启用: ' + input.runtimeId)
  if (
    !Number.isInteger(input.capacity) ||
    input.capacity < CONCURRENCY_FLOOR ||
    input.capacity > CONCURRENCY_CAP
  ) {
    return reject('invalid_input', '领取数量必须是 1–8 的整数')
  }
  // 领活前重校验授权；已撤销的不领，重校验失败当场撤销并留痕。
  const picked = pickClaims(view, runtime, input.capacity, now)
  const mandateFacts: FactDraft[] = []
  const claimed = picked.filter((run) => {
    if (run.taskId === null) return true
    const mandate = view.mandates?.get(run.taskId)
    if (mandate === undefined) return true
    if (mandate.revokedAt !== null) return false
    const verdict = revalidateMandate(mandate, view.authority ?? null)
    if (verdict.ok) return true
    mandateFacts.push({
      type: 'mandate.revalidated',
      actor: { kind: 'kernel' },
      at: now,
      payload: {
        mandateId: mandate.id,
        taskId: mandate.taskId,
        ok: false,
        reason: verdict.reason,
        policyVersion: view.rulesVersion,
      },
    })
    mandateFacts.push({
      type: 'mandate.revoked',
      actor: { kind: 'kernel' },
      at: now,
      payload: { mandate: revokeMandate(mandate, 'revalidate', now) },
    })
    return false
  })
  return done([
    ...mandateFacts,
    ...claimFacts(claimed, now, env.limits, HOST_SCHEDULER, stageTimeoutOf(view, env.limits)),
  ])
}

/** 阶段缺省超时回退全局值；长超时不会破坏数据，短超时会把仍在推理的 run 掐死。 */
export function stageTimeoutOf(view: View, limits: Limits): (run: RunRow) => number {
  return (run) => {
    const scriptTimeout = run.script?.timeoutMs ?? null
    if (scriptTimeout !== null) return scriptTimeout
    if (run.stageId === null) return limits.runTimeoutMs
    const stage = view.stages.get(run.stageId)
    return stage?.runTimeoutMs ?? limits.runTimeoutMs
  }
}

export function heartbeatRun(
  view: View,
  input: Extract<Input, { type: 'run.heartbeat' }>,
  now: Iso,
  env: Environment,
): Decision {
  // 租约不匹配只在心跳帧静默丢弃；产 reject 会变成持续噪音。
  return done(
    heartbeatFacts(
      view,
      input.runId,
      input.leaseId,
      now,
      env.limits,
      HOST_SCHEDULER,
      input.sessionId,
    ),
  )
}

export function recordRunFrames(
  view: View,
  input: Extract<Input, { type: 'run.frames' }>,
  now: Iso,
): Decision {
  const run = view.runs.get(input.runId)
  if (!run || run.status !== 'running' || run.turn !== input.turn) return done([])
  return done([
    {
      type: 'run.frames',
      actor: HOST_SCHEDULER,
      at: now,
      payload: { runId: input.runId, turn: input.turn, frames: input.frames },
    },
  ])
}

export function receiveRun(
  view: View,
  input: Extract<Input, { type: 'run.receipt' }>,
  now: Iso,
  env: Environment,
): Decision {
  const run = view.runs.get(input.runId)
  if (!run) return reject('not_found', '运行不存在: ' + input.runId)
  const rejection = receiptRejection(run, input.receipt)
  if (rejection !== null) {
    return done(rejectedReceiptFacts(run, input.receipt, rejection, now, HOST_SCHEDULER))
  }
  const receipt = isUnattendedChat(run) ? unattendedReceipt(input.receipt) : input.receipt
  const receiptCards = cardsFromReceipt(view, run, receipt, now, env)
  const review = reviewFactsOf(view, run, receipt, receipt.artifact ?? null, HOST_SCHEDULER, now)
  const derivedEvents = eventFacts(run, receipt, now, env)
  const facts: FactDraft[] = [...receiptCards.facts, ...review.facts, ...derivedEvents]
  for (const derived of derivedEvents) {
    if (derived.type !== 'event.received') continue
    facts.push(
      ...eventThreadFacts(
        view,
        derived.payload as EventReceivedPayload,
        view.rulesVersion,
        now,
        env,
      ),
    )
  }
  // 回执 spawn[] 的子任务父 id 由内核从 run.taskId 推导，不采信 Agent 自报。
  if (receipt.spawn !== undefined && receipt.spawn.length > 0) {
    facts.push(...spawnFacts(view, run, receipt.spawn, now, env, HOST_SCHEDULER))
  }
  const receiptNotes = receipt.notes
  if (run.threadId !== null && receiptNotes !== undefined && receiptNotes.length > 0) {
    const thread = view.threads.get(run.threadId)
    if (thread !== undefined) {
      let current = thread
      for (const text of receiptNotes) {
        const note = makeNote(env, 'agent', text, now)
        current = withNote(current, note, now)
        facts.push(...noteFacts(current, note, HOST_SCHEDULER, now))
      }
    }
  }
  // 回执带 ask：先建卡再挂起等待，释放租约与并发位，不落终态。
  if ((receipt.ask?.length ?? 0) > 0) {
    facts.push(...waitingFacts(waitingRun(run, receipt), receiptCards.cardIds, now, HOST_SCHEDULER))
    return done(facts)
  }
  // 只有 later（无 ask/notices）时不落终态：回 queued 到点复查，不重建会话。
  // 脚本轮没有会话与续接提示：保留原 prompt，到点照常重跑同一脚本。
  if (receipt.later && (receipt.notices?.length ?? 0) === 0) {
    const prompt = run.script ? run.prompt : laterPrompt()
    facts.push(hostDraft('run.queued', { run: resumedRun(run, prompt, receipt.later) }, now))
    return done(facts)
  }
  // 闸门脚本「跑完但没过」按 succeeded 落，否则 failed 边永远走不到；业务结论交给 verdict。
  const stage = run.stageId === null ? undefined : view.stages.get(run.stageId)
  const settled = scriptGateSettled(run, receipt, stage, now)
  facts.push(...settlementFacts(settled, now, HOST_SCHEDULER))
  if (run.purpose === 'stage') {
    const outcome =
      stage === undefined || stage.judge === null
        ? undefined
        : gateVerdictOf(receipt, stage, settled)
    const transition: StageTransition = review.blocked
      ? blockedTransition(view, run, review, now, env)
      : stageTransitionFacts(view, settled, outcome, now, env)
    facts.push(...transition.facts)
    if (transition.enter !== undefined) {
      // 阶段流转后的下一轮开新会话；上一轮正文与修复清单已在提示词里，续接只会重送全量工具流水。
      const promptView = transitionPromptView(view, settled, transition, transition.enter)
      facts.push(
        ...entryRunFacts(promptView, transition.enter, now, env, HOST_SCHEDULER, undefined, {
          roundSession: 'fresh',
          review: review.report,
          // 本批交付 worktree/分支传入紧随的阶段，让评审、验收与 PR 都在真正有改动的树上执行。
          worktree: receipt.deliverables?.worktree ?? null,
          branch: receipt.deliverables?.branch ?? null,
        }),
      )
    }
    for (const fact of transition.facts) {
      // 线程内任务全部完成才归档；同批新派回本话题的卡尚未入视图，也须算作 active。
      if (fact.type === 'task.finished') {
        const completedTask = (fact.payload as { task: Task }).task
        const thread =
          completedTask.threadId === null ? undefined : view.threads.get(completedTask.threadId)
        const overrides = batchTaskPhases(view, facts)
        facts.push(
          ...closeIfAllDone(
            view,
            threadWithBatchTasks(thread, facts),
            now,
            HOST_SCHEDULER,
            overrides,
          ),
        )
      }
    }
    // 子任务全结束后触发父任务 rollup；批内去重并沿链级联。
    const settledOverrides = batchTaskPhases(view, facts)
    const rolledUp = new Set<Id>()
    for (let round = 0; round < 8; round += 1) {
      let changed = false
      for (const fact of [...facts]) {
        if (fact.type !== 'task.finished') continue
        const completedTask = (fact.payload as { task: Task }).task
        if (completedTask.parentTaskId === null || rolledUp.has(completedTask.parentTaskId))
          continue
        const extra = childrenSettledFacts(
          view,
          completedTask.parentTaskId,
          now,
          env,
          HOST_SCHEDULER,
          settledOverrides,
        )
        if (extra.length === 0) continue
        rolledUp.add(completedTask.parentTaskId)
        facts.push(...extra)
        for (const item of extra) {
          if (item.type === 'task.finished') {
            const { task, outcome } = item.payload as {
              task: Task
              outcome: 'done' | 'cancelled'
            }
            settledOverrides.set(task.id, finishedPhaseOf(outcome))
          }
        }
        changed = true
      }
      if (!changed) break
    }
  }
  if (run.purpose === 'chat') {
    facts.push(...chatMessageFacts(view, run, settled, now, env))
    // 把续接会话 id 记到对话上，下一轮直接续接，避免整段重发。
    const conversation =
      run.conversationId === null ? undefined : view.conversations.get(run.conversationId)
    if (conversation && settled.sessionId !== null) {
      facts.push(
        hostDraft(
          'conversation.updated',
          { conversation: { ...conversation, sessionId: settled.sessionId, updatedAt: now } },
          now,
        ),
      )
    }
  }
  return done(facts)
}

export function cancelRun(
  view: View,
  input: Extract<Input, { type: 'run.cancel' }>,
  now: Iso,
): Decision {
  const run = view.runs.get(input.runId)
  if (!run) return reject('not_found', '运行不存在: ' + input.runId)
  if (run.status !== 'queued' && run.status !== 'running' && run.status !== 'waiting') {
    return reject('conflict', '运行已结束，无法取消: ' + input.runId)
  }
  if (run.cancelRequested) return done([])
  return done([
    ownerDraft(
      'run.cancel_requested',
      { run: { ...run, cancelRequested: true }, by: 'owner' },
      now,
    ),
  ])
}

export function settleRunByHost(
  view: View,
  input: Extract<Input, { type: 'run.host_settled' }>,
  now: Iso,
  env: Environment,
): Decision {
  const run = view.runs.get(input.runId)
  if (!run) return reject('not_found', '运行不存在: ' + input.runId)
  const actor = input.status === 'cancelled' ? HOST_CANCEL : HOST_SCHEDULER
  const facts: FactDraft[] = hostSettledFacts(run, input, now, actor)
  // 聊天 run 即使由宿主兜底终态也补 assistant 消息，确保中断/取消/超时可见。
  if (run.purpose === 'chat') {
    for (const fact of facts) {
      if (fact.type !== 'run.failed' && fact.type !== 'run.cancelled') continue
      const settled = (fact.payload as { run: RunRow }).run as SettledRun
      facts.push(...chatMessageFacts(view, settled, settled, now, env))
    }
  }
  return done(facts)
}

export function tickClock(view: View, now: Iso, env: Environment, downtimeMs = 0): Decision {
  const facts: FactDraft[] = []
  if (downtimeMs > 0) {
    for (const run of view.runs.values()) {
      facts.push(...downtimeGraceFacts(run, downtimeMs, now, HOST_SCHEDULER))
    }
    if (facts.length > 0) return done(facts)
  }
  for (const run of view.runs.values()) {
    if (deadlineReached(run, now)) {
      facts.push(...timeoutFacts(run, now, HOST_TIMEOUT))
    } else if (leaseExpired(run, now)) {
      facts.push(...abandonedFacts(run, now, env.limits, HOST_TIMER))
    }
  }
  facts.push(...expiredCardFacts(view, now))
  facts.push(...stallReminderFacts(view, now))
  facts.push(...stallSweepFacts(view, now, env))
  facts.push(...cronTaskFacts(view, now, env, env.timezone))
  // 14 天无活动的 open 线程归档，仅影响 UI 检索，不改任务或运行。
  facts.push(...inactivityFacts(view, now, HOST_TIMER))
  return done(facts)
}
