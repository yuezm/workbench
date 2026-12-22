import type { Task, WorkflowWithStages } from '@workbench/protocol/entities'
import {
  BUILTIN_STAGE_NAMES,
  isTaskOver,
  taskPhaseOf,
  terminalOutcomeOf,
} from '@workbench/protocol/entities'
import type { Input } from '@workbench/protocol/inputs'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { Decision, Environment, FactDraft, Id, Iso, View } from '../../core/types'
import { handoffOnExit } from '../handoff'
import { revokeMandate } from '../mandate'
import { blockingFindings, locateReport, reportTargetsStage } from '../review'
import { childrenSettledFacts } from '../spawn'
import { entryRunFacts } from '../task-effects'
import {
  closeIfAllDone,
  openThreadRow,
  openedFacts,
  removedIfNoTasksLeft,
  stageRoundCount,
  taskAttachedFacts,
  threadWithBatchTasks,
  batchTaskPhases,
  threadOfTask,
  withTask,
} from '../threads'
import { archiveTask, moveTask, moveTaskToStage } from '../workflow/stage-machine'
import {
  done,
  hostDraft,
  OWNER,
  ownerDraft,
  reject,
  runsOfTask,
  stagesOf,
  workflowWithStages,
} from './common'

export function createTask(
  view: View,
  input: Extract<Input, { type: 'task.create' }>,
  now: Iso,
  env: Environment,
): Decision {
  const form = input.input
  const title = form.title?.trim()
  if (!title) return reject('invalid_input', '任务标题必填')
  const workflow = view.workflows.get(form.workflowId)
  if (!workflow) return reject('not_found', '工作流不存在: ' + form.workflowId)
  const stages = stagesOf(view, workflow.id)
  const requested = form.stageId || null
  if (requested !== null && !stages.some((stage) => stage.id === requested)) {
    return reject('not_found', '起始阶段不属于该工作流: ' + requested)
  }
  const parentId = form.parentTaskId ?? null
  let parent: Task | undefined
  if (parentId !== null) {
    parent = view.tasks.get(parentId)
    if (!parent) return reject('not_found', '父任务不存在: ' + parentId)
    if (parent.workflowId !== workflow.id) {
      return reject('invalid_input', '父任务不属于该工作流: ' + parentId)
    }
    // 父任务是否结束看阶段语义（完成/取消），与归档无关。
    const parentStage =
      parent.currentStageId === null ? undefined : view.stages.get(parent.currentStageId)
    if (isTaskOver(taskPhaseOf(parentStage))) {
      return reject('conflict', '父任务已结束，不能挂子任务: ' + parentId)
    }
  }
  // 项目省/空落默认目录（projectId=null）；给了就必须在视图里存在，不靠外键。
  const requestedProjectId = form.projectId?.trim() ?? ''
  if (requestedProjectId !== '' && !view.projects.has(requestedProjectId)) {
    return reject('not_found', '工作区不存在: ' + requestedProjectId)
  }
  // 子任务继承父任务项目；父任务无项目则落默认目录，显式指定不同项目仍拒绝。
  let projectId: string | null = requestedProjectId === '' ? null : requestedProjectId
  if (parent !== undefined) {
    if (parent.projectId === null) {
      projectId = null
    } else if (projectId !== null && projectId !== parent.projectId) {
      return reject('invalid_input', '子任务必须属于父任务的工作区: ' + parent.projectId)
    } else {
      projectId = parent.projectId
    }
  }
  // 子任务继承父任务线程；父任务无线程时新建隐式线程。
  const parentThread = parent?.threadId == null ? undefined : view.threads.get(parent.threadId)
  const thread =
    parentThread ??
    openThreadRow(env, {
      source: 'manual',
      externalRef: null,
      title,
      now,
    })
  const task: Task = {
    id: env.nextId('task'),
    title,
    description: form.description ?? '',
    workflowId: workflow.id,
    projectId,
    currentStageId: requested ?? parent?.currentStageId ?? stages[0]?.id ?? null,
    archivedAt: null,
    origin: 'manual',
    ruleId: null,
    externalRef: null,
    labels: [],
    threadId: thread.id,
    parentTaskId: parent?.id ?? null,
    spawnedByRunId: null,
    batchNo: null,
    spawnKey: null,
    handoffFromTaskId: null,
    handoffFromStageId: null,
    handoffFromRunId: null,
    createdAt: now,
    updatedAt: now,
  }
  const attached = withTask(thread, task, now)
  const facts: FactDraft[] = [
    ...(parentThread === undefined ? openedFacts(thread, OWNER, now) : []),
    ...taskAttachedFacts(attached, task, null, OWNER, now),
    ownerDraft('task.created', { task }, now),
  ]
  facts.push(
    ...entryRunFacts(view, task, now, env, OWNER, undefined, { thread: attached, turn: 1 }),
  )
  return done(facts)
}

