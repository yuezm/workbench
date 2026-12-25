import { openDatabase } from '@workbench/host-store/db'
import { createStore } from '@workbench/host-store/index'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { project } from '@workbench/kernel/scopes/project'
import type { Fact, KernelPort } from '@workbench/kernel/core/types'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import type { Project, Task, Workflow, WorkflowWithStages } from '@workbench/protocol/entities'

const kernel: KernelPort = { decide, project, viewSpec, nextWakeAt }

export interface KanbanScrollSeed {
  workflowName: string
  /** 卡片数撑出纵向滚动的列 */
  tallStage: string
  /** 只有一张卡、不需要纵向滚动的列 */
  shortStage: string
}

function payloadOf<T>(facts: readonly Fact[], type: string, what: string): T {
  const fact = facts.find((item) => item.type === type)
  if (!fact) throw new Error(`看板滚动种子缺少事实：${what}（${type}）`)
  return fact.payload as T
}

/** 建库 → 一条三阶段工作流 + 项目 → 一列堆满卡片、另一列只放一张。 */
export async function seedKanbanScroll(
  dbPath: string,
  options: { tallCount?: number } = {},
): Promise<KanbanScrollSeed> {
  const db = openDatabase(dbPath)
  try {
    const store = createStore({ db, kernel })
    const workflowName = '滚动流程'
    const tallStage = '方案'
    const shortStage = '待办'

    const facts = store.dispatch({
      type: 'workflow.create',
      commandId: 'e2e-kanban-scroll-wf',
      input: {
        name: workflowName,
        stages: [shortStage, tallStage, '实施'].map((name) => ({ name, entryMode: 'none' })),
      },
    }).facts
    const workflow = payloadOf<{ workflow: Workflow }>(facts, 'workflow.created', '工作流').workflow
    const stages = (store.query('workflows.all') as WorkflowWithStages[]).find(
      (row) => row.id === workflow.id,
    )?.stages
    const stageId = (name: string): string => {
      const id = stages?.find((stage) => stage.name === name)?.id
      if (id === undefined) throw new Error(`看板滚动种子找不到阶段：${name}`)
      return id
    }

    const projectFacts = store.dispatch({
      type: 'project.create',
      commandId: 'e2e-kanban-scroll-project',
      input: { name: '滚动项目', path: dbPath },
    }).facts
    const createdProject = payloadOf<{ project: Project }>(
      projectFacts,
      'project.created',
      '项目',
    ).project

    const createTask = (index: number, targetStage: string): void => {
      const taskFacts = store.dispatch({
        type: 'task.create',
        commandId: `e2e-kanban-scroll-task-${targetStage}-${index}`,
        input: {
          title: `${targetStage}卡片 ${String(index).padStart(2, '0')}`,
          description: '用于撑高阶段列、验证列内独立滚动的卡片。',
          workflowId: workflow.id,
          projectId: createdProject.id,
          stageId: stageId(targetStage),
        },
      }).facts
      payloadOf<{ task: Task }>(taskFacts, 'task.created', '任务')
    }

    createTask(1, shortStage)
    for (let index = 1; index <= (options.tallCount ?? 20); index += 1) {
      createTask(index, tallStage)
    }

    return { workflowName, tallStage, shortStage }
  } finally {
    db.close()
  }
}
