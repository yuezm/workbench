/** 来源工单资料解析；独立成文件以打断 handoff → task-effects → 本文件的循环依赖。 */
import type { Task } from '@workbench/protocol/entities'
import type { Id, View } from '../core/types'
import type { HandoffSource } from './prompt'

/** 本次运行无派单来源 run 时，退回来源任务在来源阶段最后一条终态 run。 */
export function sourceHandoffOf(view: View, task: Task): HandoffSource | null {
  const sourceTaskId = task.handoffFromTaskId
  if (sourceTaskId === null) return null
  const sourceTask = view.tasks.get(sourceTaskId)
  const stageId = task.handoffFromStageId
  const sourceStage = stageId === null ? undefined : view.stages.get(stageId)
  const workflow = sourceTask === undefined ? undefined : view.workflows.get(sourceTask.workflowId)
  if (sourceTask === undefined || sourceStage === undefined) return null

  const explicit = task.handoffFromRunId === null ? undefined : view.runs.get(task.handoffFromRunId)
  const run = explicit ?? latestTerminalRunAt(view, sourceTask.id, sourceStage.id)

  return {
    workflowName: workflow?.name ?? sourceTask.workflowId,
    stageName: sourceStage.name,
    taskTitle: sourceTask.title,
    taskId: sourceTask.id,
    runId: run?.id ?? null,
    runStatus: run?.status ?? null,
    summary: run?.output ?? '',
  }
}

function latestTerminalRunAt(
  view: View,
  taskId: Id,
  stageId: Id,
): { id: Id; status: string; output: string } | undefined {
  let best: { at: string; run: { id: Id; status: string; output: string } } | undefined
  for (const run of view.runs.values()) {
    if (run.taskId !== taskId || run.stageId !== stageId) continue
    if (run.status === 'queued' || run.status === 'running' || run.status === 'waiting') continue
    const at = run.endedAt ?? run.createdAt
    if (best === undefined || at > best.at) {
      best = { at, run: { id: run.id, status: run.status, output: run.output } }
    }
  }
  return best?.run
}
