import { legacyExits } from '@workbench/kernel/scopes/workflow/stage-machine'
import { legacyHandoffs } from '@workbench/kernel/scopes/workflow/stage-handoffs'
import { DatabaseSync } from 'node:sqlite'
import {
  LEGACY_TASK_COLUMNS,
  AGENTS_M27_ADD_COLUMN_SQL,
  AGENTS_M27_ADDED_COLUMNS,
  CARDS_M12_ADD_COLUMN_SQL,
  CARDS_M12_ADDED_COLUMNS,
  CARDS_M41_ADD_COLUMN_SQL,
  CARDS_M41_ADDED_COLUMNS,
  CARDS_M43_ADD_COLUMN_SQL,
  CARDS_M43_ADDED_COLUMNS,
  CARDS_OPTION_EXIT_ADD_COLUMN_SQL,
  CARDS_OPTION_EXIT_ADDED_COLUMNS,
  COMMANDS_SQL,
  CONVERSATIONS_M9_ADD_COLUMN_SQL,
  CONVERSATIONS_M9_ADDED_COLUMNS,
  CONVERSATIONS_M11_ADD_COLUMN_SQL,
  CONVERSATIONS_M11_ADDED_COLUMNS,
  CONVERSATIONS_M47_ADD_COLUMN_SQL,
  CONVERSATIONS_M47_ADDED_COLUMNS,
  FACTS_SQL,
  INDEX_SQL,
  PLUGIN_SECRETS_SQL,
  POST_MIGRATION_INDEX_SQL,
  PROCESS_REGISTRY_SQL,
  RUN_M2_ADDED_COLUMNS,
  RUNTIMES_M3_ADDED_COLUMNS,
  SCHEMA_SQL,
  SCHEMA_VERSION,
  LEGACY_STAGE_COLUMNS,
  STAGES_REQUIRED_COLUMNS,
  TASKS_M6_ADDED_COLUMNS,
  TASKS_M6_ADD_COLUMN_SQL,
  TASKS_M65_ADDED_COLUMNS,
  TASKS_M65_ADD_COLUMN_SQL,
  TASKS_M7_ADDED_COLUMNS,
  TASKS_M7_ADD_COLUMN_SQL,
  TASKS_M8_ADDED_COLUMNS,
  TASKS_M8_ADD_COLUMN_SQL,
  TASKS_M10_ADDED_COLUMNS,
  TASKS_M10_ADD_COLUMN_SQL,
  TASKS_M11_ADDED_COLUMNS,
  TASKS_M11_ADD_COLUMN_SQL,
  TASKS_M30_ADDED_COLUMNS,
  TASKS_M30_ADD_COLUMN_SQL,
  TASKS_M53_ADDED_COLUMNS,
  TASKS_M53_ADD_COLUMN_SQL,
  TASKS_M58_ADDED_COLUMNS,
  TASKS_M58_ADD_COLUMN_SQL,
  WORKFLOWS_M58_ADDED_COLUMNS,
  WORKFLOWS_M58_ADD_COLUMN_SQL,
  legacyRunsCopySql,
  legacyRuntimesCopySql,
  legacyTasksCopySql,
  tableDdl,
  withTx,
} from './schema'

/** 忙等超时（毫秒）：并发写时等锁，而不是立刻抛 SQLITE_BUSY。 */
const BUSY_TIMEOUT_MS = 5000

const RUN_UPGRADE_TEMP = 'runs_m2_upgrade'

const RUNTIMES_UPGRADE_TEMP = 'runtimes_m3_upgrade'

const TASKS_UPGRADE_TEMP = 'tasks_m7_upgrade'

function assertIntegrity(db: DatabaseSync, filePath: string): void {
  const rows = db.prepare('PRAGMA integrity_check').all() as unknown as Array<{
    integrity_check: string
  }>
  const ok = rows.length === 1 && rows[0]?.integrity_check === 'ok'
  if (!ok) {
    const detail = rows.map((row) => row.integrity_check).join('; ')
    throw new Error(`数据库完整性检查失败（${filePath}）：${detail}`)
  }
}

