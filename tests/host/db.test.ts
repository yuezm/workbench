// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  needsCardsRebuild,
  needsRunsUpgrade,
  needsRuntimesUpgrade,
  needsStagesRebuild,
  needsTaskCommentsRebuild,
  needsTasksRebuild,
  needsTasksUpgrade,
  openDatabase,
  rebuildLegacyCards,
  rebuildLegacyTaskComments,
  rebuildLegacyTasks,
  upgradeLegacyAgents,
  upgradeLegacyCards,
  upgradeLegacyRuns,
  upgradeLegacyRuntimes,
  upgradeLegacyRuleSets,
  upgradeLegacyStagesTable,
  upgradeLegacyWorkflows,
} from '@workbench/host-store/db'
import {
  AGENTS_M27_ADDED_COLUMNS,
  PROJECTION_TABLES,
  RUN_M2_ADDED_COLUMNS,
  RUNTIMES_M3_ADDED_COLUMNS,
  SCHEMA_SQL,
  SCHEMA_VERSION,
  TASKS_M6_ADDED_COLUMNS,
  TASKS_M65_ADDED_COLUMNS,
  TASKS_M7_ADDED_COLUMNS,
  WORKFLOWS_M58_ADDED_COLUMNS,
  tableDdl,
} from '@workbench/host-store/schema'

const LEGACY_RUNTIMES_DDL = `
CREATE TABLE runtimes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  protocol_family TEXT NOT NULL DEFAULT 'dsh' CHECK (protocol_family IN ('dsh')),
  command TEXT NOT NULL DEFAULT 'dsh',
  profile TEXT NOT NULL DEFAULT 'multica',
  permission_mode TEXT NOT NULL DEFAULT 'workspace-write'
    CHECK (permission_mode IN ('read-only','workspace-write','danger-full-access')),
  model TEXT,
  reasoning_effort TEXT,
  workdir TEXT,
  max_concurrent INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_probe_json TEXT,
  created_at TEXT NOT NULL
);`

const LEGACY_RUNS_DDL = `
CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  stage_id TEXT REFERENCES workflow_stages(id) ON DELETE SET NULL,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  runtime_id TEXT REFERENCES runtimes(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  prompt TEXT NOT NULL DEFAULT '',
  output TEXT NOT NULL DEFAULT '',
  error TEXT,
  error_code TEXT,
  exit_code INTEGER,
  session_id TEXT,
  usage_json TEXT,
  duration_ms INTEGER,
  started_at TEXT,
  ended_at TEXT,
  created_at TEXT NOT NULL
);`

/** 失败回滚用例用：去掉 status CHECK，好塞一个新结构不接受的取值。 */
const LEGACY_RUNS_DDL_NO_CHECK = LEGACY_RUNS_DDL.replace(
  "  status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed','cancelled')),",
  '  status TEXT NOT NULL,',
)

const LEGACY_TASKS_DDL = `
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  current_stage_id TEXT REFERENCES workflow_stages(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`

const SEED_AT = '2026-01-01T00:00:00.000Z'
const LEGACY_RUN_COUNT = 15
const LEGACY_EVENT_COUNT = 30

