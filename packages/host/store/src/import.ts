/** 将 v2 旧表分批写成 snapshot.imported 事实根；首次迁移清表同步落投影，补迁移不落投影，由随后 ensureProjection 重建。 */
import type { DatabaseSync } from 'node:sqlite'
import type {
  Agent,
  ChatRole,
  Conversation,
  EntryMode,
  Message,
  PermissionMode,
  RunErrorCode,
  RunEventRow,
  RunEventType,
  RunRow,
  RunStatus,
  RunUsage,
  Runtime,
  RuntimeProbe,
  Task,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { SnapshotImportedPayload } from '@workbench/protocol/facts'
import { PROJECTION_TABLES } from '@workbench/kernel/core/types'
import type {
  FactDraft,
  Fact,
  Iso,
  KernelPort,
  ProjectionRow,
  ProjectionTable,
} from '@workbench/kernel/core/types'
import { withTx } from './schema'
import { currentProjectionFormat, writeProjectionMeta } from './projection'
import { appendFacts, factsCount, lastSeq } from './facts'
import { parseAgentEnv } from './agent-env'
import { createProjectionWriter } from './projection-apply'

export const IMPORT_BATCH_SIZE = 500

export const IMPORT_ACTOR = { kind: 'host', via: 'reconcile' } as const

/** 按外键依赖顺序读表；阶段自引用交给延迟外键在 COMMIT 校验。 */
export const IMPORT_ORDER = [
  'runtimes',
  'agents',
  'workflows',
  'workflow_stages',
  'tasks',
  'runs',
  'run_events',
  'conversations',
  'messages',
] as const

export type ImportTable = (typeof IMPORT_ORDER)[number]

export interface ImportLegacyOptions {
  at?: Iso
}

export interface ImportLegacyResult {
  imported: boolean
  counts: Record<ProjectionTable, number>
}

interface RuntimeRow {
  id: string
  name: string
  executor_key: string
  command: string
  profile: string
  args_template: string
  enabled: number
  last_probe_json: string | null
  created_at: string
}

interface AgentRow {
  id: string
  name: string
  description: string
  runtime_id: string
  system_prompt: string
  model: string | null
  reasoning_effort: string | null
  max_concurrent: number
  permission_mode: string
  workdir: string | null
  env_json: string
  created_at: string
}

interface WorkflowRow {
  id: string
  name: string
  description: string
  default_tier: string
  created_at: string
}

interface StageRow {
  id: string
  workflow_id: string
  name: string
  position: number
  entry_mode: string
  agent_id: string | null
  on_complete_stage_id: string | null
  on_reject_stage_id: string | null
}

interface TaskRow {
  id: string
  title: string
  description: string
  workflow_id: string
  current_stage_id: string | null
  archived_at: string | null
  created_at: string
  updated_at: string
}

/** 只读 v2 已有列，因此新旧 runs 结构上这条 SELECT 都可执行。 */
interface LegacyRunRow {
  id: string
  task_id: string
  stage_id: string | null
  agent_id: string | null
  runtime_id: string | null
  status: string
  prompt: string
  output: string
  error: string | null
  error_code: string | null
  exit_code: number | null
  session_id: string | null
  usage_json: string | null
  duration_ms: number | null
  started_at: string | null
  ended_at: string | null
  created_at: string
}

interface LegacyRunEventRow {
  run_id: string
  seq: number
  type: string
  payload_json: string
}

interface LegacyChatConversationRow {
  id: string
  title: string
  agent_id: string
  session_id: string | null
  created_at: string
  updated_at: string
}

interface LegacyChatMessageRow {
  id: string
  conversation_id: string
  role: string
  content: string
  error: string | null
  created_at: string
}

interface LegacyRows {
  runtimes: Runtime[]
  agents: Agent[]
  workflows: Workflow[]
  workflow_stages: WorkflowStage[]
  tasks: Task[]
  runs: RunRow[]
  run_events: RunEventRow[]
  conversations: Conversation[]
  messages: Message[]
}

function toRunRow(row: LegacyRunRow): RunRow {
  return {
    id: row.id,
    purpose: 'stage',
    taskId: row.task_id,
    stageId: row.stage_id,
    agentId: row.agent_id,
    runtimeId: row.runtime_id,
    conversationId: null,
    ruleId: null,
    rulesVersion: 0,
    executorKey: '',
    threadId: null,
    cwd: '',
    access: 'edit',
    skill: null,
    promptRef: null,
    eventIds: [],
    hops: 0,
    turn: 1,
    resumeSessionId: null,
    threadContextRef: null,
    queueSeq: 0,
    status: row.status as RunStatus,
    prompt: row.prompt,
    output: row.output,
    error: row.error,
    errorCode: row.error_code === null ? null : (row.error_code as RunErrorCode),
    exitCode: row.exit_code,
    sessionId: row.session_id,
    usage: row.usage_json === null ? null : (JSON.parse(row.usage_json) as RunUsage),
    durationMs: row.duration_ms,
    leaseId: null,
    attempt: 1,
    attempts: 0,
    leaseUntil: null,
    notBefore: null,
    deadlineAt: null,
    cancelRequested: false,
    deliverables: null,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    createdAt: row.created_at,
  }
}

function toRunEventRow(row: LegacyRunEventRow): RunEventRow {
  const payload = JSON.parse(row.payload_json) as Omit<RunEventRow, 'runId' | 'seq' | 'type'>
  return { runId: row.run_id, seq: row.seq, type: row.type as RunEventType, ...payload }
}

function readLegacyEntityRows(
  db: DatabaseSync,
): Omit<LegacyRows, 'runs' | 'run_events' | 'conversations' | 'messages'> {
  const runtimes = (
    db
      .prepare(
        `SELECT id, name, executor_key, command, profile, args_template, enabled,
                last_probe_json, created_at
         FROM runtimes ORDER BY created_at, rowid`,
      )
      .all() as unknown as RuntimeRow[]
  ).map((row): Runtime => ({
    id: row.id,
    name: row.name,
    executorKey: row.executor_key,
    command: row.command,
    profile: row.profile,
    argsTemplate: row.args_template,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    lastProbe:
      row.last_probe_json === null ? null : (JSON.parse(row.last_probe_json) as RuntimeProbe),
  }))

  const agents = (
    db
      .prepare(
        `SELECT id, name, description, runtime_id, system_prompt, model, reasoning_effort,
                max_concurrent, permission_mode, workdir, env_json, created_at
         FROM agents ORDER BY created_at, rowid`,
      )
      .all() as unknown as AgentRow[]
  ).map((row): Agent => ({
    id: row.id,
    name: row.name,
    description: row.description,
    runtimeId: row.runtime_id,
    systemPrompt: row.system_prompt,
    model: row.model,
    reasoningEffort: row.reasoning_effort,
    maxConcurrent: row.max_concurrent,
    permissionMode: row.permission_mode as PermissionMode,
    workdir: row.workdir,
    env: parseAgentEnv(row.env_json),
    createdAt: row.created_at,
  }))

  const workflows = (
    db
      .prepare(
        'SELECT id, name, description, default_tier, created_at FROM workflows ORDER BY created_at, rowid',
      )
      .all() as unknown as WorkflowRow[]
  ).map((row): Workflow => ({
    id: row.id,
    name: row.name,
    description: row.description,
    defaultTier: row.default_tier as Workflow['defaultTier'],
    createdAt: row.created_at,
  }))

  const workflow_stages = (
    db
      .prepare(
        `SELECT id, workflow_id, name, position, entry_mode, agent_id, exits_json, judge_json, min_tier
         FROM workflow_stages ORDER BY workflow_id, position`,
      )
      .all() as unknown as Array<
      StageRow & { exits_json: string | null; judge_json: string | null; min_tier: string }
    >
  ).map((row): WorkflowStage => ({
    id: row.id,
    workflowId: row.workflow_id,
    name: row.name,
    position: row.position,
    entryMode: row.entry_mode as EntryMode,
    builtin: null,
    agentId: row.agent_id,
    exits: JSON.parse(String(row.exits_json ?? '{}')) as WorkflowStage['exits'],
    judge: JSON.parse(String(row.judge_json ?? 'null')) as WorkflowStage['judge'],
    handoffs: [],
    instructions: '',
    acceptance: [],
    runTimeoutMs: null,
    minTier: row.min_tier as WorkflowStage['minTier'],
  }))

  const tasks = (
    db
      .prepare(
        `SELECT id, title, description, workflow_id, current_stage_id, archived_at, created_at, updated_at
         FROM tasks ORDER BY created_at, rowid`,
      )
      .all() as unknown as TaskRow[]
  ).map((row): Task => ({
    id: row.id,
    title: row.title,
    description: row.description,
    workflowId: row.workflow_id,
    projectId: null,
    currentStageId: row.current_stage_id,
    archivedAt: row.archived_at,
    origin: 'manual',
    ruleId: null,
    externalRef: null,
    labels: [],
    threadId: null,
    parentTaskId: null,
    spawnedByRunId: null,
    batchNo: null,
    spawnKey: null,
    handoffFromTaskId: null,
    handoffFromStageId: null,
    handoffFromRunId: null,
    gateFailsByStage: {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))

  return { runtimes, agents, workflows, workflow_stages, tasks }
}

/** 只读 v2 列；按 created_at、rowid 保持旧看板顺序。 */
function readLegacyRunRows(db: DatabaseSync): RunRow[] {
  const rows = db
    .prepare(
      `SELECT id, task_id, stage_id, agent_id, runtime_id, status, prompt, output, error,
              error_code, exit_code, session_id, usage_json, duration_ms, started_at,
              ended_at, created_at
       FROM runs ORDER BY created_at, rowid`,
    )
    .all() as unknown as LegacyRunRow[]
  return rows.map(toRunRow)
}

function readLegacyRunEventRows(db: DatabaseSync): RunEventRow[] {
  const rows = db
    .prepare('SELECT run_id, seq, type, payload_json FROM run_events ORDER BY run_id, seq')
    .all() as unknown as LegacyRunEventRow[]
  return rows.map(toRunEventRow)
}

function readLegacyRows(db: DatabaseSync): LegacyRows {
  return {
    ...readLegacyEntityRows(db),
    runs: readLegacyRunRows(db),
    run_events: readLegacyRunEventRows(db),
    ...readLegacyChatRows(db),
  }
}

export function legacyChatTablesExist(db: DatabaseSync): boolean {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM sqlite_master
       WHERE type = 'table' AND name IN ('chat_conversations','chat_messages')`,
    )
    .get() as unknown as { n: number }
  return row.n > 0
}

function readLegacyChatRows(db: DatabaseSync): {
  conversations: Conversation[]
  messages: Message[]
} {
  if (!legacyChatTablesExist(db)) return { conversations: [], messages: [] }

  const conversations = (
    db
      .prepare(
        `SELECT id, title, agent_id, session_id, created_at, updated_at
         FROM chat_conversations ORDER BY created_at, rowid`,
      )
      .all() as unknown as LegacyChatConversationRow[]
  ).map((row): Conversation => ({
    id: row.id,
    title: row.title,
    agentId: row.agent_id,
    projectId: null,
    threadId: null,
    sessionId: row.session_id,
    archivedAt: null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))

  const messages = (
    db
      .prepare(
        `SELECT id, conversation_id, role, content, error, created_at
         FROM chat_messages ORDER BY created_at, rowid`,
      )
      .all() as unknown as LegacyChatMessageRow[]
  ).map((row): Message => ({
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role as ChatRole,
    content: row.content,
    error: row.error,
    createdAt: row.created_at,
  }))

  return { conversations, messages }
}

/** 数据已成事实根后才能删；先删子表 messages 再删 conversations。 */
function dropLegacyChatTables(db: DatabaseSync): void {
  db.exec('DROP TABLE IF EXISTS chat_messages')
  db.exec('DROP TABLE IF EXISTS chat_conversations')
}

const emptyCounts = (): Record<ProjectionTable, number> =>
  Object.fromEntries(PROJECTION_TABLES.map((table) => [table, 0])) as Record<
    ProjectionTable,
    number
  >

function buildDraft(table: ImportTable, rows: readonly ProjectionRow[], at: Iso): FactDraft {
  const payload: SnapshotImportedPayload = (() => {
    switch (table) {
      case 'runtimes':
        return { table, rows: rows as Runtime[], importedFrom: 'v2' }
      case 'agents':
        return { table, rows: rows as Agent[], importedFrom: 'v2' }
      case 'workflows':
        return { table, rows: rows as Workflow[], importedFrom: 'v2' }
      case 'workflow_stages':
        return { table, rows: rows as WorkflowStage[], importedFrom: 'v2' }
      case 'tasks':
        return { table, rows: rows as Task[], importedFrom: 'v2' }
      case 'runs':
        return { table, rows: rows as RunRow[], importedFrom: 'v2' }
      case 'run_events':
        return { table, rows: rows as RunEventRow[], importedFrom: 'v2' }
      case 'conversations':
        return { table, rows: rows as Conversation[], importedFrom: 'v2' }
      case 'messages':
        return { table, rows: rows as Message[], importedFrom: 'v2' }
    }
  })()
  return { type: 'snapshot.imported', actor: IMPORT_ACTOR, at, payload }
}

function verifyCounts(db: DatabaseSync, counts: Record<ProjectionTable, number>): void {
  for (const table of IMPORT_ORDER) {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as unknown as { n: number }
    if (row.n !== counts[table]) {
      throw new Error(
        `存量导入校验失败（${table}）：导入 ${counts[table]} 行，投影实际 ${row.n} 行`,
      )
    }
  }
}

function hasChatHistory(db: DatabaseSync): boolean {
  const chatFact = db
    .prepare(
      "SELECT 1 AS hit FROM facts WHERE type IN ('conversation.created','conversation.updated','conversation.removed','message.appended') LIMIT 1",
    )
    .get()
  if (chatFact !== undefined) return true
  const roots = db
    .prepare("SELECT payload FROM facts WHERE type = 'snapshot.imported'")
    .all() as unknown as Array<{ payload: string }>
  return roots.some((root) => {
    const table = (JSON.parse(root.payload) as { table?: string }).table
    return table === 'conversations' || table === 'messages'
  })
}

function hasRunHistory(db: DatabaseSync): boolean {
  const runFact = db.prepare("SELECT 1 AS hit FROM facts WHERE type LIKE 'run.%' LIMIT 1").get()
  if (runFact !== undefined) return true
  const roots = db
    .prepare("SELECT payload FROM facts WHERE type = 'snapshot.imported'")
    .all() as unknown as Array<{ payload: string }>
  return roots.some((root) => {
    const table = (JSON.parse(root.payload) as { table?: string }).table
    return table === 'runs' || table === 'run_events'
  })
}

function appendImportFacts(
  db: DatabaseSync,
  table: ImportTable,
  rows: readonly ProjectionRow[],
  at: Iso,
  onFact?: (fact: Fact, batch: readonly ProjectionRow[]) => void,
): number {
  for (let start = 0; start < rows.length; start += IMPORT_BATCH_SIZE) {
    const batch = rows.slice(start, start + IMPORT_BATCH_SIZE)
    const [fact] = appendFacts(db, [buildDraft(table, batch, at)])
    onFact?.(fact, batch)
  }
  return rows.length
}

function importEmptyLedger(
  db: DatabaseSync,
  kernel: KernelPort,
  options: ImportLegacyOptions,
): ImportLegacyResult {
  const legacy = readLegacyRows(db)
  const total = IMPORT_ORDER.reduce((sum, table) => sum + legacy[table].length, 0)
  if (total === 0) {
    // 旧聊天表可能为空表：没有数据要保存也要删表完成清理。
    dropLegacyChatTables(db)
    return { imported: false, counts: emptyCounts() }
  }

  const at = options.at ?? new Date().toISOString()
  const counts = emptyCounts()
  const writer = createProjectionWriter(db)
  const touchStageCreatedAt = db.prepare('UPDATE workflow_stages SET created_at = ? WHERE id = ?')

  withTx(db, () => {
    // 阶段自引用、跨批引用都要等 COMMIT 再校验（事务结束自动复位）。
    db.exec('PRAGMA defer_foreign_keys = ON')
    // 清空后只按导入根回填：run_events 纯追加会撞旧键，且清后结果与重建同一 fold。
    writer.clear()

    for (const table of IMPORT_ORDER) {
      const rows = legacy[table]
      counts[table] = appendImportFacts(db, table, rows, at, (fact, batch) => {
        writer.applyAll(kernel.project(fact).map((change) => ({ change, at: fact.at })))
        if (table === 'workflow_stages') {
          // 阶段行的 created_at 不在行类型里：旧表已有值，导入后对齐成导入 at（与重建等价）。
          for (const row of batch as WorkflowStage[]) touchStageCreatedAt.run(fact.at, row.id)
        }
      })
    }

    verifyCounts(db, counts)
    // v2 没有卡片事实；清表后 cards 必须为空，遗留行属于导入前投影残留。
    const cards = db.prepare('SELECT COUNT(*) AS n FROM cards').get() as unknown as { n: number }
    if (cards.n !== 0) {
      throw new Error(`存量导入校验失败（cards）：v2 无卡片数据，导入后应为空，实际 ${cards.n} 行`)
    }
    writeProjectionMeta(db, currentProjectionFormat(), lastSeq(db))
  })
  dropLegacyChatTables(db)

  return { imported: true, counts }
}

/** 仅追加缺失的运行/聊天事实根，不落投影；随后的 ensureProjection 重建与首次导入等价。 */
function backfillRuntimeData(db: DatabaseSync, options: ImportLegacyOptions): ImportLegacyResult {
  const counts = emptyCounts()

  const runs = hasRunHistory(db) ? [] : readLegacyRunRows(db)
  const chat = hasChatHistory(db) ? { conversations: [], messages: [] } : readLegacyChatRows(db)
  if (runs.length === 0 && chat.conversations.length === 0 && chat.messages.length === 0) {
    // 没有需要补迁的行：旧聊天表（若存在）已是空表，直接删掉完成清理
    dropLegacyChatTables(db)
    return { imported: false, counts }
  }

  const at = options.at ?? new Date().toISOString()
  withTx(db, () => {
    db.exec('PRAGMA defer_foreign_keys = ON')
    if (runs.length > 0) {
      counts.runs = appendImportFacts(db, 'runs', runs, at)
      counts.run_events = appendImportFacts(db, 'run_events', readLegacyRunEventRows(db), at)
    }
    if (chat.conversations.length > 0) {
      counts.conversations = appendImportFacts(db, 'conversations', chat.conversations, at)
    }
    if (chat.messages.length > 0) {
      counts.messages = appendImportFacts(db, 'messages', chat.messages, at)
    }
  })
  dropLegacyChatTables(db)

  return { imported: true, counts }
}

/** facts 非空时只追加事实根，调用方随后必须 ensureProjection；无行可导入时不产事实。 */
export function importLegacyIfNeeded(
  db: DatabaseSync,
  kernel: KernelPort,
  options: ImportLegacyOptions = {},
): ImportLegacyResult {
  if (factsCount(db) === 0) return importEmptyLedger(db, kernel, options)
  return backfillRuntimeData(db, options)
}