export function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{
    name: string
  }>
  return new Set(rows.map((row) => row.name))
}

function columnNotNull(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{
    name: string
    notnull: number
  }>
  return rows.some((row) => row.name === column && row.notnull === 1)
}

interface ForeignKeysRow {
  foreign_keys: number
}

const readForeignKeys = (db: DatabaseSync): boolean => {
  const row = db.prepare('PRAGMA foreign_keys').get() as unknown as ForeignKeysRow
  return row.foreign_keys === 1
}

export function needsRunsUpgrade(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'runs')
  if (columns.size === 0) return false
  return RUN_M2_ADDED_COLUMNS.some((column) => !columns.has(column))
}

/** 用临时表+改名而非 RENAME，避免 SQLite 重写外键指向临时名；foreign_keys=OFF 必须在事务外。 */
export function upgradeLegacyRuns(db: DatabaseSync): boolean {
  if (!needsRunsUpgrade(db)) return false

  const foreignKeys = readForeignKeys(db)
  if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF')
  try {
    withTx(db, () => {
      db.exec(`DROP TABLE IF EXISTS ${RUN_UPGRADE_TEMP}`)
      db.exec(tableDdl.runs(RUN_UPGRADE_TEMP))
      db.exec(legacyRunsCopySql(RUN_UPGRADE_TEMP))
      db.exec('DROP TABLE runs')
      db.exec(`ALTER TABLE ${RUN_UPGRADE_TEMP} RENAME TO runs`)
    })
  } finally {
    if (foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  }
  return true
}

export function needsRuntimesUpgrade(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'runtimes')
  if (columns.size === 0) return false
  return RUNTIMES_M3_ADDED_COLUMNS.some((column) => !columns.has(column))
}

/** 旧列被 CHECK 引用，SQLite 不能 DROP COLUMN，沿用临时表重建并映射执行器键。 */
export function upgradeLegacyRuntimes(db: DatabaseSync): boolean {
  if (!needsRuntimesUpgrade(db)) return false

  const foreignKeys = readForeignKeys(db)
  if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF')
  try {
    withTx(db, () => {
      db.exec(`DROP TABLE IF EXISTS ${RUNTIMES_UPGRADE_TEMP}`)
      db.exec(tableDdl.runtimes(RUNTIMES_UPGRADE_TEMP))
      db.exec(legacyRuntimesCopySql(RUNTIMES_UPGRADE_TEMP))
      db.exec('DROP TABLE runtimes')
      db.exec(`ALTER TABLE ${RUNTIMES_UPGRADE_TEMP} RENAME TO runtimes`)
    })
  } finally {
    if (foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  }
  return true
}

export function upgradeLegacyAgents(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'agents')
  if (columns.size === 0) return false
  const missing = AGENTS_M27_ADDED_COLUMNS.filter((column) => !columns.has(column))
  if (missing.length === 0) return false
  withTx(db, () => {
    for (const column of missing) db.exec(AGENTS_M27_ADD_COLUMN_SQL[column])
  })
  return true
}

const TASKS_ADDED_COLUMNS = [
  ...TASKS_M6_ADDED_COLUMNS,
  ...TASKS_M65_ADDED_COLUMNS,
  ...TASKS_M7_ADDED_COLUMNS,
  ...TASKS_M8_ADDED_COLUMNS,
  ...TASKS_M10_ADDED_COLUMNS,
  ...TASKS_M11_ADDED_COLUMNS,
  ...TASKS_M30_ADDED_COLUMNS,
  ...TASKS_M53_ADDED_COLUMNS,
  ...TASKS_M58_ADDED_COLUMNS,
] as const

type TaskAddedColumn = (typeof TASKS_ADDED_COLUMNS)[number]

