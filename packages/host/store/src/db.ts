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

/** 旧 `runs` 升级时的临时表名（事务内建 → 拷 → 删旧 → 改名；失败整体回滚）。 */
const RUN_UPGRADE_TEMP = 'runs_m2_upgrade'

/** 旧 `runtimes` 升级时的临时表名（M3 同法）。 */
const RUNTIMES_UPGRADE_TEMP = 'runtimes_m3_upgrade'

/** 旧 `tasks` 升级时的临时表名（M7：`origin` CHECK 扩展必须物理重建）。 */
const TASKS_UPGRADE_TEMP = 'tasks_m7_upgrade'

/**
 * 打开时校验数据库完整性。正常只返回一行 `ok`；
 * 损坏时可能返回多行诊断（也可能是 `database disk image is malformed` 这一行）。
 */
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

/** 表的列名集合；表不存在时返回空集合。 */
export function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{
    name: string
  }>
  return new Set(rows.map((row) => row.name))
}

/** 某列是否带 NOT NULL；表或列不存在时返回 false（按「没有约束」处理）。 */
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

/**
 * 旧库 `runs` 缺 M2 新列 → 需要一次性物理升级。
 *
 * `CREATE TABLE IF NOT EXISTS runs` 只对新建库生效：M1/v2 旧库的旧 `runs` 表列不变，
 * 首次启动 `backfillRuns` 写新列会失败，所以必须在 open 阶段重建。
 *
 * 导出以便单测直接覆盖「表不存在（空列集合）→ 不升级」分支：`openDatabase` 的公共
 * 路径总会先建表，这个分支经公共 API 不可达。
 */
export function needsRunsUpgrade(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'runs')
  if (columns.size === 0) return false
  return RUN_M2_ADDED_COLUMNS.some((column) => !columns.has(column))
}

/**
 * 旧 `runs` 一次性物理升级（M2）：建新结构临时表 → 拷贝旧行并补默认值 → 删旧表 → 改名。
 *
 * 用「建临时表 + 改名」而不是 `ALTER TABLE runs RENAME`：后者会让 SQLite 重写
 * `run_events` 的外键引用指向临时表名，删旧表后引用就悬空了。这里全程
 * `PRAGMA foreign_keys = OFF`（必须在事务外设置，事务内是 no-op），失败时 `withTx`
 * 回滚、旧表与数据原样保留。已升级库再打开时列齐全，直接 no-op。
 *
 * @returns 本次是否真的做了升级
 */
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

/**
 * 旧库 `runtimes` 缺 M3 新列 → 需要一次性物理升级（导出原因同 `needsRunsUpgrade`）。
 */
export function needsRuntimesUpgrade(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'runtimes')
  if (columns.size === 0) return false
  return RUNTIMES_M3_ADDED_COLUMNS.some((column) => !columns.has(column))
}

/**
 * 旧 `runtimes` 一次性物理升级（M3）：结构从 `protocol_family`（带 CHECK）换成
 * `executor_key` + `args_template`。旧列被 CHECK 引用，SQLite 不能 `DROP COLUMN`，
 * 因此与 `runs` 同法：建临时表 → 拷贝旧行（协议族映射成执行器键）→ 删旧表 → 改名。
 *
 * @returns 本次是否真的做了升级
 */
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

/**
 * M27 智能体补执行配置列（模型 / 思考强度 / 权限 / 工作目录 / 环境变量；并发上限在 M59 删除）。
 *
 * 只增不改：旧行按默认值归一（模型默认、可写、无工作目录、无环境变量）。运行时表上的同名
 * 旧列不再读写（投影表按新 DDL 指纹自动重建，旧库里多出来的列只是不被 SELECT 到）。
 */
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

/**
 * `tasks` 的补列清单与语句：M6（来源四列）+ M6.5（线程两列）+ M7（交接两列）。
 *
 * 打开旧库时按 `PRAGMA table_info(tasks)` 做差集检测；缺 M7 交接列时走物理重建
 * （`origin` 的 CHECK 需要扩展），其余情况用 `ALTER TABLE ADD COLUMN` 补齐。
 */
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

/**
 * 旧库 `tasks` 缺 M6 / M6.5 / M7 新列 → 需要一次性升级（导出的原因同 `needsRunsUpgrade`）。
 */
export function needsTasksUpgrade(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'tasks')
  if (columns.size === 0) return false
  return TASKS_ADDED_COLUMNS.some((column) => !columns.has(column))
}

