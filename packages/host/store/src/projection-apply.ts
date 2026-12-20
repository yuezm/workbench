/** 删除与换序必须显式处理以让增量与重建等价：run_events 纯追加，阶段换序先挪负位避唯一约束。 */
import type { DatabaseSync } from 'node:sqlite'
import type { EventSkipRow } from '@workbench/protocol/rules'
import type {
  Agent,
  Conversation,
  Message,
  Project,
  RunRow,
  Runtime,
  ScriptStep,
  StageScript,
  Task,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { Change, Iso, ProjectionRow, ProjectionTable } from '@workbench/kernel/core/types'
import type { RuleFireRow, RuleSetRow } from '@workbench/protocol/rules'
import type { PluginSettingsRow } from '@workbench/protocol/plugins'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { Assessment, Mandate } from '@workbench/protocol/authority'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { ReviewReport } from '@workbench/protocol/review'
import { StoreError } from './errors'
import { TABLE_SHAPES, insertSql, valuesOf } from './columns'
import { legacyHandoffs, normalizeHandoffs } from '@workbench/kernel/scopes/workflow/stage-handoffs'
import { legacyExits, legacyJudge } from '@workbench/kernel/scopes/workflow/stage-machine'

export interface ProjectionWrite {
  change: Change
  at: Iso
}

export interface ProjectionWriter {
  apply(change: Change, at: Iso): void
  applyAll(writes: readonly ProjectionWrite[]): void
  /** 只能在关闭外键的重建事务里调用：否则清 tasks 会级联删掉 runs 与 run_events。 */
  clear(): void
}

/** 历史事实缺 executorKey，重建时按旧 protocolFamily 映射；映射只存在于投影边界。 */
type LegacyRuntime = Runtime & { protocolFamily?: string }

const normalizeRuntime = (runtime: LegacyRuntime): Runtime => ({
  ...runtime,
  executorKey: runtime.executorKey ?? runtime.protocolFamily ?? '',
  argsTemplate: runtime.argsTemplate ?? '',
})

const normalizeAgent = (agent: Agent): Agent => ({
  ...agent,
  model: agent.model ?? null,
  reasoningEffort: agent.reasoningEffort ?? null,
  maxConcurrent: agent.maxConcurrent ?? 1,
  permissionMode: agent.permissionMode ?? 'workspace-write',
  workdir: agent.workdir ?? null,
  env: agent.env ?? {},
})

const normalizeRun = (run: RunRow): RunRow => ({
  id: run.id,
  purpose: run.purpose ?? 'stage',
  taskId: run.taskId ?? null,
  stageId: run.stageId ?? null,
  agentId: run.agentId ?? null,
  runtimeId: run.runtimeId ?? null,
  conversationId: run.conversationId ?? null,
  ruleId: run.ruleId ?? null,
  rulesVersion: run.rulesVersion ?? 0,
  executorKey: run.executorKey ?? '',
  threadId: run.threadId ?? null,
  cwd: run.cwd ?? '',
  access: run.access ?? 'edit',
  skill: run.skill ?? null,
  promptRef: run.promptRef ?? null,
  eventIds: run.eventIds ?? [],
  hops: run.hops ?? 0,
  turn: run.turn ?? 1,
  resumeSessionId: run.resumeSessionId ?? null,
  threadContextRef: run.threadContextRef ?? null,
  queueSeq: run.queueSeq ?? 0,
  status: run.status,
  prompt: run.prompt ?? '',
  output: run.output ?? '',
  error: run.error ?? null,
  errorCode: run.errorCode ?? null,
  exitCode: run.exitCode ?? null,
  sessionId: run.sessionId ?? null,
  usage: run.usage ?? null,
  durationMs: run.durationMs ?? null,
  leaseId: run.leaseId ?? null,
  attempt: run.attempt ?? 0,
  attempts: run.attempts ?? 0,
  leaseUntil: run.leaseUntil ?? null,
  notBefore: run.notBefore ?? null,
  deadlineAt: run.deadlineAt ?? null,
  cancelRequested: run.cancelRequested ?? false,
  deliverables: run.deliverables ?? null,
  checks: run.checks ?? [],
  script: normalizeScript(run.script),
  startedAt: run.startedAt ?? null,
  endedAt: run.endedAt ?? null,
  createdAt: run.createdAt,
})

/** 只接受 stageId→正整数对象；旧版数字或缺失一律归一成空对象，不猜属于哪道闸门。 */
const normalizeGateFails = (legacy: Partial<Task>): Record<string, number> => {
  const raw = (legacy as { gateFailsByStage?: unknown }).gateFailsByStage
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) out[key] = value
  }
  return out
}

