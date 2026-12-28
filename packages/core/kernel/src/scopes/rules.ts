/** 工作流规则建任务；cron 智能体目标直接走对话运行，复用调度与回执链路。 */
import {
  ACCESS_BY_PERMISSION,
  type Conversation,
  type Message,
  type RunRow,
  type Task,
} from '@workbench/protocol/entities'
import type { EventReceivedPayload } from '@workbench/protocol/facts'
import type { Input } from '@workbench/protocol/inputs'
import {
  isCronRule,
  isAgentTarget,
  type AutomationRule,
  type RuleAgentTarget,
  type RuleNextFire,
  type RulePreview,
  type RulePreviewMatch,
  type RuleWorkflowTarget,
} from '@workbench/protocol/rules'
import type { ThreadRow } from '@workbench/protocol/thread'
import { nextCronTime, parseCron } from '../core/cron'
import type { Actor, Decision, Environment, FactDraft, Id, Iso, View } from '../core/types'
import { entryRunFacts, type RunTrigger } from './task-effects'
import { grantFacts } from './mandate'
import { scheduledChatPrompt } from './prompt'
import {
  unfinishedTasksOfThread,
  eventAttachedFacts,
  findThreadByKey,
  openThreadRow,
  openedFacts,
  queuedRunOfTask,
  reopenedFacts,
  runCountOfTask,
  taskAttachedFacts,
  threadTitle,
  withEvent,
  withStatus,
  withTask,
} from './threads'

/** 规则引擎产生的自动事实：actor 标为内核（规则是内核逻辑，不是某个插件）。 */
const KERNEL_ACTOR: Actor = { kind: 'kernel' }

/** 定时聊天 run 派生的外部事件 source 命名空间前缀，默认不命中外部来源规则。 */
export const UNATTENDED_DERIVED_SOURCE_PREFIX = 'derived:'

/** 手动触发（规则页「立即运行」）由 owner 发起。 */
const OWNER_ACTOR: Actor = { kind: 'owner', via: 'ui' }

/** cron 补跑最多向前回溯的触发次数（防御历史 baseline 过长导致的死循环）。 */
const MAX_CATCHUP_STEPS = 1_000

/** 规则匹配用的事件形状（事实 payload 的子集）。 */
export type RuleEvent = Pick<
  EventReceivedPayload,
  'eventId' | 'source' | 'type' | 'subject' | 'summary' | 'dedupeKey' | 'hops'
>

const reject = (code: 'invalid_input' | 'not_found' | 'conflict', message: string): Decision => ({
  facts: [],
  reject: { code, message },
})

const truncate = (value: string, max: number): string =>
  Array.from(value).length > max ? Array.from(value).slice(0, max).join('') : value

/** type 模式：精确、`*`、前缀 `x.*`。 */
export function ruleTypeMatches(pattern: string, type: string): boolean {
  if (pattern === '*') return true
  if (pattern.endsWith('.*')) return type.startsWith(pattern.slice(0, -2) + '.')
  return pattern === type
}

/** 事件条件是否命中（不看 `enabled`）：停用规则也要靠它留痕。 */
function matchesCondition(rule: AutomationRule, event: RuleEvent): boolean {
  if ('cron' in rule.when) return false
  const when = rule.when
  if (when.source !== '*' && when.source !== event.source) return false
  return when.types.some((pattern) => ruleTypeMatches(pattern, event.type))
}

/** 事件是否命中「启用」规则（停用规则的条件命中由 `skippedRuleFacts` 单独记账）。 */
export function ruleMatchesEvent(rule: AutomationRule, event: RuleEvent): boolean {
  return rule.enabled && matchesCondition(rule, event)
}

/** 仅记录被停用规则命中的事件供恢复后补跑，不建线程或任务；定时规则没有事件跳过。 */
export function skippedRuleFacts(
  view: View,
  event: EventReceivedPayload,
  rulesVersion: number,
  now: Iso,
): FactDraft[] {
  const facts: FactDraft[] = []
  for (const rule of view.rules) {
    if (rule.enabled || !matchesCondition(rule, event)) continue
    facts.push({
      type: 'event.skipped',
      actor: KERNEL_ACTOR,
      at: now,
      payload: {
        eventId: event.eventId,
        ruleId: rule.id,
        version: rulesVersion,
        reason: 'rule-disabled',
      },
    })
  }
  return facts
}