/**
 * 旧库 `tasks` 是否需要**物理重建**（M7）：缺交接两列说明库停在 M6.5 或更早，
 * 此时 `origin` 的 CHECK 仍是 `('manual','rule')`，无法写入 `'handoff'`；SQLite 不能
 * 修改既有 CHECK，只能建新表拷贝。列齐全的库不需要重建（补列路径即可）。
 */
export function needsTasksRebuild(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'tasks')
  if (columns.size === 0) return false
  // M34：还留着 stage_fails 的库也要重建一次，把这列物理删掉
  if (LEGACY_TASK_COLUMNS.some((column) => columns.has(column))) return true
  return [...TASKS_M7_ADDED_COLUMNS, ...TASKS_M8_ADDED_COLUMNS].some(
    (column) => !columns.has(column),
  )
}

/**
 * 旧 `tasks` 一次性物理重建（M7）：建新结构临时表 → 按旧列差集拷贝并补默认值 → 删旧表 → 改名。
 *
 * 与 M2 `runs` / M3 `runtimes` 同法（`PRAGMA foreign_keys = OFF` 必须在事务外设置）；
 * 拷贝 SQL 按旧列是否存在选择取值或字面量，因此 v1 / v2 / M6 / M6.5 库都能升上来。
 * 失败时 `withTx` 回滚、旧表与数据原样保留。
 *
 * @returns 本次是否真的做了重建
 */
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

/**
 * 旧 `tasks` 一次性补列（M6 / M6.5 / M7 异常状态兜底）：只对缺失列 `ALTER TABLE ADD COLUMN`。
 *
 * 正常路径由 `rebuildLegacyTasks` 处理（M7 需要改 CHECK）；本函数只在「列缺但 CHECK 已是新口径」
 * 的异常状态（例如手工改库）下补齐，保证后续写入不会因缺列失败。
 *
 * @returns 本次是否真的做了补列
 */
function upgradeLegacyTasks(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'tasks')
  const missing = TASKS_ADDED_COLUMNS.filter((column) => !columns.has(column))
  if (missing.length === 0) return false
  withTx(db, () => {
    for (const column of missing) db.exec(TASKS_ADD_COLUMN_SQL[column])
  })
  return true
}

/** 阶段表临时名（重建期间用）。 */
const STAGES_UPGRADE_TEMP = 'workflow_stages_m34_upgrade'

/**
 * 旧库 `workflow_stages` 要不要一次性物理重建（M34 / S4）：表里还有已废弃的旧列，
 * 或缺出口表 / 派单 / 判定者这三列。
 */
export function needsStagesRebuild(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'workflow_stages')
  if (columns.size === 0) return false
  return (
    LEGACY_STAGE_COLUMNS.some((column) => columns.has(column)) ||
    STAGES_REQUIRED_COLUMNS.some((column) => !columns.has(column))
  )
}

/**
 * 旧 `workflow_stages` 一次性物理重建（M34 / S4）。
 *
 * 旧列被外键 / 历史约束引用，SQLite 不支持 `DROP COLUMN`，只能「建新表 → 挪行 → 删旧表 →
 * 改名」。**挪行时按旧列现算**（出口表 / 派单 / 判定者由 `legacyExits` / `legacyJudge` /
 * `legacyHandoffs` 归一），所以这次重建对数据是无损的——尤其重要的一条：v2 存量库的
 * `snapshot.imported` 读的就是这张表，丢了配置就再也找不回来（那时还没有事实日志）。
 *
 * 全程 `PRAGMA foreign_keys = OFF`（必须在事务外设置）；`tasks.current_stage_id` /
 * `runs.stage_id` 按 id 弱引用，id 不变，重建后仍然对得上。
 *
 * @returns 本次是否真的做了重建
 */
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

/**
 * 旧行 → 新行：新旧列都可能出现（v2 / M7 / M11 / M29 / M32 各种形状），逐列取「有就用，
 * 没有就补默认」。出口表与派单按老列现算，判定者由老闸门收窄。
 */