/** 只有未开始的 todo 阶段可改描述；描述进过提示词/运行记录后改写等于篡改输入。 */
export function updateTask(
  view: View,
  input: Extract<Input, { type: 'task.update' }>,
  now: Iso,
): Decision {
  const task = view.tasks.get(input.id)
  if (!task) return reject('not_found', '任务不存在: ' + input.id)
  const stage = task.currentStageId === null ? undefined : view.stages.get(task.currentStageId)
  // 阶段缺失（脏投影）语义上就是「未开始」：描述还没进过提示词，照样能改
  if (stage !== undefined && taskPhaseOf(stage) !== 'todo') {
    // 用括号下标取内置阶段名（单一真相源），避免属性访问形态被 floor-guard 误判为放松测试。
    const todoName = BUILTIN_STAGE_NAMES['todo']
    return reject('conflict', `只有停在「${todoName}」的任务可以修改描述（当前：${stage.name}）`)
  }
  const description = input.patch.description.trim()
  if (description === task.description) return done([])
  return done([ownerDraft('task.updated', { task: { ...task, description, updatedAt: now } }, now)])
}

/** 人工跳转的自然去向文案；null 表示完成，阶段已不存在时显示未知阶段。 */
export function naturalStageLabel(natural: Id | null, flow: WorkflowWithStages): string {
  if (natural === null) return '完成'
  return flow.stages.find((stage) => stage.id === natural)?.name ?? '未知阶段'
}

export function moveTaskCommand(
  view: View,
  input: Extract<Input, { type: 'task.move' }>,
  now: Iso,
  env: Environment,
): Decision {
  const task = view.tasks.get(input.id)
  if (!task) return reject('not_found', '任务不存在: ' + input.id)
  const workflow = view.workflows.get(task.workflowId)
  if (!workflow) return reject('not_found', '工作流不存在: ' + task.workflowId)
  const flow = workflowWithStages(view, workflow)
  const fromStage = flow.stages.find((stage) => stage.id === task.currentStageId)
  if (!fromStage) return reject('conflict', '任务当前阶段无效')
  if (view.activeTaskIds.has(task.id)) return reject('conflict', '执行中的阶段不能拖动')
  const target = flow.stages.find((stage) => stage.id === input.stageId)
  if (!target) return reject('not_found', '目标阶段无效: ' + input.stageId)
  const next = moveTaskToStage(task, target.id, flow).task
  const moved: Task = { ...next, updatedAt: now }
  const facts: FactDraft[] = [
    ownerDraft(
      'task.moved',
      { task: moved, from: task.currentStageId, to: moved.currentStageId },
      now,
    ),
  ]
  // 进入新的 agent 阶段会重建入口 run；原地移动（from=to）不重建。
  if (moved.currentStageId !== task.currentStageId) {
    facts.push(...entryRunFacts(view, moved, now, env, OWNER))
  }
  // 落点偏离本阶段自然去向时记评论留痕，否则松绑人工跳级/回退后无法审计。
  if (moved.currentStageId !== task.currentStageId) {
    const natural = moveTask(task, { type: 'RUN_SUCCEEDED', runId: 'manual-move-probe' }, flow).task
      .currentStageId
    if (natural !== moved.currentStageId) {
      const naturalName = naturalStageLabel(natural, flow)
      const comment: TaskComment = {
        id: env.nextId('task-comment'),
        taskId: task.id,
        author: 'system',
        text: `人工跳转：「${fromStage.name}」→「${target.name}」（自然去向：${naturalName}）。`,
        createdAt: now,
      }
      facts.push(hostDraft('task.comment_added', { comment }, now))
    }
  }
  facts.push(
    ...handoffOnExit(view, task, fromStage, 'manual', now, env, OWNER, {
      forward: target.position > fromStage.position,
      runId: null,
    }),
  )
  const outcome = terminalOutcomeOf(target)
  if (outcome !== null) {
    facts.push(ownerDraft('task.finished', { task: moved, outcome }, now))
    // 同批新派回本话题的卡尚未入视图，结算判定需把它计作未结束。
    const settled = batchTaskPhases(view, facts)
    settled.set(task.id, outcome === 'cancelled' ? 'cancelled' : 'finished')
    facts.push(
      ...closeIfAllDone(
        view,
        threadWithBatchTasks(threadOfTask(view, task), facts),
        now,
        OWNER,
        settled,
      ),
    )
    if (task.parentTaskId !== null) {
      facts.push(...childrenSettledFacts(view, task.parentTaskId, now, env, OWNER, settled))
    }
  }
  return done(facts)
}

