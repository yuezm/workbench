/** 按 viewSpec 装载只读切片供内核决策；不查询 run_events，读路径列清单由描述符生成。 */
import type { DatabaseSync } from 'node:sqlite'
import { nextRuleFires, previewEvent, ruleFireSkipReason } from '@workbench/kernel/scopes/rules'
import type {
  AuthorityView,
  UsageAgentRow,
  UsageDailyRow,
  UsageTotals,
} from '@workbench/protocol/views'
import { compatAuthority } from '@workbench/protocol/authority'
import type { Mandate } from '@workbench/protocol/authority'
import type { EventRow, RuleSkip } from '@workbench/kernel/core/types'
import type {
  Agent,
  Card,
  CardChannelRef,
  Conversation,
  Message,
  Project,
  Run,
  RunEvent,
  RunRow,
  Runtime,
  RuntimeStatus,
  Task,
  Workflow,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { WORKFLOW_TIERS } from '@workbench/protocol/entities'
import {
  RULE_RUN_OUTPUT_MAX,
  isAgentTarget,
  isScriptTarget,
  type RuleRunSummary,
  type RuleRuns,
  type RuleSetRow,
  type RuleSetView,
} from '@workbench/protocol/rules'
import type { PluginSettingsRow, PluginSettingsView } from '@workbench/protocol/plugins'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { ReviewReport } from '@workbench/protocol/review'
import type {
  ActiveRun,
  ExecutingProjects,
  RuntimeWorkload,
  StaleChatRun,
  ThreadDetail,
  ViewId,
  WaitingRun,
  WorkflowStageMetrics,
} from '@workbench/protocol/views'
import { VIEW_IDS } from '@workbench/protocol/views'
import type { Id, Iso, ProjectionTable, View } from '@workbench/kernel/core/types'
import { lastSeq } from './facts'

import { StoreError } from './errors'
import { TABLE_SHAPES, fromRow, runEventPayloadCodec, selectList } from './columns'

const columnsOf = (table: ProjectionTable): string => selectList(TABLE_SHAPES[table])

const rowOf = <T>(table: ProjectionTable, row: object): T => fromRow<T>(TABLE_SHAPES[table], row)

interface ActiveRunRow {
  id: string
  task_id: string | null
  stage_id: string | null
  status: string
}

interface ActiveChatRunRow extends ActiveRunRow {
  rule_id: string | null
}

const mapWorkflow = (row: object): Workflow => rowOf<Workflow>('workflows', row)

const mapStage = (row: object): WorkflowStage => rowOf<WorkflowStage>('workflow_stages', row)

const mapAgent = (row: object): Agent => rowOf<Agent>('agents', row)

const mapRuntime = (row: object): Runtime => rowOf<Runtime>('runtimes', row)

const mapTask = (row: object): Task => rowOf<Task>('tasks', row)

const mapProject = (row: object): Project => rowOf<Project>('projects', row)

const mapThread = (row: object): ThreadRow => rowOf<ThreadRow>('threads', row)

const mapTaskComment = (row: object): TaskComment => rowOf<TaskComment>('task_comments', row)

const mapRun = (row: object): RunRow => rowOf<RunRow>('runs', row)

const mapConversation = (row: object): Conversation => rowOf<Conversation>('conversations', row)

const mapMessage = (row: object): Message => rowOf<Message>('messages', row)

const mapCard = (row: object): Card => rowOf<Card>('cards', row)

/** `delivery_refs_json` → `Record<通道键, CardChannelRef>`：解析失败按空对象（投影不因坏值崩）。 */
export function readDeliveryRefs(raw: string | null | undefined): Record<string, CardChannelRef> {
  if (raw === undefined || raw === null || raw.trim() === '') return {}
  const parsed: unknown = JSON.parse(raw)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  return parsed as Record<string, CardChannelRef>
}

const readWorkflows = (db: DatabaseSync): Workflow[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('workflows')} FROM workflows ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapWorkflow)

const readStages = (db: DatabaseSync): WorkflowStage[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('workflow_stages')} FROM workflow_stages ORDER BY workflow_id, position`,
      )
      .all() as unknown as object[]
  ).map(mapStage)

const readAgents = (db: DatabaseSync): Agent[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('agents')} FROM agents ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapAgent)

const readRuntimes = (db: DatabaseSync): Runtime[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('runtimes')} FROM runtimes ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapRuntime)

const readProjects = (db: DatabaseSync): Project[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('projects')} FROM projects ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapProject)

const readTasks = (db: DatabaseSync): Task[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('tasks')} FROM tasks ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapTask)

const readThreads = (db: DatabaseSync): ThreadRow[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('threads')} FROM threads ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapThread)

const readTaskComments = (db: DatabaseSync): TaskComment[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('task_comments')} FROM task_comments ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapTaskComment)

const readTaskCommentsByTask = (db: DatabaseSync, taskId: string): TaskComment[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('task_comments')} FROM task_comments
         WHERE task_id = ?
         ORDER BY created_at, rowid`,
      )
      .all(taskId) as unknown as object[]
  ).map(mapTaskComment)

const readRuns = (db: DatabaseSync): RunRow[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('runs')} FROM runs ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapRun)

const toRun = (row: object, taskId: string): Run => {
  const run = mapRun(row)
  return {
    id: run.id,
    taskId,
    stageId: run.stageId,
    agentId: run.agentId,
    runtimeId: run.runtimeId,
    status: run.status,
    prompt: run.prompt,
    output: run.output,
    error: run.error,
    errorCode: run.errorCode,
    exitCode: run.exitCode,
    sessionId: run.sessionId,
    usage: run.usage,
    durationMs: run.durationMs,
    access: run.access,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    createdAt: run.createdAt,
    cwd: run.cwd,
    deliverables: run.deliverables,
  }
}

