/** 进入阶段时若落点为可执行的 agent/脚本入口，统一产出入队 run；规则首轮只追加固定提示词，不拼事件正文。 */
import type { Agent, StageScript, Task, WorkflowStage } from '@workbench/protocol/entities'
import type { Access, PermissionMode } from '@workbench/protocol/entities'
import { ACCESS_BY_PERMISSION } from '@workbench/protocol/entities'
import { numberedAcceptance } from '@workbench/protocol/acceptance'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { ReviewReport } from '@workbench/protocol/review'
import type { ReceiptIssue } from '@workbench/protocol/inputs'
import type { Actor, Environment, FactDraft, View } from '../core/types'
import type { DeliveryCoordinate } from './prompt'
import { addressesRepairText, receiptRepairText, taskPrompt } from './prompt'
import { sourceHandoffOf } from './handoff-source'
import { narrowAccess } from './access'
import { locateReport, reportTargetsStage } from './review'
import { runCountOfTask, stageRoundCount, taskSessions } from './threads'
import { threadContextText, hasThreadHistory } from './thread-context'

/** 用 run.promptRef 标记补回执轮，避免另增任务字段或把人工重跑造成的轮次>1误判为补回执。 */
export const RECEIPT_REPAIR_PROMPT_REF = 'receipt-repair'

/** 规则触发的首轮元信息（规则建任务时传给 `entryRunFacts`）。 */
export interface RunTrigger {
  ruleId: string | null
  rulesVersion: number
  eventIds: string[]
  hops: number
  /** 规则附加说明（固定文本，不拼外部事件正文） */
  promptExtra?: string
}

/** 闸门阶段至少 full：workspace-write 无审批时跑不了检查命令，阶段语义应高于智能体权限配置。 */
export function runAccessOf(stage: Pick<WorkflowStage, 'judge'>, mode: PermissionMode): Access {
  const gated = stage.judge !== null && stage.judge !== undefined
  return gated ? 'full' : ACCESS_BY_PERMISSION[mode]
}

/**
 * 交付坐标：优先用本批交付（入口阶段传入），否则用本任务最近一条声明过 worktree 的 run
 * 的工作树与分支；都无则返回 null，退回项目目录。agent 与脚本阶段共用，保证验收/PR 不跑到主仓。
 */
function resolveDelivery(
  view: View,
  task: Task,
  incoming?: { worktree?: string | null; branch?: string | null },
): DeliveryCoordinate | null {
  let best: { at: string; worktree: string; branch: string | null } | null = null
  for (const run of view.runs.values()) {
    if (run.taskId !== task.id) continue
    const worktree = run.deliverables?.worktree ?? null
    if (worktree === null || worktree.trim() === '') continue
    const at = run.endedAt ?? run.createdAt
    const branch = emptyToNull(run.deliverables?.branch ?? null)
    if (best === null || at > best.at) best = { at, worktree, branch }
  }
  const incomingWorktree = emptyToNull(incoming?.worktree ?? null)
  if (incomingWorktree !== null) {
    const sameTree =
      best !== null && best.worktree.trim() === incomingWorktree.trim() ? best.branch : null
    return {
      worktree: incomingWorktree,
      branch: emptyToNull(incoming?.branch ?? null) ?? sameTree,
    }
  }
  return best === null ? null : { worktree: best.worktree, branch: best.branch }
}

function emptyToNull(value: string | null): string | null {
  return value === null || value.trim() === '' ? null : value
}

