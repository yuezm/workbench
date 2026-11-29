/**
 * 任务进入阶段的效果（纯函数，M6 从 `decide.ts` 抽出）。
 *
 * 进入阶段：落点 `entryMode='agent'` 且智能体 / 运行时都在时，产一条 `run.queued`
 * （完整 `RunRow`，宿主直接领取执行）。人工拖拽、建任务、回执流转、规则建任务
 * 共用这一条路径——「规则只建任务，进入阶段后与手工任务同一个引擎」。
 *
 * 规则触发的首轮可带 `RunTrigger`：`ruleId/rulesVersion/eventIds/hops` 写进 run 行，
 * 规则 `prompt` 追加到提示词末尾（固定段，不拼外部事件正文）。
 */
import type { Agent, StageScript, Task, WorkflowStage } from '@workbench/protocol/entities'
import type { Access, PermissionMode } from '@workbench/protocol/entities'
import { ACCESS_BY_PERMISSION } from '@workbench/protocol/entities'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { ReviewReport } from '@workbench/protocol/review'
import type { ReceiptIssue } from '@workbench/protocol/inputs'
import type { Actor, Environment, FactDraft, View } from '../core/types'
import { addressesRepairText, receiptRepairText, taskPrompt } from './prompt'
import { sourceHandoffOf } from './handoff-source'
import { narrowAccess } from './access'
import { locateReport, reportTargetsStage } from './review'
import { runCountOfTask, stageRoundCount, taskSessions } from './threads'
import { threadContextText, hasThreadHistory } from './thread-context'

/**
 * 补回执轮的 `run.promptRef` 标记（P2）。
 *
 * 结算路径靠它判断「该阶段是否已经补过一轮回执」：不新增任务字段，也不用轮次计数
 * （人工重跑会让轮次大于 1，但那不是补回执）。
 */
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

/**
 * 派活权限（M28）：**闸门阶段至少 full**。
 *
 * 为什么要有这条：闸门阶段的验收要求「`checks` 里给命令与退出码」，而 `workspace-write`
 * 在 Claude Code 里是 `acceptEdits`——只能改文件，跑 `pnpm` / `pytest` 这类命令仍要审批；
 * 无审批面时被自动拒（实测 2026-11-12 线程 `27787670`：三轮评审 31 次 permission denied，
 * 评审者只能静态通读，判据「checks 全部退出码 0」永远拿不到）。闸门阶段本来就要跑门禁，
 * 所以它的权限由阶段语义决定，不受智能体 `permissionMode` 拖累。
 *
 * 非闸门阶段仍按智能体配置走（`ACCESS_BY_PERMISSION`）。
 */
export function runAccessOf(stage: Pick<WorkflowStage, 'judge'>, mode: PermissionMode): Access {
  const gated = stage.judge !== null && stage.judge !== undefined
  return gated ? 'full' : ACCESS_BY_PERMISSION[mode]
}

/**
 * 脚本阶段的工作目录（B）：优先用上游阶段交付的 `worktree`。
 *
 * 脚本没有提示词，读不到上一轮声明的「分支 / 工作树」，只能由内核把坐标传下来。
 * 取值顺序：
 * 1. `incoming`：本批刚结算 run 的 `deliverables.worktree`（视图里还没更新，调用方显式传）；
 * 2. 否则扫本任务的运行投影，取最近一条声明过 `worktree` 的 run（修复轮没重申时仍落到同一棵树）；
 * 3. 都没有返回 null，调用方回落到项目目录（原地交付 / 老数据）。
 */
function resolveScriptWorktree(view: View, task: Task, incoming: string | null): string | null {
  if (incoming !== null && incoming.trim() !== '') return incoming
  let best: { at: string; worktree: string } | null = null
  for (const run of view.runs.values()) {
    if (run.taskId !== task.id) continue
    const worktree = run.deliverables?.worktree ?? null
    if (worktree === null || worktree.trim() === '') continue
    const at = run.endedAt ?? run.createdAt
    if (best === null || at > best.at) best = { at, worktree }
  }
  return best?.worktree ?? null
}