/** 只列 stage run；旧数据即使聊天 run 挂了 task_id 也不混进阶段看板。 */
const readRunsByTask = (db: DatabaseSync, taskId: string): Run[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('runs')} FROM runs
         WHERE task_id = ? AND purpose = 'stage'
         ORDER BY created_at, rowid`,
      )
      .all(taskId) as unknown as object[]
  ).map((row) => toRun(row, taskId))

const readRunById = (db: DatabaseSync, runId: string): RunRow | null => {
  const row = db.prepare(`SELECT ${columnsOf('runs')} FROM runs WHERE id = ?`).get(runId)
  return row === undefined ? null : rowOf<RunRow>('runs', row)
}

const readRunEvents = (db: DatabaseSync, runId: string): RunEvent[] => {
  const rows = db
    .prepare(`SELECT ${columnsOf('run_events')} FROM run_events WHERE run_id = ? ORDER BY seq`)
    .all(runId) as unknown as Array<Record<string, unknown>>
  return rows.map((row) => {
    const payload = runEventPayloadCodec.decode(row['payload_json']) as Omit<
      RunEvent,
      'seq' | 'type'
    >
    return { seq: Number(row['seq']), type: row['type'] as RunEvent['type'], ...payload }
  })
}

const readLastEventSeq = (db: DatabaseSync, runId: string): number => {
  const row = db
    .prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM run_events WHERE run_id = ?')
    .get(runId) as unknown as { seq: number }
  return row.seq
}

const readRuntimeWorkloads = (db: DatabaseSync): RuntimeWorkload[] => {
  const rows = db
    .prepare(
      `SELECT runtime_id, status, COUNT(*) AS n FROM runs
       WHERE runtime_id IS NOT NULL AND status IN ('queued','running')
       GROUP BY runtime_id, status`,
    )
    .all() as unknown as Array<{ runtime_id: string; status: string; n: number }>
  const byId = new Map<string, RuntimeWorkload>()
  for (const row of rows) {
    const entry = byId.get(row.runtime_id) ?? { runtimeId: row.runtime_id, running: 0, queued: 0 }
    if (row.status === 'running') entry.running = row.n
    else entry.queued = row.n
    byId.set(row.runtime_id, entry)
  }
  return [...byId.values()]
}

const readStaleChatRuns = (db: DatabaseSync): StaleChatRun[] =>
  (
    db
      .prepare(
        `SELECT id, lease_id, turn FROM runs
         WHERE purpose = 'chat' AND status = 'running'
         ORDER BY created_at, rowid`,
      )
      .all() as unknown as Array<{ id: string; lease_id: string | null; turn: number }>
  ).map((row) => ({ id: row.id, leaseId: row.lease_id, turn: row.turn }))

const readWaitingRuns = (db: DatabaseSync): WaitingRun[] =>
  (
    db
      .prepare(
        `SELECT r.id AS run_id, r.lease_id, r.turn,
                EXISTS(
                  SELECT 1 FROM cards c
                  WHERE c.run_id = r.id AND c.status = 'open'
                ) AS has_open_card
         FROM runs r
         WHERE r.status = 'waiting'
         ORDER BY r.created_at, r.rowid`,
      )
      .all() as unknown as Array<{
      run_id: string
      lease_id: string | null
      turn: number
      has_open_card: number
    }>
  ).map((row) => ({
    runId: row.run_id,
    leaseId: row.lease_id,
    turn: row.turn,
    hasOpenCard: row.has_open_card === 1,
  }))

const CONVERSATION_ORDER = 'ORDER BY updated_at DESC, created_at DESC, rowid'

const readConversations = (db: DatabaseSync): Conversation[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('conversations')} FROM conversations ${CONVERSATION_ORDER}`)
      .all() as unknown as object[]
  ).map(mapConversation)

const readConversationsByProject = (db: DatabaseSync, projectId: string): Conversation[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('conversations')} FROM conversations
         WHERE project_id = ? ${CONVERSATION_ORDER}`,
      )
      .all(projectId) as unknown as object[]
  ).map(mapConversation)

const readConversationsUnassigned = (db: DatabaseSync): Conversation[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('conversations')} FROM conversations
         WHERE project_id IS NULL ${CONVERSATION_ORDER}`,
      )
      .all() as unknown as object[]
  ).map(mapConversation)

const readOpenThreads = (db: DatabaseSync): ThreadRow[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('threads')} FROM threads
         WHERE status = 'open'
         ORDER BY last_activity_at DESC, created_at DESC, rowid`,
      )
      .all() as unknown as object[]
  ).map(mapThread)

const readConversationsByThread = (db: DatabaseSync, threadId: string): Conversation[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('conversations')} FROM conversations
         WHERE thread_id = ? ${CONVERSATION_ORDER}`,
      )
      .all(threadId) as unknown as object[]
  ).map(mapConversation)

const readMessages = (db: DatabaseSync): Message[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('messages')} FROM messages ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapMessage)

const readCards = (db: DatabaseSync): Card[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('cards')} FROM cards ORDER BY created_at, rowid`)
      .all() as unknown as object[]
  ).map(mapCard)

const readOpenCards = (db: DatabaseSync): Card[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('cards')} FROM cards
         WHERE status = 'open'
         ORDER BY created_at, rowid`,
      )
      .all() as unknown as object[]
  ).map(mapCard)

const readCardsByRun = (db: DatabaseSync, runId: string): Card[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('cards')} FROM cards
         WHERE run_id = ?
         ORDER BY created_at, rowid`,
      )
      .all(runId) as unknown as object[]
  ).map(mapCard)

const readCardsByTask = (db: DatabaseSync, taskId: string): Card[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('cards')} FROM cards
         WHERE task_id = ?
         ORDER BY created_at, rowid`,
      )
      .all(taskId) as unknown as object[]
  ).map(mapCard)