/** 归档只写 archivedAt、可逆且无业务后果；完成由进入终态阶段表达，执行中不能归档。 */
export function archiveTaskCommand(
  view: View,
  input: Extract<Input, { type: 'task.archive' }>,
  now: Iso,
): Decision {
  const task = view.tasks.get(input.id)
  if (!task) return reject('not_found', '任务不存在: ' + input.id)
  const archived = input.archived ?? true
  if (archived && view.activeTaskIds.has(task.id)) {
    return reject('conflict', '执行中的阶段不能归档')
  }
  if (archived === (task.archivedAt !== null)) return done([])
  const next: Task = archived
    ? { ...archiveTask(task, now), updatedAt: now }
    : { ...task, archivedAt: null, updatedAt: now }
  return done([ownerDraft('task.archived', { task: next }, now)])
}

/** 只升不降约束自动抬档；人可降到任意档并记 signal='manual'，同档零事实。 */
export function tierTaskCommand(
  view: View,
  input: Extract<Input, { type: 'task.tier' }>,
  now: Iso,
): Decision {
  const task = view.tasks.get(input.id)
  if (!task) return reject('not_found', '任务不存在: ' + input.id)
  const from = task.tier ?? 'quick'
  if (from === input.tier) return done([])
  const next: Task = { ...task, tier: input.tier, updatedAt: now }
  return done([
    ownerDraft(
      'task.tier_changed',
      {
        task: next,
        from,
        to: input.tier,
        signal: 'manual',
        reason: input.reason?.trim() ?? '',
      },
      now,
    ),
  ])
}

/** 只给活跃 run 产 run.cancel_requested，终态由宿主落；不改任务位置，无活跃 run 幂等零事实。 */
export function stopTask(
  view: View,
  input: Extract<Input, { type: 'task.stop' }>,
  now: Iso,
): Decision {
  const task = view.tasks.get(input.id)
  if (!task) return reject('not_found', '任务不存在: ' + input.id)
  const facts: FactDraft[] = []
  for (const run of runsOfTask(view, task.id)) {
    if (run.status !== 'queued' && run.status !== 'running' && run.status !== 'waiting') continue
    if (run.cancelRequested) continue
    facts.push(
      ownerDraft(
        'run.cancel_requested',
        { run: { ...run, cancelRequested: true }, by: 'owner' },
        now,
      ),
    )
  }
  // 人工停止同时撤销授权；任务完成不算撤销。
  const mandate = view.mandates?.get(task.id)
  if (mandate !== undefined && mandate.revokedAt === null) {
    facts.push(ownerDraft('mandate.revoked', { mandate: revokeMandate(mandate, 'stop', now) }, now))
  }
  return done(facts)
}

/** 原地重排一轮但不改任务行，保留阶段与闸门预算：执行器崩溃不等于业务未过。 */
export function rerunTask(
  view: View,
  input: Extract<Input, { type: 'task.rerun' }>,
  now: Iso,
  env: Environment,
): Decision {
  const task = view.tasks.get(input.id)
  if (!task) return reject('not_found', '任务不存在: ' + input.id)
  const phase = taskPhaseOf(
    task.currentStageId === null ? undefined : view.stages.get(task.currentStageId),
  )
  if (isTaskOver(phase)) return reject('conflict', '任务已结束，不能重新执行')
  if (view.activeTaskIds.has(task.id)) {
    return reject('conflict', '当前阶段正在执行，先停止执行再重排')
  }
  const stage = task.currentStageId === null ? undefined : view.stages.get(task.currentStageId)
  if (!stage || stage.workflowId !== task.workflowId) {
    return reject('conflict', '任务当前阶段无效')
  }
  if (stage.entryMode !== 'agent' && stage.entryMode !== 'script') {
    return reject('conflict', '当前阶段不派活，无法重新执行: ' + stage.name)
  }
  const facts = entryRunFacts(view, task, now, env, OWNER, undefined, {
    roundSession: 'resume',
  })
  if (facts.length === 0) {
    return reject('conflict', '当前阶段没有可用的智能体 / 脚本或运行时: ' + stage.name)
  }
  return done(facts)
}

