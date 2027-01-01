/** 投影列描述符唯一定义编解码并生成读写 SQL；列顺序必须与 schema DDL 一致。 */
import type { SQLInputValue } from 'node:sqlite'
import type { ProjectionTable } from '@workbench/kernel/core/types'
import type { CardChannelRef, RunEventRow } from '@workbench/protocol/entities'
import { parseAgentEnv } from './agent-env'

/** 用 object 而非 Record：契约 interface 无索引签名，Record 会让具名行类型赋值非法。 */
export type ProjectionRowShape = object

export interface ColumnCodec {
  encode(value: unknown, row: ProjectionRowShape): SQLInputValue
  decode(raw: unknown): unknown
}

export interface ColumnDef {
  /** 契约字段名（或保留名 `'@at'` / `'@payload'`） */
  prop: string
  column: string
  codec: ColumnCodec
}

export type ConflictMode = 'all' | 'none' | 'received_at' | 'replayed_at'

export interface TableShape {
  table: ProjectionTable
  columns: readonly ColumnDef[]
  conflict: ConflictMode
  /** 冲突更新时保留的列：如 created_at 只属于首次写入，改阶段不能挪到现在。 */
  keepOnConflict?: readonly string[]
}

/** node:sqlite 不认 boolean；undefined 落 NULL、布尔转 0/1。 */
const toCell = (value: unknown): SQLInputValue => {
  if (value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  return value as SQLInputValue
}

const plain: ColumnCodec = { encode: (value) => toCell(value), decode: (raw) => raw }

const text: ColumnCodec = {
  encode: (value) => toCell(value ?? ''),
  decode: (raw) => raw,
}

const bool: ColumnCodec = {
  encode: (value) => (value === true ? 1 : 0),
  decode: (raw) => raw === 1,
}

const isBlank = (raw: unknown): boolean =>
  raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')

/** 坏 JSON 一律按 fallback 归一：一条脏行不该把整张视图读挂。 */
const parseOr = (raw: string, fallback: unknown): unknown => {
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

const jsonArray: ColumnCodec = {
  encode: (value) => JSON.stringify(value ?? []),
  decode: (raw) => (isBlank(raw) ? [] : parseOr(String(raw), [])),
}

const jsonObject: ColumnCodec = {
  encode: (value) => JSON.stringify(value ?? {}),
  decode: (raw) => {
    const parsed = isBlank(raw) ? {} : parseOr(String(raw), {})
    return parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) ? {} : parsed
  },
}

const jsonNullable: ColumnCodec = {
  encode: (value) => (value === null || value === undefined ? null : JSON.stringify(value)),
  decode: (raw) => (isBlank(raw) ? null : parseOr(String(raw), null)),
}

/** 旧行把 null 存成字符串 'null'；读写两侧统一归一成 null。 */
const jsonLiteral: ColumnCodec = {
  encode: (value) => JSON.stringify(value ?? null),
  decode: (raw) => {
    if (isBlank(raw)) return null
    const text = String(raw)
    return text === 'null' ? null : parseOr(text, null)
  },
}

const agentEnv: ColumnCodec = {
  encode: (value) => JSON.stringify(value ?? {}),
  decode: (raw) => parseAgentEnv(isBlank(raw) ? '{}' : String(raw)),
}

export const deliveryRefs: ColumnCodec = {
  encode: (value) => JSON.stringify(value ?? {}),
  decode: (raw) => {
    const parsed = isBlank(raw) ? {} : parseOr(String(raw), {})
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, CardChannelRef>
  },
}

/** payload_json 只存 runId/seq/type 之外的字段，保持旧观察者可按同一规则还原。 */
export const runEventPayloadCodec: ColumnCodec = {
  encode: (_value, row) => {
    const event = row as unknown as RunEventRow
    const payload: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(event)) {
      // @ 开头是写入侧保留字段（如事实时刻），不进 payload。
      if (key === 'runId' || key === 'seq' || key === 'type' || key.startsWith('@')) continue
      if (value === undefined) continue
      payload[key] = value
    }
    return JSON.stringify(payload)
  },
  decode: (raw) => (isBlank(raw) ? {} : parseOr(String(raw), {})),
}

const factAt: ColumnCodec = {
  encode: (_value, row) => toCell((row as Record<string, unknown>)['@at']),
  decode: (raw) => raw,
}

const col = (prop: string, column: string, codec: ColumnCodec = plain): ColumnDef => ({
  prop,
  column,
  codec,
})

const col2 = (prop: string, column: string): ColumnDef => col(prop, column)