const readMessagesByConversation = (db: DatabaseSync, conversationId: string): Message[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('messages')} FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid`,
      )
      .all(conversationId) as unknown as object[]
  ).map(mapMessage)

const toMap = <T extends { id: string }>(rows: readonly T[]): Map<string, T> =>
  new Map(rows.map((row) => [row.id, row]))

/** waiting 已释并发位但仍算执行中；聊天 run 不挂任务，只取 stage run。 */
const readActiveTaskIds = (db: DatabaseSync): Set<string> => {
  const rows = db
    .prepare(
      `SELECT DISTINCT task_id FROM runs
       WHERE purpose = 'stage' AND task_id IS NOT NULL
         AND status IN ('queued','running','waiting')`,
    )
    .all() as unknown as Array<{ task_id: string }>
  return new Set(rows.map((row) => row.task_id))
}

/** 有活跃 stage run 或当前阶段为内置已阻塞都算执行中；默认目录单列 unassigned。 */
const readExecutingProjects = (db: DatabaseSync): ExecutingProjects => {
  const rows = db
    .prepare(
      `SELECT DISTINCT t.project_id AS projectId
       FROM tasks t
       LEFT JOIN workflow_stages s ON s.id = t.current_stage_id
       WHERE t.archived_at IS NULL
         AND (
           s.builtin = 'blocked'
           OR EXISTS (
             SELECT 1 FROM runs r
             WHERE r.task_id = t.id AND r.purpose = 'stage'
               AND r.status IN ('queued','running','waiting')
           )
         )`,
    )
    .all() as unknown as Array<{ projectId: string | null }>
  const projectIds = new Set<string>()
  let unassigned = false
  for (const row of rows) {
    if (row.projectId === null) unassigned = true
    else projectIds.add(row.projectId)
  }
  return { projectIds: [...projectIds].sort(), unassigned }
}

const readRuleSet = (db: DatabaseSync): RuleSetRow | null => {
  const row = db
    .prepare(`SELECT ${columnsOf('rule_sets')} FROM rule_sets WHERE id = 'current'`)
    .get() as unknown as object | undefined
  if (row === undefined) return null
  return rowOf<RuleSetRow>('rule_sets', row)
}

/** 规则集无 authority 块按 compat 缺省返回；已有配置原样回显，读侧不再归一。 */
const readAuthorityView = (db: DatabaseSync): AuthorityView => {
  const ruleSet = readRuleSet(db)
  const policyVersion = ruleSet?.version ?? 0
  const authority = ruleSet?.authority ?? null
  if (authority === null) {
    const compat = compatAuthority()
    return {
      mode: 'compat',
      sources: compat.sources,
      assessorAgentId: compat.assessorAgentId,
      assessBatch: compat.assessBatch,
      assessWindowMs: compat.assessWindowMs,
      policyVersion,
    }
  }
  return { ...authority, policyVersion }
}
/** 取 scheduled_for 而非 fired_at 作 cron 基线，停机错过只补最近一次。 */
/** 撤销后仍返回原行：历史要能回答当时凭什么，只随任务删除。 */
const readMandateByTask = (db: DatabaseSync, taskId: string): Mandate | null => {
  const row = db
    .prepare(
      `SELECT ${columnsOf('mandates')} FROM mandates WHERE task_id = ? ORDER BY granted_at DESC, id DESC LIMIT 1`,
    )
    .get(taskId) as unknown as object | undefined
  return row === undefined ? null : rowOf<Mandate>('mandates', row)
}

const readRuleFiredAt = (db: DatabaseSync): Map<Id, Iso> => {
  const rows = db
    .prepare('SELECT rule_id, MAX(scheduled_for) AS scheduled_for FROM rule_fires GROUP BY rule_id')
    .all() as unknown as Array<{ rule_id: string; scheduled_for: string }>
  return new Map(rows.map((row) => [row.rule_id, row.scheduled_for]))
}

const readRuleSetView = (db: DatabaseSync): RuleSetView => {
  const ruleSet = readRuleSet(db)
  return ruleSet === null
    ? { version: 0, rules: [] }
    : { version: ruleSet.version, rules: ruleSet.rules }
}

/** 按码点截断，不把代理对拆成孤立代理；不展开整段字符串为字符数组。 */
const truncateRuleOutput = (value: string): string => {
  let codePoints = 0
  let end = 0
  for (const char of value) {
    if (codePoints === RULE_RUN_OUTPUT_MAX) return `${value.slice(0, end)}…`
    codePoints += 1
    end += char.length
  }
  return value
}

/** 当前规则集中有运行记录的规则：最近 run 摘要 + 仍存在的关联对话（按对话创建时间升序去重）。 */
const readRuleRuns = (db: DatabaseSync): RuleRuns[] => {
  const rules = readRuleSetView(db).rules
  if (rules.length === 0) return []
  const current = new Set(rules.map((rule) => rule.id))
  const rows = db
    .prepare(
      `SELECT id, rule_id, status, task_id, conversation_id, output, error,
              created_at, started_at, ended_at
       FROM (
         SELECT id, rule_id, status, task_id, conversation_id, output, error,
                created_at, started_at, ended_at,
                ROW_NUMBER() OVER (
                  PARTITION BY rule_id ORDER BY created_at DESC, rowid DESC
                ) AS rn
         FROM runs
         WHERE rule_id IS NOT NULL
       )
       WHERE rn = 1`,
    )
    .all() as unknown as Array<Record<string, unknown>>
  const lastByRule = new Map<string, RuleRunSummary>()
  for (const row of rows) {
    const ruleId = String(row['rule_id'])
    if (!current.has(ruleId)) continue
    const error = row['error']
    lastByRule.set(ruleId, {
      id: String(row['id']),
      status: String(row['status']) as RuleRunSummary['status'],
      taskId: row['task_id'] as string | null,
      conversationId: row['conversation_id'] as string | null,
      output: truncateRuleOutput(String(row['output'])),
      error: typeof error === 'string' ? truncateRuleOutput(error) : null,
      createdAt: String(row['created_at']),
      startedAt: row['started_at'] as string | null,
      endedAt: row['ended_at'] as string | null,
    })
  }
  const conversationsByRule = new Map<string, string[]>()
  const convRows = db
    .prepare(
      `SELECT r.rule_id AS rule_id, r.conversation_id AS conversation_id
       FROM runs r JOIN conversations c ON c.id = r.conversation_id
       WHERE r.rule_id IS NOT NULL AND r.conversation_id IS NOT NULL
       GROUP BY r.rule_id, r.conversation_id
       ORDER BY r.rule_id, MIN(c.created_at), r.conversation_id`,
    )
    .all() as unknown as Array<{ rule_id: string; conversation_id: string }>
  for (const row of convRows) {
    if (!current.has(row.rule_id)) continue
    const ids = conversationsByRule.get(row.rule_id) ?? []
    ids.push(row.conversation_id)
    conversationsByRule.set(row.rule_id, ids)
  }
  const fireByRule = new Map<string, { firedAt: string; taskId: string | null }>()
  const fireRows = db
    .prepare(
      `SELECT rule_id, fired_at, task_id FROM (
         SELECT rule_id, fired_at, task_id,
                ROW_NUMBER() OVER (
                  PARTITION BY rule_id
                  ORDER BY fired_at DESC, scheduled_for DESC, rowid DESC
                ) AS rn
         FROM rule_fires
       )
       WHERE rn = 1`,
    )
    .all() as unknown as Array<{ rule_id: string; fired_at: string; task_id: string | null }>
  for (const row of fireRows) {
    fireByRule.set(row.rule_id, { firedAt: row.fired_at, taskId: row.task_id })
  }
  const skipView = loadView(db, ['rule_sets', 'workflows', 'workflow_stages', 'agents', 'runtimes'])
  const runAtFire = db.prepare(
    'SELECT 1 AS hit FROM runs WHERE rule_id = ? AND created_at = ? LIMIT 1',
  )
  const result: RuleRuns[] = []
  for (const rule of [...rules].sort((a, b) => a.id.localeCompare(b.id))) {
    const lastRun = lastByRule.get(rule.id)
    if (lastRun === undefined) continue
    const conversationIds = conversationsByRule.get(rule.id) ?? []
    const fire = fireByRule.get(rule.id)
    if (fire === undefined) {
      result.push({ ruleId: rule.id, lastRun, conversationIds })
      continue
    }
    const ran =
      isAgentTarget(rule.to) || isScriptTarget(rule.to)
        ? runAtFire.get(rule.id, fire.firedAt) !== undefined
        : fire.taskId !== null
    const reason = ruleFireSkipReason(skipView, rule, {
      firedAt: fire.firedAt,
      taskId: fire.taskId,
      ran,
    })
    result.push({
      ruleId: rule.id,
      lastRun,
      conversationIds,
      ...(reason === null ? {} : { lastFireSkippedReason: reason }),
    })
  }
  return result
}

const readPluginSettings = (db: DatabaseSync): PluginSettingsRow | null => {
  const row = db
    .prepare(`SELECT ${columnsOf('plugin_settings')} FROM plugin_settings WHERE id = 'current'`)
    .get() as unknown as object | undefined
  if (row === undefined) return null
  return rowOf<PluginSettingsRow>('plugin_settings', row)
}

const readPluginSettingsView = (db: DatabaseSync): PluginSettingsView => {
  const settings = readPluginSettings(db)
  return settings === null
    ? { version: 0, replacedAt: null, settings: [] }
    : { version: settings.version, replacedAt: settings.replacedAt, settings: settings.settings }
}

const readReviewReports = (db: DatabaseSync): ReviewReport[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('review_reports')} FROM review_reports`)
      .all() as unknown as object[]
  ).map((row) => rowOf<ReviewReport>('review_reports', row))