/**
 * 进入阶段的效果：落点阶段 `entryMode='agent'` 且智能体 / 运行时都在时，产一条
 * `run.queued`。
 *
 * 每次进入都触发（人工拖拽、建任务、回执流转、规则建任务都重新建 run）；以下零事实：
 * - 阶段是 `user` / `none`（等人或仅停留）；
 * - 任务已完成 / 无当前阶段；
 * - 阶段没有绑定智能体，或智能体 / 运行时已不存在（旧 `applyStageEffects` 同口径）。
 *
 * M6.5：任务挂线程时，run 写 `threadId`、拼线程上下文、按「同线程同智能体最近的会话」
 * 续接；`options.thread` 用于本批刚打开的新线程（视图里还没有），`options.turn` 用于
 * 复用任务追加一轮（视图里的 run 数没有算上本批新 run）。
 *
 * M7.5：任务的上下文 / 反馈拼成固定资料段（`taskCommentsText`）；`options.pendingComment`
 * 是本批刚追加、视图里还没有的那条（反馈顺带再跑一轮时用）。
 */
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
    /**
     * 本轮的会话策略（M28）：
     * - `resume`：接同任务同智能体上一轮的会话（重跑 / 反馈顺带再跑）；
     * - `fresh`：新开会话（阶段流转进入新一轮、人工拖拽重进）；
     * - 缺省：本阶段第 1 轮续接，第 2 轮起新开。
     */
    roundSession?: 'resume' | 'fresh'
    /**
     * R5：闸门补回执。提示词换成专用短文本（`verdict` 或 `addresses`），不重发任务全文，
     * 也不重新评审；会话仍按 `roundSession` 续接。
     *
     * - `true` / `'verdict'`：闸门跑完没给结论，只补 `verdict` + `checks`；
     * - `'addresses'`：修复轮跑完仍有阻断项没逐条回应，只补 `addresses`。
     */
    receiptRepair?: boolean | 'verdict' | 'addresses'
    /**
     * P0/P2：上一轮被插件层拒收的字段与原因。只在补回执轮生效——写进提示词与
     * `run.promptRef` 的判据（同一阶段是否已经补过回执轮）都靠它。
     */
    receiptIssues?: readonly ReceiptIssue[]
    /**
     * 本轮要处置的评审报告（M14 补充，2026-11-21）：同批刚产出的 `review.reported` 还没进
     * 视图，靠它把「待修复清单」与 `addresses` 出口带进提示词。缺省时退回 `locateReport`。
     */
    review?: ReviewReport
    /**
     * 本批刚结算 run 的交付 worktree 绝对路径（B）。视图里还没更新，靠它让紧随其后的
     * **脚本阶段**直接切到真正有改动的树执行（自测不在项目主仓空跑）。
     */
    worktree?: string | null
  },
): FactDraft<'run.queued'>[] {
  // M53：归档不拦业务——只要还落在会派活儿的阶段上就排一轮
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
      ? // M50：把本批刚建的任务行也传进去——派单产物同批就起入口 run，视图里还查不到它
        threadContextText(view, thread, task.id, task)
      : null
  const comments = [
    ...[...view.taskComments.values()].filter((comment) => comment.taskId === task.id),
    ...(options?.pendingComment === undefined ? [] : [options.pendingComment]),
  ]
  // M24：本阶段要处理的评审报告决定回执里有没有 `addresses` 的出口——没有报告时
  // 提示词不再念「逐条回应」，省掉一段用不上的指令。
  // 同批产出的报告还没进视图（决策是纯函数），调用方用 `options.review` 显式传入。
  //
  // 2026-11-21：只有「本阶段正是这份报告的打回目标」时才算要回应。评审阶段自己也会命中
  // 线程里的最新报告（`latestReportOf` 兜底），但那一轮要做的是给 `verdict`；把 7 条
  // 待改项与内联清单塞进去只是噪音（实测评审轮提示词白背 7 条 finding 与 addresses 段）。
  const review = options?.review ?? locateReport(view, task)
  const addressedReview =
    review !== undefined && reportTargetsStage(view, review, stage.id) ? review : undefined
  const reviewing = addressedReview !== undefined
  // M28：本阶段已跑过几次（不含本轮）。它只决定会话策略（第 2 次起开新会话），
  // M34 起不再进提示词——续轮已删除，「第 N 轮」对执行没有行动指引。
  const previousRounds = stageRoundCount(view, task.id, stage.id)
  const base =
    target.kind === 'script'
      ? scriptContextText(task, stage)
      : taskPrompt(target.agent, task, stage, context, comments, {
          reviewing,
          review: addressedReview,
          handoffSource: sourceHandoffOf(view, task),
        })
  const prompt =
    options?.receiptRepair === 'addresses' && review !== undefined
      ? addressesRepairText(review, stage)
      : options?.receiptRepair === true || options?.receiptRepair === 'verdict'
        ? receiptRepairText(stage, options.receiptIssues ?? [])
        : [base, trigger?.promptExtra ?? ''].filter(Boolean).join('\n\n')
  // M15：会话键 = (taskId, agentId)。同一任务续接（打回重做 / 反馈 / turn+1），
  // 换任务或换智能体都开新会话——跨任务信息走「任务索引 + 产物路径」，不共享历史。
  //
  // M28：**本阶段第 2 轮起默认不再续接**。评审 / 复核这类阶段第二轮读的是「新的代码状态 +
  // 上一轮待改项」，而续接会把上一轮全部工具流水再送一遍（实测单轮 input 从 305k 涨到
  // 696k，cacheRead 18M）。上一轮的正文与待修复清单已经在提示词里（`precedingBlock` /
  // `reviewBlock`），续接没有新信息。调用方可以用 `roundSession` 明确覆盖：
  // `task.rerun` / 反馈顺带重跑传 `resume`（人主动重跑，要记忆），阶段流转传 `fresh`。
  const attachSession =
    options?.roundSession === undefined ? previousRounds === 0 : options.roundSession === 'resume'
  const resumeSessionId =
    target.kind === 'agent' && attachSession
      ? (taskSessions(view, task.id)[target.agent.id] ?? null)
      : null
  const turn = options?.turn ?? runCountOfTask(view, task.id) + 1
  // M10：项目文件夹就是本轮的工作目录；任务没有项目（存量 / 未归属）时退回目标自己的配置。
  const project = task.projectId === null ? undefined : view.projects.get(task.projectId)
  const ownCwd = target.kind === 'agent' ? target.agent.workdir : target.script.cwd
  // B：脚本没有提示词，读不到上游「分支 / 工作树」；由内核把交付 worktree 传下来，
  // 否则自测永远在项目主仓（没改动的那棵树）空跑。智能体阶段维持原口径。
  const scriptWorktree =
    target.kind === 'script' ? resolveScriptWorktree(view, task, options?.worktree ?? null) : null
  const cwd = scriptWorktree ?? project?.path ?? ownCwd ?? ''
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

/**
 * 阶段执行目标（M40）：智能体或脚本。
 *
 * 两者都没有（阶段绑定的智能体 / 脚本已被删除，或 `entryMode` 是 `none` / `user`）返回 null——
 * 调用方据此零事实，任务停在列里等人，不派给空目标。
 */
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

/**
 * 脚本轮的提示词：只有资料（任务 / 阶段 / 验收条目），没有指令。
 *
 * 脚本通常不读 stdin，这段文本的用途是「run 详情页能看懂这一轮在做什么」与审计；
 * 与智能体轮的 `taskPrompt` 分开，避免把系统提示词、模型、会话这类脚本没有的概念拼进去。
 */
function scriptContextText(task: Task, stage: WorkflowStage): string {
  const lines = ['# 任务', task.title]
  const description = task.description.trim()
  if (description !== '') lines.push('', description)
  lines.push('', '# 阶段', stage.name)
  const instructions = (stage.instructions ?? '').trim()
  if (instructions !== '') lines.push('', instructions)
  const acceptance = stage.acceptance ?? []
  if (acceptance.length > 0) {
    lines.push('', '## 验收')
    for (let index = 0; index < acceptance.length; index += 1) {
      lines.push(`${index + 1}. ${acceptance[index]}`)
    }
  }
  return lines.join('\n')
}
