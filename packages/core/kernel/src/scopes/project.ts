import type { FactType, SnapshotImportedPayload } from '@workbench/protocol/facts'
import type { Project, Task, Card, Workflow, WorkflowStage } from '@workbench/protocol/entities'
import type { Change, Fact, Id, ProjectionRow, ProjectionTable } from '../core/types'
import type { TaskComment } from '@workbench/protocol/task-comment'
import { legacyHandoffs, normalizeHandoffs } from './workflow/stage-handoffs'
import { legacyExits, legacyJudge } from './workflow/stage-machine'

/** Fact 默认泛型为单对象无法按 type 收窄；展开成按事实名分发的判别联合。 */
type AnyFact = { [K in FactType]: Fact<K> }[FactType]

const put = (table: ProjectionTable, row: ProjectionRow & { id: Id }): Change => ({
  table,
  key: row.id,
  row,
})

/** run_events 主键为 (runId, seq)，行内无 id，需显式键。 */
const putKeyed = (table: ProjectionTable, key: Id, row: ProjectionRow): Change => ({
  table,
  key,
  row,
})

const remove = (table: ProjectionTable, key: Id): Change => ({ table, key, row: null })

const runEventKey = (runId: Id, seq: number): Id => `${runId}:${seq}`

/** 兼容老事实缺失字段，补默认值避免投影列写入 undefined。 */
export function normalizeTask(row: Task, at?: string): Task {
  const legacy = row as Partial<Task> & { status?: 'active' | 'completed' }
  // 老事实 completed 同时表示归档；缺 at 时记 null，仍按追踪中处理。
  const archivedAt = legacy.archivedAt ?? (legacy.status === 'completed' ? (at ?? null) : null)
  const { status: _legacyStatus, ...rest } = legacy
  return {
    ...(rest as Task),
    archivedAt,
    origin: legacy.origin ?? 'manual',
    ruleId: legacy.ruleId ?? null,
    externalRef: legacy.externalRef ?? null,
    labels: legacy.labels ?? [],
    projectId: legacy.projectId ?? null,
    threadId: legacy.threadId ?? null,
    // handoff 派单只保留来源血缘，不继承旧事实的父任务从属。
    parentTaskId: (legacy.origin ?? 'manual') === 'handoff' ? null : (legacy.parentTaskId ?? null),
    spawnedByRunId: legacy.spawnedByRunId ?? null,
    batchNo: legacy.batchNo ?? null,
    spawnKey: legacy.spawnKey ?? null,
    handoffFromTaskId: legacy.handoffFromTaskId ?? null,
    handoffFromStageId: legacy.handoffFromStageId ?? null,
    handoffFromRunId: legacy.handoffFromRunId ?? null,
    // 老事实缺档位按 quick 归一；quick 不过滤阶段，保持升级前行为。
    tier: legacy.tier ?? 'quick',
  }
}

/** 老工作流缺 defaultTier 时补 quick，避免投影列写入 undefined。 */
export function normalizeWorkflow(row: Workflow): Workflow {
  const legacy = row as Partial<Workflow>
  return { ...row, defaultTier: legacy.defaultTier ?? 'quick' }
}

/** 老工作区事实缺 mainBranch 时归一为空串，避免投影列写入 undefined。 */
export function normalizeProject(row: Project): Project {
  const legacy = row as Partial<Project>
  return { ...row, mainBranch: legacy.mainBranch ?? '' }
}

function normalizeStage(row: WorkflowStage): WorkflowStage {
  const legacy = row as Partial<WorkflowStage>
  const judge = legacyJudge(legacy)
  return {
    ...row,
    handoffs: normalizeHandoffs(legacy.handoffs ?? legacyHandoffs(legacy)),
    exits: legacyExits(legacy),
    judge,
    subtaskStageId: legacy.subtaskStageId ?? null,
    onChildrenSettled: legacy.onChildrenSettled ?? null,
    spawnPolicy: legacy.spawnPolicy ?? null,
    instructions: legacy.instructions ?? '',
    // 验收只属于闸门阶段；非闸门阶段清空，避免投影库保留配了却不生效的条目。
    acceptance: judge === null ? [] : (legacy.acceptance ?? []),
    runTimeoutMs: legacy.runTimeoutMs ?? null,
    // 老事实默认不喊人；内置阶段恒不喊，自行可见无需通知。
    notifyOnPark: (legacy.builtin ?? null) === null && (legacy.notifyOnPark ?? false),
    minTier: legacy.minTier ?? 'quick',
  }
}