/** tasks 表很大而多数决策只查单行；惰性 Map 在一次同步 dispatch 内保持与全量装载等价的快照。 */
class LazyTaskMap extends Map<Id, Task> {
  readonly #db: DatabaseSync
  #loaded = false
  #byId: ReturnType<DatabaseSync['prepare']> | null = null

  constructor(db: DatabaseSync) {
    super()
    this.#db = db
  }

  #loadAll(): void {
    if (this.#loaded) return
    for (const task of readTasks(this.#db)) super.set(task.id, task)
    this.#loaded = true
  }

  #readOne(id: Id): Task | undefined {
    this.#byId ??= this.#db.prepare(`SELECT ${columnsOf('tasks')} FROM tasks WHERE id = ?`)
    const row = this.#byId.get(id) as unknown as object | undefined
    if (row === undefined) return undefined
    const task = mapTask(row)
    super.set(task.id, task)
    return task
  }

  override get(id: Id): Task | undefined {
    const cached = super.get(id)
    if (cached !== undefined || this.#loaded) return cached
    return this.#readOne(id)
  }

  override has(id: Id): boolean {
    if (super.has(id)) return true
    if (this.#loaded) return false
    return this.#readOne(id) !== undefined
  }

  override get size(): number {
    this.#loadAll()
    return super.size
  }

  override values() {
    this.#loadAll()
    return super.values()
  }

  override keys() {
    this.#loadAll()
    return super.keys()
  }

  override entries() {
    this.#loadAll()
    return super.entries()
  }

  override forEach(
    callbackfn: (value: Task, key: Id, map: Map<Id, Task>) => void,
    thisArg?: unknown,
  ): void {
    this.#loadAll()
    super.forEach(callbackfn, thisArg)
  }

  override [Symbol.iterator]() {
    this.#loadAll()
    return super[Symbol.iterator]()
  }
}

export function loadView(
  db: DatabaseSync,
  tables: readonly ProjectionTable[],
  artifactsRoot: string | null = null,
): View {
  const slice = new Set<ProjectionTable>(tables)
  const ruleSet = slice.has('rule_sets') ? readRuleSet(db) : null
  const pluginSettings = slice.has('plugin_settings') ? readPluginSettings(db) : null
  return {
    seq: lastSeq(db),
    workflows: slice.has('workflows') ? toMap(readWorkflows(db)) : new Map(),
    stages: slice.has('workflow_stages') ? toMap(readStages(db)) : new Map(),
    agents: slice.has('agents') ? toMap(readAgents(db)) : new Map(),
    runtimes: slice.has('runtimes') ? toMap(readRuntimes(db)) : new Map(),
    projects: slice.has('projects') ? toMap(readProjects(db)) : new Map(),
    tasks: slice.has('tasks') ? new LazyTaskMap(db) : new Map(),
    runs: slice.has('runs') ? toMap(readRuns(db)) : new Map(),
    conversations: slice.has('conversations') ? toMap(readConversations(db)) : new Map(),
    messages: slice.has('messages') ? toMap(readMessages(db)) : new Map(),
    cards: slice.has('cards') ? toMap(readCards(db)) : new Map(),
    threads: slice.has('threads') ? toMap(readThreads(db)) : new Map(),
    events: slice.has('events') ? toMap(readEvents(db)) : new Map(),
    ruleSkips: slice.has('event_skips') ? readRuleSkips(db) : [],
    // 内核只用落盘根拼任务索引路径，不读取文件。
    artifactsRoot,
    taskComments: slice.has('task_comments') ? toMap(readTaskComments(db)) : new Map(),
    reviewReports: slice.has('review_reports') ? toMap(readReviewReports(db)) : new Map(),
    activeTaskIds: readActiveTaskIds(db),
    rules: ruleSet?.rules ?? [],
    rulesVersion: ruleSet?.version ?? 0,
    ruleSetReplacedAt: ruleSet?.replacedAt ?? null,
    authority: ruleSet?.authority ?? null,
    ruleFiredAt: slice.has('rule_fires') ? readRuleFiredAt(db) : new Map(),
    mandates: slice.has('mandates') ? readMandates(db) : new Map(),
    pluginSettings: pluginSettings?.settings ?? [],
    pluginSettingsVersion: pluginSettings?.version ?? 0,
  }
}

const readMandates = (db: DatabaseSync): Map<Id, Mandate> => {
  const rows = db
    .prepare(`SELECT ${columnsOf('mandates')} FROM mandates ORDER BY granted_at, id`)
    .all() as unknown as Array<Record<string, unknown>>
  return new Map(
    rows.map((row) => {
      const mandate = rowOf<Mandate>('mandates', row)
      return [mandate.taskId, mandate] as const
    }),
  )
}

const readEvents = (db: DatabaseSync): EventRow[] =>
  (
    db
      .prepare(`SELECT ${columnsOf('events')} FROM events ORDER BY received_at, rowid`)
      .all() as unknown as Array<Record<string, unknown>>
  ).map((row) => ({
    id: String(row['id']),
    source: String(row['source']),
    type: String(row['type']),
    subject: String(row['subject']),
    summary: String(row['summary']),
    detailRef: (row['detail_ref'] as string | null) ?? null,
    link: (row['link'] as string | null) ?? null,
    hops: Number(row['hops']),
    originRunId: (row['origin_run_id'] as string | null) ?? null,
    dedupeKey: (row['dedupe_key'] as string | null) ?? null,
    receivedAt: String(row['received_at']),
  }))

/** 未补跑的跳过行按跳过时刻升序，补跑照此顺序重放。 */
const readRuleSkips = (db: DatabaseSync): RuleSkip[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('event_skips')} FROM event_skips WHERE replayed_at IS NULL ORDER BY skipped_at, rowid`,
      )
      .all() as unknown as Array<Record<string, unknown>>
  ).map((row) => ({
    ruleId: String(row['rule_id']),
    eventId: String(row['event_id']),
    version: Number(row['version']),
    skippedAt: String(row['skipped_at']),
  }))
const readWorkflowsWithStages = (db: DatabaseSync): WorkflowWithStages[] => {
  const stagesByWorkflow = new Map<string, WorkflowStage[]>()
  for (const stage of readStages(db)) {
    const bucket = stagesByWorkflow.get(stage.workflowId)
    if (bucket) bucket.push(stage)
    else stagesByWorkflow.set(stage.workflowId, [stage])
  }
  return readWorkflows(db).map((workflow) => ({
    ...workflow,
    stages: stagesByWorkflow.get(workflow.id) ?? [],
  }))
}

const readTasksByWorkflow = (db: DatabaseSync, workflowId: string): Task[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('tasks')} FROM tasks WHERE workflow_id = ? ORDER BY created_at, rowid`,
      )
      .all(workflowId) as unknown as object[]
  ).map(mapTask)

const readTasksByProject = (db: DatabaseSync, projectId: string): Task[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('tasks')} FROM tasks WHERE project_id = ? ORDER BY created_at, rowid`,
      )
      .all(projectId) as unknown as object[]
  ).map(mapTask)

const readTasksUnassigned = (db: DatabaseSync): Task[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('tasks')} FROM tasks WHERE project_id IS NULL ORDER BY created_at, rowid`,
      )
      .all() as unknown as object[]
  ).map(mapTask)