/** 每次进入可执行入口都新产 run；线程、轮次与本批未入视图的评论由 options 显式传入以拼上下文。 */
export function entryRunFacts(
  view: View,
  task: Task,
  now: string,
  env: Environment,
  actor: Actor,
  trigger?: RunTrigger,
  options?: {
    thread?: ThreadRow
    turn?: number
    pendingComment?: TaskComment
    /** resume 接同任务同智能体上轮会话，fresh 新开；缺省本阶段第 1 轮续接、第 2 轮起新开。 */
    roundSession?: 'resume' | 'fresh'
    /** 补回执仅换专用短提示词且仍续接会话：true/verdict 补 verdict+checks，addresses 只补逐条处置。 */
    receiptRepair?: boolean | 'verdict' | 'addresses'
    /** 插件拒收的字段原因仅在补回执轮生效，同时决定提示词与 promptRef 判据。 */
    receiptIssues?: readonly ReceiptIssue[]
    review?: ReviewReport
    worktree?: string | null
    branch?: string | null
  },
): FactDraft<'run.queued'>[] {
  // 归档不拦业务——只要还落在会派活儿的阶段上就排一轮
  if (task.currentStageId === null) return []
  const stage = view.stages.get(task.currentStageId)
  if (!stage) return []
  const target = entryTargetOf(view, stage)
  if (target === null) return []
  const runtime = view.runtimes.get(
    target.kind === 'agent' ? target.agent.runtimeId : target.script.runtimeId,
  )
  if (!runtime) return []

  const thread =
    options?.thread ?? (task.threadId === null ? undefined : view.threads.get(task.threadId))
  // 新开的隐式线程没有历史（无事件 / 笔记 / 兄弟任务 / 已终态 run）：不拼上下文段，避免提示词噪音。
  // 判据收在 `hasThreadHistory`：同一任务重跑、打回重做时线程只有它自己，但仍要看到上一轮产出。
  const context =
    thread !== undefined && hasThreadHistory(view, thread)
      ? // 把本批刚建的任务行也传进去——派单产物同批就起入口 run，视图里还查不到它
        threadContextText(view, thread, task.id, task)
      : null
  const comments = [
    ...[...view.taskComments.values()].filter((comment) => comment.taskId === task.id),
    ...(options?.pendingComment === undefined ? [] : [options.pendingComment]),
  ]
  // 同批报告尚未进视图（决策是纯函数），由调用方经 options.review 传入；
  // 只有当前阶段正是报告的打回目标才算要回应（评审阶段命中最新报告只需要给 verdict）。
  const review = options?.review ?? locateReport(view, task)
  const addressedReview =
    review !== undefined && reportTargetsStage(view, review, stage.id) ? review : undefined
  const reviewing = addressedReview !== undefined
  const delivery = resolveDelivery(view, task, {
    worktree: options?.worktree ?? null,
    branch: options?.branch ?? null,
  })
  // 本阶段已跑过几次（不含本轮），只决定会话策略：第 2 轮起默认开新会话。
  const previousRounds = stageRoundCount(view, task.id, stage.id)
  const project = task.projectId === null ? undefined : view.projects.get(task.projectId)
  const base =
    target.kind === 'script'
      ? scriptContextText(task, stage)
      : taskPrompt(target.agent, task, stage, context, comments, {
          reviewing,
          review: addressedReview,
          handoffSource: sourceHandoffOf(view, task),
          delivery,
          mainBranch: project?.mainBranch,
        })
  const prompt =
    options?.receiptRepair === 'addresses' && review !== undefined
      ? addressesRepairText(review, stage, delivery)
      : options?.receiptRepair === true || options?.receiptRepair === 'verdict'
        ? receiptRepairText(stage, options.receiptIssues ?? [], delivery)
        : [base, trigger?.promptExtra ?? ''].filter(Boolean).join('\n\n')
  // 会话键 = (taskId, agentId)；换任务或智能体即开新会话（跨任务信息走任务索引与产物路径）。
  // 第 2 轮起默认不再续接：上一轮正文与待改项已在提示词里，续接只会重发全部工具流水；
  // 调用方可用 roundSession 覆盖（人主动重跑传 resume，阶段流转传 fresh）。
  const attachSession =
    options?.roundSession === undefined ? previousRounds === 0 : options.roundSession === 'resume'
  const resumeSessionId =
    target.kind === 'agent' && attachSession
      ? (taskSessions(view, task.id)[target.agent.id] ?? null)
      : null
  const turn = options?.turn ?? runCountOfTask(view, task.id) + 1
  // 项目文件夹是默认工作目录；有交付坐标（worktree）时切到对应工作树，脚本再回退自己的 cwd。
  const cwd =
    delivery?.worktree ??
    project?.path ??
    (target.kind === 'script' ? target.script.cwd : null) ??
    ''
  return [
    {
      type: 'run.queued',
      actor,
      at: now,
      payload: {
        run: {
          id: env.nextId('run'),
          purpose: 'stage',
          taskId: task.id,
          conversationId: null,
          stageId: stage.id,
          agentId: target.kind === 'agent' ? target.agent.id : null,
          script: target.kind === 'script' ? target.script : null,
          runtimeId: runtime.id,
          ruleId: trigger?.ruleId ?? null,
          rulesVersion: trigger?.rulesVersion ?? 0,
          executorKey: runtime.executorKey,
          threadId: thread?.id ?? task.threadId,
          cwd,
          access:
            target.kind === 'script'
              ? 'full'
              : narrowAccess(
                  runAccessOf(stage, target.agent.permissionMode),
                  // A2：授权只会收紧权限，不会放宽（没有授权时按原意）
                  view.mandates?.get(task.id)?.scope.access ?? 'full',
                ),
          skill: null,
          // P2：补回执轮打标记，结算路径据此判断「这个阶段已经补过一轮」
          promptRef: options?.receiptRepair === undefined ? null : RECEIPT_REPAIR_PROMPT_REF,
          eventIds: trigger?.eventIds ?? [],
          hops: trigger?.hops ?? 0,
          turn,
          resumeSessionId,
          threadContextRef: null,
          queueSeq: 0,
          status: 'queued',
          prompt,
          output: '',
          error: null,
          errorCode: null,
          exitCode: null,
          sessionId: null,
          usage: null,
          durationMs: null,
          leaseId: null,
          attempt: 0,
          attempts: 0,
          leaseUntil: null,
          notBefore: null,
          deadlineAt: null,
          cancelRequested: false,
          deliverables: null,
          startedAt: null,
          endedAt: null,
          createdAt: now,
        },
      },
    },
  ]
}

function entryTargetOf(
  view: View,
  stage: WorkflowStage,
): { kind: 'agent'; agent: Agent } | { kind: 'script'; script: StageScript } | null {
  if (stage.entryMode === 'agent') {
    const agent = stage.agentId === null ? undefined : view.agents.get(stage.agentId)
    return agent === undefined ? null : { kind: 'agent', agent }
  }
  if (stage.entryMode === 'script') {
    const script = stage.script ?? undefined
    return script === undefined ? null : { kind: 'script', script }
  }
  return null
}

/** 脚本提示词仅作详情展示与审计资料，不包含指令，避免混入脚本没有的 Instructions 或会话概念。 */
function scriptContextText(task: Task, stage: WorkflowStage): string {
  const lines = ['# 任务', task.title]
  const description = task.description.trim()
  if (description !== '') lines.push('', description)
  lines.push('', '# 阶段', stage.name)
  const instructions = (stage.instructions ?? '').trim()
  if (instructions !== '') lines.push('', instructions)
  const acceptance = stage.acceptance ?? []
  if (acceptance.length > 0) {
    lines.push('', '## 验收', ...numberedAcceptance(acceptance))
  }
  return lines.join('\n')
}
