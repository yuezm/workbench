/** 规则目标（工作流 / 智能体 / 独立脚本）解析、危险阶段判定与目标级执行事实。 */
import {
  ACCESS_BY_PERMISSION,
  type Conversation,
  type Message,
  type RunRow,
  type WorkflowStage,
} from '@workbench/protocol/entities'
import type {
  AutomationRule,
  RuleAgentTarget,
  RuleScriptTarget,
  RuleWorkflowTarget,
} from '@workbench/protocol/rules'
import type { Actor, Environment, FactDraft, Id, Iso, View } from '../core/types'
import { scheduledChatPrompt } from './prompt'

export const DANGER_STAGE_SKIP_REASON = '目标阶段绑定的智能体使用完全访问权限，不能由定时任务执行'

/** 目标工作流 / 起始阶段解析；工作流已删或阶段不属于它时返回 null。 */
export function resolveTarget(
  view: View,
  target: RuleWorkflowTarget,
): { workflowId: Id; stageId: Id | null } | null {
  const workflow = view.workflows.get(target.workflowId)
  if (!workflow) return null
  const stages = [...view.stages.values()]
    .filter((stage) => stage.workflowId === workflow.id)
    .sort((left, right) => left.position - right.position)
  if (target.stageId === undefined) {
    return { workflowId: workflow.id, stageId: stages[0]?.id ?? null }
  }
  const stage = stages.find((candidate) => candidate.id === target.stageId)
  if (!stage) return null
  return { workflowId: workflow.id, stageId: stage.id }
}

function resolvedStageOf(view: View, target: RuleWorkflowTarget): WorkflowStage | undefined {
  const resolved = resolveTarget(view, target)
  if (resolved === null || resolved.stageId === null) return undefined
  return view.stages.get(resolved.stageId)
}

/** 非闸门 `agent` 阶段绑定 danger-full-access 智能体：定时任务不得借此拿到完全访问。 */
export function isDangerAgentStage(view: View, stage: WorkflowStage | undefined): boolean {
  if (
    stage === undefined ||
    stage.judge != null ||
    stage.entryMode !== 'agent' ||
    stage.agentId == null
  ) {
    return false
  }
  return view.agents.get(stage.agentId)?.permissionMode === 'danger-full-access'
}

export function isDangerWorkflowTarget(view: View, target: RuleWorkflowTarget): boolean {
  return isDangerAgentStage(view, resolvedStageOf(view, target))
}

/** 定时 / 手动触发的智能体目标：新建对话并投一轮聊天运行；目标不可用返回 null。 */
export function agentTargetRunFacts(
  view: View,
  env: Environment,
  rule: AutomationRule,
  target: RuleAgentTarget,
  now: Iso,
  actor: Actor,
): FactDraft[] | null {
  const agent = view.agents.get(target.agentId)
  if (agent === undefined || agent.permissionMode === 'danger-full-access') return null
  const runtime = view.runtimes.get(agent.runtimeId)
  if (runtime === undefined || !runtime.enabled) return null
  const conversationId = env.nextId('conversation')
  const messageId = env.nextId('message')
  const runId = env.nextId('run')
  const content = rule.prompt?.trim() || rule.name
  const conversation: Conversation = {
    id: conversationId,
    title: rule.name,
    agentId: agent.id,
    projectId: target.projectId ?? null,
    threadId: null,
    sessionId: null,
    createdAt: now,
    updatedAt: now,
  }
  const userMessage: Message = {
    id: messageId,
    conversationId,
    role: 'user',
    content,
    error: null,
    createdAt: now,
  }
  const project = target.projectId === undefined ? undefined : view.projects.get(target.projectId)
  const run: RunRow = {
    id: runId,
    purpose: 'chat',
    taskId: null,
    conversationId,
    stageId: null,
    agentId: agent.id,
    runtimeId: runtime.id,
    ruleId: rule.id,
    rulesVersion: view.rulesVersion,
    executorKey: runtime.executorKey,
    threadId: null,
    cwd: project?.path ?? '',
    access: ACCESS_BY_PERMISSION[agent.permissionMode],
    skill: null,
    promptRef: null,
    eventIds: [],
    hops: 0,
    turn: 1,
    resumeSessionId: null,
    threadContextRef: null,
    queueSeq: 0,
    status: 'queued',
    prompt: scheduledChatPrompt(agent, [userMessage]),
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
  }
  return [
    { type: 'conversation.created', actor, at: now, payload: { conversation } },
    {
      type: 'message.appended',
      actor,
      at: now,
      payload: { conversationId, messageId, role: 'user', content, runId },
    },
    { type: 'run.queued', actor, at: now, payload: { run } },
  ]
}

/** 定时 / 手动触发的独立脚本目标：按脚本快照产一条独立 stage run，不建任务 / 对话。 */
export function scriptTargetRunFacts(
  view: View,
  env: Environment,
  rule: AutomationRule,
  target: RuleScriptTarget,
  now: Iso,
  actor: Actor,
): FactDraft[] | null {
  const script = target.script
  const runtime = view.runtimes.get(script.runtimeId)
  if (runtime === undefined || !runtime.enabled) return null
  const project = target.projectId === undefined ? undefined : view.projects.get(target.projectId)
  const run: RunRow = {
    id: env.nextId('run'),
    purpose: 'stage',
    taskId: null,
    conversationId: null,
    stageId: null,
    agentId: null,
    script,
    runtimeId: runtime.id,
    ruleId: rule.id,
    rulesVersion: view.rulesVersion,
    executorKey: runtime.executorKey,
    threadId: null,
    cwd: script.cwd ?? project?.path ?? '',
    access: 'full',
    skill: null,
    promptRef: null,
    eventIds: [],
    hops: 0,
    turn: 1,
    resumeSessionId: null,
    threadContextRef: null,
    queueSeq: 0,
    status: 'queued',
    prompt: '',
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
  }
  return [{ type: 'run.queued', actor, at: now, payload: { run } }]
}

/** 最近一次定时触发未执行的原因；已执行返回 null，仅在有运行记录的规则上展示。 */
export interface RuleFireOutcome {
  firedAt: Iso
  taskId: Id | null
  ran: boolean
}

export function ruleFireSkipReason(
  view: View,
  rule: AutomationRule,
  fire: RuleFireOutcome,
): string | null {
  if (fire.ran) return null
  const target = rule.to
  if ('agentId' in target) {
    const agent = view.agents.get(target.agentId)
    if (agent === undefined) return '目标智能体不存在'
    if (agent.permissionMode === 'danger-full-access') {
      return '目标智能体使用完全访问权限，不能由定时任务执行'
    }
    const runtime = view.runtimes.get(agent.runtimeId)
    if (runtime === undefined) return '目标运行时不存在'
    if (!runtime.enabled) return '目标运行时已停用'
    return '目标智能体不可用'
  }
  if ('script' in target) {
    const runtime = view.runtimes.get(target.script.runtimeId)
    if (runtime === undefined) return '目标运行时不存在'
    if (!runtime.enabled) return '目标运行时已停用'
    return '目标脚本不可用'
  }
  const workflow = view.workflows.get(target.workflowId)
  if (workflow === undefined) return '目标工作流不存在'
  if (target.stageId !== undefined) {
    const stage = view.stages.get(target.stageId)
    if (stage === undefined || stage.workflowId !== workflow.id) return '起始阶段不属于目标工作流'
  }
  if (isDangerWorkflowTarget(view, target)) return DANGER_STAGE_SKIP_REASON
  return '目标工作流不可用'
}