const readTasksByParent = (db: DatabaseSync, parentTaskId: string): Task[] =>
  (
    db
      .prepare(
        `SELECT ${columnsOf('tasks')} FROM tasks WHERE parent_task_id = ? ORDER BY created_at, rowid`,
      )
      .all(parentTaskId) as unknown as object[]
  ).map(mapTask)

const readTask = (db: DatabaseSync, taskId: string): Task | null => {
  const row = db
    .prepare(`SELECT ${columnsOf('tasks')} FROM tasks WHERE id = ?`)
    .get(taskId) as unknown as object | undefined
  return row ? mapTask(row) : null
}

const readThread = (db: DatabaseSync, threadId: string): ThreadRow | null => {
  const row = db
    .prepare(`SELECT ${columnsOf('threads')} FROM threads WHERE id = ?`)
    .get(threadId) as unknown as object | undefined
  return row ? mapThread(row) : null
}

const readThreadTasks = (db: DatabaseSync, taskIds: readonly string[]): Task[] => {
  if (taskIds.length === 0) return []
  const placeholders = taskIds.map(() => '?').join(', ')
  return (
    db
      .prepare(
        `SELECT ${columnsOf('tasks')} FROM tasks
         WHERE id IN (${placeholders})
         ORDER BY created_at, rowid`,
      )
      .all(...taskIds) as unknown as object[]
  ).map(mapTask)
}

