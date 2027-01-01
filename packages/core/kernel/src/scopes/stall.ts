/** 硬门未处置在预算内自动补 addresses；预算耗尽转阶段错误、进已阻塞并开停机卡交人，不静默停住。 */
import type { Card, RunRow, Task, WorkflowStage } from '@workbench/protocol/entities'
import { isTaskOver, taskPhaseOf } from '@workbench/protocol/entities'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { Decision, Environment, FactDraft, Id, Iso, View } from '../core/types'
import { stallDueAt, stallWatchList } from '../core/stall'
import { stallCardFacts } from './cards'
import { REPAIR_BUDGET, blockingFindings, repairRounds, type ReviewOutcome } from './review'
import { entryRunFacts } from './task-effects'
import { HOST_SCHEDULER, hostDraft } from './commands/common'

/** 阶段错误的原因（写进 `stage.errored.payload.reason`，`project` 不写表）。 */
export type StageErroredReason =
  'review_unaddressed' | 'budget_exhausted' | 'stalled' | 'receipt_invalid'

/** 出错定位：任务 + 阶段 + 触发的那一轮（评论 id 与审计用，不要求 run 还在跑）。 */
export interface StageErroredTarget {
  taskId: Id
  stageId: Id
  /** 触发收口的那一轮；静默哨兵用最近一轮的 id */
  runId: Id
}

/** 修复已完成，只缺可机读处置才自动补 addresses；额度按本轮报告派生，避免多轮打回时永远不补。 */
export function addressRepairFacts(
  view: View,
  run: RunRow,
  review: ReviewOutcome,
  now: Iso,
  env: Environment,
): FactDraft[] {
  if (review.report === undefined) return []
  const task = run.taskId === null ? undefined : view.tasks.get(run.taskId)
  const stage = run.stageId === null ? undefined : view.stages.get(run.stageId)
  if (task === undefined || stage === undefined) return []
  // 闸门自己的「没给结论」走 `receiptRepairText`；这里只管执行阶段缺评审处置。
  if (stage.entryMode !== 'agent' || stage.judge !== null) return []
  if (repairRounds(view, task, stage.id, review.report) > REPAIR_BUDGET) return []
  return entryRunFacts(view, task, now, env, HOST_SCHEDULER, undefined, {
    roundSession: 'resume',
    receiptRepair: 'addresses',
    review: review.report,
  })
}

/** 阶段错误的原因文案（评论 / 卡 / 知会共用一句话，不各写一套）。 */
function stageErroredText(stageName: string, review: ReviewOutcome): string {
  const open = review.report === undefined ? [] : blockingFindings(review.report)
  const ids = open
    .slice(0, 5)
    .map((finding) => finding.id)
    .join('、')
  const more = open.length > 5 ? ` 等 ${open.length} 条` : ''
  return open.length > 0
    ? `阶段「${stageName}」无法推进：评审补了 ${REPAIR_BUDGET} 轮回执仍缺逐条处置（${ids}${more}）。`
    : `阶段「${stageName}」无法推进：本份评审下已跑满 ${REPAIR_BUDGET} 轮补回执。`
}

/** 正常跑完的 run 不应伪装失败；阶段无法推进用 stage.errored 并强制进已阻塞、开停机卡交人。 */
export function stageErroredFacts(
  view: View,
  target: StageErroredTarget,
  review: ReviewOutcome,
  now: Iso,
  env: Environment,
  options?: { reason?: StageErroredReason; text?: string },
): FactDraft[] {
  const task = view.tasks.get(target.taskId)
  const stage = view.stages.get(target.stageId)
  if (task === undefined || stage === undefined) return []
  if (isTaskOver(taskPhaseOf(view.stages.get(task.currentStageId ?? '')))) return []
  const open = review.report === undefined ? [] : blockingFindings(review.report)
  const text = options?.text ?? stageErroredText(stage.name, review)
  const blocked = [...view.stages.values()].find(
    (item) => item.workflowId === task.workflowId && item.builtin === 'blocked',
  )
  const parked: Task =
    blocked === undefined || blocked.id === task.currentStageId
      ? { ...task, updatedAt: now }
      : { ...task, currentStageId: blocked.id, gateFailsByStage: {}, updatedAt: now }
  const facts: FactDraft[] = [
    {
      type: 'stage.errored',
      actor: HOST_SCHEDULER,
      at: now,
      payload: {
        task: parked,
        stage: stage.id,
        stageName: stage.name,
        reason: options?.reason ?? (open.length > 0 ? 'review_unaddressed' : 'budget_exhausted'),
        reportId: review.report?.id ?? null,
        findings: open.slice(0, 10).map((finding) => finding.id),
      },
    },
  ]
  if (parked.currentStageId !== task.currentStageId) {
    facts.push(
      hostDraft(
        'task.moved',
        { task: parked, from: task.currentStageId, to: parked.currentStageId },
        now,
      ),
    )
  }
  const comment: TaskComment = {
    id: `stage-errored-${target.runId}`,
    taskId: task.id,
    author: 'system',
    text:
      `${text}任务已移到「已阻塞」，处理完把它拖回该阶段即可继续（补轮预算从拖回时刻重新计）。` +
      (review.report === undefined
        ? ''
        : `相关报告：rev ${review.report.rev}（${review.report.id}）。`),
    createdAt: now,
  }
  facts.push(hostDraft('task.comment_added', { comment }, now))
  facts.push(
    ...stallCardFacts(
      view,
      {
        task: parked,
        runId: target.runId,
        title: `任务停机待接手：${task.title}`,
        text,
      },
      now,
      env,
    ),
  )
  return facts
}