const table = (
  name: ProjectionTable,
  columns: readonly ColumnDef[],
  conflict: ConflictMode = 'all',
  keepOnConflict: readonly string[] = [],
): TableShape =>
  keepOnConflict.length === 0
    ? { table: name, columns, conflict }
    : { table: name, columns, conflict, keepOnConflict }

export const TABLE_SHAPES: Readonly<Record<ProjectionTable, TableShape>> = {
  runtimes: table('runtimes', [
    col2('id', 'id'),
    col2('name', 'name'),
    col2('executorKey', 'executor_key'),
    col2('command', 'command'),
    col2('profile', 'profile'),
    col2('argsTemplate', 'args_template'),
    col('enabled', 'enabled', bool),
    col('lastProbe', 'last_probe_json', jsonNullable),
    col2('createdAt', 'created_at'),
  ]),
  agents: table('agents', [
    col2('id', 'id'),
    col2('name', 'name'),
    col2('description', 'description'),
    col2('runtimeId', 'runtime_id'),
    col2('systemPrompt', 'system_prompt'),
    col2('model', 'model'),
    col2('reasoningEffort', 'reasoning_effort'),
    col2('maxConcurrent', 'max_concurrent'),
    col2('permissionMode', 'permission_mode'),
    col('env', 'env_json', agentEnv),
    col2('createdAt', 'created_at'),
  ]),
  workflows: table('workflows', [
    col2('id', 'id'),
    col2('name', 'name'),
    col2('description', 'description'),
    col2('defaultTier', 'default_tier'),
    col2('createdAt', 'created_at'),
  ]),
  workflow_stages: table(
    'workflow_stages',
    [
      col2('id', 'id'),
      col2('workflowId', 'workflow_id'),
      col2('name', 'name'),
      col2('position', 'position'),
      col2('entryMode', 'entry_mode'),
      col2('agentId', 'agent_id'),
      col('script', 'script_json', jsonLiteral),
      col('exits', 'exits_json', jsonObject),
      col('handoffs', 'handoffs_json', jsonArray),
      col2('subtaskStageId', 'subtask_stage_id'),
      col2('onChildrenSettled', 'on_children_settled'),
      col2('spawnPolicy', 'spawn_policy'),
      col('instructions', 'instructions', text),
      col('acceptance', 'acceptance_json', jsonArray),
      col2('runTimeoutMs', 'run_timeout_ms'),
      col('judge', 'judge_json', jsonLiteral),
      col('notifyOnPark', 'notify_on_park', bool),
      col2('minTier', 'min_tier'),
      col2('builtin', 'builtin'),
      // 阶段行没有 createdAt 字段：首次插入用事实时刻（写入侧的 `at`）
      col('@at', 'created_at', factAt),
    ],
    'all',
    ['created_at'],
  ),
  tasks: table('tasks', [
    col2('id', 'id'),
    col2('title', 'title'),
    col2('description', 'description'),
    col2('workflowId', 'workflow_id'),
    col2('currentStageId', 'current_stage_id'),
    col2('archivedAt', 'archived_at'),
    col2('origin', 'origin'),
    col2('ruleId', 'rule_id'),
    col2('externalRef', 'external_ref'),
    col('labels', 'labels_json', jsonArray),
    col2('threadId', 'thread_id'),
    col2('parentTaskId', 'parent_task_id'),
    col2('spawnedByRunId', 'spawned_by_run_id'),
    col2('batchNo', 'batch_no'),
    col2('spawnKey', 'spawn_key'),
    col2('handoffFromTaskId', 'handoff_from_task_id'),
    col2('handoffFromStageId', 'handoff_from_stage_id'),
    col2('handoffFromRunId', 'handoff_from_run_id'),
    col2('projectId', 'project_id'),
    col('gateFailsByStage', 'gate_fails', jsonObject),
    col2('tier', 'tier'),
    col2('createdAt', 'created_at'),
    col2('updatedAt', 'updated_at'),
  ]),
  projects: table('projects', [
    col2('id', 'id'),
    col2('name', 'name'),
    col2('path', 'path'),
    col2('description', 'description'),
    col('mainBranch', 'main_branch', text),
    col2('createdAt', 'created_at'),
    col2('updatedAt', 'updated_at'),
  ]),
  runs: table('runs', [
    col2('id', 'id'),
    col2('taskId', 'task_id'),
    col2('stageId', 'stage_id'),
    col2('agentId', 'agent_id'),
    col('script', 'script_json', jsonLiteral),
    col2('runtimeId', 'runtime_id'),
    col2('purpose', 'purpose'),
    col2('conversationId', 'conversation_id'),
    col2('ruleId', 'rule_id'),
    col2('rulesVersion', 'rules_version'),
    col2('executorKey', 'executor_key'),
    col2('threadId', 'thread_id'),
    col2('cwd', 'cwd'),
    col2('access', 'access'),
    col2('skill', 'skill'),
    col2('promptRef', 'prompt_ref'),
    col('eventIds', 'event_ids_json', jsonArray),
    col2('hops', 'hops'),
    col2('turn', 'turn'),
    col2('resumeSessionId', 'resume_session_id'),
    col2('threadContextRef', 'thread_context_ref'),
    col2('queueSeq', 'queue_seq'),
    col2('status', 'status'),
    col2('prompt', 'prompt'),
    col2('output', 'output'),
    col2('error', 'error'),
    col2('errorCode', 'error_code'),
    col2('exitCode', 'exit_code'),
    col2('sessionId', 'session_id'),
    col('usage', 'usage_json', jsonNullable),
    col2('durationMs', 'duration_ms'),
    col2('leaseId', 'lease_id'),
    col2('attempt', 'attempt'),
    col2('attempts', 'attempts'),
    col2('leaseUntil', 'lease_until'),
    col2('notBefore', 'not_before'),
    col2('deadlineAt', 'deadline_at'),
    col('cancelRequested', 'cancel_requested', bool),
    col('deliverables', 'deliverables_json', jsonNullable),
    col('checks', 'checks_json', jsonArray),
    col2('startedAt', 'started_at'),
    col2('endedAt', 'ended_at'),
    col2('createdAt', 'created_at'),
  ]),
  run_events: table(
    'run_events',
    [
      col2('runId', 'run_id'),
      col2('seq', 'seq'),
      col2('type', 'type'),
      col('@payload', 'payload_json', runEventPayloadCodec),
      col('@at', 'created_at', factAt),
    ],
    'none',
  ),
  conversations: table('conversations', [
    col2('id', 'id'),
    col2('title', 'title'),
    col2('agentId', 'agent_id'),
    col2('projectId', 'project_id'),
    col2('threadId', 'thread_id'),
    col2('sessionId', 'session_id'),
    col2('archivedAt', 'archived_at'),
    col2('createdAt', 'created_at'),
    col2('updatedAt', 'updated_at'),
  ]),
  messages: table('messages', [
    col2('id', 'id'),
    col2('conversationId', 'conversation_id'),
    col2('role', 'role'),
    col2('content', 'content'),
    col2('error', 'error'),
    col2('createdAt', 'created_at'),
  ]),
  cards: table('cards', [
    col2('id', 'id'),
    col2('runId', 'run_id'),
    col2('taskId', 'task_id'),
    col2('conversationId', 'conversation_id'),
    col2('title', 'title'),
    col2('text', 'text'),
    col2('kind', 'kind'),
    col('options', 'options_json', jsonArray),
    col('optionActions', 'option_actions_json', jsonArray),
    col2('key', 'key'),
    col2('version', 'version'),
    col2('status', 'status'),
    col2('delivery', 'delivery'),
    col2('deliveryRef', 'delivery_ref'),
    col('deliveryRefs', 'delivery_refs_json', deliveryRefs),
    col2('deliveryAttempts', 'delivery_attempts'),
    col2('nextDeliveryAt', 'next_delivery_at'),
    col('deliveryGivenUp', 'delivery_given_up', bool),
    col2('optionIndex', 'option_index'),
    col2('answeredBy', 'answered_by'),
    col2('answeredByRef', 'answered_by_ref'),
    col2('answeredAt', 'answered_at'),
    col2('createdAt', 'created_at'),
    col2('updatedAt', 'updated_at'),
  ]),
  rule_sets: table('rule_sets', [
    col2('id', 'id'),
    col2('version', 'version'),
    col2('replacedAt', 'replaced_at'),
    col('rules', 'rules_json', jsonArray),
    col('authority', 'authority_json', jsonNullable),
  ]),
  rule_fires: table(
    'rule_fires',
    [
      col2('id', 'id'),
      col2('ruleId', 'rule_id'),
      col2('version', 'version'),
      col2('scheduledFor', 'scheduled_for'),
      col2('firedAt', 'fired_at'),
      col2('taskId', 'task_id'),
    ],
    'none',
  ),
  threads: table('threads', [
    col2('id', 'id'),
    col2('source', 'source'),
    col2('externalRef', 'external_ref'),
    col2('title', 'title'),
    col2('status', 'status'),
    col('taskIds', 'task_ids_json', jsonArray),
    col('rootTaskIds', 'root_task_ids_json', jsonArray),
    col2('concurrency', 'concurrency'),
    col2('notesVersion', 'notes_version'),
    col('notes', 'notes_json', jsonArray),
    col('events', 'events_json', jsonArray),
    col2('lastActivityAt', 'last_activity_at'),
    col2('createdAt', 'created_at'),
  ]),
  plugin_settings: table('plugin_settings', [
    col2('id', 'id'),
    col2('version', 'version'),
    col2('replacedAt', 'replaced_at'),
    col('settings', 'settings_json', jsonArray),
  ]),
  task_comments: table(
    'task_comments',
    [
      col2('id', 'id'),
      col2('taskId', 'task_id'),
      col2('author', 'author'),
      col2('text', 'text'),
      col2('createdAt', 'created_at'),
    ],
    'none',
  ),
  mandates: table('mandates', [
    col2('id', 'id'),
    col2('taskId', 'task_id'),
    col('scope', 'scope_json', jsonObject),
    col2('strength', 'strength'),
    col2('basis', 'basis'),
    col2('policyVersion', 'policy_version'),
    col('ruleIds', 'rule_ids_json', jsonArray),
    col('by', 'by_json', jsonObject),
    col2('grantedAt', 'granted_at'),
    col2('revokedAt', 'revoked_at'),
    col2('revokedReason', 'revoked_reason'),
    col('legacy', 'legacy', bool),
  ]),
  assessments: table('assessments', [
    col2('id', 'id'),
    col2('eventId', 'event_id'),
    col2('policyVersion', 'policy_version'),
    col('ruleIds', 'rule_ids_json', jsonArray),
    col('verdicts', 'verdicts_json', jsonArray),
    col2('decision', 'decision'),
    col('wouldAccept', 'would_accept', bool),
    col2('via', 'via'),
  ]),
  review_reports: table('review_reports', [
    col2('id', 'id'),
    col2('taskId', 'task_id'),
    col2('stageId', 'stage_id'),
    col2('runId', 'run_id'),
    col2('threadId', 'thread_id'),
    col2('rev', 'rev'),
    col2('verdict', 'verdict'),
    col('checks', 'checks_json', jsonArray),
    col('findings', 'findings_json', jsonArray),
    col('artifact', 'artifact_json', jsonNullable),
    col2('createdAt', 'created_at'),
    col2('updatedAt', 'updated_at'),
  ]),
  events: table(
    'events',
    [
      col2('id', 'id'),
      col2('source', 'source'),
      col2('type', 'type'),
      col2('subject', 'subject'),
      col2('summary', 'summary'),
      col2('detailRef', 'detail_ref'),
      col2('link', 'link'),
      col2('hops', 'hops'),
      col2('originRunId', 'origin_run_id'),
      col2('dedupeKey', 'dedupe_key'),
      col2('receivedAt', 'received_at'),
    ],
    'received_at',
  ),
  event_skips: table(
    'event_skips',
    [
      col2('id', 'id'),
      col2('ruleId', 'rule_id'),
      col2('eventId', 'event_id'),
      col2('version', 'version'),
      col2('skippedAt', 'skipped_at'),
      col2('replayedAt', 'replayed_at'),
    ],
    'replayed_at',
  ),
}

