/** 通道插件拿不到投影；卡片上下文必须只读且 best-effort，读不到不能拖累投递。 */
import type {
  Agent,
  Card,
  Project,
  RunRow,
  Task,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import type { CardContext } from '@workbench/protocol/channels'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'

/** 只声明读能力，避免反向依赖通道模块。 */
export interface CardContextStore {
  query<T extends ViewId>(view: T, params?: ViewParams<T>): ViewResult<T>
}

/** 一次查询：抛错当没有（上下文不是投递的前置条件）。 */
function read(run: () => unknown): unknown {
  try {
    return run()
  } catch {
    return null
  }
}

/** 非空字符串才算有值（空串当没有，免得在消息里留「项目：」）。 */
function nameOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function recordOf<T>(value: unknown): T | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as T) : null
}

function findById<T extends { id: string }>(list: unknown, id: string | null): T | null {
  if (id === null || !Array.isArray(list)) return null
  return (list as T[]).find((item) => recordOf<T>(item)?.id === id) ?? null
}

export function cardContextOf(store: CardContextStore, card: Card): CardContext | null {
  const taskId = nameOf(card.taskId)
  const task =
    taskId === null ? null : recordOf<Task>(read(() => store.query('task.byId', { taskId })))
  // 不挂 run 的卡（进入「会喊人」阶段开的停机卡）没有可查的那一轮：上下文只看任务那一侧
  const runId = nameOf(card.runId)
  const run =
    runId === null ? null : recordOf<RunRow>(read(() => store.query('run.byId', { runId })))
  const conversationId = nameOf(card.conversationId)
  const conversation =
    conversationId === null
      ? null
      : findById<{ id: string; title: string }>(
          read(() => store.query('conversations.all')),
          conversationId,
        )

  const projectName =
    task === null
      ? null
      : nameOf(
          findById<Project>(
            read(() => store.query('projects.all')),
            nameOf(task.projectId),
          )?.name,
        )

  const workflow =
    task === null
      ? null
      : findById<WorkflowWithStages>(
          read(() => store.query('workflows.all')),
          nameOf(task.workflowId),
        )
  const stageName = nameOf(
    Array.isArray(workflow?.stages)
      ? workflow.stages.find((stage) => stage.id === task?.currentStageId)?.name
      : null,
  )

  const agentName =
    run === null
      ? null
      : nameOf(
          findById<Agent>(
            read(() => store.query('agents.all')),
            nameOf(run.agentId),
          )?.name,
        )

  const context: CardContext = {
    projectName,
    taskTitle: nameOf(task?.title),
    conversationTitle: nameOf(conversation?.title),
    stageName,
    agentName,
  }
  return Object.values(context).every((value) => value === null) ? null : context
}