/** 口径与 kernel/threads 的 threadSessions 一致：只取带 session_id 的终态 run，最近一次胜出。 */
const readThreadSessions = (db: DatabaseSync, threadId: string): Record<string, string> => {
  const rows = db
    .prepare(
      `SELECT agent_id, session_id FROM runs
       WHERE thread_id = ? AND agent_id IS NOT NULL AND session_id IS NOT NULL
         AND status IN ('succeeded','failed','cancelled')
       ORDER BY COALESCE(ended_at, created_at), created_at, id`,
    )
    .all(threadId) as unknown as Array<{ agent_id: string; session_id: string }>
  const sessions: Record<string, string> = {}
  for (const row of rows) sessions[row.agent_id] = row.session_id
  return sessions
}

const readThreadDetail = (db: DatabaseSync, threadId: string): ThreadDetail | null => {
  const thread = readThread(db, threadId)
  if (thread === null) return null
  return {
    thread,
    tasks: readThreadTasks(db, thread.taskIds),
    sessions: readThreadSessions(db, threadId),
  }
}

const mapActiveRun = (row: ActiveRunRow): ActiveRun => ({
  id: row.id,
  taskId: row.task_id,
  stageId: row.stage_id,
  status: row.status as ActiveRun['status'],
})

const readActiveRuns = (db: DatabaseSync, taskId: string): ActiveRun[] =>
  (
    db
      .prepare(
        `SELECT id, task_id, stage_id, status FROM runs
         WHERE task_id = ? AND purpose = 'stage'
           AND status IN ('queued','running','waiting')
         ORDER BY created_at, rowid`,
      )
      .all(taskId) as unknown as ActiveRunRow[]
  ).map(mapActiveRun)

const readActiveChatRuns = (db: DatabaseSync, conversationId: string): ActiveRun[] =>
  (
    db
      .prepare(
        `SELECT id, task_id, stage_id, status, rule_id FROM runs
         WHERE conversation_id = ? AND purpose = 'chat'
           AND status IN ('queued','running','waiting')
         ORDER BY created_at, rowid`,
      )
      .all(conversationId) as unknown as ActiveChatRunRow[]
  ).map((row) => ({ ...mapActiveRun(row), purpose: 'chat' as const, ruleId: row.rule_id }))

const readStringParam = (params: unknown, key: string): string => {
  if (typeof params !== 'object' || params === null) {
    throw new StoreError('invalid_input', `视图缺少参数 ${key}`)
  }
  const value = (params as Record<string, unknown>)[key]
  if (typeof value !== 'string' || value === '') {
    throw new StoreError('invalid_input', `视图缺少参数 ${key}`)
  }
  return value
}

/** 只算可确定派生的指标；humanComments 按任务当前阶段近似，因为评论没有阶段列。 */
const readStageMetrics = (db: DatabaseSync, workflowId: string): WorkflowStageMetrics => {
  const stages = db
    .prepare(
      'SELECT id, name, position FROM workflow_stages WHERE workflow_id = ? ORDER BY position',
    )
    .all(workflowId) as unknown as Array<{ id: string; name: string; position: number }>
  const byStage = <T extends { stageId: string | null }>(rows: T[]): Map<string, T> =>
    new Map(rows.filter((row) => row.stageId !== null).map((row) => [row.stageId as string, row]))

  const runs = byStage(
    db
      .prepare(
        `SELECT r.stage_id AS stageId, COUNT(*) AS runs
           FROM runs r
          WHERE r.purpose = 'stage' AND r.stage_id IS NOT NULL AND r.task_id IS NOT NULL
          GROUP BY r.stage_id`,
      )
      .all() as unknown as Array<{ stageId: string; runs: number }>,
  )
  // 按 (阶段, 结论) 分组：同一阶段可能既有 pass 也有 fail，不能按阶段建 Map。
  const verdictRows = db
    .prepare(
      `SELECT stage_id AS stageId, verdict, COUNT(*) AS n FROM review_reports
         WHERE stage_id IS NOT NULL AND verdict IS NOT NULL
         GROUP BY stage_id, verdict`,
    )
    .all() as unknown as Array<{ stageId: string; verdict: string; n: number }>
  const verdictCount = (stageId: string, verdict: 'pass' | 'fail'): number =>
    verdictRows.find((row) => row.stageId === stageId && row.verdict === verdict)?.n ?? 0
  const degraded = byStage(
    db
      .prepare(
        `SELECT current_stage_id AS stageId, COUNT(*) AS n FROM tasks
          WHERE workflow_id = ? AND current_stage_id IS NOT NULL AND labels_json LIKE '%gate:degraded%'
          GROUP BY current_stage_id`,
      )
      .all(workflowId) as unknown as Array<{ stageId: string; n: number }>,
  )
  const asks = byStage(
    db
      .prepare(
        `SELECT r.stage_id AS stageId, COUNT(*) AS n FROM cards c JOIN runs r ON r.id = c.run_id
          WHERE c.kind = 'ask' AND r.stage_id IS NOT NULL
          GROUP BY r.stage_id`,
      )
      .all() as unknown as Array<{ stageId: string; n: number }>,
  )
  const human = byStage(
    db
      .prepare(
        `SELECT t.current_stage_id AS stageId, COUNT(*) AS n
           FROM task_comments tc JOIN tasks t ON t.id = tc.task_id
          WHERE tc.author = 'owner' AND t.workflow_id = ? AND t.current_stage_id IS NOT NULL
          GROUP BY t.current_stage_id`,
      )
      .all(workflowId) as unknown as Array<{ stageId: string; n: number }>,
  )
  const tierRuns = db
    .prepare(
      `SELECT r.stage_id AS stageId, t.tier AS tier, COUNT(*) AS n
         FROM runs r JOIN tasks t ON t.id = r.task_id
        WHERE r.purpose = 'stage' AND r.stage_id IS NOT NULL
        GROUP BY r.stage_id, t.tier`,
    )
    .all() as unknown as Array<{ stageId: string; tier: string; n: number }>
  const tierVerdicts = db
    .prepare(
      `SELECT v.stage_id AS stageId, t.tier AS tier, v.verdict AS verdict, COUNT(*) AS n
         FROM review_reports v JOIN tasks t ON t.id = v.task_id
        WHERE v.stage_id IS NOT NULL AND v.verdict IS NOT NULL
        GROUP BY v.stage_id, t.tier, v.verdict`,
    )
    .all() as unknown as Array<{ stageId: string; tier: string; verdict: string; n: number }>
  const tierAsks = db
    .prepare(
      `SELECT r.stage_id AS stageId, t.tier AS tier, COUNT(*) AS n
         FROM cards c JOIN runs r ON r.id = c.run_id JOIN tasks t ON t.id = r.task_id
        WHERE c.kind = 'ask' AND r.stage_id IS NOT NULL
        GROUP BY r.stage_id, t.tier`,
    )
    .all() as unknown as Array<{ stageId: string; tier: string; n: number }>
  const tierCount = (
    rows: readonly { stageId: string; tier: string; n: number }[],
    stageId: string,
    tier: string,
  ): number => rows.find((row) => row.stageId === stageId && row.tier === tier)?.n ?? 0
  return {
    workflowId,
    stages: stages.map((stage) => ({
      stageId: stage.id,
      stageName: stage.name,
      runs: runs.get(stage.id)?.runs ?? 0,
      verdicts: {
        pass: verdictCount(stage.id, 'pass'),
        fail: verdictCount(stage.id, 'fail'),
      },
      degraded: degraded.get(stage.id)?.n ?? 0,
      asks: asks.get(stage.id)?.n ?? 0,
      humanComments: human.get(stage.id)?.n ?? 0,
      byTier: WORKFLOW_TIERS.map((tier) => ({
        tier,
        runs: tierCount(tierRuns, stage.id, tier),
        verdicts: {
          pass: tierCount(
            tierVerdicts.filter((row) => row.verdict === 'pass'),
            stage.id,
            tier,
          ),
          fail: tierCount(
            tierVerdicts.filter((row) => row.verdict === 'fail'),
            stage.id,
            tier,
          ),
        },
        asks: tierCount(tierAsks, stage.id, tier),
      })),
    })),
  }
}

