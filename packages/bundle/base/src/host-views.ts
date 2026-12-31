import { chatPrompt, scheduledChatPrompt } from '@workbench/kernel/scopes/prompt'
import { locateReport, reportTargetsStage } from '@workbench/kernel/scopes/review'
import type { McpToolName } from '@workbench/plugins-kit/mcp-tools'
import { receiptToolNamesForRun } from '@workbench/host/receipt-tools'
import type { WorkflowStage } from '@workbench/protocol/entities'
import type { Store } from '@workbench/host-store/index'
import type { RunArchiveLabels } from '@workbench/host/artifacts'
import type { HostViewResolver } from '@workbench/host/commands'
import type { ReconcileDeps } from '@workbench/host/reconcile'
import type { ExecutorPort } from '@workbench/protocol/executor'
import type { DetectedRuntime, RunRow, Runtime } from '@workbench/protocol/entities'
import type { PluginView } from '@workbench/protocol/plugins'
import type { SystemDependency } from '@workbench/protocol/system-deps'
import type { ExecutorRegistryEntry } from '@workbench/plugins-registry'
import { readRunApprovals } from '@workbench/api-http/run-approvals'
import { executorChoicesOf } from './executor-tables'

export type StoreReader = Pick<Store, 'query'>

export interface HostViewDeps {
  executors: readonly ExecutorRegistryEntry[]
  forRuntime: (runtime: Runtime) => ExecutorPort | null
  detect: () => Promise<DetectedRuntime[]>
  store: StoreReader
  sessionsDir: string
  defaultWorkdir: string
  plugins: () => PluginView[]
  systemDeps: () => Promise<SystemDependency[]>
  branches: (target: string | undefined) => Promise<string[]>
}

/** 三动词宿主只读视图；未知视图由 viewSpec 先行校验，此处不再兜底。 */
export function hostViewOf(deps: HostViewDeps): HostViewResolver {
  return (view, params) => {
    switch (view) {
      case 'runtimes.executors':
        return executorChoicesOf(deps.executors)
      case 'runtimes.detected':
        return deps.detect()
      case 'runtimes.models': {
        const id = params?.['runtimeId'] ?? ''
        const runtime = deps.store.query('runtimes.all').find((item) => item.id === id)
        if (runtime === undefined) throw new Error('运行时不存在: ' + id)
        const port = deps.forRuntime(runtime)
        if (port?.models === undefined) return Promise.resolve([])
        return port.models(runtime)
      }
      case 'plugins.all':
        return deps.plugins()
      case 'run.approvals': {
        // 提权记录只读 dsh 会话日志；自动放行的提权在别处没有痕迹。
        const id = params?.['runId'] ?? ''
        const run = deps.store.query('run.byId', { runId: id })
        if (run === null) throw new Error('运行不存在: ' + id)
        return readRunApprovals(deps.sessionsDir, run.sessionId)
      }
      case 'runtimes.default-workdir':
        return deps.defaultWorkdir
      case 'system.dependencies':
        return deps.systemDeps()
      case 'git.branches':
        return deps.branches(params?.['path'])
    }
  }
}

/** 启动对账只读这三条路径；写入统一经装配根注入的 effects.dispatch。 */
export function reconcileReadsOf(
  store: StoreReader,
): Pick<ReconcileDeps, 'staleChatRuns' | 'runStatus' | 'waitingRuns'> {
  return {
    // 崩溃时正在跑的聊天轮次：落 failed/executor_lost，并由内核补错误 assistant 消息。
    staleChatRuns: () => store.query('runs.stale-chat'),
    // run 随任务/工作流删除后视为缺失，只清登记行。
    runStatus: (runId) => store.query('run.byId', { runId })?.status ?? null,
    // waiting 且无 open 卡才兜底取消；有 open 卡保持等待。过滤在读路径 join，reconcile 不查库。
    waitingRuns: () =>
      store.query('runs.waiting').map((run) => ({
        id: run.runId,
        leaseId: run.leaseId,
        turn: run.turn,
        hasOpenCard: run.hasOpenCard,
      })),
  }
}

/** 归档标签查不到就用 id，不阻断归档。 */
export function describeRunOf(store: StoreReader, run: RunRow): RunArchiveLabels {
  const task = run.taskId === null ? null : store.query('task.byId', { taskId: run.taskId })
  const stage =
    task === null || run.stageId === null
      ? undefined
      : store
          .query('workflows.all')
          .find((workflow) => workflow.id === task.workflowId)
          ?.stages.find((item) => item.id === run.stageId)
  const agent =
    run.agentId === null
      ? undefined
      : store.query('agents.all').find((item) => item.id === run.agentId)
  return {
    taskId: run.taskId,
    taskTitle: task?.title ?? null,
    stageId: run.stageId,
    stageName: stage?.name ?? null,
    agentId: run.agentId,
    agentName: agent?.name ?? null,
  }
}

/** 本轮 MCP 工具集：按阶段 judge、评审处置出口、线程与权限裁剪；缺信息按最保守口径。 */
export function mcpToolNamesOfRun(store: StoreReader, run: RunRow): McpToolName[] {
  const task = run.taskId === null ? null : store.query('task.byId', { taskId: run.taskId })
  const stages = store
    .query('workflows.all')
    .flatMap((workflow) => workflow.stages as unknown as WorkflowStage[])
  const stage =
    run.stageId === null
      ? null
      : ((stages.find((item) => item.id === run.stageId) as WorkflowStage | undefined) ?? null)
  let reviewing = false
  if (task !== null && run.stageId !== null) {
    const view = {
      stages: new Map(stages.map((item) => [item.id, item])),
      tasks: new Map([[task.id, task]]),
      reviewReports: new Map(
        store
          .query('reviews.byTask', { taskId: task.id })
          .map((report) => [report.id, report] as const),
      ),
    }
    const report = locateReport(view, task)
    reviewing = report !== undefined && reportTargetsStage(view, report, run.stageId)
  }
  return receiptToolNamesForRun({ run, stage, reviewing })
}

/** 续接被拒重试必须带完整对话历史；不适用或无消息时返回 null，调度器退回当前 prompt。 */
export function chatFallbackPromptOf(store: StoreReader, run: RunRow): string | null {
  if (run.purpose !== 'chat' || run.conversationId === null) return null
  const agent = store.query('agents.all').find((item) => item.id === run.agentId)
  const messages = store.query('messages.byConversation', {
    conversationId: run.conversationId,
  })
  if (!agent || messages.length === 0) return null
  return run.ruleId !== null ? scheduledChatPrompt(agent, messages) : chatPrompt(agent, messages)
}

/** run 所属工作区的主分支（任务经 projectId、聊天经对话 projectId）；未设置或归属默认目录返回 null。 */
export function mainBranchOfRun(store: StoreReader, run: RunRow): string | null {
  let projectId: string | null = null
  if (run.taskId !== null) {
    projectId = store.query('task.byId', { taskId: run.taskId })?.projectId ?? null
  } else if (run.conversationId !== null) {
    projectId =
      store.query('conversations.all').find((item) => item.id === run.conversationId)?.projectId ??
      null
  }
  if (projectId === null) return null
  const branch = (
    store.query('projects.all').find((item) => item.id === projectId)?.mainBranch ?? ''
  ).trim()
  return branch === '' ? null : branch
}