/** 规则入口键：`to.thread.keyFrom`（缺省 subject）。 */
export function externalRefOf(rule: AutomationRule, event: RuleEvent): string {
  const target = rule.to as RuleWorkflowTarget
  const keyFrom = target.thread?.keyFrom ?? 'subject'
  if (keyFrom === 'externalRef') return event.dedupeKey ?? event.subject
  return event.subject
}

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

/** 已解析的目标（调用方先 `resolveTarget`，避免 buildTask 里再判空）。 */
type ResolvedTarget = { workflowId: Id; stageId: Id | null }

function buildTask(
  env: Environment,
  rule: AutomationRule,
  target: ResolvedTarget,
  title: string,
  description: string,
  externalRef: string | null,
  now: Iso,
  threadId: Id | null,
  parentTaskId: Id | null,
): Task {
  const to = rule.to as RuleWorkflowTarget
  return {
    id: env.nextId('task'),
    title: truncate(title.trim() || rule.name, 200),
    description: truncate(description, 2_000),
    workflowId: target.workflowId,
    // 规则声明的项目（老规则没有 → null，界面归入「未归属」）
    projectId: to.projectId ?? null,
    currentStageId: target.stageId,
    archivedAt: null,
    origin: 'rule',
    ruleId: rule.id,
    externalRef,
    labels: [...(to.task?.labels ?? [])],
    threadId,
    parentTaskId,
    spawnedByRunId: null,
    batchNo: null,
    spawnKey: null,
    handoffFromTaskId: null,
    handoffFromStageId: null,
    handoffFromRunId: null,
    createdAt: now,
    updatedAt: now,
  }
}

function triggerOf(rule: AutomationRule, eventIds: string[], hops: number): RunTrigger {
  return {
    ruleId: rule.id,
    rulesVersion: 0,
    eventIds,
    hops,
    promptExtra: rule.prompt?.trim() || undefined,
  }
}

/** 隐式线程 + 任务 + 入口 run（cron / 手动触发用：没有外部入口，`source='manual'`）。 */
function implicitThreadTaskFacts(
  view: View,
  env: Environment,
  rule: AutomationRule,
  title: string,
  now: Iso,
  actor: Actor,
  rulesVersion: number,
): { task: Task; facts: FactDraft[] } | null {
  const target = resolveTarget(view, rule.to as RuleWorkflowTarget)
  if (target === null) return null
  const thread = openThreadRow(env, { source: 'manual', externalRef: null, title, now })
  const task = buildTask(env, rule, target, title, '', null, now, thread.id, null)
  const attached = withTask(thread, task, now)
  const facts: FactDraft[] = [
    ...openedFacts(thread, actor, now),
    ...taskAttachedFacts(attached, task, rule.id, actor, now),
    { type: 'task.created', actor, at: now, payload: { task } },
    ...entryRunFacts(
      view,
      task,
      now,
      env,
      actor,
      {
        ...triggerOf(rule, [], 0),
        rulesVersion,
      },
      { thread: attached, turn: 1 },
    ),
  ]
  if (view.authority != null) {
    facts.push(
      ...grantFacts({
        view,
        tasks: [task],
        strength: 'explicit',
        basis: 'manual',
        by: { kind: 'manual', via: 'ui' },
        policyVersion: rulesVersion,
        now,
        env,
      }),
    )
  }
  return { task, facts }
}