/** days 夹在 1–90；now 由调用方给，缺省统计全部历史，不读系统时钟。 */
interface UsageWindow {
  cutoff: string | null
}

const readUsageWindow = (params: unknown): UsageWindow => {
  const raw = (params ?? {}) as { days?: unknown; now?: unknown }
  const days =
    typeof raw.days === 'number' && Number.isFinite(raw.days)
      ? Math.min(90, Math.max(1, Math.floor(raw.days)))
      : 7
  const now = typeof raw.now === 'string' ? raw.now : null
  return {
    cutoff: now === null ? null : new Date(Date.parse(now) - days * 86_400_000).toISOString(),
  }
}

/** 只统计已结束 run；缺失计量保留 NULL，不能折成 0 让用量合计悄悄偏小。 */
const USAGE_COLUMNS = `COUNT(*) AS rounds,
  COALESCE(SUM(json_extract(usage_json, '$.inputTokens')), 0) AS inputTokens,
  COALESCE(SUM(json_extract(usage_json, '$.outputTokens')), 0) AS outputTokens,
  COALESCE(SUM(json_extract(usage_json, '$.cacheReadTokens')), 0) AS cacheReadTokens,
  COALESCE(SUM(json_extract(usage_json, '$.cacheWriteTokens')), 0) AS cacheWriteTokens,
  SUM(CASE WHEN json_extract(usage_json, '$.inputTokens') IS NULL THEN 1 ELSE 0 END) AS missingTokens`

const usageWhere = (window: UsageWindow): { clause: string; params: string[] } =>
  window.cutoff === null
    ? {
        clause: "status IN ('succeeded', 'failed', 'cancelled') AND ended_at IS NOT NULL",
        params: [],
      }
    : {
        clause:
          "status IN ('succeeded', 'failed', 'cancelled') AND ended_at IS NOT NULL AND ended_at >= ?",
        params: [window.cutoff],
      }

const toUsageTotals = (row: Record<string, unknown>): UsageTotals => ({
  rounds: Number(row['rounds']),
  inputTokens: Number(row['inputTokens']),
  outputTokens: Number(row['outputTokens']),
  cacheReadTokens: Number(row['cacheReadTokens']),
  cacheWriteTokens: Number(row['cacheWriteTokens']),
  missingTokens: Number(row['missingTokens']),
})

const readUsageDaily = (db: DatabaseSync, window: UsageWindow): UsageDailyRow[] => {
  const where = usageWhere(window)
  const rows = db
    .prepare(
      `SELECT substr(ended_at, 1, 10) AS date, ${USAGE_COLUMNS}
       FROM runs WHERE ${where.clause}
       GROUP BY date ORDER BY date`,
    )
    .all(...where.params) as unknown as Array<Record<string, unknown>>
  return rows.map((row) => ({ date: String(row['date']), ...toUsageTotals(row) }))
}

