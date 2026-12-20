import type {
  PermissionMode,
  RunRow,
  Task,
  Workflow,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import type { FactPayload, FactType } from '@workbench/protocol/facts'
import type { EventIdentity } from '@workbench/protocol/authority'
import type {
  Actor,
  Decision,
  Environment,
  FactDraft,
  Id,
  Iso,
  Reason,
  View,
} from '../../core/types'
import type { SettledRun } from '../run'
import { admit } from '../admission'
import { grantFacts } from '../mandate'
import { eventThreadFacts, ruleMatchesEvent, skippedRuleFacts } from '../rules'

export const OWNER: Actor = { kind: 'owner', via: 'ui' }

export const HOST_SCHEDULER: Actor = { kind: 'host', via: 'scheduler' }

export const HOST_TIMER: Actor = { kind: 'host', via: 'timer' }

export const HOST_TIMEOUT: Actor = { kind: 'host', via: 'timeout' }

export const HOST_CANCEL: Actor = { kind: 'host', via: 'cancel' }

export const HOST_CHANNEL: Actor = { kind: 'host', via: 'channel' }

/** 并发上限：至少 1，最多 8（本地单机没必要更多）。 */
export const CONCURRENCY_FLOOR = 1
export const CONCURRENCY_CAP = 8

const PERMISSION_MODES: readonly PermissionMode[] = [
  'read-only',
  'workspace-write',
  'danger-full-access',
]

export function permissionModeOf(value: string): PermissionMode | null {
  return (PERMISSION_MODES as readonly string[]).includes(value) ? (value as PermissionMode) : null
}

/** 并发上限归一：未给沿用 fallback；非正整数返回 null（交给调用方拒绝）；超过上限按上限。 */
export function normalizeConcurrency(value: number | undefined, fallback: number): number | null {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < CONCURRENCY_FLOOR) return null
  return Math.min(value, CONCURRENCY_CAP)
}

export function normalizeEnv(value: Record<string, string> | undefined): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, item] of Object.entries(value ?? {})) {
    if (typeof item === 'string') env[key] = item
  }
  return env
}

export const done = (facts: FactDraft[]): Decision => ({ facts })

export const reject = (code: Reason, message: string): Decision => ({
  facts: [],
  reject: { code, message },
})

export const ownerDraft = <T extends FactType>(
  type: T,
  payload: FactPayload<T>,
  now: Iso,
): FactDraft<T> => ({ type, actor: OWNER, at: now, payload })

export const hostDraft = <T extends FactType>(
  type: T,
  payload: FactPayload<T>,
  now: Iso,
): FactDraft<T> => ({ type, actor: HOST_SCHEDULER, at: now, payload })

export function stagesOf(view: View, workflowId: Id): WorkflowStage[] {
  const stages: WorkflowStage[] = []
  for (const stage of view.stages.values()) {
    if (stage.workflowId === workflowId) stages.push(stage)
  }
  return stages.sort((a, b) => a.position - b.position)
}

export function workflowWithStages(view: View, workflow: Workflow): WorkflowWithStages {
  return { ...workflow, stages: stagesOf(view, workflow.id) }
}

export function tasksOf(view: View, workflowId: Id): Task[] {
  const tasks: Task[] = []
  for (const task of view.tasks.values()) {
    if (task.workflowId === workflowId) tasks.push(task)
  }
  return tasks.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
}

export function runsOfTask(view: View, taskId: Id): RunRow[] {
  const runs: RunRow[] = []
  for (const run of view.runs.values()) {
    if (run.taskId === taskId) runs.push(run)
  }
  return runs.sort(
    (a, b) =>
      a.queueSeq - b.queueSeq || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  )
}

export function hasActiveRun(view: View, workflowId: Id): boolean {
  for (const task of view.tasks.values()) {
    if (task.workflowId === workflowId && view.activeTaskIds.has(task.id)) return true
  }
  return false
}

export function truncateSummary(summary: string): string {
  const chars = Array.from(summary)
  return chars.length > 200 ? chars.slice(0, 200).join('') : summary
}

export function chatMessageFacts(
  view: View,
  run: RunRow,
  settled: SettledRun,
  now: Iso,
  env: Environment,
): FactDraft[] {
  if (run.conversationId === null) return []
  if (!view.conversations.has(run.conversationId)) return []
  return [
    hostDraft(
      'message.appended',
      {
        conversationId: run.conversationId,
        messageId: env.nextId('message'),
        role: 'assistant',
        content: settled.output,
        runId: run.id,
        error: settled.error,
      },
      now,
    ),
  ]
}

/** 没有发起者身份时（手工 / app / 派生 / 老宿主）统一按 system 处理。 */
const SYSTEM_IDENTITY: EventIdentity = { kind: 'system', id: 'unknown', addressed: true }

/** 顺序固定为跳数熔断→入账→准入→建任务；无 authority 的兼容模式不产 admitted/denied 事实。 */
export function receivedEventFacts(
  view: View,
  event: {
    source: string
    type: string
    subject: string
    summary?: string | null
    detailRef: string | null
    link: string | null
    hops: number
    originRunId: string | null
    dedupeKey: string | null
    identity?: EventIdentity
  },
  now: Iso,
  env: Environment,
  actor: Actor,
): FactDraft[] {
  const eventId = env.nextId('event')
  if (event.hops > env.limits.maxHops) {
    return [
      {
        type: 'event.dropped',
        actor,
        at: now,
        payload: { eventId, hops: event.hops, reason: 'max_hops' },
      },
    ]
  }
  const identity = event.identity ?? SYSTEM_IDENTITY
  const payload = {
    eventId,
    source: event.source,
    type: event.type,
    subject: event.subject,
    summary: truncateSummary(event.summary ?? ''),
    detailRef: event.detailRef,
    link: event.link,
    hops: event.hops,
    originRunId: event.originRunId,
    dedupeKey: event.dedupeKey,
    identity,
  }
  const facts: FactDraft[] = [{ type: 'event.received', actor, at: now, payload }]
  const authority = view.authority ?? null
  const admission = authority === null ? null : admit({ source: event.source, identity }, authority)
  if (authority !== null && admission !== null) {
    if (!admission.allow) {
      facts.push({
        type: 'event.denied',
        actor,
        at: now,
        payload: {
          eventId,
          ruleId: null,
          reason: admission.reason,
          policyVersion: view.rulesVersion,
        },
      })
      return facts
    }
    for (const rule of view.rules) {
      if (!rule.enabled || !ruleMatchesEvent(rule, payload)) continue
      facts.push({
        type: 'event.admitted',
        actor,
        at: now,
        payload: {
          eventId,
          ruleId: rule.id,
          strength: admission.strength,
          basis: admission.basis,
          mode: authority.mode,
          policyVersion: view.rulesVersion,
        },
      })
    }
  }
  facts.push(
    ...skippedRuleFacts(view, payload, view.rulesVersion, now),
    ...eventThreadFacts(view, payload, view.rulesVersion, now, env),
  )
  if (admission !== null && admission.allow) {
    const created = facts.flatMap((fact) =>
      fact.type === 'task.created' ? [(fact.payload as { task: Task }).task] : [],
    )
    facts.push(
      ...grantFacts({
        view,
        tasks: created,
        strength: admission.strength,
        basis: admission.basis,
        by: { kind: 'identity', source: event.source, identity },
        policyVersion: view.rulesVersion,
        now,
        env,
      }),
    )
  }
  return facts
}