function legacyStageRow(raw: Record<string, unknown>): {
  id: string
  workflowId: string
  name: string
  position: number
  entryMode: string
  agentId: string | null
  /** M40：旧行没有脚本列，恒为 null（脚本阶段只能由新版本写入） */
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
      // M34：验收只属于闸门阶段——非闸门阶段的条目在升级时直接作废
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

/**
 * 旧 `cards` 要不要一次性物理重建：两处结构差异都会逼出重建。
 *
 * 1. **M55**：`kind` 的 CHECK 还没放行 `stall`。SQLite 不支持改 CHECK，`card.opened` 带
 *    `kind='stall'` 时写入会被约束拒掉，停机卡就永远存不下来（内核层测试不到，只有真库会炸）。
 * 2. **M57**：`run_id` 还是 `NOT NULL`。进入「会喊人」阶段开的停机卡没有「在等的那一轮」，
 *    要落 NULL；老表拒收，那条路径就会以 `NOT NULL constraint failed` 失败。同样只能重建表。
 *
 * 判据都看建表 SQL / 列约束本身：新建库与已重建的库都命中，无需另存版本号。
 */
export function needsCardsRebuild(db: DatabaseSync): boolean {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'cards'")
    .get() as { sql?: string | null } | undefined
  const sql = row?.sql ?? null
  if (sql === null) return false
  if (!sql.includes("'stall'")) return true
  return columnNotNull(db, 'cards', 'run_id')
}

/**
 * 旧 `cards` 一次性物理重建（M55 `kind` CHECK / M57 `run_id` 可空）：建新表 → 按共有列挪行
 * → 删旧表 → 改名。
 *
 * 挪行按「两张表都有的列」拷贝：老库缺的列由新表的 DEFAULT 补（`kind` 因此落 'ask'，随后由
 * 投影重建归一）；`run_id` 两表都有且老行都是真实 run id，原样搬过去即可。
 */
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
      // 只搬两张表都有的列：老库缺的列由新表的 DEFAULT 补（`kind` 因此落 'ask'，随后由投影重建归一）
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

/**
 * 旧 `cards` 一次性补列（M12 卡片类型）：缺 `kind` 就补，DEFAULT 'ask'。
 *
 * 补出来的默认值对历史信息卡不准（历史 `notices` 行的 `options` 为空，应是 `notice`）；
 * 卡片是投影，下一次 `store.ensureProjection()` 重建时按 `kernel/project.normalizeCard`
 * 从事实重新归一，所以这里只保证「列存在、写入不失败」。
 */
export function upgradeLegacyCards(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'cards')
  if (columns.size === 0) return false
  const wanted = [
    ...CARDS_M12_ADDED_COLUMNS.map((column) => ({ column, sql: CARDS_M12_ADD_COLUMN_SQL[column] })),
    ...CARDS_M41_ADDED_COLUMNS.map((column) => ({ column, sql: CARDS_M41_ADD_COLUMN_SQL[column] })),
    ...CARDS_M43_ADDED_COLUMNS.map((column) => ({ column, sql: CARDS_M43_ADD_COLUMN_SQL[column] })),
  ]
  const missing = wanted.filter((entry) => !columns.has(entry.column))
  if (missing.length === 0) return false
  withTx(db, () => {
    for (const entry of missing) db.exec(entry.sql)
  })
  return true
}

/**
 * 旧 `rule_sets` 一次性补列（A1 准入配置）：缺 `authority_json` 就补，可空、无默认值。
 *
 * 补出来的 NULL 就是兼容模式（规则集没有准入块），与 `kernel` 读侧 `?? null` 同口径；
 * 真正的历史值仍由投影重建按事实重放，这里只保证「列存在、写入不失败」。
 */
export function upgradeLegacyRuleSets(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'rule_sets')
  if (columns.size === 0) return false
  if (columns.has('authority_json')) return false
  withTx(db, () => {
    db.exec('ALTER TABLE rule_sets ADD COLUMN authority_json TEXT')
  })
  return true
}

/**
 * 旧 `conversations` 补列清单：M9 归档时间 + M11 所属项目 + M47 所属话题（都走上表补列）。
 * 三列都可空、无默认值：老对话按「未归档」/「默认目录」/「没有话题」归一。
 */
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

/**
 * 旧 `conversations` 一次性补列（M9 归档 / M11 项目 / M47 话题）：缺哪列补哪列。
 */
function upgradeLegacyConversations(db: DatabaseSync): boolean {
  const columns = tableColumns(db, 'conversations')
  const missing = CONVERSATIONS_ADDED_COLUMNS.filter((column) => !columns.has(column))
  if (missing.length === 0) return false
  withTx(db, () => {
    for (const column of missing) db.exec(CONVERSATIONS_ADD_COLUMN_SQL[column])
  })
  return true
}