/** 旧事实把系统留痕写成 `agent`：读回时统一归到 `system`。 */
export function normalizeTaskComment(comment: TaskComment): TaskComment {
  const author: string = comment.author
  return author === 'agent' ? { ...comment, author: 'system' } : comment
}

/** 老卡片按 options 是否非空推出 kind，空串 runId 折为 null；新增列补缺省以免 undefined。 */
export function normalizeCard(row: Card): Card {
  const legacy = row as Partial<Card>
  return {
    ...row,
    // 老停机卡用空串表示无 run；空串既非 NULL 又撞外键，重建时统一折为 null。
    runId: legacy.runId === undefined || legacy.runId === '' ? null : legacy.runId,
    kind: legacy.kind ?? (row.options.length > 0 ? 'ask' : 'notice'),
    deliveryAttempts: legacy.deliveryAttempts ?? 0,
    nextDeliveryAt: legacy.nextDeliveryAt ?? null,
    deliveryGivenUp: legacy.deliveryGivenUp ?? false,
    deliveryRefs: legacy.deliveryRefs ?? {},
    answeredByRef: legacy.answeredByRef ?? null,
    optionActions: legacy.optionActions ?? [],
  }
}

function importChanges(payload: SnapshotImportedPayload): Change[] {
  switch (payload.table) {
    case 'tasks':
      return payload.rows.map((row) => put('tasks', normalizeTask(row)))
    case 'workflows':
      return payload.rows.map((row) => put('workflows', normalizeWorkflow(row)))
    case 'workflow_stages':
      return payload.rows.map((row) => put('workflow_stages', row))
    case 'agents':
      return payload.rows.map((row) => put('agents', row))
    case 'runtimes':
      return payload.rows.map((row) => put('runtimes', row))
    case 'runs':
      // 存量 runs 行缺的新列由宿主 writer 归一。
      return payload.rows.map((row) => put('runs', row))
    case 'run_events':
      return payload.rows.map((row) => putKeyed('run_events', runEventKey(row.runId, row.seq), row))
    case 'conversations':
      return payload.rows.map((row) => put('conversations', row))
    case 'messages':
      return payload.rows.map((row) => put('messages', row))
  }
}