const normalizeTask = (row: Task): Task & { gateFailsByStage: Record<string, number> } => {
  const legacy = row as Partial<Task>
  return {
    ...row,
    origin: legacy.origin ?? 'manual',
    ruleId: legacy.ruleId ?? null,
    externalRef: legacy.externalRef ?? null,
    labels: legacy.labels ?? [],
    projectId: legacy.projectId ?? null,
    threadId: legacy.threadId ?? null,
    parentTaskId: legacy.parentTaskId ?? null,
    spawnedByRunId: legacy.spawnedByRunId ?? null,
    batchNo: legacy.batchNo ?? null,
    spawnKey: legacy.spawnKey ?? null,
    handoffFromTaskId: legacy.handoffFromTaskId ?? null,
    handoffFromStageId: legacy.handoffFromStageId ?? null,
    handoffFromRunId: legacy.handoffFromRunId ?? null,
    gateFailsByStage: normalizeGateFails(legacy),
    tier: legacy.tier ?? 'quick',
  }
}

const normalizeStage = (row: WorkflowStage): WorkflowStage => {
  const legacy = row as Partial<WorkflowStage>
  const judge = legacyJudge(legacy)
  return {
    ...row,
    builtin: legacy.builtin ?? null,
    handoffs: normalizeHandoffs(legacy.handoffs ?? legacyHandoffs(legacy)),
    exits: legacyExits(legacy),
    judge,
    // 验收只属于闸门阶段；执行阶段的验收条目必须作废。
    acceptance: judge === null ? [] : (row.acceptance ?? []),
    subtaskStageId: legacy.subtaskStageId ?? null,
    onChildrenSettled: legacy.onChildrenSettled ?? null,
    spawnPolicy: legacy.spawnPolicy ?? null,
    script: normalizeScript(legacy.script),
    minTier: legacy.minTier ?? 'quick',
  }
}

const normalizeStep = (step: ScriptStep): ScriptStep => ({
  label: step.label ?? '',
  args: step.args ?? [],
  ...(step.acceptance === undefined || step.acceptance === null
    ? {}
    : { acceptance: step.acceptance }),
})

/** 旧 args 归一成一步且默认 runAll；必须补齐步骤形状，使增量与重建一致。 */
const normalizeScript = (script: StageScript | null | undefined): StageScript | null => {
  if (script === undefined || script === null) return null
  const legacy = script as StageScript & { args?: readonly string[] }
  const steps = legacy.steps ?? [{ label: '', args: legacy.args ?? [] }]
  return {
    runtimeId: legacy.runtimeId,
    steps: steps.map(normalizeStep),
    cwd: legacy.cwd ?? null,
    env: legacy.env ?? {},
    timeoutMs: legacy.timeoutMs ?? null,
    runAll: legacy.runAll ?? true,
  }
}