/** 缺省失败去向进入「已阻塞」的评论与停机卡：与阶段错误收口同形，但不产 stage.errored。 */
export function defaultFailureBlockedFacts(
  view: View,
  input: { task: Task; stage: WorkflowStage; guard: 'errored' | 'failed'; runId: Id },
  now: Iso,
  env: Environment,
): FactDraft[] {
  const trigger = input.guard === 'errored' ? '出错' : '未通过'
  const text = `阶段「${input.stage.name}」${trigger}（触发键 ${input.guard}）：任务已进入「已阻塞」，处理完拖回该阶段即可继续。`
  const comment: TaskComment = {
    id: env.nextId('task-comment'),
    taskId: input.task.id,
    author: 'system',
    text,
    createdAt: now,
  }
  return [
    hostDraft('task.comment_added', { comment }, now),
    ...stallCardFacts(
      view,
      { task: input.task, runId: input.runId, title: `任务停机待接手：${input.task.title}`, text },
      now,
      env,
    ),
  ]
}

export function blockedTransition(
  view: View,
  run: RunRow,
  review: ReviewOutcome,
  now: Iso,
  env: Environment,
): { facts: FactDraft[] } {
  const repair = addressRepairFacts(view, run, review, now, env)
  if (repair.length > 0) return { facts: repair }
  if (run.taskId === null || run.stageId === null) return { facts: [] }
  return {
    facts: stageErroredFacts(
      view,
      { taskId: run.taskId, stageId: run.stageId, runId: run.id },
      review,
      now,
      env,
    ),
  }
}

/** 进入非内置 notifyOnPark 阶段时开停机卡，复用喊人口径；同批或视图已有开卡则跳过，出口统一覆盖所有移入路径。 */
export function parkNoticesOnEnter(
  view: View,
  decision: Decision,
  now: Iso,
  env: Environment,
): Decision {
  if (decision.facts.length === 0) return decision
  const facts = [...decision.facts]
  const covered = new Set<Id>()
  for (const fact of facts) {
    if (fact.type !== 'card.opened') continue
    const card = (fact.payload as { card: Card }).card
    if (card.kind === 'stall' && card.taskId !== null) covered.add(card.taskId)
  }
  for (const card of view.cards.values()) {
    if (card.kind === 'stall' && card.status === 'open' && card.taskId !== null) {
      covered.add(card.taskId)
    }
  }
  for (const fact of facts) {
    if (fact.type !== 'task.moved') continue
    const { task } = fact.payload as { task: Task }
    const stage = task.currentStageId === null ? undefined : view.stages.get(task.currentStageId)
    if (stage === undefined || (stage.builtin ?? null) !== null) continue
    // 只对「不派活」的阶段生效：会派活的阶段进入时已经有一轮 run，静默哨兵负责它的停机
    if (stage.entryMode === 'agent' || stage.entryMode === 'script') continue
    if (stage.notifyOnPark !== true) continue
    if (covered.has(task.id)) continue
    covered.add(task.id)
    facts.push(
      ...stallCardFacts(
        view,
        {
          task,
          // 这一路径没有「刚跑完的那一轮」：卡不挂 run（`answerFacts` 对 stall 直接放行）。
          // 塞空串会在投影侧撞 `cards.run_id` 的外键（父行不存在），必须落 null。
          runId: null,
          title: `轮到你：${stage.name}`,
          text: `任务已进入「${stage.name}」：这一步要人来做，机器不会自己往下走。做完把它拖到下一个阶段即可。`,
        },
        now,
        env,
      ),
    )
  }
  return facts.length === decision.facts.length ? decision : { ...decision, facts }
}

/** 兜底无人管任务以覆盖未预见的静默路径；命中沿用同一阶段错误、已阻塞、停机卡与通知收口。 */
export function stallSweepFacts(view: View, now: Iso, env: Environment): FactDraft[] {
  const facts: FactDraft[] = []
  for (const watch of stallWatchList(view)) {
    if (stallDueAt(watch) > now) continue
    const stage = view.stages.get(watch.stageId)
    const minutes = Math.max(0, Math.round((Date.parse(now) - Date.parse(watch.endedAt)) / 60_000))
    facts.push(
      ...stageErroredFacts(
        view,
        { taskId: watch.task.id, stageId: watch.stageId, runId: watch.runId },
        { facts: [], blocked: true },
        now,
        env,
        {
          reason: 'stalled',
          text: `阶段「${stage?.name ?? watch.stageId}」已静默 ${minutes} 分钟：没有活跃运行，也没有在等回答的卡片。`,
        },
      ),
    )
  }
  return facts
}
