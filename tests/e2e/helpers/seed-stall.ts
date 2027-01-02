/** 停机卡在 run 结束后仍保留，删任务须靠投影级联清卡；种子全走真实内核并注入时钟。 */
import { DatabaseSync } from 'node:sqlite'
import { openDatabase } from '@workbench/host-store/db'
import { createStore } from '@workbench/host-store/index'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { project } from '@workbench/kernel/scopes/project'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import type { Fact, KernelPort } from '@workbench/kernel/core/types'
import type {
  Agent,
  Card,
  Project,
  RunRow,
  Runtime,
  Task,
  Workflow,
} from '@workbench/protocol/entities'

const kernel: KernelPort = { decide, project, viewSpec, nextWakeAt }

/** 只取超过产品静默阈值的时刻，避免复制阈值判断逻辑。 */
const STALL_GAP_MS = 11 * 60_000

export interface StallSeed {
  dbPath: string
  taskId: string
  /** 停机卡挂在的那一轮（已落终态的 run） */
  runId: string
  cardId: string
}

/** 只读复查：卡片行数（删任务后应为 0，用来证明「库里真没了、不是界面没刷新」）。 */
export function countCards(dbPath: string): number {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    return (db.prepare('SELECT COUNT(*) AS n FROM cards').get() as { n: number }).n
  } finally {
    db.close()
  }
}

function payloadOf<T>(facts: readonly Fact[], type: string, what: string): T {
  const fact = facts.find((item) => item.type === type)
  if (!fact) throw new Error(`停机种子缺少事实：${what}（${type}）`)
  return fact.payload as T
}

/** 建库 → 任务跑一轮失败 → 静默 11 分钟 → 静默哨兵开停机卡。 */
export async function seedStallState(dbPath: string): Promise<StallSeed> {
  const db = openDatabase(dbPath)
  /** 种子自己的时钟：每次 dispatch 读它，推进时间靠 `advance` */
  let clock = new Date().toISOString()
  const advance = (ms: number): void => {
    clock = new Date(Date.parse(clock) + ms).toISOString()
  }
  try {
    const store = createStore({ db, kernel, now: () => clock })

    const runtimeFacts = store.dispatch({
      type: 'runtime.create',
      commandId: 'e2e-stall-runtime',
      input: {
        name: 'e2e 停机运行时',
        executorKey: 'dsh',
        command: process.execPath,
        profile: 'multica',
        enabled: true,
      },
    }).facts
    const runtime = payloadOf<{ runtime: Runtime }>(
      runtimeFacts,
      'runtime.created',
      '运行时',
    ).runtime

    const agentFacts = store.dispatch({
      type: 'agent.create',
      commandId: 'e2e-stall-agent',
      input: {
        name: 'e2e 停机智能体',
        runtimeId: runtime.id,
        permissionMode: 'workspace-write',
      },
    }).facts
    const agent = payloadOf<{ agent: Agent }>(agentFacts, 'agent.created', '智能体').agent

    const workflowFacts = store.dispatch({
      type: 'workflow.create',
      commandId: 'e2e-stall-workflow',
      input: {
        name: '停机流程',
        stages: [
          {
            name: '执行',
            entryMode: 'agent',
            agentId: agent.id,
            // 种子要停在执行阶段等静默哨兵：显式 errored=await，不走缺省的进已阻塞
            exits: [{ on: 'errored', do: 'await' }],
          },
          { name: '收尾', entryMode: 'none' },
        ],
      },
    }).facts
    const workflow = payloadOf<{ workflow: Workflow }>(
      workflowFacts,
      'workflow.created',
      '工作流',
    ).workflow
    const workflowView = store.query('workflows.all').find((row) => row.id === workflow.id)
    const execStage = workflowView?.stages.find((stage) => stage.name === '执行')
    if (execStage === undefined) throw new Error('停机种子缺少执行阶段')

    const projectFacts = store.dispatch({
      type: 'project.create',
      commandId: 'e2e-stall-project',
      input: { name: '停机项目', path: dbPath },
    }).facts
    const project = payloadOf<{ project: Project }>(projectFacts, 'project.created', '项目').project

    const taskFacts = store.dispatch({
      type: 'task.create',
      commandId: 'e2e-stall-task',
      input: {
        title: 'e2e 停机任务',
        workflowId: workflow.id,
        projectId: project.id,
        stageId: execStage.id,
      },
    }).facts
    const task = payloadOf<{ task: Task }>(taskFacts, 'task.created', '任务').task

    advance(60_000)
    const claimedFacts = store.dispatch({
      type: 'run.claim',
      runtimeId: runtime.id,
      capacity: 1,
    }).facts
    const claimed = payloadOf<{ run: RunRow }>(claimedFacts, 'run.claimed', '领取').run

    // 这一轮失败落终态：任务停在「执行」阶段，没有活跃 run —— 静默哨兵的两条前提之一
    store.dispatch({
      type: 'run.receipt',
      runId: claimed.id,
      receipt: {
        status: 'failed',
        leaseId: claimed.leaseId,
        turn: claimed.turn,
        errorCode: 'run_failed',
        error: 'e2e 种子：造一个停住的阶段',
      },
    })
    // 停用运行时：应用起来后调度器不会给这个阶段再领活，断言窗口内状态稳定
    store.dispatch({
      type: 'runtime.update',
      commandId: 'e2e-stall-disable-runtime',
      id: runtime.id,
      patch: { enabled: false },
    })

    advance(STALL_GAP_MS)
    const sweepFacts = store.dispatch({ type: 'clock.tick' }).facts
    const card = payloadOf<{ card: Card }>(sweepFacts, 'card.opened', '停机卡').card
    if (card.kind !== 'stall') throw new Error(`停机种子：卡片类型不是 stall（${card.kind}）`)
    if (card.status !== 'open') throw new Error(`停机种子：卡片不是 open（${card.status}）`)

    return { dbPath, taskId: task.id, runId: claimed.id, cardId: card.id }
  } finally {
    db.close()
  }
}
