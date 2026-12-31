/** 选定带去向选项后的流转：先结算等待中的 run（终态，不走出口不续接），再按去向动任务。 */
import type { Card, CardAnswerVia, OptionAction, RunRow, Task } from '@workbench/protocol/entities'
import { isTaskOver, taskPhaseOf, terminalOutcomeOf } from '@workbench/protocol/entities'
import type { Decision, Environment, FactDraft, Iso, View } from '../core/types'
import { entryRunFacts } from './task-effects'
import { moveTaskToStage } from './workflow/stage-machine'
import { childrenSettledFacts } from './spawn'
import { batchTaskPhases, closeIfAllDone, threadOfTask, threadWithBatchTasks } from './threads'
import { done, HOST_SCHEDULER, ownerDraft, reject, workflowWithStages } from './commands/common'

/** 等待中的 run 直接结算为 succeeded：不走出口表、不续接。 */
const settleWaiting = (run: RunRow, now: Iso): RunRow => ({
  ...run,
  status: 'succeeded',
  endedAt: now,
  leaseId: null,
  leaseUntil: null,
  deadlineAt: null,
})

/** 任务结束（含归档）时的收口：task.finished、可选 task.archived、线程与子任务结算。 */
function finishFacts(
  view: View,
  task: Task,
  settled: Task,
  outcome: 'done' | 'cancelled',
  now: Iso,
  env: Environment,
  archive: boolean,
): FactDraft[] {
  const facts: FactDraft[] = [
    ownerDraft('task.finished', { task: settled, outcome }, now),
    ...(archive
      ? [ownerDraft('task.archived', { task: { ...settled, archivedAt: now } }, now)]
      : []),
  ]
  // 同批新派回本话题的卡尚未入视图，结算判定需把它计作未结束。
  const phases = batchTaskPhases(view, facts)
  phases.set(task.id, outcome === 'cancelled' ? 'cancelled' : 'finished')
  facts.push(
    ...closeIfAllDone(
      view,
      threadWithBatchTasks(threadOfTask(view, task), facts),
      now,
      OWNER_FOR_EXIT,
      phases,
    ),
  )
  if (task.parentTaskId !== null) {
    facts.push(...childrenSettledFacts(view, task.parentTaskId, now, env, OWNER_FOR_EXIT, phases))
  }
  return facts
}

const OWNER_FOR_EXIT = { kind: 'owner', via: 'ui' } as const

export function optionExitAnswer(
  view: View,
  answered: Card,
  action: OptionAction,
  run: RunRow,
  by: CardAnswerVia,
  byRef: string,
  note: string,
  now: Iso,
  env: Environment,
): Decision {
  const task = answered.taskId === null ? undefined : view.tasks.get(answered.taskId)
  if (!task) return reject('not_found', '任务不存在: ' + String(answered.taskId))
  const workflow = view.workflows.get(task.workflowId)
  if (!workflow) return reject('not_found', '工作流不存在: ' + task.workflowId)
  const flow = workflowWithStages(view, workflow)
  const current = flow.stages.find((stage) => stage.id === task.currentStageId)
  if (!current) return reject('conflict', '任务当前阶段无效')

  // 去向不可执行时整次作答拒绝、不落任何事实，卡片保持未答可重选。
  let target = current
  if (action.do === 'goto') {
    const matches = flow.stages.filter((stage) => stage.name === action.stage)
    const found = matches.length === 1 ? matches[0] : undefined
    if (!found) return reject('invalid_input', '目标阶段不存在或重名: ' + action.stage)
    if (found.id === task.currentStageId) {
      return reject('invalid_input', '目标阶段已是当前阶段: ' + action.stage)
    }
    target = found
  } else if (action.do === 'retry') {
    if (isTaskOver(taskPhaseOf(current))) return reject('conflict', '任务已结束，不能重新执行')
    if (current.entryMode !== 'agent' && current.entryMode !== 'script') {
      return reject('conflict', '当前阶段不派活，无法重新执行: ' + current.name)
    }
    const queued = entryRunFacts(view, task, now, env, OWNER_FOR_EXIT, undefined, {
      roundSession: 'resume',
    })
    if (queued.length === 0) {
      return reject('conflict', '当前阶段没有可用的智能体 / 脚本或运行时: ' + current.name)
    }
  }

  const facts: FactDraft[] = [
    {
      type: 'card.answered',
      actor: { kind: 'owner', via: by },
      at: now,
      payload: {
        card: answered,
        by,
        ...(byRef === '' ? {} : { byRef }),
        ...(note === '' ? {} : { note }),
      },
    },
    {
      type: 'run.succeeded',
      actor: HOST_SCHEDULER,
      at: now,
      payload: { run: settleWaiting(run, now) },
    },
  ]

  switch (action.do) {
    case 'goto': {
      const next = moveTaskToStage(task, target.id, flow).task
      const moved: Task = { ...next, updatedAt: now }
      facts.push(
        ownerDraft(
          'task.moved',
          { task: moved, from: task.currentStageId, to: moved.currentStageId },
          now,
        ),
      )
      const outcome = terminalOutcomeOf(target)
      if (outcome === null) facts.push(...entryRunFacts(view, moved, now, env, OWNER_FOR_EXIT))
      else facts.push(...finishFacts(view, task, moved, outcome, now, env, false))
      break
    }
    case 'retry':
      facts.push(
        ...entryRunFacts(view, task, now, env, OWNER_FOR_EXIT, undefined, {
          roundSession: 'resume',
        }),
      )
      break
    case 'await':
      break
    case 'close':
      facts.push(...finishFacts(view, task, { ...task, updatedAt: now }, 'done', now, env, true))
      break
  }
  return done(facts)
}