const readUsageByAgent = (db: DatabaseSync, window: UsageWindow): UsageAgentRow[] => {
  const where = usageWhere(window)
  const rows = db
    .prepare(
      `SELECT agent_id AS agentId, ${USAGE_COLUMNS}
       FROM runs WHERE ${where.clause}
       GROUP BY agent_id ORDER BY agent_id`,
    )
    .all(...where.params) as unknown as Array<Record<string, unknown>>
  return rows.map((row) => ({
    agentId: row['agentId'] === null ? null : String(row['agentId']),
    ...toUsageTotals(row),
  }))
}
export function queryView(db: DatabaseSync, view: ViewId, params?: unknown): unknown {
  if (!(VIEW_IDS as readonly string[]).includes(view)) {
    throw new StoreError('invalid_input', `未知视图: ${String(view)}`)
  }
  switch (view) {
    case 'workflows.all':
      return readWorkflowsWithStages(db)
    case 'workflow.stage-metrics':
      return readStageMetrics(db, readStringParam(params, 'workflowId'))
    case 'usage.daily':
      return readUsageDaily(db, readUsageWindow(params))
    case 'usage.byAgent':
      return readUsageByAgent(db, readUsageWindow(params))
    case 'rules.preview': {
      const args = (params ?? {}) as {
        source?: unknown
        type?: unknown
        subject?: unknown
        summary?: unknown
      }
      const view = loadView(db, ['rule_sets', 'workflows', 'workflow_stages'])
      return previewEvent(view, {
        source: String(args.source ?? ''),
        type: String(args.type ?? ''),
        subject: String(args.subject ?? ''),
        summary: typeof args.summary === 'string' ? args.summary : null,
      })
    }
    case 'rules.next': {
      const args = (params ?? {}) as { now?: unknown; timezone?: unknown }
      const now = typeof args.now === 'string' ? args.now : new Date().toISOString()
      const timezone =
        typeof args.timezone === 'string'
          ? args.timezone
          : Intl.DateTimeFormat().resolvedOptions().timeZone
      const view = loadView(db, ['rule_sets'])
      return nextRuleFires(view, now, timezone)
    }
    case 'rules.runs':
      return readRuleRuns(db)
    case 'agents.all':
      return readAgents(db)
    case 'runtimes.all':
      return readRuntimes(db)
    case 'projects.all':
      return readProjects(db)
    case 'tasks.byProject':
      return readTasksByProject(db, readStringParam(params, 'projectId'))
    case 'tasks.unassigned':
      return readTasksUnassigned(db)
    case 'tasks.byWorkflow':
      return readTasksByWorkflow(db, readStringParam(params, 'workflowId'))
    case 'tasks.byParent':
      return readTasksByParent(db, readStringParam(params, 'taskId'))
    case 'task.byId':
      return readTask(db, readStringParam(params, 'taskId'))
    case 'mandates.byTask':
      return readMandateByTask(db, readStringParam(params, 'taskId'))
    case 'thread.byId':
      return readThreadDetail(db, readStringParam(params, 'threadId'))
    case 'threads.open':
      return readOpenThreads(db)
    case 'conversations.byThread':
      return readConversationsByThread(db, readStringParam(params, 'threadId'))
    case 'comments.byTask':
      return readTaskCommentsByTask(db, readStringParam(params, 'taskId'))
    case 'reviews.byTask':
      return readReviewReports(db)
        .filter((report) => report.taskId === readStringParam(params, 'taskId'))
        .sort(
          (left, right) =>
            left.createdAt.localeCompare(right.createdAt) ||
            left.rev - right.rev ||
            left.id.localeCompare(right.id),
        )
    case 'runs.active-by-task':
      return readActiveRuns(db, readStringParam(params, 'taskId'))
    case 'conversations.all':
      return readConversations(db)
    case 'conversations.byProject':
      return readConversationsByProject(db, readStringParam(params, 'projectId'))
    case 'conversations.unassigned':
      return readConversationsUnassigned(db)
    case 'messages.byConversation':
      return readMessagesByConversation(db, readStringParam(params, 'conversationId'))
    case 'runs.active-by-conversation':
      return readActiveChatRuns(db, readStringParam(params, 'conversationId'))
    case 'runs.byTask':
      return readRunsByTask(db, readStringParam(params, 'taskId'))
    case 'run.byId':
      return readRunById(db, readStringParam(params, 'runId'))
    case 'run.events':
      return readRunEvents(db, readStringParam(params, 'runId'))
    case 'run.last-event-seq':
      return readLastEventSeq(db, readStringParam(params, 'runId'))
    case 'runtimes.workloads':
      return readRuntimeWorkloads(db)
    case 'runs.stale-chat':
      return readStaleChatRuns(db)
    case 'cards.open':
      return readOpenCards(db)
    case 'cards.byRun':
      return readCardsByRun(db, readStringParam(params, 'runId'))
    case 'cards.byTask':
      return readCardsByTask(db, readStringParam(params, 'taskId'))
    case 'runs.waiting':
      return readWaitingRuns(db)
    case 'tasks.executing':
      return [...readActiveTaskIds(db)]
    case 'projects.executing':
      return readExecutingProjects(db)
    case 'runtimes.statuses':
      return readRuntimeStatuses(db)
    case 'kernel.seq':
      return lastSeq(db)
    case 'authority.current':
      return readAuthorityView(db)
    case 'rules.all':
      return readRuleSetView(db)
    case 'plugins.settings':
      return readPluginSettingsView(db)
    case 'runtimes.executors':
    case 'runtimes.detected':
    case 'runtimes.models':
    case 'plugins.all':
    case 'run.approvals':
    case 'runtimes.default-workdir':
    case 'system.dependencies':
    case 'git.branches':
      throw new StoreError('invalid_input', `宿主视图不读投影: ${view}`)
  }
}

const readRuntimeStatuses = (db: DatabaseSync): RuntimeStatus[] => {
  const workloads = new Map(readRuntimeWorkloads(db).map((item) => [item.runtimeId, item]))
  return readRuntimes(db).map((runtime) => ({
    runtimeId: runtime.id,
    workload: {
      running: workloads.get(runtime.id)?.running ?? 0,
      queued: workloads.get(runtime.id)?.queued ?? 0,
    },
  }))
}
