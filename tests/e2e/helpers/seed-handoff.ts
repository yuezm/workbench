import { DatabaseSync } from 'node:sqlite'
import { openDatabase } from '@workbench/host-store/db'
import { createStore } from '@workbench/host-store/index'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { project } from '@workbench/kernel/scopes/project'
import type { Fact, KernelPort } from '@workbench/kernel/core/types'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import type { Project, Task, Workflow } from '@workbench/protocol/entities'

const kernel: KernelPort = { decide, project, viewSpec, nextWakeAt }

export interface HandoffSeed {
  dbPath: string
  sourceWorkflowId: string
  targetWorkflowId: string
  sourceTaskId: string
  sourceStageId: string
  sourceDoneStageId: string
  targetStageId: string
  sourceTitle: string
  sourceThreadId: string | null
}

function payloadOf<T>(facts: readonly Fact[], type: string, what: string): T {
  const fact = facts.find((item) => item.type === type)
  if (!fact) throw new Error(`交接种子缺少事实：${what}（${type}）`)
  return fact.payload as T
}

/** 建库 → 种两个工作流 + 源任务 → 返回交接断言需要的 id。 */
export async function seedHandoffBase(
  dbPath: string,
  options?: { thread?: 'inherit' | 'new' },
): Promise<HandoffSeed> {
  const db = openDatabase(dbPath)
  try {
    const store = createStore({ db, kernel })

    const targetFacts = store.dispatch({
      type: 'workflow.create',
      commandId: 'e2e-handoff-target-workflow',
      input: {
        name: 'e2e 交接目标流程',
        stages: [{ name: '接收', entryMode: 'none' }],
      },
    }).facts
    const targetWorkflow = payloadOf<{ workflow: Workflow }>(
      targetFacts,
      'workflow.created',
      '目标工作流',
    ).workflow
    const targetView = store.query('workflows.all').find((row) => row.id === targetWorkflow.id)
    const targetStage = targetView?.stages.find((stage) => stage.builtin == null)
    if (targetStage === undefined) throw new Error('交接种子缺少目标阶段')

    const sourceTitle = 'e2e 交接源任务'
    const sourceFacts = store.dispatch({
      type: 'workflow.create',
      commandId: 'e2e-handoff-source-workflow',
      input: {
        name: 'e2e 交接源流程',
        stages: [
          {
            name: '完成',
            entryMode: 'none',
            // `task.move` 走 `manual` 触发，`forwardOnly` 缺省 true 即可（内置「已完成」在
            // 自己添加的阶段之后，落到那里算向前）。
            handoffs: [
              {
                on: 'manual',
                workflowId: targetWorkflow.id,
                stageId: targetStage.id,
                ...(options?.thread === undefined ? {} : { thread: options.thread }),
              },
            ],
          },
          { name: '收尾', entryMode: 'none' },
        ],
      },
    }).facts
    const sourceWorkflow = payloadOf<{ workflow: Workflow }>(
      sourceFacts,
      'workflow.created',
      '源工作流',
    ).workflow
    const sourceView = store.query('workflows.all').find((row) => row.id === sourceWorkflow.id)
    const sourceStage = sourceView?.stages.find(
      (stage) => stage.builtin == null && stage.name === '完成',
    )
    if (sourceStage === undefined) throw new Error('交接种子缺少源阶段')
    const sourceDoneStage = sourceView?.stages.find((stage) => stage.builtin === 'done')
    if (sourceDoneStage === undefined) throw new Error('交接种子缺少内置「已完成」阶段')

    const projectFacts = store.dispatch({
      type: 'project.create',
      commandId: 'e2e-handoff-project',
      input: { name: '交接项目', path: dbPath },
    }).facts
    const project = payloadOf<{ project: Project }>(projectFacts, 'project.created', '项目').project

    const taskFacts = store.dispatch({
      type: 'task.create',
      commandId: 'e2e-handoff-source-task',
      input: {
        title: sourceTitle,
        workflowId: sourceWorkflow.id,
        projectId: project.id,
        stageId: sourceStage.id,
      },
    }).facts
    const task = payloadOf<{ task: Task }>(taskFacts, 'task.created', '源任务').task

    return {
      dbPath,
      sourceWorkflowId: sourceWorkflow.id,
      targetWorkflowId: targetWorkflow.id,
      sourceTaskId: task.id,
      sourceStageId: sourceStage.id,
      sourceDoneStageId: sourceDoneStage.id,
      targetStageId: targetStage.id,
      sourceTitle,
      sourceThreadId: task.threadId,
    }
  } finally {
    db.close()
  }
}

/** 交接产物在库里的可见状态（应用运行中只读复查）。 */
export interface HandoffState {
  /** 目标工作流里的任务数 */
  targetTaskCount: number
  /** 目标工作流任务的关键列 */
  origin: string | null
  handoffFromTaskId: string | null
  handoffFromStageId: string | null
  handoffFromRunId: string | null
  stageFails: 0
  title: string | null
  threadId: string | null
  threadSource: string | null
  threadTaskCount: number
  sourceStageId: string | null
  /** 源任务是否被归档（归档只是收纳，与完成无关） */
  sourceArchived: boolean
  /** `task.created` 事实总数（重复触发不应增加） */
  taskCreatedFacts: number
}

export function readHandoffState(dbPath: string, seed: HandoffSeed): HandoffState {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    const row = db
      .prepare(
        `SELECT origin, handoff_from_task_id, handoff_from_stage_id, title, thread_id
         FROM tasks WHERE workflow_id = ? ORDER BY created_at LIMIT 1`,
      )
      .get(seed.targetWorkflowId) as
      | {
          origin: string
          handoff_from_task_id: string | null
          handoff_from_stage_id: string | null
          title: string
          thread_id: string | null
        }
      | undefined
    const targetTaskCount = (
      db
        .prepare('SELECT COUNT(*) AS n FROM tasks WHERE workflow_id = ?')
        .get(seed.targetWorkflowId) as { n: number }
    ).n
    const source = db
      .prepare('SELECT current_stage_id, archived_at FROM tasks WHERE id = ?')
      .get(seed.sourceTaskId) as
      { current_stage_id: string | null; archived_at: string | null } | undefined
    const thread = row?.thread_id
      ? (db.prepare('SELECT source, task_ids_json FROM threads WHERE id = ?').get(row.thread_id) as
          { source: string; task_ids_json: string } | undefined)
      : undefined
    const threadTaskIds = thread === undefined ? [] : (JSON.parse(thread.task_ids_json) as string[])
    const factCount = (
      db.prepare("SELECT COUNT(*) AS n FROM facts WHERE type = 'task.created'").get() as {
        n: number
      }
    ).n
    return {
      targetTaskCount,
      origin: row?.origin ?? null,
      handoffFromTaskId: row?.handoff_from_task_id ?? null,
      handoffFromStageId: row?.handoff_from_stage_id ?? null,
      handoffFromRunId: null,
      stageFails: 0,
      title: row?.title ?? null,
      threadId: row?.thread_id ?? null,
      threadSource: thread?.source ?? null,
      threadTaskCount: threadTaskIds.length,
      sourceStageId: source?.current_stage_id ?? null,
      sourceArchived: (source?.archived_at ?? null) !== null,
      taskCreatedFacts: factCount,
    }
  } finally {
    db.close()
  }
}