export function createProjectionWriter(db: DatabaseSync): ProjectionWriter {
  const statements = new Map<ProjectionTable, ReturnType<DatabaseSync['prepare']>>()
  const statementOf = (table: ProjectionTable) => {
    const cached = statements.get(table)
    if (cached !== undefined) return cached
    const prepared = db.prepare(insertSql(TABLE_SHAPES[table]))
    statements.set(table, prepared)
    return prepared
  }

  const writeRow = (table: ProjectionTable, row: object, at?: Iso): void => {
    statementOf(table).run(...valuesOf(TABLE_SHAPES[table], row, at))
  }

  const deletes = {
    tasks: db.prepare('DELETE FROM tasks WHERE id = ?'),
    workflows: db.prepare('DELETE FROM workflows WHERE id = ?'),
    workflow_stages: db.prepare('DELETE FROM workflow_stages WHERE id = ?'),
    agents: db.prepare('DELETE FROM agents WHERE id = ?'),
    runtimes: db.prepare('DELETE FROM runtimes WHERE id = ?'),
    projects: db.prepare('DELETE FROM projects WHERE id = ?'),
    runs: db.prepare('DELETE FROM runs WHERE id = ?'),
    run_events: db.prepare('DELETE FROM run_events WHERE run_id = ?'),
    cardsByRun: db.prepare('DELETE FROM cards WHERE run_id = ?'),
    /** 无 run 的停机卡没有 run_id 可级联，任务删除时必须按 task_id 清掉。 */
    cardsByTask: db.prepare('DELETE FROM cards WHERE task_id = ?'),
    conversations: db.prepare('DELETE FROM conversations WHERE id = ?'),
    messages: db.prepare('DELETE FROM messages WHERE conversation_id = ?'),
    cards: db.prepare('DELETE FROM cards WHERE id = ?'),
    rule_sets: db.prepare('DELETE FROM rule_sets WHERE id = ?'),
    rule_fires: db.prepare('DELETE FROM rule_fires WHERE id = ?'),
    mandates: db.prepare('DELETE FROM mandates WHERE id = ?'),
    assessments: db.prepare('DELETE FROM assessments WHERE id = ?'),
    mandatesByTask: db.prepare('DELETE FROM mandates WHERE task_id = ?'),
    threads: db.prepare('DELETE FROM threads WHERE id = ?'),
    plugin_settings: db.prepare('DELETE FROM plugin_settings WHERE id = ?'),
    task_comments: db.prepare('DELETE FROM task_comments WHERE id = ?'),
    taskCommentsByTask: db.prepare('DELETE FROM task_comments WHERE task_id = ?'),
    review_reports: db.prepare('DELETE FROM review_reports WHERE id = ?'),
    reviewReportsByTask: db.prepare('DELETE FROM review_reports WHERE task_id = ?'),
    events: db.prepare('DELETE FROM events WHERE id = ?'),
    event_skips: db.prepare('DELETE FROM event_skips WHERE id = ?'),
  }

  const clearAll = {
    mandates: db.prepare('DELETE FROM mandates'),
    assessments: db.prepare('DELETE FROM assessments'),
    run_events: db.prepare('DELETE FROM run_events'),
    runs: db.prepare('DELETE FROM runs'),
    messages: db.prepare('DELETE FROM messages'),
    conversations: db.prepare('DELETE FROM conversations'),
    cards: db.prepare('DELETE FROM cards'),
    tasks: db.prepare('DELETE FROM tasks'),
    workflow_stages: db.prepare('DELETE FROM workflow_stages'),
    workflows: db.prepare('DELETE FROM workflows'),
    agents: db.prepare('DELETE FROM agents'),
    runtimes: db.prepare('DELETE FROM runtimes'),
    projects: db.prepare('DELETE FROM projects'),
    rule_fires: db.prepare('DELETE FROM rule_fires'),
    rule_sets: db.prepare('DELETE FROM rule_sets'),
    threads: db.prepare('DELETE FROM threads'),
    plugin_settings: db.prepare('DELETE FROM plugin_settings'),
    task_comments: db.prepare('DELETE FROM task_comments'),
    review_reports: db.prepare('DELETE FROM review_reports'),
    events: db.prepare('DELETE FROM events'),
    event_skips: db.prepare('DELETE FROM event_skips'),
  }

  const stageOccupant = db.prepare(
    'SELECT id FROM workflow_stages WHERE workflow_id = ? AND position = ?',
  )
  const parkStage = db.prepare('UPDATE workflow_stages SET position = ? WHERE id = ?')
  const unparkStages = db.prepare(
    'UPDATE workflow_stages SET position = -position - 1 WHERE workflow_id = ? AND position < 0',
  )

  const writes: Record<ProjectionTable, (row: ProjectionRow, at: Iso) => void> = {
    tasks: (row) => writeRow('tasks', normalizeTask(row as Task)),
    projects: (row) => writeRow('projects', row as Project),
    workflows: (row) =>
      writeRow('workflows', {
        ...(row as Workflow),
        defaultTier: (row as Workflow).defaultTier ?? 'quick',
      }),
    // 阶段行没有 createdAt 字段：首次插入用事实时刻（描述符里的 `'@at'` 列）
    workflow_stages: (row, at) =>
      writeRow('workflow_stages', normalizeStage(row as WorkflowStage), at),
    agents: (row) => writeRow('agents', normalizeAgent(row as Agent)),
    runtimes: (row) => writeRow('runtimes', normalizeRuntime(row as LegacyRuntime)),
    runs: (row) => writeRow('runs', normalizeRun(row as RunRow)),
    run_events: (row, at) => writeRow('run_events', row, at),
    conversations: (row) => writeRow('conversations', row as Conversation),
    messages: (row) => writeRow('messages', row as Message),
    cards: (row) => writeRow('cards', row),
    rule_sets: (row) => writeRow('rule_sets', row as RuleSetRow),
    rule_fires: (row) => writeRow('rule_fires', row as RuleFireRow),
    plugin_settings: (row) => writeRow('plugin_settings', row as PluginSettingsRow),
    threads: (row) => writeRow('threads', row as ThreadRow),
    events: (row) => writeRow('events', row),
    event_skips: (row) => writeRow('event_skips', row as EventSkipRow),
    task_comments: (row) => writeRow('task_comments', row as TaskComment),
    review_reports: (row) => writeRow('review_reports', row as ReviewReport),
    mandates: (row) => writeRow('mandates', row as Mandate),
    assessments: (row) => writeRow('assessments', row as Assessment),
  }

  const parkOccupant = (stage: WorkflowStage, parked: Set<string>): void => {
    const occupant = stageOccupant.get(stage.workflowId, stage.position) as unknown as
      { id: string } | undefined
    if (!occupant || occupant.id === stage.id) return
    parkStage.run(-stage.position - 1, occupant.id)
    parked.add(stage.workflowId)
  }

  const applySingle = (change: Change, at: Iso, parked: Set<string>): void => {
    if (!(change.table in writes)) {
      throw new StoreError('invalid_input', `未知投影表: ${String(change.table)}`)
    }
    if (change.row === null) {
      if (change.table === 'runs') {
        deletes.run_events.run(change.key)
        deletes.cardsByRun.run(change.key)
      }
      if (change.table === 'conversations') deletes.messages.run(change.key)
      if (change.table === 'tasks') {
        deletes.taskCommentsByTask.run(change.key)
        deletes.reviewReportsByTask.run(change.key)
        deletes.mandatesByTask.run(change.key)
        deletes.cardsByTask.run(change.key)
      }
      deletes[change.table].run(change.key)
      return
    }
    if (change.table === 'workflow_stages') parkOccupant(change.row as WorkflowStage, parked)
    writes[change.table](change.row, at)
  }

  const applyAll = (batch: readonly ProjectionWrite[]): void => {
    const parked = new Set<string>()
    try {
      for (const write of batch) applySingle(write.change, write.at, parked)
    } finally {
      // 批末还原「被腾位但没被改写」的阶段行；事实自相矛盾时这里会撞唯一约束并回滚。
      for (const workflowId of parked) unparkStages.run(workflowId)
    }
  }

  const apply = (change: Change, at: Iso): void => applyAll([{ change, at }])

  const clear = (): void => {
    clearAll.run_events.run()
    clearAll.cards.run()
    clearAll.runs.run()
    clearAll.messages.run()
    clearAll.conversations.run()
    clearAll.task_comments.run()
    clearAll.tasks.run()
    clearAll.workflow_stages.run()
    clearAll.workflows.run()
    clearAll.agents.run()
    clearAll.runtimes.run()
    clearAll.projects.run()
    clearAll.rule_fires.run()
    clearAll.rule_sets.run()
    clearAll.threads.run()
    clearAll.plugin_settings.run()
    clearAll.review_reports.run()
  }

  return { apply, applyAll, clear }
}