function seedLegacyDatabase(file: string, runsDdl = LEGACY_RUNS_DDL): void {
  const seeded = new DatabaseSync(file)
  try {
    seeded.exec(LEGACY_RUNTIMES_DDL)
    seeded.exec(tableDdl.agents())
    seeded.exec(tableDdl.workflows())
    seeded.exec(tableDdl.stages())
    seeded.exec(tableDdl.tasks())
    seeded.exec(runsDdl)
    seeded.exec(tableDdl.runEvents())

    seeded
      .prepare('INSERT INTO runtimes (id, name, created_at) VALUES (?, ?, ?)')
      .run('rt-1', '旧运行时', SEED_AT)
    seeded
      .prepare('INSERT INTO agents (id, name, runtime_id, created_at) VALUES (?, ?, ?, ?)')
      .run('ag-1', '旧智能体', 'rt-1', SEED_AT)
    seeded
      .prepare('INSERT INTO workflows (id, name, created_at) VALUES (?, ?, ?)')
      .run('wf-1', '旧流程', SEED_AT)
    seeded
      .prepare(
        `INSERT INTO workflow_stages (id, workflow_id, name, position, entry_mode, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run('st-1', 'wf-1', '待办', 0, 'none', SEED_AT)
    seeded
      .prepare(
        `INSERT INTO tasks (id, title, workflow_id, current_stage_id, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('tk-1', '旧任务', 'wf-1', 'st-1', null, SEED_AT, SEED_AT)

    const statuses = ['queued', 'running', 'succeeded', 'failed', 'cancelled']
    const insertRun = seeded.prepare(
      `INSERT INTO runs
         (id, task_id, stage_id, agent_id, runtime_id, status, prompt, output, error, error_code,
          exit_code, session_id, usage_json, duration_ms, started_at, ended_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    const insertEvent = seeded.prepare(
      `INSERT INTO run_events (run_id, seq, type, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    for (let index = 0; index < LEGACY_RUN_COUNT; index += 1) {
      const runId = `run-old-${String(index).padStart(2, '0')}`
      const status = statuses[index % statuses.length]
      insertRun.run(
        runId,
        'tk-1',
        'st-1',
        'ag-1',
        'rt-1',
        status,
        `旧提示词 ${index}`,
        status === 'succeeded' ? `旧输出 ${index}` : '',
        status === 'failed' ? '旧错误' : null,
        status === 'failed' ? 'exit_nonzero' : null,
        status === 'failed' ? 1 : null,
        `sess-${index}`,
        index === 0 ? JSON.stringify({ inputTokens: 1, outputTokens: 2 }) : null,
        index + 100,
        index === 0 ? null : SEED_AT,
        index === 0 ? null : SEED_AT,
        SEED_AT,
      )
      for (let seq = 1; seq <= 2; seq += 1) {
        insertEvent.run(
          runId,
          seq,
          seq === 1 ? 'status' : 'text',
          JSON.stringify({ text: `${runId}-${seq}` }),
          SEED_AT,
        )
      }
    }
  } finally {
    seeded.close()
  }
}

let db: DatabaseSync | null = null
afterEach(() => {
  db?.close()
  db = null
})

function tableNames(d: DatabaseSync): string[] {
  const rows = d
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all() as unknown as Array<{ name: string }>
  return rows.map((row) => row.name).sort()
}

function userVersion(d: DatabaseSync): number {
  return (d.prepare('PRAGMA user_version').get() as unknown as { user_version: number })
    .user_version
}

describe('openDatabase', () => {
  it(':memory: 建全 schema（二十一张投影 + facts / projection_meta + 宿主私有 process_registry、commands、plugin_secrets）并写 user_version', () => {
    db = openDatabase(':memory:')
    expect(tableNames(db)).toEqual([
      'agents',
      'assessments',
      'cards',
      'commands',
      'conversations',
      'event_skips',
      'events',
      'facts',
      'mandates',
      'messages',
      'plugin_secrets',
      'plugin_settings',
      'process_registry',
      'projection_meta',
      'projects',
      'review_reports',
      'rule_fires',
      'rule_sets',
      'run_events',
      'runs',
      'runtimes',
      'task_comments',
      'tasks',
      'threads',
      'workflow_stages',
      'workflows',
    ])
    expect(PROJECTION_TABLES).not.toContain('commands')
    expect(userVersion(db)).toBe(SCHEMA_VERSION)
  })

  it('runs 表不存在（空列集合）：needsRunsUpgrade 返回 false，不触发升级', () => {
    const empty = new DatabaseSync(':memory:')
    try {
      expect(needsRunsUpgrade(empty)).toBe(false)
    } finally {
      empty.close()
    }
  })

  it('runtimes 表不存在（空列集合）：needsRuntimesUpgrade 返回 false，不触发升级', () => {
    const empty = new DatabaseSync(':memory:')
    try {
      expect(needsRuntimesUpgrade(empty)).toBe(false)
    } finally {
      empty.close()
    }
  })

  it('tasks 表不存在（空列集合）：needsTasksUpgrade 返回 false，不触发补列', () => {
    const empty = new DatabaseSync(':memory:')
    try {
      expect(needsTasksUpgrade(empty)).toBe(false)
    } finally {
      empty.close()
    }
  })

  it('M7：表不存在（空列集合）时 needsTasksRebuild / needsStagesRebuild 均返回 false', () => {
    const empty = new DatabaseSync(':memory:')
    try {
      expect(needsTasksRebuild(empty)).toBe(false)
      expect(needsStagesRebuild(empty)).toBe(false)
    } finally {
      empty.close()
    }
  })

  it('M34：旧库 workflow_stages 带已废弃的旧列 → open 时整表重建、旧列消失、行保留', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-stages-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded.exec('ALTER TABLE workflow_stages DROP COLUMN exits_json')
      seeded.exec('ALTER TABLE workflow_stages DROP COLUMN judge_json')
      seeded.exec('ALTER TABLE workflow_stages DROP COLUMN handoffs_json')
      seeded.exec('ALTER TABLE workflow_stages ADD COLUMN on_complete_stage_id TEXT')
      seeded.exec('ALTER TABLE workflow_stages ADD COLUMN gate_max_fails INTEGER')
      // 旧表结构里插入一行，验证补列不影响数据
      seeded
        .prepare(`INSERT INTO workflows (id, name, description, created_at) VALUES (?, ?, '', ?)`)
        .run('wf-1', '旧流程', '2026-01-01T00:00:00.000Z')
      seeded
        .prepare(
          `INSERT INTO workflow_stages
             (id, workflow_id, name, position, entry_mode, on_complete_stage_id, gate_max_fails, created_at)
           VALUES (?, ?, ?, 0, 'none', NULL, 3, ?)`,
        )
        .run('st-1', 'wf-1', '旧阶段', '2026-01-01T00:00:00.000Z')
      seeded
        .prepare(
          `INSERT INTO workflow_stages
             (id, workflow_id, name, position, entry_mode, acceptance_json, created_at)
           VALUES (?, ?, ?, 1, 'agent', ?, ?)`,
        )
        .run('st-2', 'wf-1', '执行阶段', '["pnpm check 退出码 0"]', '2026-01-01T00:00:00.000Z')
      expect(needsStagesRebuild(seeded)).toBe(true)
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(needsStagesRebuild(local)).toBe(false)
      const columns = (
        local.prepare('PRAGMA table_info(workflow_stages)').all() as unknown as Array<{
          name: string
        }>
      ).map((row) => row.name)
      // 七个旧列物理消失，三列新口径就位
      expect(columns).not.toContain('on_complete_stage_id')
      expect(columns).not.toContain('reject_stage_id')
      expect(columns).not.toContain('gate_max_fails')
      expect(columns).toEqual(expect.arrayContaining(['exits_json', 'handoffs_json', 'judge_json']))
      // 行与配置都在：老闸门次数收窄成判定者
      const row = local
        .prepare('SELECT name, exits_json, judge_json FROM workflow_stages')
        .get() as { name: string; exits_json: string; judge_json: string }
      expect(row).toEqual({ name: '旧阶段', exits_json: '{}', judge_json: '{"maxFails":3}' })
      const acceptance = local
        .prepare('SELECT id, acceptance_json FROM workflow_stages ORDER BY position')
        .all() as unknown as Array<{ id: string; acceptance_json: string }>
      expect(acceptance).toEqual([
        { id: 'st-1', acceptance_json: '[]' },
        { id: 'st-2', acceptance_json: '[]' },
      ])
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('旧库 process_registry 缺 owner 列 → open 时 ALTER 补齐，老行 owner 为 NULL', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-registry-owner-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded.exec(`
        CREATE TABLE process_registry (
          run_id TEXT PRIMARY KEY,
          pid INTEGER,
          started_at TEXT NOT NULL
        );`)
      seeded
        .prepare('INSERT INTO process_registry (run_id, pid, started_at) VALUES (?, ?, ?)')
        .run('run-old', 4321, SEED_AT)
      expect(columnNames(seeded, 'process_registry').has('owner')).toBe(false)
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(columnNames(local, 'process_registry').has('owner')).toBe(true)
      expect(
        local
          .prepare('SELECT run_id, pid, owner FROM process_registry WHERE run_id = ?')
          .get('run-old'),
      ).toEqual({ run_id: 'run-old', pid: 4321, owner: null })
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('M9：旧库缺阶段说明 / 对话归档列 → open 时 ALTER 补齐，老行取默认值', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-m9-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded
        .prepare(`INSERT INTO workflows (id, name, description, created_at) VALUES (?, ?, '', ?)`)
        .run('wf-1', '旧流程', SEED_AT)
      seeded
        .prepare(
          `INSERT INTO workflow_stages (id, workflow_id, name, position, entry_mode, created_at)
           VALUES (?, ?, ?, 0, 'none', ?)`,
        )
        .run('st-1', 'wf-1', '旧阶段', SEED_AT)
      seeded
        .prepare(`INSERT INTO runtimes (id, name, executor_key, created_at) VALUES (?, ?, ?, ?)`)
        .run('rt-1', '本机', 'dsh', SEED_AT)
      seeded
        .prepare(`INSERT INTO agents (id, name, runtime_id, created_at) VALUES (?, ?, ?, ?)`)
        .run('ag-1', '助手', 'rt-1', SEED_AT)
      seeded
        .prepare(
          `INSERT INTO conversations (id, title, agent_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run('cv-1', '旧对话', 'ag-1', SEED_AT, SEED_AT)
      seeded.exec('ALTER TABLE workflow_stages DROP COLUMN instructions')
      seeded.exec('ALTER TABLE conversations DROP COLUMN archived_at')
      expect(columnNames(seeded, 'workflow_stages').has('instructions')).toBe(false)
      expect(columnNames(seeded, 'conversations').has('archived_at')).toBe(false)
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(columnNames(local, 'workflow_stages').has('instructions')).toBe(true)
      expect(columnNames(local, 'conversations').has('archived_at')).toBe(true)
      // 老行按默认值归一：说明是空串，归档时间为 null
      expect(
        local.prepare('SELECT name, instructions FROM workflow_stages WHERE id = ?').get('st-1'),
      ).toEqual({ name: '旧阶段', instructions: '' })
      expect(
        local.prepare('SELECT title, archived_at FROM conversations WHERE id = ?').get('cv-1'),
      ).toEqual({ title: '旧对话', archived_at: null })
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('M11：旧库 conversations 缺 project_id → open 时 ALTER 补齐，老对话归默认目录', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-m11-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded
        .prepare(`INSERT INTO runtimes (id, name, executor_key, created_at) VALUES (?, ?, ?, ?)`)
        .run('rt-1', '本机', 'dsh', SEED_AT)
      seeded
        .prepare(`INSERT INTO agents (id, name, runtime_id, created_at) VALUES (?, ?, ?, ?)`)
        .run('ag-1', '助手', 'rt-1', SEED_AT)
      seeded
        .prepare(
          `INSERT INTO conversations (id, title, agent_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run('cv-1', '旧对话', 'ag-1', SEED_AT, SEED_AT)
      seeded.exec('ALTER TABLE conversations DROP COLUMN project_id')
      expect(columnNames(seeded, 'conversations').has('project_id')).toBe(false)
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(columnNames(local, 'conversations').has('project_id')).toBe(true)
      // 老行按默认值归一：没有项目（默认目录）
      expect(
        local.prepare('SELECT title, project_id FROM conversations WHERE id = ?').get('cv-1'),
      ).toEqual({ title: '旧对话', project_id: null })
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('M47：旧库 conversations 缺 thread_id → open 时 ALTER 补齐，老对话按「没有话题」归一', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-m47-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded
        .prepare(`INSERT INTO runtimes (id, name, executor_key, created_at) VALUES (?, ?, ?, ?)`)
        .run('rt-1', '本机', 'dsh', SEED_AT)
      seeded
        .prepare(`INSERT INTO agents (id, name, runtime_id, created_at) VALUES (?, ?, ?, ?)`)
        .run('ag-1', '助手', 'rt-1', SEED_AT)
      seeded
        .prepare(
          `INSERT INTO conversations (id, title, agent_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run('cv-1', '旧对话', 'ag-1', SEED_AT, SEED_AT)
      seeded.exec('ALTER TABLE conversations DROP COLUMN thread_id')
      expect(columnNames(seeded, 'conversations').has('thread_id')).toBe(false)
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(columnNames(local, 'conversations').has('thread_id')).toBe(true)
      // 老行按默认值归一：没挂话题
      expect(
        local.prepare('SELECT title, thread_id FROM conversations WHERE id = ?').get('cv-1'),
      ).toEqual({ title: '旧对话', thread_id: null })
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('upgradeLegacyCards：没有 cards 表时不动（返回 false），有 kind 列时也返回 false', () => {
    const db = new DatabaseSync(':memory:')
    try {
      // 表不存在（正常首启不会出现：SCHEMA_SQL 先建表）：不改结构、不抛错
      expect(upgradeLegacyCards(db)).toBe(false)

      db.exec(SCHEMA_SQL)
      expect(columnNames(db, 'cards').has('kind')).toBe(true)
      // 列已齐：无需补列
      expect(upgradeLegacyCards(db)).toBe(false)
    } finally {
      db.close()
    }
  })
  it('M12：旧库 cards 缺 kind → open 时 ALTER 补齐，老行默认 ask', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-m12-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded.prepare(`PRAGMA foreign_keys = OFF`).get()
      seeded
        .prepare(
          `INSERT INTO cards (id, run_id, title, text, kind, options_json, version, status, delivery, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'card-1',
          'run-1',
          '选一个',
          '',
          'notice',
          '[]',
          1,
          'open',
          'pending',
          SEED_AT,
          SEED_AT,
        )
      seeded.exec('ALTER TABLE cards DROP COLUMN kind')
      expect(columnNames(seeded, 'cards').has('kind')).toBe(false)
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(columnNames(local, 'cards').has('kind')).toBe(true)
      // 补列的默认值是 'ask'；历史信息卡的真实类型由投影重建按事实归一（kernel/project）
      expect(local.prepare('SELECT title, kind FROM cards WHERE id = ?').get('card-1')).toEqual({
        title: '选一个',
        kind: 'ask',
      })
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('M27：旧库 agents 缺执行配置六列 → open 时 ALTER 补齐，老行取默认值', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-m27-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded
        .prepare(`INSERT INTO runtimes (id, name, executor_key, created_at) VALUES (?, ?, ?, ?)`)
        .run('rt-1', '本机', 'dsh', SEED_AT)
      seeded
        .prepare(`INSERT INTO agents (id, name, runtime_id, created_at) VALUES (?, ?, ?, ?)`)
        .run('ag-1', '助手', 'rt-1', SEED_AT)
      for (const column of AGENTS_M27_ADDED_COLUMNS) {
        seeded.exec(`ALTER TABLE agents DROP COLUMN ${column}`)
      }
      expect(columnNames(seeded, 'agents').has('env_json')).toBe(false)
      expect(upgradeLegacyAgents(seeded)).toBe(true)
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      const columns = columnNames(local, 'agents')
      for (const column of AGENTS_M27_ADDED_COLUMNS) {
        expect(columns, column).toContain(column)
      }
      expect(columns.has('max_concurrent')).toBe(true)
      // 补列已齐：再次调用是 no-op
      expect(upgradeLegacyAgents(local)).toBe(false)
      // 老行按默认值归一：模型默认、可写、无环境变量
      expect(
        local
          .prepare(
            `SELECT name, model, reasoning_effort, max_concurrent, permission_mode, env_json
             FROM agents WHERE id = ?`,
          )
          .get('ag-1'),
      ).toEqual({
        name: '助手',
        model: null,
        reasoning_effort: null,
        max_concurrent: 1,
        permission_mode: 'workspace-write',
        env_json: '{}',
      })
      expect(columnNames(local, 'runtimes').has('max_concurrent')).toBe(false)
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('M58：旧库 workflows 缺 default_tier → open 时 ALTER 补齐，老行取 quick', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-m58-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded
        .prepare(`INSERT INTO workflows (id, name, created_at) VALUES (?, ?, ?)`)
        .run('wf-1', '旧流程', SEED_AT)
      for (const column of WORKFLOWS_M58_ADDED_COLUMNS) {
        seeded.exec(`ALTER TABLE workflows DROP COLUMN ${column}`)
      }
      expect(columnNames(seeded, 'workflows').has('default_tier')).toBe(false)
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(columnNames(local, 'workflows')).toContain('default_tier')
      // 老行取默认值 `quick`：与没有档位时行为一致（不过滤任何阶段）
      expect(local.prepare('SELECT default_tier FROM workflows WHERE id = ?').get('wf-1')).toEqual({
        default_tier: 'quick',
      })
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('upgradeLegacyWorkflows：没有 workflows 表时不动（返回 false），列已齐时也返回 false', () => {
    const empty = new DatabaseSync(':memory:')
    try {
      expect(upgradeLegacyWorkflows(empty)).toBe(false)
      empty.exec(SCHEMA_SQL)
      expect(upgradeLegacyWorkflows(empty)).toBe(false)
    } finally {
      empty.close()
    }
  })

  it('upgradeLegacyAgents：没有 agents 表时不动（返回 false）', () => {
    const empty = new DatabaseSync(':memory:')
    try {
      expect(upgradeLegacyAgents(empty)).toBe(false)
    } finally {
      empty.close()
    }
  })

  it('不动 foreign_keys：保持连接默认（node:sqlite 默认开启外键约束）', () => {
    db = openDatabase(':memory:')
    const rows = db.prepare('PRAGMA foreign_keys').all() as unknown as Array<{
      foreign_keys: number
    }>
    expect(rows[0]?.foreign_keys).toBe(1)
  })

  it('外键约束生效：引用不存在的运行时被拒绝', () => {
    db = openDatabase(':memory:')
    expect(() =>
      db!
        .prepare('INSERT INTO agents (id, name, runtime_id, created_at) VALUES (?, ?, ?, ?)')
        .run('ag1', 'agent', 'missing-runtime', '2026-01-01T00:00:00.000Z'),
    ).toThrow()
  })

  it('已有 v2 旧库：不重建、不清数据，user_version 保持当前版本', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-legacy-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded.exec('PRAGMA user_version = 2')
      seeded
        .prepare('INSERT INTO runtimes (id, name, executor_key, created_at) VALUES (?, ?, ?, ?)')
        .run('rt1', '旧运行时', 'dsh', '2026-01-01T00:00:00.000Z')
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(tableNames(local)).toEqual([
        'agents',
        'assessments',
        'cards',
        'commands',
        'conversations',
        'event_skips',
        'events',
        'facts',
        'mandates',
        'messages',
        'plugin_secrets',
        'plugin_settings',
        'process_registry',
        'projection_meta',
        'projects',
        'review_reports',
        'rule_fires',
        'rule_sets',
        'run_events',
        'runs',
        'runtimes',
        'task_comments',
        'tasks',
        'threads',
        'workflow_stages',
        'workflows',
      ])
      expect(
        (local.prepare('SELECT COUNT(*) AS n FROM runtimes').get() as unknown as { n: number }).n,
      ).toBe(1)
      // 非投影表补齐不动数据：commands 建出来且为空，事实与投影元信息不被触发重建
      expect(countOf(local, 'commands')).toBe(0)
      expect(countOf(local, 'facts')).toBe(0)
      expect(countOf(local, 'projection_meta')).toBe(0)
      expect(userVersion(local)).toBe(SCHEMA_VERSION)
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('结构已是 v2 但版本号落后：补索引与版本号，数据保留', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-version-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded.exec('PRAGMA user_version = 0')
      seeded
        .prepare('INSERT INTO runtimes (id, name, executor_key, created_at) VALUES (?, ?, ?, ?)')
        .run('rt1', '旧运行时', 'dsh', '2026-01-01T00:00:00.000Z')
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(userVersion(local)).toBe(SCHEMA_VERSION)
      expect(
        (local.prepare('SELECT COUNT(*) AS n FROM runtimes').get() as unknown as { n: number }).n,
      ).toBe(1)
      expect(
        (
          local
            .prepare(
              "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_tasks_workflow'",
            )
            .get() as unknown as { name: string } | undefined
        )?.name,
      ).toBe('idx_tasks_workflow')
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('重复打开幂等：账本表与已有事实保留', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-reopen-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      const first = openDatabase(file)
      try {
        first
          .prepare('INSERT INTO facts (type, actor_json, at, payload) VALUES (?, ?, ?, ?)')
          .run('task.created', '{}', '2026-01-01T00:00:00.000Z', '{}')
      } finally {
        first.close()
      }
      const second = openDatabase(file)
      try {
        expect(
          (second.prepare('SELECT COUNT(*) AS n FROM facts').get() as unknown as { n: number }).n,
        ).toBe(1)
      } finally {
        second.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('文件库启用 WAL 并设置 busy_timeout', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-wal-'))
    const file = path.join(root, 'workbench.db')
    const local = openDatabase(file)
    try {
      expect(
        (local.prepare('PRAGMA journal_mode').get() as unknown as { journal_mode: string })
          .journal_mode,
      ).toBe('wal')
      expect(
        (local.prepare('PRAGMA busy_timeout').get() as unknown as { timeout: number }).timeout,
      ).toBe(5000)
      expect(
        (local.prepare('PRAGMA integrity_check').get() as unknown as { integrity_check: string })
          .integrity_check,
      ).toBe('ok')
      // WAL 真正落盘：建表写入后主库旁应有 -wal 侧车
      expect(existsSync(`${file}-wal`)).toBe(true)
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('完整性检查失败：关闭连接并抛出可读错误', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-corrupt-'))
    const file = path.join(root, 'workbench.db')
    const seeded = new DatabaseSync(file)
    const pageSize = (seeded.prepare('PRAGMA page_size').get() as unknown as { page_size: number })
      .page_size
    try {
      seeded.exec('CREATE TABLE payload (id INTEGER PRIMARY KEY, body TEXT NOT NULL)')
      const insert = seeded.prepare('INSERT INTO payload (body) VALUES (?)')
      seeded.exec('BEGIN')
      for (let i = 0; i < 200; i++) insert.run('x'.repeat(300))
      seeded.exec('COMMIT')
    } finally {
      seeded.close()
    }
    // 只破坏最后一个数据页（文件头与 schema 页保持合法）：仍能打开，但 integrity_check 必然非 ok
    const buf = readFileSync(file)
    for (let i = buf.length - pageSize + 12; i < buf.length; i++) buf[i] = 0xab
    writeFileSync(file, buf)

    try {
      expect(() => openDatabase(file)).toThrow(/数据库完整性检查失败/)
      // 抛错前连接已关闭：Windows 上句柄未释放时删除会 EBUSY
      expect(() => rmSync(file, { force: true })).not.toThrow()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

/** 旧库 `runs` 的业务列（升级后必须逐列保留）。 */
const LEGACY_RUN_BUSINESS_COLUMNS = `id, task_id, stage_id, agent_id, runtime_id, status, prompt,
  output, error, error_code, exit_code, session_id, usage_json, duration_ms, started_at, ended_at, created_at`

const columnNames = (connection: DatabaseSync, table: string): Set<string> =>
  new Set(
    (
      connection.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<{ name: string }>
    ).map((row) => row.name),
  )

const countOf = (connection: DatabaseSync, table: string): number =>
  (connection.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as unknown as { n: number }).n

/** 列结构指纹（名 / 类型 / NOT NULL / 默认值 / 主键）：升级后必须与新库 DDL 逐列一致。 */
const columnShape = (connection: DatabaseSync, table: string): string[] =>
  (
    connection.prepare(`PRAGMA table_info(${table})`).all() as unknown as Array<
      Record<string, unknown>
    >
  ).map((row) => [row.name, row.type, row.notnull, row.dflt_value, row.pk].map(String).join('|'))

function seedLegacyTasksDatabase(file: string): void {
  const seeded = new DatabaseSync(file)
  try {
    // 阶段的外键链：workflow_stages.agent_id → agents → runtimes
    seeded.exec(tableDdl.runtimes())
    seeded.exec(tableDdl.agents())
    seeded.exec(tableDdl.workflows())
    seeded.exec(tableDdl.stages())
    seeded.exec(LEGACY_TASKS_DDL)
    seeded
      .prepare('INSERT INTO workflows (id, name, created_at) VALUES (?, ?, ?)')
      .run('wf-1', '旧流程', SEED_AT)
    seeded
      .prepare(
        `INSERT INTO workflow_stages (id, workflow_id, name, position, entry_mode, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run('st-1', 'wf-1', '待办', 0, 'none', SEED_AT)
    seeded
      .prepare(
        `INSERT INTO tasks (id, title, description, workflow_id, current_stage_id, status,
                            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('tk-1', '旧任务', '旧描述', 'wf-1', 'st-1', 'active', SEED_AT, SEED_AT)
  } finally {
    seeded.close()
  }
}

describe('openDatabase：旧库 runs 结构升级（M2 一次性物理迁移）', () => {
  it('缺 M2 列：重建 runs，15 行数据与 run_events 原样保留，新结构可写新行', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-runs-upgrade-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      seedLegacyDatabase(file)

      // 升级前快照：业务列与事件逐行记录
      const before = new DatabaseSync(file)
      let businessBefore: unknown[]
      let eventsBefore: unknown[]
      try {
        businessBefore = before
          .prepare(`SELECT ${LEGACY_RUN_BUSINESS_COLUMNS} FROM runs ORDER BY id`)
          .all()
        eventsBefore = before
          .prepare(
            'SELECT run_id, seq, type, payload_json, created_at FROM run_events ORDER BY run_id, seq',
          )
          .all()
        expect(columnNames(before, 'runs').has('purpose')).toBe(false)
      } finally {
        before.close()
      }

      db = openDatabase(file)
      const migratedColumns = columnNames(db, 'runs')
      for (const column of RUN_M2_ADDED_COLUMNS) {
        expect(migratedColumns, column).toContain(column)
      }
      expect(migratedColumns.has('task_id')).toBe(true)

      // 旧业务列逐行保留
      expect(
        db.prepare(`SELECT ${LEGACY_RUN_BUSINESS_COLUMNS} FROM runs ORDER BY id`).all(),
      ).toEqual(businessBefore)
      const defaults = db
        .prepare(
          `SELECT purpose, conversation_id, rule_id, rules_version, executor_key, thread_id, cwd,
                  access, skill, prompt_ref, event_ids_json, hops, turn, resume_session_id,
                  thread_context_ref, queue_seq, lease_id, attempt, attempts, lease_until,
                  not_before, deadline_at, cancel_requested
           FROM runs ORDER BY id`,
        )
        .all() as unknown as Array<Record<string, unknown>>
      expect(defaults).toHaveLength(LEGACY_RUN_COUNT)
      for (const row of defaults) {
        expect(row).toEqual({
          purpose: 'stage',
          conversation_id: null,
          rule_id: null,
          rules_version: 0,
          executor_key: '',
          thread_id: null,
          cwd: '',
          access: 'edit',
          skill: null,
          prompt_ref: null,
          event_ids_json: '[]',
          hops: 0,
          turn: 1,
          resume_session_id: null,
          thread_context_ref: null,
          queue_seq: 0,
          lease_id: null,
          attempt: 1,
          attempts: 0,
          lease_until: null,
          not_before: null,
          deadline_at: null,
          cancel_requested: 0,
        })
      }

      // run_events 不动
      expect(countOf(db, 'run_events')).toBe(LEGACY_EVENT_COUNT)
      expect(
        db
          .prepare(
            'SELECT run_id, seq, type, payload_json, created_at FROM run_events ORDER BY run_id, seq',
          )
          .all(),
      ).toEqual(eventsBefore)
      expect(tableNames(db)).not.toContain('runs_m2_upgrade')

      // 新结构可写：task_id 可空、status 接受 waiting、purpose 有默认值
      db.prepare('INSERT INTO runs (id, status, created_at) VALUES (?, ?, ?)').run(
        'run-new',
        'waiting',
        SEED_AT,
      )
      expect(db.prepare('SELECT * FROM runs WHERE id = ?').get('run-new')).toMatchObject({
        id: 'run-new',
        task_id: null,
        purpose: 'stage',
        status: 'waiting',
      })
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      db.close()
      db = null

      // 幂等：已升级库再次打开 no-op，行数/内容不变
      const again = openDatabase(file)
      try {
        expect(countOf(again, 'runs')).toBe(LEGACY_RUN_COUNT + 1)
        expect(countOf(again, 'run_events')).toBe(LEGACY_EVENT_COUNT)
        expect(columnNames(again, 'runs').has('purpose')).toBe(true)
        expect(tableNames(again)).not.toContain('runs_m2_upgrade')
      } finally {
        again.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('升级失败整体回滚：旧 runs 结构、数据与事件原样保留', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-runs-rollback-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      seedLegacyDatabase(file, LEGACY_RUNS_DDL_NO_CHECK)
      const raw = new DatabaseSync(file)
      try {
        raw.prepare("UPDATE runs SET status = 'legacy_bad' WHERE id = 'run-old-00'").run()
      } finally {
        raw.close()
      }

      expect(() => openDatabase(file)).toThrow(/CHECK constraint failed/i)

      const inspect = new DatabaseSync(file)
      try {
        // 旧结构仍在（没有 purpose 列），数据未被破坏、临时表随事务回滚
        expect(columnNames(inspect, 'runs').has('purpose')).toBe(false)
        expect(countOf(inspect, 'runs')).toBe(LEGACY_RUN_COUNT)
        expect(countOf(inspect, 'run_events')).toBe(LEGACY_EVENT_COUNT)
        expect(
          (
            inspect.prepare("SELECT status FROM runs WHERE id = 'run-old-00'").get() as unknown as {
              status: string
            }
          ).status,
        ).toBe('legacy_bad')
        expect(tableNames(inspect)).not.toContain('runs_m2_upgrade')
      } finally {
        inspect.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('openDatabase：旧库 runtimes 结构升级（M3 一次性物理迁移）', () => {
  it('缺 M3 列：重建 runtimes，协议族回填执行器键、args_template 空串、智能体外键保留', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-runtimes-upgrade-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      const seeded = new DatabaseSync(file)
      try {
        seeded.exec(LEGACY_RUNTIMES_DDL)
        seeded.exec(tableDdl.agents())
        seeded
          .prepare('INSERT INTO runtimes (id, name, created_at) VALUES (?, ?, ?)')
          .run('rt-1', '旧运行时', SEED_AT)
        seeded
          .prepare('INSERT INTO agents (id, name, runtime_id, created_at) VALUES (?, ?, ?, ?)')
          .run('ag-1', '旧智能体', 'rt-1', SEED_AT)
      } finally {
        seeded.close()
      }

      const inspect = new DatabaseSync(file)
      try {
        expect(needsRuntimesUpgrade(inspect)).toBe(true)
        for (const column of RUNTIMES_M3_ADDED_COLUMNS) {
          expect(columnNames(inspect, 'runtimes').has(column), column).toBe(false)
        }
      } finally {
        inspect.close()
      }

      db = openDatabase(file)
      try {
        expect(needsRuntimesUpgrade(db)).toBe(false)
        expect(
          db.prepare('SELECT executor_key, args_template FROM runtimes WHERE id = ?').get('rt-1'),
        ).toEqual({ executor_key: 'dsh', args_template: '' })
        expect(db.prepare('SELECT runtime_id FROM agents WHERE id = ?').get('ag-1')).toEqual({
          runtime_id: 'rt-1',
        })
        expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
        expect(tableNames(db)).not.toContain('runtimes_m3_upgrade')
      } finally {
        db.close()
        db = null
      }

      const again = openDatabase(file)
      try {
        expect(countOf(again, 'runtimes')).toBe(1)
        expect(tableNames(again)).not.toContain('runtimes_m3_upgrade')
      } finally {
        again.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('openDatabase：旧库 tasks 结构升级（M6 / M6.5 / M7 一次性物理重建）', () => {
  it('缺 M6/M6.5/M7 列：重建后旧行 origin=manual、线程与交接列为 null，列结构与新库逐列一致，且新行可写', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-tasks-upgrade-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      seedLegacyTasksDatabase(file)

      const before = new DatabaseSync(file)
      try {
        expect(needsTasksUpgrade(before)).toBe(true)
        expect(needsTasksRebuild(before)).toBe(true)
        for (const column of [
          ...TASKS_M6_ADDED_COLUMNS,
          ...TASKS_M65_ADDED_COLUMNS,
          ...TASKS_M7_ADDED_COLUMNS,
        ]) {
          expect(columnNames(before, 'tasks').has(column), column).toBe(false)
        }
      } finally {
        before.close()
      }

      db = openDatabase(file)
      try {
        expect(needsTasksUpgrade(db)).toBe(false)
        expect(needsTasksRebuild(db)).toBe(false)
        const columns = columnNames(db, 'tasks')
        for (const column of [
          ...TASKS_M6_ADDED_COLUMNS,
          ...TASKS_M65_ADDED_COLUMNS,
          ...TASKS_M7_ADDED_COLUMNS,
        ]) {
          expect(columns, column).toContain(column)
        }

        expect(
          db
            .prepare(
              `SELECT id, title, description, workflow_id, current_stage_id, archived_at,
                      created_at, updated_at
               FROM tasks ORDER BY id`,
            )
            .all(),
        ).toEqual([
          {
            id: 'tk-1',
            title: '旧任务',
            description: '旧描述',
            workflow_id: 'wf-1',
            current_stage_id: 'st-1',
            archived_at: null,
            created_at: SEED_AT,
            updated_at: SEED_AT,
          },
        ])
        // 旧行按默认值补来源列与线程两列
        expect(
          db
            .prepare(
              `SELECT origin, rule_id, external_ref, labels_json, thread_id, parent_task_id,
                      handoff_from_task_id, handoff_from_stage_id
               FROM tasks WHERE id = ?`,
            )
            .get('tk-1'),
        ).toEqual({
          origin: 'manual',
          rule_id: null,
          external_ref: null,
          labels_json: '[]',
          thread_id: null,
          parent_task_id: null,
          handoff_from_task_id: null,
          handoff_from_stage_id: null,
        })

        // 物理重建后列结构与新建库 DDL 逐列一致（含列顺序；代码全部按列名读写，顺序只是重建产物）
        const fresh = new DatabaseSync(':memory:')
        try {
          fresh.exec(SCHEMA_SQL)
          expect(columnShape(db, 'tasks')).toEqual(columnShape(fresh, 'tasks'))
        } finally {
          fresh.close()
        }

        // 新结构可写：来源四列与线程两列落库，非法来源被 CHECK 拒绝
        db.prepare(
          `INSERT INTO tasks (id, title, workflow_id, origin, rule_id, external_ref, labels_json,
                              thread_id, parent_task_id, created_at, updated_at)
           VALUES (?, ?, ?, 'rule', 'rule-1', 'issue-1', '["bug"]', 'th-1', 'tk-parent', ?, ?)`,
        ).run('tk-rule', '规则任务', 'wf-1', SEED_AT, SEED_AT)
        expect(
          db
            .prepare(
              `SELECT origin, rule_id, external_ref, labels_json, thread_id, parent_task_id
               FROM tasks WHERE id = ?`,
            )
            .get('tk-rule'),
        ).toEqual({
          origin: 'rule',
          rule_id: 'rule-1',
          external_ref: 'issue-1',
          labels_json: '["bug"]',
          thread_id: 'th-1',
          parent_task_id: 'tk-parent',
        })
        expect(() =>
          db!.prepare("UPDATE tasks SET origin = 'agent' WHERE id = 'tk-1'").run(),
        ).toThrow()
        expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      } finally {
        db.close()
        db = null
      }

      // 幂等：已补齐的库再次打开 no-op，行数与列不变
      const again = openDatabase(file)
      try {
        expect(needsTasksUpgrade(again)).toBe(false)
        expect(countOf(again, 'tasks')).toBe(2)
        expect(columnNames(again, 'tasks').has('labels_json')).toBe(true)
        expect(columnNames(again, 'tasks').has('thread_id')).toBe(true)
      } finally {
        again.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('只缺 M6.5 / M7 列：按新结构重建，M6 来源列与既有数据原样保留', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-tasks-m65-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      seedLegacyTasksDatabase(file)
      const raw = new DatabaseSync(file)
      try {
        raw.exec("ALTER TABLE tasks ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual'")
        raw.exec('ALTER TABLE tasks ADD COLUMN rule_id TEXT')
        raw.exec('ALTER TABLE tasks ADD COLUMN external_ref TEXT')
        raw.exec("ALTER TABLE tasks ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]'")
        raw.prepare("UPDATE tasks SET labels_json = '[\"legacy\"]' WHERE id = 'tk-1'").run()
      } finally {
        raw.close()
      }

      const inspect = new DatabaseSync(file)
      try {
        expect(needsTasksUpgrade(inspect)).toBe(true)
        expect(columnNames(inspect, 'tasks').has('thread_id')).toBe(false)
        expect(columnNames(inspect, 'tasks').has('origin')).toBe(true)
      } finally {
        inspect.close()
      }

      db = openDatabase(file)
      try {
        expect(needsTasksUpgrade(db)).toBe(false)
        expect(
          db
            .prepare(
              `SELECT origin, labels_json, thread_id, parent_task_id FROM tasks WHERE id = 'tk-1'`,
            )
            .get(),
        ).toEqual({
          origin: 'manual',
          labels_json: '["legacy"]',
          thread_id: null,
          parent_task_id: null,
        })
        const fresh = new DatabaseSync(':memory:')
        try {
          fresh.exec(SCHEMA_SQL)
          expect(columnShape(db, 'tasks')).toEqual(columnShape(fresh, 'tasks'))
        } finally {
          fresh.close()
        }
        expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      } finally {
        db.close()
        db = null
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('部分列已存在（M7 交接列缺失）：仍按新结构重建，缺失列补齐', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-tasks-partial-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      seedLegacyTasksDatabase(file)
      const raw = new DatabaseSync(file)
      try {
        raw.exec("ALTER TABLE tasks ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]'")
      } finally {
        raw.close()
      }

      const inspect = new DatabaseSync(file)
      try {
        expect(needsTasksUpgrade(inspect)).toBe(true)
      } finally {
        inspect.close()
      }

      db = openDatabase(file)
      try {
        expect(needsTasksUpgrade(db)).toBe(false)
        const columns = columnNames(db, 'tasks')
        for (const column of [...TASKS_M6_ADDED_COLUMNS, ...TASKS_M65_ADDED_COLUMNS]) {
          expect(columns, column).toContain(column)
        }
        expect(
          db
            .prepare(
              'SELECT origin, labels_json, thread_id, parent_task_id FROM tasks WHERE id = ?',
            )
            .get('tk-1'),
        ).toEqual({ origin: 'manual', labels_json: '[]', thread_id: null, parent_task_id: null })
      } finally {
        db.close()
        db = null
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('补列失败（异常库：M7 交接列已在、M6 缺）：整体回滚，旧结构与数据原样保留', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-tasks-rollback-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      // 大小写同名残留列 `LABELS_JSON`。SQLite 列名大小写不敏感，补 `labels_json` 时会撞
      // duplicate column，用来验证「后一条 ALTER 失败 → 前面已成功的补列一起回滚」。
      const seeded = new DatabaseSync(file)
      try {
        seeded.exec(tableDdl.workflows())
        seeded.exec(tableDdl.stages())
        seeded.exec(tableDdl.tasks())
        for (const column of ['origin', 'rule_id', 'external_ref', 'labels_json']) {
          seeded.exec(`ALTER TABLE tasks DROP COLUMN ${column}`)
        }
        seeded.exec("ALTER TABLE tasks ADD COLUMN LABELS_JSON TEXT NOT NULL DEFAULT '[]'")
        // 弱引用：只备好被引用的表结构，不插阶段行
        seeded.exec('PRAGMA foreign_keys = OFF')
        seeded
          .prepare(
            `INSERT INTO tasks (id, title, description, workflow_id, current_stage_id, created_at, updated_at)
             VALUES ('tk-1', '旧任务', '', 'wf-1', 'st-1', ?, ?)`,
          )
          .run(SEED_AT, SEED_AT)
      } finally {
        seeded.close()
      }

      const inspectBefore = new DatabaseSync(file)
      try {
        expect(needsTasksRebuild(inspectBefore)).toBe(false)
        expect(needsTasksUpgrade(inspectBefore)).toBe(true)
      } finally {
        inspectBefore.close()
      }

      expect(() => openDatabase(file)).toThrow(/duplicate column name/i)

      const inspect = new DatabaseSync(file)
      try {
        const columns = columnNames(inspect, 'tasks')
        expect(columns.has('origin')).toBe(false)
        expect(columns.has('rule_id')).toBe(false)
        expect(columns.has('external_ref')).toBe(false)
        expect(columns.has('LABELS_JSON')).toBe(true)
        expect(columns.has('handoff_from_task_id')).toBe(true)
        expect(columns.has('handoff_from_stage_id')).toBe(true)
        expect(countOf(inspect, 'tasks')).toBe(1)
        expect(inspect.prepare('SELECT title FROM tasks WHERE id = ?').get('tk-1')).toEqual({
          title: '旧任务',
        })
      } finally {
        inspect.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('M34：旧库 tasks 带已废弃的 stage_fails → open 时整表重建、列消失、行保留', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-tasks-m34-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      const seeded = new DatabaseSync(file)
      try {
        seeded.exec(SCHEMA_SQL)
        seeded.exec('ALTER TABLE tasks ADD COLUMN stage_fails INTEGER NOT NULL DEFAULT 0')
        seeded
          .prepare(`INSERT INTO workflows (id, name, description, created_at) VALUES (?, ?, '', ?)`)
          .run('wf-1', '旧流程', SEED_AT)
        seeded
          .prepare(
            `INSERT INTO tasks (id, title, description, workflow_id, current_stage_id, archived_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          // current_stage_id 留空：阶段行是弱引用，省掉一层外键准备
          .run('tk-1', '旧任务', '', 'wf-1', null, null, SEED_AT, SEED_AT)
        seeded.exec('UPDATE tasks SET stage_fails = 3')
        expect(needsTasksRebuild(seeded)).toBe(true)
      } finally {
        seeded.close()
      }

      const local = openDatabase(file)
      try {
        expect(needsTasksRebuild(local)).toBe(false)
        expect(columnNames(local, 'tasks').has('stage_fails')).toBe(false)
        expect((local.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n).toBe(1)
      } finally {
        local.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('openDatabase：旧库升级遇外键已关（foreignKeys=false）', () => {
  it('upgradeLegacyRuns：外键已关时不切换、仍完成重建，并保持外键关闭', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-fk-runs-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      seedLegacyDatabase(file)
      const raw = new DatabaseSync(file)
      try {
        raw.exec('PRAGMA foreign_keys = OFF')
        expect(upgradeLegacyRuns(raw)).toBe(true)
        expect(
          (raw.prepare('PRAGMA foreign_keys').get() as unknown as { foreign_keys: number })
            .foreign_keys,
        ).toBe(0)
        expect(columnNames(raw, 'runs').has('purpose')).toBe(true)
        expect(countOf(raw, 'runs')).toBe(LEGACY_RUN_COUNT)
      } finally {
        raw.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('upgradeLegacyRuntimes：外键已关时仍完成重建并保持外键关闭', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-fk-runtimes-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      seedLegacyDatabase(file)
      const raw = new DatabaseSync(file)
      try {
        raw.exec('PRAGMA foreign_keys = OFF')
        expect(upgradeLegacyRuntimes(raw)).toBe(true)
        expect(
          (raw.prepare('PRAGMA foreign_keys').get() as unknown as { foreign_keys: number })
            .foreign_keys,
        ).toBe(0)
        expect(columnNames(raw, 'runtimes').has('executor_key')).toBe(true)
        expect(countOf(raw, 'runtimes')).toBe(1)
      } finally {
        raw.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('rebuildLegacyTasks：外键已关时仍完成物理重建并保持外键关闭', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-fk-tasks-'))
    const file = path.join(root, 'ai-workflow.db')
    try {
      seedLegacyTasksDatabase(file)
      const raw = new DatabaseSync(file)
      try {
        raw.exec('PRAGMA foreign_keys = OFF')
        expect(rebuildLegacyTasks(raw)).toBe(true)
        expect(
          (raw.prepare('PRAGMA foreign_keys').get() as unknown as { foreign_keys: number })
            .foreign_keys,
        ).toBe(0)
        expect(columnNames(raw, 'tasks').has('handoff_from_task_id')).toBe(true)
        expect(countOf(raw, 'tasks')).toBe(1)
      } finally {
        raw.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('openDatabase：一次性升级的边角（cards / rule_sets / stages 旧值）', () => {
  it('needsCardsRebuild：没有 cards 表时判 false（读不到建表 SQL 不等于要重建）', () => {
    const db = new DatabaseSync(':memory:')
    try {
      expect(needsCardsRebuild(db)).toBe(false)
    } finally {
      db.close()
    }
  })

  it('upgradeLegacyCards：缺列补一次、补齐后不再改；没有表直接 false', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec('CREATE TABLE cards (id TEXT PRIMARY KEY, run_id TEXT)')
      expect(upgradeLegacyCards(db)).toBe(true)
      const columns = columnNames(db, 'cards')
      expect(columns.has('kind')).toBe(true)
      expect(columns.has('delivery_refs_json')).toBe(true)
      expect(columns.has('option_actions_json')).toBe(true)
      // 第二次：列齐了，什么都不做
      expect(upgradeLegacyCards(db)).toBe(false)
    } finally {
      db.close()
    }

    const empty = new DatabaseSync(':memory:')
    try {
      expect(upgradeLegacyCards(empty)).toBe(false)
    } finally {
      empty.close()
    }
  })

  it('rebuildLegacyCards：kind 的 CHECK 不含 stall → 重建后放行 stall，外键保持关闭', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(`
        CREATE TABLE cards (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL,
          title TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'ask' CHECK (kind IN ('ask','notice')),
          status TEXT NOT NULL CHECK (status IN ('open','answered','resolved')),
          delivery TEXT NOT NULL CHECK (delivery IN ('pending','delivered','failed')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );`)
      db.prepare(
        `INSERT INTO cards (id, run_id, title, kind, status, delivery, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('c-1', 'r-1', '旧卡', 'notice', 'answered', 'delivered', SEED_AT, SEED_AT)
      expect(needsCardsRebuild(db)).toBe(true)
      db.exec('PRAGMA foreign_keys = OFF')

      expect(rebuildLegacyCards(db)).toBe(true)
      const sql = (
        db
          .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'cards'")
          .get() as { sql: string } | undefined
      )?.sql
      expect(sql).toContain("'stall'")
      expect(countOf(db, 'cards')).toBe(1)
      // 行还在，老列值原样保留（没共享的列由新表默认值补）
      expect(db.prepare('SELECT kind, status FROM cards WHERE id = ?').get('c-1')).toEqual({
        kind: 'notice',
        status: 'answered',
      })
      // 外键本来就是关的：不切换、也不在收尾时打开
      expect(
        (db.prepare('PRAGMA foreign_keys').get() as unknown as { foreign_keys: number })
          .foreign_keys,
      ).toBe(0)
      // 重建过的库不再需要重建
      expect(needsCardsRebuild(db)).toBe(false)
      expect(rebuildLegacyCards(db)).toBe(false)
    } finally {
      db.close()
    }
  })

  it('M57：run_id 仍带 NOT NULL → 重建后放行 NULL，老行原样搬过去', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(`
        CREATE TABLE cards (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
          task_id TEXT,
          title TEXT NOT NULL,
          text TEXT NOT NULL DEFAULT '',
          kind TEXT NOT NULL DEFAULT 'ask' CHECK (kind IN ('ask','notice','stall')),
          options_json TEXT NOT NULL DEFAULT '[]',
          version INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL CHECK (status IN ('open','answered','resolved')),
          delivery TEXT NOT NULL CHECK (delivery IN ('pending','delivered','failed')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );`)
      db.exec('CREATE TABLE runs (id TEXT PRIMARY KEY)')
      db.prepare('INSERT INTO runs (id) VALUES (?)').run('r-1')
      db.prepare(
        `INSERT INTO cards (id, run_id, title, kind, status, delivery, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('c-1', 'r-1', '旧卡', 'stall', 'open', 'delivered', SEED_AT, SEED_AT)
      expect(needsCardsRebuild(db)).toBe(true)

      expect(rebuildLegacyCards(db)).toBe(true)
      // 老行还在，run 归属原样搬过去
      expect(db.prepare('SELECT run_id, kind FROM cards WHERE id = ?').get('c-1')).toEqual({
        run_id: 'r-1',
        kind: 'stall',
      })
      db.prepare(
        `INSERT INTO cards (id, run_id, task_id, title, kind, status, delivery, created_at, updated_at)
         VALUES (?, NULL, ?, ?, 'stall', 'open', 'pending', ?, ?)`,
      ).run('c-2', 'tk-1', '轮到你：人工验收', SEED_AT, SEED_AT)
      expect(db.prepare('SELECT run_id FROM cards WHERE id = ?').get('c-2')).toEqual({
        run_id: null,
      })
      // 重建过的库不再需要重建
      expect(needsCardsRebuild(db)).toBe(false)
      expect(rebuildLegacyCards(db)).toBe(false)
    } finally {
      db.close()
    }
  })

  it('upgradeLegacyRuleSets：没有表 / 缺 authority_json / 已具备三种状态', () => {
    const db = new DatabaseSync(':memory:')
    try {
      expect(upgradeLegacyRuleSets(db)).toBe(false)
      db.exec(`CREATE TABLE rule_sets (
        id TEXT PRIMARY KEY CHECK (id = 'current'),
        version INTEGER NOT NULL,
        replaced_at TEXT NOT NULL,
        rules_json TEXT NOT NULL DEFAULT '[]'
      );`)
      expect(upgradeLegacyRuleSets(db)).toBe(true)
      expect(columnNames(db, 'rule_sets').has('authority_json')).toBe(true)
      // 补出来的列没有默认值：兼容模式（没有准入块）
      expect(db.prepare("SELECT authority_json FROM rule_sets WHERE id = 'current'").get()).toBe(
        undefined,
      )
      expect(upgradeLegacyRuleSets(db)).toBe(false)
    } finally {
      db.close()
    }
  })

  it('upgradeLegacyStagesTable：旧列的出口 / 超时 / 验收按旧列现算，外键保持关闭', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(tableDdl.workflows())
      db.exec(tableDdl.stages())
      db.exec('ALTER TABLE workflow_stages DROP COLUMN exits_json')
      db.exec('ALTER TABLE workflow_stages DROP COLUMN judge_json')
      db.exec('ALTER TABLE workflow_stages DROP COLUMN handoffs_json')
      db.exec('ALTER TABLE workflow_stages ADD COLUMN on_complete_stage_id TEXT')
      db.exec('ALTER TABLE workflow_stages ADD COLUMN gate_max_fails INTEGER')
      db.exec('ALTER TABLE workflow_stages ADD COLUMN reject_stage_id TEXT')
      db.exec('PRAGMA foreign_keys = OFF')
      db.prepare(
        `INSERT INTO workflows (id, name, description, created_at) VALUES (?, ?, '', ?)`,
      ).run('wf-1', '旧流程', SEED_AT)
      db.prepare(
        `INSERT INTO workflow_stages
           (id, workflow_id, name, position, entry_mode, on_complete_stage_id, gate_max_fails,
            run_timeout_ms, instructions, acceptance_json, created_at)
         VALUES (?, ?, ?, 0, 'agent', ?, 2, 600000, '照做', '["门禁绿"]', ?)`,
      ).run('st-1', 'wf-1', '旧阶段', 'st-2', SEED_AT)
      expect(needsStagesRebuild(db)).toBe(true)

      expect(upgradeLegacyStagesTable(db)).toBe(true)
      const row = db
        .prepare(
          `SELECT exits_json, judge_json, handoffs_json, run_timeout_ms, acceptance_json
           FROM workflow_stages WHERE id = 'st-1'`,
        )
        .get() as {
        exits_json: string
        judge_json: string
        handoffs_json: string
        run_timeout_ms: number
        acceptance_json: string
      }
      // 旧列现算：完成去向 → done；闸门次数 → 判定者；非闸门阶段（judge 非 null 才算闸门）
      expect(JSON.parse(row.exits_json)).toEqual({ done: { do: 'goto', stageId: 'st-2' } })
      expect(JSON.parse(row.judge_json)).toEqual({ maxFails: 2 })
      expect(JSON.parse(row.handoffs_json)).toEqual([])
      expect(row.run_timeout_ms).toBe(600_000)
      expect(JSON.parse(row.acceptance_json)).toEqual(['门禁绿'])
      expect(
        (db.prepare('PRAGMA foreign_keys').get() as unknown as { foreign_keys: number })
          .foreign_keys,
      ).toBe(0)
      expect(needsStagesRebuild(db)).toBe(false)
      expect(upgradeLegacyStagesTable(db)).toBe(false)
    } finally {
      db.close()
    }
  })
})

describe('M61 评论作者：旧 CHECK（owner/agent）升级为 owner/system', () => {
  const LEGACY_TASK_COMMENTS_DDL = `
CREATE TABLE task_comments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author TEXT NOT NULL CHECK (author IN ('owner','agent')),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);`

  /** 建一个带任务行的空库，插一条旧系统留痕（author='agent'）与一条 owner 评论。 */
  function seedLegacyComments(db: DatabaseSync): void {
    db.exec(tableDdl.workflows())
    db.exec(tableDdl.stages())
    db.exec(tableDdl.tasks())
    db.exec(LEGACY_TASK_COMMENTS_DDL)
    db.prepare('INSERT INTO workflows (id, name, created_at) VALUES (?, ?, ?)').run(
      'wf-1',
      '旧流程',
      SEED_AT,
    )
    db.prepare(
      `INSERT INTO tasks (id, title, workflow_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('tk-1', '旧任务', 'wf-1', SEED_AT, SEED_AT)
    db.prepare(
      `INSERT INTO task_comments (id, task_id, author, text, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('tc-owner', 'tk-1', 'owner', '按钮改成粉色', SEED_AT)
    db.prepare(
      `INSERT INTO task_comments (id, task_id, author, text, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('tc-agent', 'tk-1', 'agent', '阶段「实现」已静默 10 分钟', SEED_AT)
  }

  it('needsTaskCommentsRebuild：没有表 / 新表都判 false，rebuild 早退', () => {
    const db = new DatabaseSync(':memory:')
    try {
      expect(needsTaskCommentsRebuild(db)).toBe(false)
      expect(rebuildLegacyTaskComments(db)).toBe(false)
      db.exec(tableDdl.taskComments())
      expect(needsTaskCommentsRebuild(db)).toBe(false)
      expect(rebuildLegacyTaskComments(db)).toBe(false)
    } finally {
      db.close()
    }
  })

  it('rebuildLegacyTaskComments：外键开启时重建，旧 agent 归一 system、owner 保留、外键保持开启', () => {
    const db = new DatabaseSync(':memory:')
    try {
      seedLegacyComments(db)
      expect(needsTaskCommentsRebuild(db)).toBe(true)
      expect(rebuildLegacyTaskComments(db)).toBe(true)

      const sql = (
        db
          .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'task_comments'")
          .get() as { sql: string } | undefined
      )?.sql
      expect(sql).toContain("'system'")
      expect(sql).not.toContain("'agent'")
      const rows = db
        .prepare('SELECT id, author FROM task_comments ORDER BY id')
        .all() as unknown as Array<{ id: string; author: string }>
      expect(rows).toEqual([
        { id: 'tc-agent', author: 'system' },
        { id: 'tc-owner', author: 'owner' },
      ])
      db.prepare(
        `INSERT INTO task_comments (id, task_id, author, text, created_at)
         VALUES ('tc-system', 'tk-1', 'system', '人工跳转：待办 → 实现', ?)`,
      ).run(SEED_AT)
      expect(needsTaskCommentsRebuild(db)).toBe(false)
      expect(rebuildLegacyTaskComments(db)).toBe(false)
      expect(
        (db.prepare('PRAGMA foreign_keys').get() as unknown as { foreign_keys: number })
          .foreign_keys,
      ).toBe(1)
    } finally {
      db.close()
    }
  })

  it('rebuildLegacyTaskComments：外键关闭时重建，外键保持关闭', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec('PRAGMA foreign_keys = OFF')
      seedLegacyComments(db)
      expect(rebuildLegacyTaskComments(db)).toBe(true)
      expect(
        (db.prepare('PRAGMA foreign_keys').get() as unknown as { foreign_keys: number })
          .foreign_keys,
      ).toBe(0)
    } finally {
      db.close()
    }
  })

  it('openDatabase：旧库首启重建 task_comments，旧系统留痕归一 system', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-m61-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded.exec('DROP TABLE task_comments')
      seeded.exec(LEGACY_TASK_COMMENTS_DDL)
      seeded
        .prepare('INSERT INTO workflows (id, name, created_at) VALUES (?, ?, ?)')
        .run('wf-1', '旧流程', SEED_AT)
      seeded
        .prepare(
          `INSERT INTO tasks (id, title, workflow_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run('tk-1', '旧任务', 'wf-1', SEED_AT, SEED_AT)
      seeded
        .prepare(
          `INSERT INTO task_comments (id, task_id, author, text, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run('tc-1', 'tk-1', 'agent', '阶段已静默 10 分钟', SEED_AT)
    } finally {
      seeded.close()
    }

    const local = openDatabase(file)
    try {
      expect(needsTaskCommentsRebuild(local)).toBe(false)
      expect(local.prepare('SELECT author FROM task_comments WHERE id = ?').get('tc-1')).toEqual({
        author: 'system',
      })
    } finally {
      local.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