/**
 * M58：`workflows` 补默认档位列。
 *
 * 这张表此前没有补列机制（M58 之前它从没加过列），所以这里按最朴素的补列处理：
 * 老行拿 DDL 默认值 `quick`，与「没有档位」的行为等价。
 */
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

/**
 * 打开（或创建）数据库文件并建好全库 schema：busy_timeout、打开时 integrity_check、
 * 文件库启用 WAL、十三张投影表 + 账本表（全部 IF NOT EXISTS）、
 * 宿主私有 `process_registry`（T13）、旧库 `runs`（M2）/`runtimes`（M3）结构升级与
 * `tasks`（M6 / M6.5）补列、`PRAGMA user_version = SCHEMA_VERSION`。
 *
 * 手写 v1 → v2 迁移已删除：v2 存量数据由 `host/store/import.ts` 写成 `snapshot.imported`
 * 事实后重建投影，因此这里只保证「库结构与当前版本对齐」；结构升级必须在导入事实之前完成，
 * 导入/回填才能写新列。
 *
 * 旧库一次性升级（`upgradeLegacyRuns` / `upgradeLegacyRuntimes`）与 v2 存量迁移
 * （`host/store/import.ts` 的导入根 / 旧聊天表）是 M2/M3 兼容层，只在旧库首次打开时触发；
 * 删除前提是「真实库已完成一次首启、facts 非空」（见 M3 退出记录，M3 不删）。
 *
 * 不设置 foreign_keys：保持连接默认（node:sqlite 默认开启），组合方需要时自行切换；
 * `runs` 升级内部临时关外键并在 `finally` 恢复。
 * `:memory:` 没有 WAL（SQLite 会把 journal_mode 设成 memory），不在此分支处理。
 *
 * @param filePath SQLite 文件路径；`:memory:` 用于测试。
 */
export function openDatabase(filePath: string): DatabaseSync {
  const db = new DatabaseSync(filePath)
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`)
    assertIntegrity(db, filePath)
    if (filePath !== ':memory:') {
      db.prepare('PRAGMA journal_mode = WAL').get()
    }
    // 先建齐缺失的表（旧库已存在的表原样保留），再做 runs 物理升级。
    withTx(db, () => {
      db.exec(SCHEMA_SQL)
    })
    upgradeLegacyRuns(db)
    upgradeLegacyRuntimes(db)
    // M27：智能体补执行配置列（模型 / 思考强度 / 并发 / 权限 / 工作目录 / 环境变量）
    upgradeLegacyAgents(db)
    // M34：阶段表去掉已废弃的旧列（去向 / 交接 / 判定的旧列），需要时整表重建
    upgradeLegacyStagesTable(db)
    // M9 / M11：对话补归档时间与所属项目（只增不改）
    upgradeLegacyConversations(db)
    // M12：卡片补类型列（只增不改；历史行由投影重建按事实归一）
    // M55：`kind` 的 CHECK 放行 `stall` 需要整表重建（SQLite 不能改 CHECK），先重建再补列
    rebuildLegacyCards(db)
    upgradeLegacyCards(db)
    // A1：规则集补准入配置列（只增不改；NULL = 兼容模式）
    upgradeLegacyRuleSets(db)
    // M58：工作流补默认档位列（此前这张表从没补过列，老库一律缺它）
    upgradeLegacyWorkflows(db)
    // M6 / M6.5 / M7：tasks 需要时物理重建（M7 扩展 origin CHECK），否则只补缺列；必须在导入/写入之前完成。
    rebuildLegacyTasks(db)
    upgradeLegacyTasks(db)
    withTx(db, () => {
      // 升级可能删掉旧 runs / tasks 上的索引，这里统一补齐（新建库同样幂等）。
      db.exec(INDEX_SQL)
      db.exec(FACTS_SQL)
      // 宿主私有进程登记表（T13）：不进投影白名单，旧库打开时补齐即可。
      db.exec(PROCESS_REGISTRY_SQL)
      // 命令幂等表（M5）：非投影表，旧库打开时补齐
      db.exec(COMMANDS_SQL)
      // 插件 secret 表（M7）：非投影表，重建不清空；只存密文
      db.exec(PLUGIN_SECRETS_SQL)
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    })
    return db
  } catch (e) {
    // 完整性检查/建表/升级失败：关掉连接再抛，避免锁住数据库文件。
    // 构造函数在 try 之外，进入这里的连接一定还开着，直接关闭即可。
    db.close()
    throw e
  }
}
