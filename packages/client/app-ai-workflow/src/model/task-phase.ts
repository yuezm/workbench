/** 任务阶段语义统一从工作流阶段推导，避免看板、详情与线程各自判定漂移 */
import type {
  Task,
  TaskPhase,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { taskPhaseOf } from '@workbench/protocol/entities'

export function stageOfTask(
  task: Task,
  workflows: readonly WorkflowWithStages[],
): WorkflowStage | undefined {
  const workflow = workflows.find((item) => item.id === task.workflowId)
  return workflow?.stages.find((stage) => stage.id === task.currentStageId)
}

export function phaseOfTask(task: Task, workflows: readonly WorkflowWithStages[]): TaskPhase {
  return taskPhaseOf(stageOfTask(task, workflows))
}

export { isTaskOver } from '@workbench/protocol/entities'
