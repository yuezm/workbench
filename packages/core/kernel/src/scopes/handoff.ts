import type {
  BuiltinStageKey,
  StageHandoffGuard,
  StageInput,
  Task,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { Actor, Environment, FactDraft, Id, Iso, View } from '../core/types'
import { entryRunFacts } from './task-effects'
import { openThreadRow, openedFacts, taskAttachedFacts, withTask } from './threads'
import { handoffTargetsOf, stagesOfWorkflow, type HandoffTarget } from './workflow/stage-handoffs'

export { handoffTargetsOf, stagesOfWorkflow, type HandoffTarget }

/** 交接链深上限：新产出的任务最多是第 8 层，第 9 层不再建。 */
export const HANDOFF_MAX_DEPTH = 8

const truncate = (value: string, max: number): string =>
  Array.from(value).length > max ? Array.from(value).slice(0, max).join('') : value

/** 仅按来源 run 去重；同阶段第二次成功可再派单，人工离开（null）每次都是独立发起。 */
export function handedOffAlready(view: View, sourceRunId: Id | null): boolean {
  if (sourceRunId === null) return false
  for (const task of view.tasks.values()) {
    if (task.handoffFromRunId === sourceRunId) return true
  }
  return false
}

/** 遇到已访问的脏数据节点即停，避免交接环导致无限回溯。 */
export function handoffDepth(view: View, task: Task): number {
  const seen = new Set<Id>([task.id])
  let depth = 0
  let current: Task | undefined = task
  while (current !== undefined && current.handoffFromTaskId !== null) {
    if (seen.has(current.handoffFromTaskId)) break
    seen.add(current.handoffFromTaskId)
    depth += 1
    current = view.tasks.get(current.handoffFromTaskId)
  }
  return depth
}

/** 话题缺省沿用来源任务，仅显式 thread='new' 或来源无话题时新开；事实顺序保证重建可复现。 */
function handoffFactsFor(
  view: View,
  sourceTask: Task,
  exitedStageId: Id,
  sourceRunId: Id | null,
  target: HandoffTarget,
  now: Iso,
  env: Environment,
  actor: Actor,
): FactDraft[] {
  const title = truncate(sourceTask.title.trim(), 200) || sourceTask.title
  const inherited =
    target.thread === 'inherit' && sourceTask.threadId !== null
      ? view.threads.get(sourceTask.threadId)
      : undefined
  const thread =
    inherited ?? openThreadRow(env, { source: 'handoff', externalRef: null, title, now })
  const task: Task = {
    id: env.nextId('task'),
    title,
    description: truncate(sourceTask.description, 2_000),
    workflowId: target.workflowId,
    projectId: sourceTask.projectId,
    currentStageId: target.stageId,
    archivedAt: null,
    origin: 'handoff',
    ruleId: null,
    externalRef: null,
    labels: [],
    threadId: thread.id,
    // 派单是新工单而非拆子任务：只记 handoffFrom*，不缩进、不参与父任务 rollup 或进度。
    parentTaskId: null,
    spawnedByRunId: null,
    batchNo: null,
    spawnKey: null,
    handoffFromTaskId: sourceTask.id,
    handoffFromStageId: exitedStageId,
    handoffFromRunId: sourceRunId,
    createdAt: now,
    updatedAt: now,
  }
  const attached = withTask(thread, task, now)
  return [
    ...(inherited === undefined ? openedFacts(thread, actor, now) : []),
    ...taskAttachedFacts(attached, task, null, actor, now),
    { type: 'task.created', actor, at: now, payload: { task } },
    ...entryRunFacts(view, task, now, env, actor, undefined, { thread: attached, turn: 1 }),
  ]
}

/** guard 为 null 视作无触发组，直接零事实；forward 仅影响 manual 中 forwardOnly 的目标。 */
export function handoffOnExit(
  view: View,
  task: Task,
  stage: WorkflowStage,
  guard: StageHandoffGuard | null,
  now: Iso,
  env: Environment,
  actor: Actor,
  options?: { forward?: boolean; runId?: Id | null },
): FactDraft[] {
  const runId = options?.runId ?? null
  if (handedOffAlready(view, runId)) return []
  const targets = handoffTargetsOf(view, task.workflowId, stage, guard, options)
  if (targets.length === 0) return []
  if (handoffDepth(view, task) >= HANDOFF_MAX_DEPTH) return []
  return targets.flatMap((target) =>
    handoffFactsFor(view, task, stage.id, runId, target, now, env, actor),
  )
}

export function validateStageHandoffs(
  view: View,
  workflowId: Id,
  stages: readonly StageInput[],
  builtinKeys?: readonly (BuiltinStageKey | null)[],
): string | null {
  for (let index = 0; index < stages.length; index += 1) {
    const stage = stages[index]
    const handoffs = stage.handoffs ?? []
    if (handoffs.length === 0) continue
    // 内置键优先取调用方解析好的（提交的输入可能只给了名字，没带 builtin）
    const key = builtinKeys?.[index] ?? stage.builtin ?? null
    if (key === 'done' || key === 'cancelled') {
      return `内置阶段「${stage.name}」不允许派单`
    }
    for (const handoff of handoffs) {
      if (handoff.workflowId === workflowId) {
        return `阶段「${stage.name}」的派单目标工作流不能是自身`
      }
      const target = view.workflows.get(handoff.workflowId)
      if (target === undefined) {
        return `阶段「${stage.name}」的派单目标工作流不存在: ${handoff.workflowId}`
      }
      if (handoff.stageId === null) continue
      const targetStage = view.stages.get(handoff.stageId)
      if (targetStage === undefined || targetStage.workflowId !== target.id) {
        return `阶段「${stage.name}」的派单目标阶段不属于目标工作流: ${handoff.stageId}`
      }
    }
  }
  return null
}