function changesOf(fact: AnyFact): Change[] {
  switch (fact.type) {
    case 'workflow.created':
    case 'workflow.updated':
      return [put('workflows', normalizeWorkflow(fact.payload.workflow))]
    case 'workflow.removed':
      return [remove('workflows', fact.payload.workflow.id)]
    case 'stage.created':
    case 'stage.updated':
      return [put('workflow_stages', normalizeStage(fact.payload.stage))]
    case 'stage.deleted':
      return [remove('workflow_stages', fact.payload.stage.id)]
    case 'agent.created':
    case 'agent.updated':
      return [put('agents', fact.payload.agent)]
    case 'agent.removed':
      return [remove('agents', fact.payload.agent.id)]
    case 'runtime.created':
    case 'runtime.updated':
    case 'runtime.probed':
      return [put('runtimes', fact.payload.runtime)]
    case 'runtime.removed':
      return [remove('runtimes', fact.payload.runtime.id)]
    case 'project.created':
    case 'project.updated':
      return [put('projects', normalizeProject(fact.payload.project))]
    case 'project.removed':
      return [remove('projects', fact.payload.project.id)]
    case 'task.created':
    case 'task.updated':
    case 'task.moved':
    case 'task.finished':
    case 'task.archived':
    case 'task.tier_changed':
    case 'task.completed':
      return [put('tasks', normalizeTask(fact.payload.task, fact.at))]
    case 'task.removed':
      return [remove('tasks', fact.payload.task.id)]
    case 'task.comment_added':
      return [put('task_comments', normalizeTaskComment(fact.payload.comment))]
    case 'task.children_settled':
      // 审计事实不写表；效果由 run.queued / card.opened / task.completed 表达。
      return []
    case 'run.queued':
      // 入队事实是唯一需要回填字段的 run 事实：queueSeq 取事实 seq（领取 FIFO 稳定序号）。
      return [put('runs', { ...fact.payload.run, queueSeq: fact.seq })]
    case 'run.claimed':
    case 'run.lease_extended':
    case 'run.waiting':
    case 'run.abandoned':
    case 'run.succeeded':
    case 'run.failed':
    case 'run.cancelled':
    case 'run.usage':
    case 'run.cancel_requested':
      return [put('runs', fact.payload.run)]
    case 'run.frames':
      return fact.payload.frames.map((frame) =>
        putKeyed('run_events', runEventKey(frame.runId, frame.seq), frame),
      )
    case 'run.receipt_rejected':
      // 审计事实不写表：迟到、重复或不匹配的回执不覆盖终态。
      return []
    case 'run.removed':
      // 只删 runs：`run_events` 由宿主按 run_id 联删（事实只携带 runId）。
      return [remove('runs', fact.payload.runId)]
    case 'card.opened':
    case 'card.updated':
    case 'card.delivered':
    case 'card.delivery_failed':
    case 'card.answered':
    case 'card.resolved':
      return [put('cards', normalizeCard(fact.payload.card))]
    case 'event.received': {
      const payload = fact.payload
      return [
        put('events', {
          id: payload.eventId,
          source: payload.source,
          type: payload.type,
          subject: payload.subject,
          summary: payload.summary,
          detailRef: payload.detailRef,
          link: payload.link,
          hops: payload.hops,
          originRunId: payload.originRunId,
          dedupeKey: payload.dedupeKey,
          receivedAt: fact.at,
        }),
      ]
    }
    case 'event.dropped':
      // 只入账不投影；命中规则的任务由 decide 直接产 task.created，不回收这些事实。
      return []
    case 'mandate.granted':
    case 'mandate.revoked':
      return [put('mandates', fact.payload.mandate)]
    case 'mandate.revalidated':
      // 重校验只作审计；失败时的撤销由同批 mandate.revoked 表达。
      return []
    case 'assess.decided':
      return [put('assessments', fact.payload.assessment)]
    case 'event.admitted':
    case 'event.denied':
      // 准入结论只作审计，不增投影表；重建同样回放这两类事实。
      return []
    case 'event.skipped':
      return [
        put('event_skips', {
          id: `${fact.payload.ruleId}:${fact.payload.eventId}`,
          ruleId: fact.payload.ruleId,
          eventId: fact.payload.eventId,
          version: fact.payload.version,
          skippedAt: fact.at,
          replayedAt: null,
        }),
      ]
    case 'rule.replayed':
      return [put('event_skips', fact.payload.skipped)]
    case 'event.merged':
      return [put('runs', fact.payload.run)]
    case 'thread.opened':
    case 'thread.event_attached':
    case 'thread.task_attached':
    case 'thread.note_appended':
    case 'thread.closed':
    case 'thread.reopened':
    case 'thread.bound':
      return [put('threads', fact.payload.thread)]
    case 'thread.removed':
      // 只删 threads：线程内的 run 由同批 `run.removed` 逐条删除，不在这里联删
      return [remove('threads', fact.payload.thread.id)]
    case 'rules.replaced':
      return [put('rule_sets', fact.payload.ruleSet)]
    case 'rule.fired':
      // cron 触发记录只追加；重复 id 由投影层主键报错。
      return [put('rule_fires', fact.payload.fire)]
    case 'plugins.replaced':
      return [put('plugin_settings', fact.payload.pluginSettings)]
    case 'review.reported':
    case 'review.addressed':
      return [put('review_reports', fact.payload.report)]
    case 'stage.errored':
      // 审计事实不写表：任务转入已阻塞由同批 task.moved 表达，这里只留原因供时间线与知会读取。
      return []
    case 'conversation.created':
    case 'conversation.updated':
      // 老会话缺 archivedAt / projectId 按 null 归一，保证增量与重建一致。
      return [
        put('conversations', {
          ...fact.payload.conversation,
          projectId: fact.payload.conversation.projectId ?? null,
          archivedAt: fact.payload.conversation.archivedAt ?? null,
        }),
      ]
    case 'conversation.removed':
      // 只删 conversations：`messages` 由宿主按 conversation_id 联删。
      return [remove('conversations', fact.payload.conversation.id)]
    case 'message.appended': {
      const payload = fact.payload
      return [
        put('messages', {
          id: payload.messageId,
          conversationId: payload.conversationId,
          role: payload.role,
          content: payload.content,
          error: payload.error ?? null,
          createdAt: fact.at,
        }),
      ]
    }
    case 'snapshot.imported':
      return importChanges(fact.payload)
  }
}

export function project(fact: Fact): Change[] {
  return changesOf(fact as AnyFact)
}