/** 定时 / 手动触发的智能体目标：新建对话并投一轮聊天运行；目标不可用返回 null。 */
function agentTargetRunFacts(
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

export function eventThreadFacts(
  view: View,
  event: EventReceivedPayload,
  rulesVersion: number,
  now: Iso,
  env: Environment,
  /** 补跑只应用这一条规则（其余规则的事件早已处理过，不能重复建任务） */
  onlyRuleId?: Id,
): FactDraft[] {
  const facts: FactDraft[] = []
  /** 本批新打开 / 演进的线程行（视图里还没有） */
  const localThreads = new Map<Id, ThreadRow>()
  /** 本批新建的任务（不参与「复用线程里已有任务」判定） */
  const createdTasks = new Set<Id>()
  /** 本批已合并过的 run（同一 run 只合并一次） */
  const mergedRuns = new Set<Id>()
  /** 本批为同一任务追加的 run 数（turn 递增用） */
  const extraRuns = new Map<Id, number>()

  const threadById = (id: Id): ThreadRow | undefined => localThreads.get(id) ?? view.threads.get(id)
  const threadByKey = (source: string, externalRef: string): ThreadRow | undefined => {
    for (const thread of localThreads.values()) {
      if (thread.source === source && thread.externalRef === externalRef) return thread
    }
    return findThreadByKey(view, source, externalRef)
  }

  const parentRun = event.originRunId === null ? undefined : view.runs.get(event.originRunId)
  const parentTask =
    parentRun?.taskId === null || parentRun?.taskId === undefined
      ? undefined
      : view.tasks.get(parentRun.taskId)

  for (const rule of view.rules) {
    if (onlyRuleId !== undefined && rule.id !== onlyRuleId) continue
    if (!ruleMatchesEvent(rule, event)) continue
    const workflowTarget = rule.to
    if (isAgentTarget(workflowTarget)) continue
    // 目标工作流 / 阶段已删：整条规则跳过（不建线程、不产任何事实）
    const taskTarget = resolveTarget(view, workflowTarget)
    if (taskTarget === null) continue
    const externalRef = externalRefOf(rule, event)

    // 派生事件优先沿用父任务线程（身份仍记该线程）；否则按 (source, externalRef) 找。
    let thread =
      parentTask !== undefined && parentTask.threadId !== null
        ? threadById(parentTask.threadId)
        : undefined
    thread ??= threadByKey(event.source, externalRef)

    if (thread === undefined) {
      thread = openThreadRow(env, {
        source: event.source,
        externalRef,
        title: threadTitle(event.source, event),
        now,
      })
      facts.push(...openedFacts(thread, KERNEL_ACTOR, now))
    } else if (thread.status === 'closed') {
      thread = withStatus(thread, 'open', now)
      facts.push(...reopenedFacts(thread, event.eventId, KERNEL_ACTOR, now))
    }

    if (!thread.events.some((item) => item.eventId === event.eventId)) {
      thread = withEvent(thread, event, now)
      facts.push(...eventAttachedFacts(thread, event, KERNEL_ACTOR, now))
      localThreads.set(thread.id, thread)
    }

    // 复用判定：只看视图里既有的 active 任务（排除本批新建），策略缺省 reuse-task。
    // 话题统一后一条话题里会有别的工作流的卡（派单产物），所以候选再收窄两层——
    // 只认同工作流的任务、且不认派单产物；否则同一入口的新消息会给「审查卡」加一轮 run。
    const policy = workflowTarget.thread?.onExisting ?? 'reuse-task'
    const reusable =
      parentTask === undefined && policy === 'reuse-task'
        ? unfinishedTasksOfThread(view, thread).filter(
            (task) =>
              !createdTasks.has(task.id) &&
              task.origin !== 'handoff' &&
              task.workflowId === taskTarget.workflowId,
          )
        : []
    const target = reusable.at(-1)

    if (target !== undefined) {
      const queued = queuedRunOfTask(view, target.id)
      if (queued !== undefined && !queued.eventIds.includes(event.eventId)) {
        // 仅 queued run 可合并：事件追加进 run.eventIds，不新建任务 / run
        mergedRuns.add(queued.id)
        facts.push({
          type: 'event.merged',
          actor: KERNEL_ACTOR,
          at: now,
          payload: {
            run: { ...queued, eventIds: [...queued.eventIds, event.eventId] },
            eventId: event.eventId,
          },
        })
      } else {
        // 复用任务：在当前阶段追加一轮（entryRunFacts 自行判定阶段是否 agent 入口）
        const turn = runCountOfTask(view, target.id) + 1 + (extraRuns.get(target.id) ?? 0)
        const runFacts = entryRunFacts(
          view,
          target,
          now,
          env,
          KERNEL_ACTOR,
          { ...triggerOf(rule, [event.eventId], event.hops), rulesVersion },
          { thread, turn },
        )
        if (runFacts.length > 0) extraRuns.set(target.id, (extraRuns.get(target.id) ?? 0) + 1)
        facts.push(...runFacts)
      }
      continue
    }

    // 新建任务（跨线程；派生事件的父任务写入 parentTaskId）。
    const titleFrom = workflowTarget.task?.titleFrom ?? 'subject'
    const title = titleFrom === 'summary' ? event.summary.trim() || event.subject : event.subject
    const task = buildTask(
      env,
      rule,
      taskTarget,
      title,
      event.summary,
      externalRef,
      now,
      thread.id,
      parentTask?.id ?? null,
    )
    createdTasks.add(task.id)
    const attached = withTask(thread, task, now)
    localThreads.set(attached.id, attached)
    facts.push({ type: 'task.created', actor: KERNEL_ACTOR, at: now, payload: { task } })
    facts.push(...taskAttachedFacts(attached, task, rule.id, KERNEL_ACTOR, now))
    facts.push(
      ...entryRunFacts(
        view,
        task,
        now,
        env,
        KERNEL_ACTOR,
        { ...triggerOf(rule, [event.eventId], event.hops), rulesVersion },
        { thread: attached, turn: 1 },
      ),
    )
  }
  return facts
}

/** 每条启用的 cron 取 (baseline, now] 内最近一次到点；baseline 缺省用本版规则替换时刻。 */
export function cronDue(
  view: View,
  now: Iso,
  timezone: string,
): Array<{ rule: AutomationRule; scheduledFor: Iso }> {
  const due: Array<{ rule: AutomationRule; scheduledFor: Iso }> = []
  for (const rule of view.rules) {
    if (!rule.enabled || !isCronRule(rule)) continue
    const spec = parseCron(rule.when.cron)
    if (spec === null) continue
    const lastFired = view.ruleFiredAt.get(rule.id)
    const baseline = lastFired ?? view.ruleSetReplacedAt
    if (baseline === null) continue
    let after = baseline
    let candidate: Iso | null = null
    for (let step = 0; step < MAX_CATCHUP_STEPS; step += 1) {
      const next = nextCronTime(spec, after, timezone)
      if (next === null || next > now) break
      candidate = next
      after = next
    }
    if (candidate !== null) due.push({ rule, scheduledFor: candidate })
  }
  return due
}

/** 目标工作流或阶段已不存在时只记 rule.fired（taskId=null），避免每个 tick 反复重试。 */
export function cronTaskFacts(
  view: View,
  now: Iso,
  env: Environment,
  timezone: string,
): FactDraft[] {
  const facts: FactDraft[] = []
  for (const { rule, scheduledFor } of cronDue(view, now, timezone)) {
    let taskId: string | null = null
    const target = rule.to
    if (isAgentTarget(target)) {
      const agentFacts = agentTargetRunFacts(view, env, rule, target, now, KERNEL_ACTOR)
      if (agentFacts !== null) facts.push(...agentFacts)
    } else {
      const created = implicitThreadTaskFacts(
        view,
        env,
        rule,
        rule.name,
        now,
        KERNEL_ACTOR,
        view.rulesVersion,
      )
      if (created !== null) {
        facts.push(...created.facts)
        taskId = created.task.id
      }
    }
    facts.push({
      type: 'rule.fired',
      actor: KERNEL_ACTOR,
      at: now,
      payload: {
        fire: {
          id: env.nextId('rule-fire'),
          ruleId: rule.id,
          version: view.rulesVersion,
          scheduledFor,
          firedAt: now,
          taskId,
        },
      },
    })
  }
  return facts
}

/** 按 skippedAt 在影子视图重放，让连续事件看见刚建的线程/任务且只跑本条规则；重复补跑幂等。 */
export function replayRule(
  view: View,
  input: Extract<Input, { type: 'rule.replay' }>,
  now: Iso,
  env: Environment,
): Decision {
  const rule = view.rules.find((candidate) => candidate.id === input.ruleId)
  if (rule === undefined) return reject('not_found', '规则不存在: ' + input.ruleId)
  if (!rule.enabled) return reject('conflict', '规则已停用，先恢复再补跑: ' + rule.name)
  if (isCronRule(rule)) return reject('conflict', '定时规则没有可补跑的事件: ' + rule.name)

  const shadow: View = { ...view, threads: new Map(view.threads), tasks: new Map(view.tasks) }
  const facts: FactDraft[] = []
  const skips = [...view.ruleSkips]
    .filter((skip) => skip.ruleId === rule.id)
    .sort((left, right) =>
      left.skippedAt < right.skippedAt ? -1 : left.skippedAt > right.skippedAt ? 1 : 0,
    )

  for (const skip of skips) {
    const event = shadow.events.get(skip.eventId)
    if (event === undefined) continue
    if (input.since !== undefined && event.receivedAt < input.since) continue
    if (input.until !== undefined && event.receivedAt > input.until) continue

    const payload: EventReceivedPayload = {
      eventId: event.id,
      source: event.source,
      type: event.type,
      subject: event.subject,
      summary: event.summary,
      detailRef: event.detailRef,
      link: event.link,
      hops: event.hops,
      originRunId: event.originRunId,
      dedupeKey: event.dedupeKey,
    }
    const produced = eventThreadFacts(shadow, payload, view.rulesVersion, now, env, rule.id)
    applyDrafts(shadow, produced)
    const created = produced.find((fact) => fact.type === 'task.created')
    const taskId = created === undefined ? null : (created.payload as { task: { id: Id } }).task.id
    facts.push(...produced)
    facts.push({
      type: 'rule.replayed',
      actor: KERNEL_ACTOR,
      at: now,
      payload: {
        ruleId: rule.id,
        eventId: event.id,
        taskId,
        skipped: {
          id: `${rule.id}:${event.id}`,
          ruleId: rule.id,
          eventId: event.id,
          version: skip.version,
          skippedAt: skip.skippedAt,
          replayedAt: now,
        },
      },
    })
  }

  return { facts }
}

/** 把一批事实里「整行携带实体」的部分折进影子视图（补跑按顺序累加用）。 */
function applyDrafts(view: View, facts: readonly FactDraft[]): void {
  for (const fact of facts) {
    switch (fact.type) {
      case 'thread.opened':
      case 'thread.event_attached':
      case 'thread.task_attached':
      case 'thread.reopened': {
        const thread = (fact.payload as { thread: ThreadRow }).thread
        view.threads.set(thread.id, thread)
        break
      }
      case 'task.created': {
        const task = (fact.payload as { task: Task }).task
        view.tasks.set(task.id, task)
        break
      }
      default:
        break
    }
  }
}
/** 预演复用真实匹配与目标解析避免口径漂移；纯函数零事实，不参与无事件的定时规则。 */
export function previewEvent(
  view: View,
  event: { source: string; type: string; subject: string; summary?: string | null },
): RulePreview {
  // 匹配只需要 source/type/subject；补上 RuleEvent 的其余字段（预演不入账，取值无副作用）
  const sample: RuleEvent = {
    source: event.source,
    type: event.type,
    subject: event.subject,
    summary: event.summary ?? '',
    hops: 1,
    dedupeKey: null,
    eventId: 'preview',
  }
  const matches: RulePreviewMatch[] = []
  for (const rule of view.rules) {
    if (!matchesCondition(rule, sample)) continue
    const ruleTarget = rule.to
    if (isAgentTarget(ruleTarget)) continue
    const target = resolveTarget(view, ruleTarget)
    const titleFrom = ruleTarget.task?.titleFrom ?? 'subject'
    const summary = (event.summary ?? '').trim()
    const title = titleFrom === 'summary' && summary !== '' ? summary : event.subject
    matches.push({
      ruleId: rule.id,
      ruleName: rule.name,
      enabled: rule.enabled,
      workflowId: target === null ? null : target.workflowId,
      stageId: target === null ? null : target.stageId,
      title,
      threadKey: externalRefOf(rule, sample),
    })
  }
  return {
    matches,
    wouldCreate: matches.some((match) => match.enabled && match.workflowId !== null),
  }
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
  if (isAgentTarget(target)) {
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
  const workflow = view.workflows.get(target.workflowId)
  if (workflow === undefined) return '目标工作流不存在'
  if (target.stageId !== undefined) {
    const stage = view.stages.get(target.stageId)
    if (stage === undefined || stage.workflowId !== workflow.id) return '起始阶段不属于目标工作流'
  }
  return '目标工作流不可用'
}

/** 定时规则的下一次触发：显示用；停用 / 表达式非法 / 已无未来时刻给 null。 */
export function nextRuleFires(view: View, now: Iso, timezone: string): RuleNextFire[] {
  return view.rules.map((rule) => {
    if (!rule.enabled || !isCronRule(rule)) {
      return { ruleId: rule.id, enabled: rule.enabled, nextAt: null }
    }
    const spec = parseCron(rule.when.cron)
    return {
      ruleId: rule.id,
      enabled: rule.enabled,
      nextAt: spec === null ? null : nextCronTime(spec, now, timezone),
    }
  })
}
/** 手动立即运行一条规则：隐式线程 + 任务（不依赖事件、externalRef=null）。 */
export function manualTriggerFacts(view: View, ruleId: Id, now: Iso, env: Environment): Decision {
  const rule = view.rules.find((candidate) => candidate.id === ruleId)
  if (rule === undefined) return reject('not_found', '规则不存在: ' + ruleId)
  if (!rule.enabled) return reject('conflict', '规则已停用: ' + rule.name)
  const target = rule.to
  if (isAgentTarget(target)) {
    const facts = agentTargetRunFacts(view, env, rule, target, now, OWNER_ACTOR)
    if (facts === null) return reject('conflict', '规则目标智能体或运行时不可用: ' + rule.name)
    return { facts }
  }
  const created = implicitThreadTaskFacts(
    view,
    env,
    rule,
    rule.name,
    now,
    OWNER_ACTOR,
    view.rulesVersion,
  )
  if (created === null) return reject('conflict', '规则目标工作流或阶段不存在: ' + rule.name)
  return { facts: created.facts }
}

/** 任一条非法返回错误文案由调用方整批拒绝；形状检查外再补引用存在、cron 可解析与 id 唯一。 */
export function validateRuleBatch(
  view: View,
  rules: readonly AutomationRule[],
): { rules: AutomationRule[]; version: number } | { error: string } {
  const ids = new Set<string>()
  const normalized: AutomationRule[] = []
  for (let index = 0; index < rules.length; index += 1) {
    const rule = rules[index]
    if (rule === undefined) return { error: `规则 ${index + 1}: 缺失` }
    const id = rule.id.trim()
    const name = rule.name.trim()
    if (id === '') return { error: `规则 ${index + 1}: id 必填` }
    if (ids.has(id)) return { error: `规则 id 重复: ${id}` }
    ids.add(id)
    if (name === '') return { error: `规则 ${index + 1}: 名称必填` }
    const whenError = validateWhen(rule, name)
    if (whenError !== null) return { error: whenError }
    const target = rule.to
    if (isAgentTarget(target)) {
      if (!isCronRule(rule)) return { error: `规则「${name}」: 事件规则只能指向工作流` }
      const agent = view.agents.get(target.agentId)
      if (agent === undefined) {
        return { error: `规则「${name}」: 智能体不存在: ${target.agentId}` }
      }
      if (agent.permissionMode === 'danger-full-access') {
        return { error: `规则「${name}」: 定时任务不能绑定 danger-full-access 权限的智能体` }
      }
      if (target.projectId !== undefined && !view.projects.has(target.projectId)) {
        return { error: `规则「${name}」: 工作区不存在: ${target.projectId}` }
      }
      normalized.push({ ...rule, id, name })
      continue
    }
    if (!view.workflows.has(target.workflowId)) {
      return { error: `规则「${name}」: 工作流不存在: ${target.workflowId}` }
    }
    if (target.stageId !== undefined) {
      const stage = view.stages.get(target.stageId)
      if (!stage || stage.workflowId !== target.workflowId) {
        return { error: `规则「${name}」: 起始阶段不属于该工作流: ${target.stageId}` }
      }
    }
    // 规则任务的所属项目必须存在（老规则缺省 → 不校验，任务落在「未归属」）
    if (target.projectId !== undefined && !view.projects.has(target.projectId)) {
      return { error: `规则「${name}」: 工作区不存在: ${target.projectId}` }
    }
    normalized.push({ ...rule, id, name })
  }
  return { rules: normalized, version: view.rulesVersion + 1 }
}

function validateWhen(rule: AutomationRule, name: string): string | null {
  if ('cron' in rule.when) {
    const expression = rule.when.cron.trim()
    if (expression === '') return `规则「${name}」: cron 必填`
    if (parseCron(expression) === null) return `规则「${name}」: cron 表达式非法: ${expression}`
    return null
  }
  const when = rule.when
  if (when.source.trim() === '') return `规则「${name}」: source 必填`
  if (when.types.length === 0) return `规则「${name}」: types 至少 1 项`
  return null
}