const TASKS_ADD_COLUMN_SQL: Readonly<Record<TaskAddedColumn, string>> = {
  ...TASKS_M6_ADD_COLUMN_SQL,
  ...TASKS_M65_ADD_COLUMN_SQL,
  ...TASKS_M7_ADD_COLUMN_SQL,
  ...TASKS_M8_ADD_COLUMN_SQL,
  ...TASKS_M10_ADD_COLUMN_SQL,
  ...TASKS_M11_ADD_COLUMN_SQL,
  ...TASKS_M30_ADD_COLUMN_SQL,
  ...TASKS_M53_ADD_COLUMN_SQL,
  ...TASKS_M58_ADD_COLUMN_SQL,
}

export function needsTasksUpgrade(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'tasks')
  if (columns.size === 0) return false
  return TASKS_ADDED_COLUMNS.some((column) => !columns.has(column))
}

export function needsTasksRebuild(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'tasks')
  if (columns.size === 0) return false
  if (LEGACY_TASK_COLUMNS.some((column) => columns.has(column))) return true
  return [...TASKS_M7_ADDED_COLUMNS, ...TASKS_M8_ADDED_COLUMNS].some(
    (column) => !columns.has(column),
  )
}

export function rebuildLegacyTasks(db: DatabaseSync): boolean {
  if (!needsTasksRebuild(db)) return false
  const columns = tableColumns(db, 'tasks')
  const foreignKeys = readForeignKeys(db)
  if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF')
  try {
    withTx(db, () => {
      db.exec(`DROP TABLE IF EXISTS ${TASKS_UPGRADE_TEMP}`)
      db.exec(tableDdl.tasks(TASKS_UPGRADE_TEMP))
      db.exec(legacyTasksCopySql(TASKS_UPGRADE_TEMP, columns))
      db.exec('DROP TABLE tasks')
      db.exec(`ALTER TABLE ${TASKS_UPGRADE_TEMP} RENAME TO tasks`)
    })
  } finally {
    if (foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  }
  return true
}

/** 仅兜底异常旧库：缺列但 CHECK 已是新口径，只补列不重建。 */
function upgradeLegacyTasks(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'tasks')
  const missing = TASKS_ADDED_COLUMNS.filter((column) => !columns.has(column))
  if (missing.length === 0) return false
  withTx(db, () => {
    for (const column of missing) db.exec(TASKS_ADD_COLUMN_SQL[column])
  })
  return true
}

const STAGES_UPGRADE_TEMP = 'workflow_stages_m34_upgrade'

export function needsStagesRebuild(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'workflow_stages')
  if (columns.size === 0) return false
  return (
    LEGACY_STAGE_COLUMNS.some((column) => columns.has(column)) ||
    STAGES_REQUIRED_COLUMNS.some((column) => !columns.has(column))
  )
}