export function valuesOf(shape: TableShape, row: object, at?: string): SQLInputValue[] {
  const source: Record<string, unknown> = { ...(row as Record<string, unknown>) }
  if (at !== undefined) source['@at'] = at
  return shape.columns.map((def) => def.codec.encode(source[def.prop], source))
}

export function insertSql(shape: TableShape): string {
  const columns = shape.columns.map((def) => def.column)
  const placeholders = columns.map(() => '?')
  const head = `INSERT INTO ${shape.table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`
  if (shape.conflict === 'none') return head
  if (shape.conflict === 'all') {
    const keep = shape.keepOnConflict ?? []
    const updates = columns
      .filter((column) => column !== 'id' && !keep.includes(column))
      .map((column) => `${column} = excluded.${column}`)
    return `${head}\nON CONFLICT(id) DO UPDATE SET ${updates.join(', ')}`
  }
  // 补跑 / 重投只回写一个时刻列，其余列保持首次写入的值
  return `${head}\nON CONFLICT(id) DO UPDATE SET ${shape.conflict} = excluded.${shape.conflict}`
}

export function selectList(shape: TableShape): string {
  return shape.columns.map((def) => def.column).join(', ')
}

export function fromRow<T>(shape: TableShape, raw: object): T {
  const source = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const def of shape.columns) {
    if (def.prop.startsWith('@')) continue
    out[def.prop] = def.codec.decode(source[def.column])
  }
  return out as T
}