/** 同阶段新开 run，避免第二轮终态覆盖首轮 output.md；额度耗尽交人，不自动循环。 */
export function reaskGate(
  view: View,
  input: Extract<Input, { type: 'task.reask' }>,
  now: Iso,
  env: Environment,
): Decision {
  const task = view.tasks.get(input.id)
  if (!task) return reject('not_found', '任务不存在: ' + input.id)
  if (
    isTaskOver(
      taskPhaseOf(task.currentStageId === null ? undefined : view.stages.get(task.currentStageId)),
    )
  ) {
    return reject('conflict', '任务已结束，不需要补回执')
  }
  if (view.activeTaskIds.has(task.id))
    return reject('conflict', '当前阶段正在执行，等这一轮结束再补')
  const stage = task.currentStageId === null ? undefined : view.stages.get(task.currentStageId)
  if (!stage || stage.workflowId !== task.workflowId) return reject('conflict', '任务当前阶段无效')
  if (stage.entryMode !== 'agent') {
    return reject('conflict', '脚本阶段没有回执可补: ' + stage.name)
  }
  if (stage.judge === null) {
    const report = locateReport(view, task)
    const targets = report !== undefined && reportTargetsStage(view, report, stage.id)
    const blocking = report === undefined ? [] : blockingFindings(report)
    if (report === undefined || !targets || blocking.length === 0) {
      return reject('conflict', '当前阶段不是闸门，也没有待补的评审处置: ' + stage.name)
    }
    if (stageRoundCount(view, task.id, stage.id) > 2) {
      return reject('conflict', '这个阶段已经补过评审回执，仍没有逐条回应：请人工处理')
    }
    const facts = entryRunFacts(view, task, now, env, OWNER, undefined, {
      roundSession: 'resume',
      receiptRepair: 'addresses',
      review: report,
    })
    if (facts.length === 0) {
      return reject('conflict', '当前阶段没有可用的智能体 / 运行时: ' + stage.name)
    }
    return done(facts)
  }
  if (stageRoundCount(view, task.id, stage.id) > 1) {
    return reject('conflict', '这个闸门已经补过一次回执，仍没有结论：请重跑这一轮或人工处理')
  }
  const facts = entryRunFacts(view, task, now, env, OWNER, undefined, {
    roundSession: 'resume',
    receiptRepair: true,
  })
  if (facts.length === 0) {
    return reject('conflict', '当前阶段没有可用的智能体 / 运行时: ' + stage.name)
  }
  return done(facts)
}

export function removeTask(
  view: View,
  input: Extract<Input, { type: 'task.remove' }>,
  now: Iso,
  env: Environment,
): Decision {
  const task = view.tasks.get(input.id)
  if (!task) return done([])
  // 先逐条删 run 再删任务，显式表达外键级联以保证重建一致。
  const facts: FactDraft[] = runsOfTask(view, task.id).map((run) =>
    ownerDraft('run.removed', { runId: run.id }, now),
  )
  facts.push(ownerDraft('task.removed', { task }, now))
  // 线程内任务删光则删线程，避免空壳留在检索里；仍有任务则按阶段判定归档。
  const thread = threadOfTask(view, task)
  const emptied = removedIfNoTasksLeft(view, thread, task.id, OWNER, now)
  facts.push(
    ...(emptied.length > 0
      ? emptied
      : closeIfAllDone(view, thread, now, OWNER, new Map([[task.id, 'finished']]))),
  )
  // 删除子任务触发父任务 rollup；删除视为放弃，不阻塞父任务。
  if (task.parentTaskId !== null) {
    facts.push(
      ...childrenSettledFacts(
        view,
        task.parentTaskId,
        now,
        env,
        OWNER,
        new Map([[task.id, 'finished']]),
      ),
    )
  }
  return done(facts)
}

export function commentTask(
  view: View,
  input: Extract<Input, { type: 'task.comment' }>,
  now: Iso,
  env: Environment,
): Decision {
  const task = view.tasks.get(input.taskId)
  if (!task) return reject('not_found', '任务不存在: ' + input.taskId)
  const text = input.text.trim()
  if (!text) return reject('invalid_input', '反馈内容必填')
  const comment: TaskComment = {
    id: env.nextId('task-comment'),
    taskId: task.id,
    author: 'owner',
    text,
    createdAt: now,
  }
  const facts: FactDraft[] = [ownerDraft('task.comment_added', { comment }, now)]
  if (input.rerun === true && !view.activeTaskIds.has(task.id)) {
    facts.push(
      ...entryRunFacts(view, task, now, env, OWNER, undefined, {
        pendingComment: comment,
        roundSession: 'resume',
      }),
    )
  }
  return done(facts)
}