/** 旧列被外键/约束引用，只能物理重建；必须按旧列无损转换，否则 v2 导入读不到原配置。 */
export function upgradeLegacyStagesTable(db: DatabaseSync): boolean {
  if (!needsStagesRebuild(db)) return false

  const rows = db
    .prepare('SELECT * FROM workflow_stages ORDER BY workflow_id, position')
    .all() as unknown as Array<Record<string, unknown>>
  const foreignKeys = readForeignKeys(db)
  if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF')
  try {
    withTx(db, () => {
      db.exec(`DROP TABLE IF EXISTS ${STAGES_UPGRADE_TEMP}`)
      db.exec(tableDdl.stages(STAGES_UPGRADE_TEMP))
      const insert = db.prepare(
        `INSERT INTO ${STAGES_UPGRADE_TEMP}
           (id, workflow_id, name, position, entry_mode, agent_id, script_json, exits_json, handoffs_json,
            subtask_stage_id, on_children_settled, spawn_policy, instructions, acceptance_json,
            run_timeout_ms, judge_json, builtin, created_at, notify_on_park, min_tier)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const row of rows) {
        const stage = legacyStageRow(row)
        insert.run(
          stage.id,
          stage.workflowId,
          stage.name,
          stage.position,
          stage.entryMode,
          stage.agentId,
          JSON.stringify(stage.script),
          JSON.stringify(stage.exits),
          JSON.stringify(stage.handoffs),
          stage.subtaskStageId,
          stage.onChildrenSettled,
          stage.spawnPolicy,
          stage.instructions,
          JSON.stringify(stage.acceptance),
          stage.runTimeoutMs,
          JSON.stringify(stage.judge),
          stage.builtin,
          stage.createdAt,
          // M55：老库没有这一列，重建时按「不喊人」落地（老行不该凭空开始打扰）
          0,
          // M58：老库没有最低档位，按 `quick` 落地 = 不过滤任何阶段（与升级前一致）
          'quick',
        )
      }
      db.exec('DROP TABLE workflow_stages')
      db.exec(`ALTER TABLE ${STAGES_UPGRADE_TEMP} RENAME TO workflow_stages`)
    })
  } finally {
    if (foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  }
  return true
}

function legacyStageRow(raw: Record<string, unknown>): {
  id: string
  workflowId: string
  name: string
  position: number
  entryMode: string
  agentId: string | null
  script: null
  exits: unknown
  handoffs: unknown
  subtaskStageId: string | null
  onChildrenSettled: string | null
  spawnPolicy: string | null
  instructions: string
  acceptance: unknown
  runTimeoutMs: number | null
  judge: unknown
  builtin: string | null
  createdAt: string
} {
  const text = (value: unknown): string | null =>
    value === null || value === undefined ? null : String(value)
  const gateMaxFails =
    raw.gate_max_fails === null || raw.gate_max_fails === undefined
      ? null
      : Number(raw.gate_max_fails)
  const legacy = {
    onCompleteStageId: text(raw.on_complete_stage_id),
    onRejectStageId: text(raw.on_reject_stage_id),
    gate:
      gateMaxFails === null
        ? null
        : {
            maxFails: gateMaxFails,
            onPassStageId: text(raw.gate_on_pass_stage_id),
            onFailStageId: text(raw.gate_on_fail_stage_id),
          },
    handoffWorkflowId: text(raw.handoff_workflow_id),
    handoffStageId: text(raw.handoff_stage_id),
  }
  const exits =
    raw.exits_json === undefined || raw.exits_json === null
      ? legacyExits(legacy)
      : JSON.parse(String(raw.exits_json))
  const judge =
    raw.judge_json !== undefined && raw.judge_json !== null
      ? JSON.parse(String(raw.judge_json))
      : gateMaxFails === null
        ? null
        : { maxFails: gateMaxFails }
  const handoffs =
    raw.handoffs_json !== undefined && raw.handoffs_json !== null
      ? JSON.parse(String(raw.handoffs_json))
      : legacyHandoffs(legacy)

  return {
    id: String(raw.id),
    workflowId: String(raw.workflow_id),
    name: String(raw.name),
    position: Number(raw.position),
    entryMode: String(raw.entry_mode),
    agentId: text(raw.agent_id),
    script: null,
    exits,
    handoffs,
    subtaskStageId: text(raw.subtask_stage_id),
    onChildrenSettled: text(raw.on_children_settled),
    spawnPolicy: text(raw.spawn_policy),
    instructions:
      raw.instructions === undefined || raw.instructions === null ? '' : String(raw.instructions),
    acceptance:
      judge !== null && raw.acceptance_json !== undefined && raw.acceptance_json !== null
        ? JSON.parse(String(raw.acceptance_json))
        : [],
    runTimeoutMs:
      raw.run_timeout_ms === undefined || raw.run_timeout_ms === null
        ? null
        : Number(raw.run_timeout_ms),
    judge,
    builtin: text(raw.builtin),
    createdAt: String(raw.created_at),
  }
}

const CARDS_UPGRADE_TEMP = 'cards_m55_upgrade'

const TASK_COMMENTS_UPGRADE_TEMP = 'task_comments_m61_upgrade'

/** 旧 CHECK 只认 owner/agent：新作者 system 写不进，必须物理重建并把旧 agent 归一为 system。 */
export function needsTaskCommentsRebuild(db: DatabaseSync): boolean {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'task_comments'")
    .get() as { sql?: string | null } | undefined
  const sql = row?.sql ?? null
  return sql !== null && !sql.includes("'system'")
}

export function rebuildLegacyTaskComments(db: DatabaseSync): boolean {
  if (!needsTaskCommentsRebuild(db)) return false
  const foreignKeys = readForeignKeys(db)
  if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF')
  try {
    withTx(db, () => {
      db.exec(`DROP TABLE IF EXISTS ${TASK_COMMENTS_UPGRADE_TEMP}`)
      db.exec(tableDdl.taskComments(TASK_COMMENTS_UPGRADE_TEMP))
      db.exec(`INSERT INTO ${TASK_COMMENTS_UPGRADE_TEMP} (id, task_id, author, text, created_at)
        SELECT id, task_id, CASE WHEN author = 'agent' THEN 'system' ELSE author END, text, created_at
        FROM task_comments`)
      db.exec('DROP TABLE task_comments')
      db.exec(`ALTER TABLE ${TASK_COMMENTS_UPGRADE_TEMP} RENAME TO task_comments`)
    })
  } finally {
    if (foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  }
  return true
}

/** 旧 CHECK 未放行 stall 或 run_id 仍 NOT NULL 时必须物理重建，否则新卡写入会被拒。 */
export function needsCardsRebuild(db: DatabaseSync): boolean {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'cards'")
    .get() as { sql?: string | null } | undefined
  const sql = row?.sql ?? null
  if (sql === null) return false
  if (!sql.includes("'stall'")) return true
  return columnNotNull(db, 'cards', 'run_id')
}

export function rebuildLegacyCards(db: DatabaseSync): boolean {
  if (!needsCardsRebuild(db)) return false
  const before = tableColumns(db, 'cards')
  const foreignKeys = readForeignKeys(db)
  if (foreignKeys) db.exec('PRAGMA foreign_keys = OFF')
  try {
    withTx(db, () => {
      db.exec(`DROP TABLE IF EXISTS ${CARDS_UPGRADE_TEMP}`)
      db.exec(tableDdl.cards(CARDS_UPGRADE_TEMP))
      const after = tableColumns(db, CARDS_UPGRADE_TEMP)
      // 只搬共有列：缺列由新表 DEFAULT 补，kind 的历史误差由投影重建归一。
      const shared = [...before].filter((column) => after.has(column))
      const list = shared.join(', ')
      db.exec(`INSERT INTO ${CARDS_UPGRADE_TEMP} (${list}) SELECT ${list} FROM cards`)
      db.exec('DROP TABLE cards')
      db.exec(`ALTER TABLE ${CARDS_UPGRADE_TEMP} RENAME TO cards`)
    })
  } finally {
    if (foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  }
  return true
}

export function upgradeLegacyCards(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'cards')
  if (columns.size === 0) return false
  const wanted = [
    ...CARDS_M12_ADDED_COLUMNS.map((column) => ({ column, sql: CARDS_M12_ADD_COLUMN_SQL[column] })),
    ...CARDS_M41_ADDED_COLUMNS.map((column) => ({ column, sql: CARDS_M41_ADD_COLUMN_SQL[column] })),
    ...CARDS_M43_ADDED_COLUMNS.map((column) => ({ column, sql: CARDS_M43_ADD_COLUMN_SQL[column] })),
    ...CARDS_OPTION_EXIT_ADDED_COLUMNS.map((column) => ({
      column,
      sql: CARDS_OPTION_EXIT_ADD_COLUMN_SQL[column],
    })),
  ]
  const missing = wanted.filter((entry) => !columns.has(entry.column))
  if (missing.length === 0) return false
  withTx(db, () => {
    for (const entry of missing) db.exec(entry.sql)
  })
  return true
}

export function upgradeLegacyRuleSets(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'rule_sets')
  if (columns.size === 0) return false
  if (columns.has('authority_json')) return false
  withTx(db, () => {
    db.exec('ALTER TABLE rule_sets ADD COLUMN authority_json TEXT')
  })
  return true
}

/** 老库的进程登记没有归属：补 owner 列，老行保持 NULL，由对账只清不杀。 */
export function upgradeLegacyProcessRegistry(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'process_registry')
  if (columns.size === 0 || columns.has('owner')) return false
  withTx(db, () => {
    db.exec('ALTER TABLE process_registry ADD COLUMN owner TEXT')
  })
  return true
}

const CONVERSATIONS_ADDED_COLUMNS = [
  ...CONVERSATIONS_M9_ADDED_COLUMNS,
  ...CONVERSATIONS_M11_ADDED_COLUMNS,
  ...CONVERSATIONS_M47_ADDED_COLUMNS,
] as const

type ConversationAddedColumn = (typeof CONVERSATIONS_ADDED_COLUMNS)[number]

const CONVERSATIONS_ADD_COLUMN_SQL: Readonly<Record<ConversationAddedColumn, string>> = {
  ...CONVERSATIONS_M9_ADD_COLUMN_SQL,
  ...CONVERSATIONS_M11_ADD_COLUMN_SQL,
  ...CONVERSATIONS_M47_ADD_COLUMN_SQL,
}

function upgradeLegacyConversations(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'conversations')
  const missing = CONVERSATIONS_ADDED_COLUMNS.filter((column) => !columns.has(column))
  if (missing.length === 0) return false
  withTx(db, () => {
    for (const column of missing) db.exec(CONVERSATIONS_ADD_COLUMN_SQL[column])
  })
  return true
}

/** 工作区主分支列：旧库补列，老行取空串（未设置）。 */
export function upgradeLegacyProjects(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'projects')
  if (columns.size === 0 || columns.has('main_branch')) return false
  withTx(db, () => {
    db.exec("ALTER TABLE projects ADD COLUMN main_branch TEXT NOT NULL DEFAULT ''")
  })
  return true
}

export function upgradeLegacyWorkflows(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'workflows')
  if (columns.size === 0) return false
  const missing = WORKFLOWS_M58_ADDED_COLUMNS.filter((column) => !columns.has(column))
  if (missing.length === 0) return false
  withTx(db, () => {
    for (const column of missing) db.exec(WORKFLOWS_M58_ADD_COLUMN_SQL[column])
  })
  return true
}

/** 打开数据库并对齐 schema；旧表升级必须在导入事实与写入之前完成，外键保持连接默认。 */
export function openDatabase(filePath: string): DatabaseSync {
  const db = new DatabaseSync(filePath)
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`)
    assertIntegrity(db, filePath)
    if (filePath !== ':memory:') {
      db.prepare('PRAGMA journal_mode = WAL').get()
    }
    withTx(db, () => {
      db.exec(SCHEMA_SQL)
    })
    upgradeLegacyRuns(db)
    upgradeLegacyRuntimes(db)
    upgradeLegacyAgents(db)
    upgradeLegacyStagesTable(db)
    upgradeLegacyConversations(db)
    upgradeLegacyProjects(db)
    rebuildLegacyCards(db)
    upgradeLegacyCards(db)
    rebuildLegacyTaskComments(db)
    upgradeLegacyRuleSets(db)
    upgradeLegacyProcessRegistry(db)
    upgradeLegacyWorkflows(db)
    rebuildLegacyTasks(db)
    upgradeLegacyTasks(db)
    withTx(db, () => {
      // 升级可能删掉旧索引，这里统一补齐（新建库同样幂等）。
      db.exec(INDEX_SQL)
      db.exec(POST_MIGRATION_INDEX_SQL)
      db.exec(FACTS_SQL)
      db.exec(PROCESS_REGISTRY_SQL)
      db.exec(COMMANDS_SQL)
      // 插件 secret 表不进投影重建、重建不清空；只存密文。
      db.exec(PLUGIN_SECRETS_SQL)
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    })
    return db
  } catch (e) {
    // 失败必须关连接再抛，避免锁住数据库文件。
    db.close()
    throw e
  }
}
