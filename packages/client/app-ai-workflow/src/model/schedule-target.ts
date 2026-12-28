import type { Agent, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'

export const NON_EXECUTABLE_STAGE_NOTICE = '该阶段不自动派活，只建任务'
export const DANGER_STAGE_NOTICE = '该阶段绑定的智能体使用完全访问权限，不能用于定时任务。'
export const DANGER_STAGE_ERROR = '该阶段绑定了完全访问权限的智能体，不能用于定时任务'
export const GATE_STAGE_NOTICE = '闸门阶段运行使用完全访问权限：请确认该工作流与阶段可信。'

/** 定时任务默认起点与「只建任务」提示共用口径：仅非内置且 agent / script 入口会自动派活。 */
export function isExecutableStage(stage: Pick<WorkflowStage, 'builtin' | 'entryMode'>): boolean {
  return (
    (stage.builtin ?? null) === null &&
    (stage.entryMode === 'agent' || stage.entryMode === 'script')
  )
}

export function defaultWorkflowStageId(
  workflow: Pick<WorkflowWithStages, 'stages'> | undefined,
): string {
  return workflow?.stages.find(isExecutableStage)?.id ?? ''
}

/** 空串表示「首阶段」；显式 id 找不到时返回 undefined（不猜测落点）。 */
export function effectiveWorkflowStage(
  workflow: WorkflowWithStages | undefined,
  stageId: string,
): WorkflowStage | undefined {
  if (workflow === undefined) return undefined
  if (stageId === '') return workflow.stages[0]
  return workflow.stages.find((stage) => stage.id === stageId)
}

/** 非闸门 agent 阶段绑定 danger-full-access 智能体：定时任务同样按完全访问风险处理。 */
export function isDangerAgentStage(
  stage: WorkflowStage | undefined,
  agents: readonly Agent[],
): boolean {
  if (
    stage === undefined ||
    stage.judge != null ||
    stage.entryMode !== 'agent' ||
    stage.agentId == null
  ) {
    return false
  }
  return agents.find((agent) => agent.id === stage.agentId)?.permissionMode === 'danger-full-access'
}
