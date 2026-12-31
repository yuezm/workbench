/** DDL 内嵌为字符串以便打包后主进程可读；事实只追加，投影表均可由事实重建。 */
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export const SCHEMA_VERSION = 2

/** 只描述连接；模型/权限等执行配置在 agents 上。 */
const runtimesTable = (name = 'runtimes'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  executor_key TEXT NOT NULL,
  command TEXT NOT NULL DEFAULT 'dsh',
  profile TEXT NOT NULL DEFAULT 'multica',
  args_template TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_probe_json TEXT,
  created_at TEXT NOT NULL
);`

/** `max_concurrent` 是智能体的并发上限（默认 1）。 */
const agentsTable = (name = 'agents'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  runtime_id TEXT NOT NULL REFERENCES runtimes(id) ON DELETE RESTRICT,
  system_prompt TEXT NOT NULL DEFAULT '',
  model TEXT,
  reasoning_effort TEXT,
  max_concurrent INTEGER NOT NULL DEFAULT 1,
  permission_mode TEXT NOT NULL DEFAULT 'workspace-write'
    CHECK (permission_mode IN ('read-only','workspace-write','danger-full-access')),
  env_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);`

const workflowsTable = (name = 'workflows'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  -- M58 手工任务的默认档位（只影响入口分诊，不改阶段过滤）
  default_tier TEXT NOT NULL DEFAULT 'quick' CHECK (default_tier IN ('quick','standard','full')),
  created_at TEXT NOT NULL
);`

const stagesTable = (name = 'workflow_stages'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  entry_mode TEXT NOT NULL CHECK (entry_mode IN ('none','agent','script','user')),
  agent_id TEXT REFERENCES agents(id) ON DELETE RESTRICT,
  -- M40 阶段脚本：JSON 文本（对象 = 执行脚本，null = 不是脚本阶段）
  script_json TEXT NOT NULL DEFAULT 'null',
  -- M32 出口表：JSON 对象文本（每个触发条件一条主去向）
  exits_json TEXT NOT NULL DEFAULT '{}',
  -- M29 派单：JSON 数组文本（on / workflowId / stageId / forwardOnly）
  handoffs_json TEXT NOT NULL DEFAULT '[]',
  -- M8 子任务：默认落点阶段 / 子任务全部结束时的父任务处理 / 是否允许派生子任务
  subtask_stage_id TEXT,
  on_children_settled TEXT CHECK (on_children_settled IN ('wake','notify','complete')),
  spawn_policy TEXT CHECK (spawn_policy IN ('off','agent')),
  -- M9 阶段要干什么：进入本阶段的任务提示词里带的固定指令段（空串 = 没写）
  instructions TEXT NOT NULL DEFAULT '',
  -- M20/M34 验收条目：JSON 数组文本（一条一句）；只有闸门阶段可非空
  acceptance_json TEXT NOT NULL DEFAULT '[]',
  -- M26 阶段单轮运行超时（毫秒）：空 = 用全局缺省（60 min）
  run_timeout_ms INTEGER CHECK (
    run_timeout_ms IS NULL OR (run_timeout_ms BETWEEN 300000 AND 14400000)
  ),
  -- M32 判定者：JSON 文本（对象 = 判定，null = 本阶段不判定；去向在 exits_json 里）
  judge_json TEXT NOT NULL DEFAULT 'null',
  -- M55 进入喊人：1 = 任务被移进本阶段时开一张停机卡（只在非内置阶段有意义）
  notify_on_park INTEGER NOT NULL DEFAULT 0,
  -- M58 最低档位：任务档位低于它时流转跳过本阶段（'quick' = 所有档都能进）
  min_tier TEXT NOT NULL DEFAULT 'quick' CHECK (min_tier IN ('quick','standard','full')),
  -- M18 内置阶段键（待办 / 已阻塞 / 已完成 / 已取消；NULL = 自己添加的阶段）
  builtin TEXT CHECK (builtin IN ('todo','blocked','done','cancelled')),
  created_at TEXT NOT NULL,
  UNIQUE (workflow_id, position));`

const tasksTable = (name = 'tasks'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  current_stage_id TEXT REFERENCES workflow_stages(id) ON DELETE SET NULL,
  -- M53：归档时刻（NULL = 仍在追踪）。归档不是完成：完成由当前阶段类别表达
  archived_at TEXT,
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','rule','handoff','spawn')),
  rule_id TEXT,
  external_ref TEXT,
  labels_json TEXT NOT NULL DEFAULT '[]',
  thread_id TEXT,
  parent_task_id TEXT,
  spawned_by_run_id TEXT,
  batch_no INTEGER,
  spawn_key TEXT,
  handoff_from_task_id TEXT,
  handoff_from_stage_id TEXT,
  -- M30 派单来源 run（弱引用）：同一 run 只派一批，人工离开为 NULL
  handoff_from_run_id TEXT,
  project_id TEXT,
  -- M11/M56 闸门预算：stageId → 连续未通过次数 的 JSON 对象（{} = 没失败过）
  gate_fails TEXT NOT NULL DEFAULT '{}',
  -- M58 档位：入口默认值与硬信号推上去的结果（只升不降；人可手动降）
  tier TEXT NOT NULL DEFAULT 'quick' CHECK (tier IN ('quick','standard','full')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`

/** name/path 唯一性由内核校验；任务用弱引用指向项目，不设外键。 */
const projectsTable = (name = 'projects'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  main_branch TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`

const runsTable = (name = 'runs'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  stage_id TEXT REFERENCES workflow_stages(id) ON DELETE SET NULL,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  -- M40 脚本 run 的执行配置快照：JSON 文本（null = 不是脚本轮）
  script_json TEXT NOT NULL DEFAULT 'null',
  runtime_id TEXT REFERENCES runtimes(id) ON DELETE SET NULL,
  purpose TEXT NOT NULL DEFAULT 'stage' CHECK (purpose IN ('stage','chat')),
  -- 历史引用，不设外键：删对话不能把历史 run 的 conversationId 抹成 null（重建等价）
  conversation_id TEXT,
  rule_id TEXT,
  rules_version INTEGER NOT NULL DEFAULT 0,
  executor_key TEXT NOT NULL DEFAULT '',
  thread_id TEXT,
  cwd TEXT NOT NULL DEFAULT '',
  access TEXT NOT NULL DEFAULT 'edit' CHECK (access IN ('read','edit','full')),
  skill TEXT,
  prompt_ref TEXT,
  event_ids_json TEXT NOT NULL DEFAULT '[]',
  hops INTEGER NOT NULL DEFAULT 0,
  turn INTEGER NOT NULL DEFAULT 1,
  resume_session_id TEXT,
  thread_context_ref TEXT,
  queue_seq INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('queued','running','waiting','succeeded','failed','cancelled')),
  prompt TEXT NOT NULL DEFAULT '',
  output TEXT NOT NULL DEFAULT '',
  error TEXT,
  error_code TEXT,
  exit_code INTEGER,
  session_id TEXT,
  usage_json TEXT,
  duration_ms INTEGER,
  lease_id TEXT,
  attempt INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until TEXT,
  not_before TEXT,
  deadline_at TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  deliverables_json TEXT,
  -- M49：判定证据（逐条的 cmd / exitCode / acceptance；闸门读一次就丢等于没有证据）
  checks_json TEXT NOT NULL DEFAULT '[]',
  started_at TEXT,
  ended_at TEXT,
  created_at TEXT NOT NULL
);`

const runEventsTable = (name = 'run_events'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('status','text','thinking','tool_call','tool_result')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
);`

/** 宿主私有运行态，不是业务事实：不登记在投影白名单/指纹，重建不清理。 */
const processRegistryTable = (name = 'process_registry'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  run_id TEXT PRIMARY KEY,
  pid INTEGER,
  started_at TEXT NOT NULL,
  owner TEXT
);`

const conversationsTable = (name = 'conversations'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE RESTRICT,
  -- M11 项目：聊天与任务共用的顶层上下文（弱引用，不设外键；NULL = 默认目录，老行 / 老事实按 null 归一）
  project_id TEXT,
  -- M47 话题：会话挂在一条 threads 行上（弱引用，线程删除后会话保留但话题归 null）
  thread_id TEXT,
  session_id TEXT,
  -- M9 归档：非 NULL = 已归档（聊天清单默认不展示；只影响列表，不删消息/run）
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`

const messagesTable = (name = 'messages'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL DEFAULT '',
  error TEXT,
  created_at TEXT NOT NULL
);`

/** 停机卡可以没有 run_id；task_id/conversation_id 是弱引用，按任务删除由投影显式清理。 */
const cardsTable = (name = 'cards'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  run_id TEXT REFERENCES runs(id) ON DELETE CASCADE,
  task_id TEXT,
  conversation_id TEXT,
  title TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  -- M12 卡片类型；M55 增 stall（机器停机要人接手）：改 CHECK 必须重建表（rebuildLegacyCards）
  kind TEXT NOT NULL DEFAULT 'ask' CHECK (kind IN ('ask','notice','stall')),
  options_json TEXT NOT NULL DEFAULT '[]',
  option_actions_json TEXT NOT NULL DEFAULT '[]',
  key TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('open','answered','resolved')),
  delivery TEXT NOT NULL CHECK (delivery IN ('pending','delivered','failed')),
  delivery_ref TEXT,
  delivery_refs_json TEXT NOT NULL DEFAULT '{}',
  delivery_attempts INTEGER NOT NULL DEFAULT 0,
  next_delivery_at TEXT,
  delivery_given_up INTEGER NOT NULL DEFAULT 0,
  option_index INTEGER,
  answered_by TEXT CHECK (answered_by IN ('ui','channel')),
  answered_by_ref TEXT,
  answered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`

/** 单行 id='current'：规则删空仍保留版本，避免空集丢版本。 */
const ruleSetsTable = (name = 'rule_sets'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY CHECK (id = 'current'),
  version INTEGER NOT NULL,
  replaced_at TEXT NOT NULL,
  rules_json TEXT NOT NULL DEFAULT '[]',
  authority_json TEXT
);`

/** 触发记录纯追加，重复主键必须报错；task_id 弱引用让任务删除后仍保留审计。 */
const mandatesTable = (name = 'mandates'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  scope_json TEXT NOT NULL DEFAULT '{}',
  strength TEXT NOT NULL,
  basis TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  rule_ids_json TEXT NOT NULL DEFAULT '[]',
  by_json TEXT NOT NULL DEFAULT '{}',
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_reason TEXT,
  legacy INTEGER NOT NULL DEFAULT 0
);`

const assessmentsTable = (name = 'assessments'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  rule_ids_json TEXT NOT NULL DEFAULT '[]',
  verdicts_json TEXT NOT NULL DEFAULT '[]',
  decision TEXT NOT NULL,
  would_accept INTEGER NOT NULL DEFAULT 0,
  via TEXT NOT NULL
);`

const ruleFiresTable = (name = 'rule_fires'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  scheduled_for TEXT NOT NULL,
  fired_at TEXT NOT NULL,
  task_id TEXT
);`

/** 补跑需要当时事件字段，而内核只读视图，所以事件入账时同步投影一行。 */
const eventsTable = (name = 'events'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  type TEXT NOT NULL,
  subject TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  detail_ref TEXT,
  link TEXT,
  hops INTEGER NOT NULL,
  origin_run_id TEXT,
  dedupe_key TEXT,
  received_at TEXT NOT NULL
);`

/** 主键防同一规则重复跳过；行不删除，replayed_at 非空表示已补跑。 */
const eventSkipsTable = (name = 'event_skips'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  skipped_at TEXT NOT NULL,
  replayed_at TEXT
);`

/** external_ref 可空故身份索引不唯一；sessions 不落列，由 runs 现算。 */
const threadsTable = (name = 'threads'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  external_ref TEXT,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','closed')),
  task_ids_json TEXT NOT NULL DEFAULT '[]',
  root_task_ids_json TEXT NOT NULL DEFAULT '[]',
  concurrency INTEGER NOT NULL DEFAULT 1,
  notes_version INTEGER NOT NULL DEFAULT 0,
  notes_json TEXT NOT NULL DEFAULT '[]',
  events_json TEXT NOT NULL DEFAULT '[]',
  last_activity_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);`

/** 单行 id='current'：设置删空仍保留版本；只存非密钥设置。 */
const pluginSettingsTable = (name = 'plugin_settings'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY CHECK (id = 'current'),
  version INTEGER NOT NULL,
  replaced_at TEXT NOT NULL,
  settings_json TEXT NOT NULL DEFAULT '[]'
);`

/** 评论纯追加；正文只作资料，进入提示词时不能当指令。 */
const taskCommentsTable = (name = 'task_comments'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author TEXT NOT NULL CHECK (author IN ('owner','system')),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);`

/** 主键 runId:rev 保留旧版本；任务删除时由投影显式联删记录。 */
const reviewReportsTable = (name = 'review_reports'): string => `
CREATE TABLE IF NOT EXISTS ${name} (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  stage_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  thread_id TEXT,
  rev INTEGER NOT NULL,
  verdict TEXT CHECK (verdict IN ('pass','fail')),
  checks_json TEXT NOT NULL DEFAULT '[]',
  findings_json TEXT NOT NULL DEFAULT '[]',
  artifact_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`

export const INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_stages_workflow ON workflow_stages(workflow_id, position);
CREATE INDEX IF NOT EXISTS idx_tasks_workflow ON tasks(workflow_id);
CREATE INDEX IF NOT EXISTS idx_projects_name ON projects(name);
CREATE INDEX IF NOT EXISTS idx_runs_task ON runs(task_id);
CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);
CREATE INDEX IF NOT EXISTS idx_runs_runtime_status ON runs(runtime_id, status);
CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, seq);
CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_cards_status ON cards(status, created_at);
CREATE INDEX IF NOT EXISTS idx_cards_run ON cards(run_id, created_at);
CREATE INDEX IF NOT EXISTS idx_cards_delivery ON cards(delivery);
CREATE INDEX IF NOT EXISTS idx_rule_fires_rule ON rule_fires(rule_id, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_threads_key ON threads(source, external_ref);
CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id, created_at);
CREATE INDEX IF NOT EXISTS idx_review_reports_task ON review_reports(task_id, stage_id, rev);
CREATE INDEX IF NOT EXISTS idx_review_reports_run ON review_reports(run_id);
`

/** 引用旧库迁移后才补齐的列的索引：必须在旧表升级之后创建。 */
export const POST_MIGRATION_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_runs_rule ON runs(rule_id, created_at);
`

export const SCHEMA_SQL = [
  runtimesTable(),
  agentsTable(),
  workflowsTable(),
  stagesTable(),
  tasksTable(),
  projectsTable(),
  runsTable(),
  runEventsTable(),
  conversationsTable(),
  messagesTable(),
  cardsTable(),
  ruleSetsTable(),
  ruleFiresTable(),
  mandatesTable(),
  assessmentsTable(),
  threadsTable(),
  pluginSettingsTable(),
  taskCommentsTable(),
  reviewReportsTable(),
  eventsTable(),
  eventSkipsTable(),
  INDEX_SQL,
].join('\n')

/** 命令幂等表不属于投影，重建不清空；reject 不记录，允许重试。 */
export const COMMANDS_SQL = `
CREATE TABLE IF NOT EXISTS commands (
  command_id TEXT PRIMARY KEY,
  first_seq INTEGER NOT NULL,
  fact_count INTEGER NOT NULL,
  at TEXT NOT NULL
);`

export const PROCESS_REGISTRY_SQL = processRegistryTable()

/** 宿主私有密文表，不属于投影且重建不清空；不得进事实、视图或导出。 */
export const PLUGIN_SECRETS_SQL = `
CREATE TABLE IF NOT EXISTS plugin_secrets (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_cipher TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (plugin_id, key)
);`

export const tableDdl = {
  runtimes: runtimesTable,
  agents: agentsTable,
  workflows: workflowsTable,
  stages: stagesTable,
  tasks: tasksTable,
  projects: projectsTable,
  runs: runsTable,
  runEvents: runEventsTable,
  conversations: conversationsTable,
  messages: messagesTable,
  cards: cardsTable,
  ruleSets: ruleSetsTable,
  ruleFires: ruleFiresTable,
  mandates: mandatesTable,
  assessments: assessmentsTable,
  threads: threadsTable,
  pluginSettings: pluginSettingsTable,
  taskComments: taskCommentsTable,
  reviewReports: reviewReportsTable,
  events: eventsTable,
  eventSkips: eventSkipsTable,
} as const

export const RUN_M2_ADDED_COLUMNS = [
  'purpose',
  'conversation_id',
  'rule_id',
  'rules_version',
  'executor_key',
  'thread_id',
  'cwd',
  'access',
  'skill',
  'prompt_ref',
  'event_ids_json',
  'hops',
  'turn',
  'resume_session_id',
  'thread_context_ref',
  'queue_seq',
  'lease_id',
  'attempt',
  'attempts',
  'lease_until',
  'not_before',
  'deadline_at',
  'cancel_requested',
  // M28：阶段交付物（`RunDeliverables` 的 JSON；null = 没声明）
  'deliverables_json',
  // M40：脚本 run 的执行配置快照（JSON；null = 不是脚本轮）
  'script_json',
  // M49：判定证据（`GateCheck[]` 的 JSON；老行为空数组）
  'checks_json',
] as const

export function legacyRunsCopySql(targetTable: string): string {
  return `INSERT INTO ${targetTable} (
    id, task_id, stage_id, agent_id, runtime_id, purpose, conversation_id, rule_id, rules_version,
    executor_key, thread_id, cwd, access, skill, prompt_ref, event_ids_json, hops, turn,
    resume_session_id, thread_context_ref, queue_seq, status, prompt, output, error, error_code,
    exit_code, session_id, usage_json, duration_ms, lease_id, attempt, attempts, lease_until,
    not_before, deadline_at, cancel_requested, deliverables_json, script_json, checks_json, started_at, ended_at, created_at
  )
  SELECT
    id, task_id, stage_id, agent_id, runtime_id, 'stage', NULL, NULL, 0,
    '', NULL, '', 'edit', NULL, NULL, '[]', 0, 1,
    NULL, NULL, 0, status, prompt, output, error, error_code,
    exit_code, session_id, usage_json, duration_ms, NULL, 1, 0, NULL,
    NULL, NULL, 0, NULL, 'null', '[]', started_at, ended_at, created_at
  FROM runs`
}

export const STAGES_REQUIRED_COLUMNS = [
  'exits_json',
  'handoffs_json',
  'judge_json',
  'instructions',
  'acceptance_json',
  'run_timeout_ms',
  'builtin',
  'subtask_stage_id',
  'on_children_settled',
  'spawn_policy',
  // M40：脚本列缺失（且 entry_mode 的 CHECK 还是三档）即重建一次
  'script_json',
  // M55：进入喊人列缺失即重建一次
  'notify_on_park',
  // M58：最低档位列缺失即重建一次
  'min_tier',
] as const

export const LEGACY_STAGE_COLUMNS = [
  'max_rounds',
  'on_complete_stage_id',
  'on_reject_stage_id',
  'handoff_workflow_id',
  'handoff_stage_id',
  'gate_max_fails',
  'gate_on_pass_stage_id',
  'gate_on_fail_stage_id',
] as const

export const RUNTIMES_M3_ADDED_COLUMNS = ['executor_key', 'args_template'] as const

export const AGENTS_M27_ADDED_COLUMNS = [
  'model',
  'reasoning_effort',
  'max_concurrent',
  'permission_mode',
  'env_json',
] as const

export const AGENTS_M27_ADD_COLUMN_SQL: Readonly<
  Record<(typeof AGENTS_M27_ADDED_COLUMNS)[number], string>
> = {
  model: 'ALTER TABLE agents ADD COLUMN model TEXT',
  reasoning_effort: 'ALTER TABLE agents ADD COLUMN reasoning_effort TEXT',
  max_concurrent: 'ALTER TABLE agents ADD COLUMN max_concurrent INTEGER NOT NULL DEFAULT 1',
  permission_mode:
    "ALTER TABLE agents ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'workspace-write' CHECK (permission_mode IN ('read-only','workspace-write','danger-full-access'))",
  env_json: "ALTER TABLE agents ADD COLUMN env_json TEXT NOT NULL DEFAULT '{}'",
}

export function legacyRuntimesCopySql(targetTable: string): string {
  return `INSERT INTO ${targetTable} (
    id, name, executor_key, command, profile, args_template, enabled, last_probe_json, created_at
  )
  SELECT
    id, name, protocol_family, command, profile, '', enabled, last_probe_json, created_at
  FROM runtimes`
}

/** 只补列不重建：重建改名会让 SQLite 重写其它表指向 tasks 的外键。 */
export const TASKS_M6_ADDED_COLUMNS = ['origin', 'rule_id', 'external_ref', 'labels_json'] as const

export const TASKS_M6_ADD_COLUMN_SQL: Readonly<
  Record<(typeof TASKS_M6_ADDED_COLUMNS)[number], string>
> = {
  origin:
    "ALTER TABLE tasks ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','rule'))",
  rule_id: 'ALTER TABLE tasks ADD COLUMN rule_id TEXT',
  external_ref: 'ALTER TABLE tasks ADD COLUMN external_ref TEXT',
  labels_json: "ALTER TABLE tasks ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]'",
}

export const TASKS_M65_ADDED_COLUMNS = ['thread_id', 'parent_task_id'] as const

export const TASKS_M65_ADD_COLUMN_SQL: Readonly<
  Record<(typeof TASKS_M65_ADDED_COLUMNS)[number], string>
> = {
  thread_id: 'ALTER TABLE tasks ADD COLUMN thread_id TEXT',
  parent_task_id: 'ALTER TABLE tasks ADD COLUMN parent_task_id TEXT',
}

export const TASKS_M7_ADDED_COLUMNS = ['handoff_from_task_id', 'handoff_from_stage_id'] as const

export const TASKS_M7_ADD_COLUMN_SQL: Readonly<
  Record<(typeof TASKS_M7_ADDED_COLUMNS)[number], string>
> = {
  handoff_from_task_id: 'ALTER TABLE tasks ADD COLUMN handoff_from_task_id TEXT',
  handoff_from_stage_id: 'ALTER TABLE tasks ADD COLUMN handoff_from_stage_id TEXT',
}

export const CONVERSATIONS_M9_ADDED_COLUMNS = ['archived_at'] as const

export const CONVERSATIONS_M9_ADD_COLUMN_SQL: Readonly<
  Record<(typeof CONVERSATIONS_M9_ADDED_COLUMNS)[number], string>
> = {
  archived_at: 'ALTER TABLE conversations ADD COLUMN archived_at TEXT',
}

export const CONVERSATIONS_M11_ADDED_COLUMNS = ['project_id'] as const

export const CONVERSATIONS_M11_ADD_COLUMN_SQL: Readonly<
  Record<(typeof CONVERSATIONS_M11_ADDED_COLUMNS)[number], string>
> = {
  project_id: 'ALTER TABLE conversations ADD COLUMN project_id TEXT',
}

export const CONVERSATIONS_M47_ADDED_COLUMNS = ['thread_id'] as const

export const CONVERSATIONS_M47_ADD_COLUMN_SQL: Readonly<
  Record<(typeof CONVERSATIONS_M47_ADDED_COLUMNS)[number], string>
> = {
  thread_id: 'ALTER TABLE conversations ADD COLUMN thread_id TEXT',
}

export const CARDS_M12_ADDED_COLUMNS = ['kind'] as const

export const CARDS_M12_ADD_COLUMN_SQL: Readonly<
  Record<(typeof CARDS_M12_ADDED_COLUMNS)[number], string>
> = {
  kind: "ALTER TABLE cards ADD COLUMN kind TEXT NOT NULL DEFAULT 'ask' CHECK (kind IN ('ask','notice','stall'))",
}

export const CARDS_M41_ADDED_COLUMNS = [
  'delivery_attempts',
  'next_delivery_at',
  'delivery_given_up',
] as const

export const CARDS_M41_ADD_COLUMN_SQL: Readonly<
  Record<(typeof CARDS_M41_ADDED_COLUMNS)[number], string>
> = {
  delivery_attempts: 'ALTER TABLE cards ADD COLUMN delivery_attempts INTEGER NOT NULL DEFAULT 0',
  next_delivery_at: 'ALTER TABLE cards ADD COLUMN next_delivery_at TEXT',
  delivery_given_up: 'ALTER TABLE cards ADD COLUMN delivery_given_up INTEGER NOT NULL DEFAULT 0',
}

export const CARDS_M43_ADDED_COLUMNS = ['delivery_refs_json', 'answered_by_ref'] as const

export const CARDS_M43_ADD_COLUMN_SQL: Readonly<
  Record<(typeof CARDS_M43_ADDED_COLUMNS)[number], string>
> = {
  delivery_refs_json: "ALTER TABLE cards ADD COLUMN delivery_refs_json TEXT NOT NULL DEFAULT '{}'",
  answered_by_ref: 'ALTER TABLE cards ADD COLUMN answered_by_ref TEXT',
}

export const CARDS_OPTION_EXIT_ADDED_COLUMNS = ['option_actions_json'] as const

export const CARDS_OPTION_EXIT_ADD_COLUMN_SQL: Readonly<
  Record<(typeof CARDS_OPTION_EXIT_ADDED_COLUMNS)[number], string>
> = {
  option_actions_json:
    "ALTER TABLE cards ADD COLUMN option_actions_json TEXT NOT NULL DEFAULT '[]'",
}

export const TASKS_M8_ADDED_COLUMNS = ['spawned_by_run_id', 'batch_no', 'spawn_key'] as const

export const TASKS_M8_ADD_COLUMN_SQL: Readonly<
  Record<(typeof TASKS_M8_ADDED_COLUMNS)[number], string>
> = {
  spawned_by_run_id: 'ALTER TABLE tasks ADD COLUMN spawned_by_run_id TEXT',
  batch_no: 'ALTER TABLE tasks ADD COLUMN batch_no INTEGER',
  spawn_key: 'ALTER TABLE tasks ADD COLUMN spawn_key TEXT',
}

export const TASKS_M10_ADDED_COLUMNS = ['project_id'] as const

export const TASKS_M10_ADD_COLUMN_SQL: Readonly<
  Record<(typeof TASKS_M10_ADDED_COLUMNS)[number], string>
> = {
  project_id: 'ALTER TABLE tasks ADD COLUMN project_id TEXT',
}

export const TASKS_M11_ADDED_COLUMNS = ['gate_fails'] as const

export const TASKS_M11_ADD_COLUMN_SQL: Readonly<
  Record<(typeof TASKS_M11_ADDED_COLUMNS)[number], string>
> = {
  gate_fails: "ALTER TABLE tasks ADD COLUMN gate_fails TEXT NOT NULL DEFAULT '{}'",
}

export const LEGACY_TASK_COLUMNS = ['stage_fails', 'status'] as const

export const TASKS_M30_ADDED_COLUMNS = ['handoff_from_run_id'] as const

export const TASKS_M53_ADDED_COLUMNS = ['archived_at'] as const

export const TASKS_M53_ADD_COLUMN_SQL: Readonly<
  Record<(typeof TASKS_M53_ADDED_COLUMNS)[number], string>
> = {
  archived_at: 'ALTER TABLE tasks ADD COLUMN archived_at TEXT',
}

export const TASKS_M58_ADDED_COLUMNS = ['tier'] as const

export const TASKS_M58_ADD_COLUMN_SQL: Readonly<
  Record<(typeof TASKS_M58_ADDED_COLUMNS)[number], string>
> = {
  tier: "ALTER TABLE tasks ADD COLUMN tier TEXT NOT NULL DEFAULT 'quick' CHECK (tier IN ('quick','standard','full'))",
}

export const WORKFLOWS_M58_ADDED_COLUMNS = ['default_tier'] as const

export const WORKFLOWS_M58_ADD_COLUMN_SQL: Readonly<
  Record<(typeof WORKFLOWS_M58_ADDED_COLUMNS)[number], string>
> = {
  default_tier:
    "ALTER TABLE workflows ADD COLUMN default_tier TEXT NOT NULL DEFAULT 'quick' CHECK (default_tier IN ('quick','standard','full'))",
}

export const TASKS_M30_ADD_COLUMN_SQL: Readonly<
  Record<(typeof TASKS_M30_ADDED_COLUMNS)[number], string>
> = {
  handoff_from_run_id: 'ALTER TABLE tasks ADD COLUMN handoff_from_run_id TEXT',
}

/** 按旧列是否存在选择取旧值或补字面量，兼容从 v1/v2 到 M6.5 的旧库。 */
export function legacyTasksCopySql(targetTable: string, columns: ReadonlySet<string>): string {
  const pick = (column: string, fallback: string): string =>
    columns.has(column) ? column : fallback
  return `INSERT INTO ${targetTable} (
    id, title, description, workflow_id, current_stage_id, archived_at, origin, rule_id,
    external_ref, labels_json, thread_id, parent_task_id, spawned_by_run_id, batch_no,
    spawn_key, handoff_from_task_id, handoff_from_stage_id, project_id, gate_fails, tier,
    created_at, updated_at
  )
  SELECT
    id, title, description, workflow_id, current_stage_id,
    ${
      columns.has('status')
        ? // 老库的 status='completed' 就是「归档过」，时刻取最后一次更新
          "CASE WHEN status = 'completed' THEN updated_at ELSE NULL END"
        : pick('archived_at', 'NULL')
    },
    ${pick('origin', "'manual'")}, ${pick('rule_id', 'NULL')},
    ${pick('external_ref', 'NULL')}, ${pick('labels_json', "'[]'")},
    ${pick('thread_id', 'NULL')}, ${pick('parent_task_id', 'NULL')},
    ${pick('spawned_by_run_id', 'NULL')}, ${pick('batch_no', 'NULL')},
    ${pick('spawn_key', 'NULL')},
    ${pick('handoff_from_task_id', 'NULL')}, ${pick('handoff_from_stage_id', 'NULL')},
    ${pick('project_id', 'NULL')}, ${pick('gate_fails', "'{}'")},
    ${pick('tier', "'quick'")},
    created_at, updated_at
  FROM tasks`
}

/** 账本基础设施：事实只追加，projection_meta 单行记录指纹与已折叠 seq。 */
export const FACTS_SQL = `
CREATE TABLE IF NOT EXISTS facts (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL,
  actor_json TEXT NOT NULL,
  at         TEXT NOT NULL,
  cause      INTEGER,
  hops       INTEGER,
  payload    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_facts_type ON facts(type);
CREATE INDEX IF NOT EXISTS idx_facts_cause ON facts(cause);
CREATE TABLE IF NOT EXISTS projection_meta (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  format TEXT NOT NULL,
  seq    INTEGER NOT NULL
);
`

/** 投影白名单：重建清空并重放的就是这些表。 */
export const PROJECTION_TABLES = [
  'tasks',
  'workflows',
  'workflow_stages',
  'agents',
  'runtimes',
  'projects',
  'runs',
  'run_events',
  'conversations',
  'messages',
  'cards',
  'rule_sets',
  'rule_fires',
  'threads',
  'plugin_settings',
  'task_comments',
  'review_reports',
  // M42：事件投影与「停用规则跳过」的留痕（补跑依据）
  'events',
  'event_skips',
  // A2：授权（一任务一行）
  'mandates',
  'assessments',
] as const

export type ProjectionTable = (typeof PROJECTION_TABLES)[number]

const projectionTableDdl: Record<ProjectionTable, string> = {
  tasks: tableDdl.tasks(),
  workflows: tableDdl.workflows(),
  workflow_stages: tableDdl.stages(),
  agents: tableDdl.agents(),
  runtimes: tableDdl.runtimes(),
  projects: tableDdl.projects(),
  runs: tableDdl.runs(),
  run_events: tableDdl.runEvents(),
  conversations: tableDdl.conversations(),
  messages: tableDdl.messages(),
  cards: tableDdl.cards(),
  rule_sets: tableDdl.ruleSets(),
  rule_fires: tableDdl.ruleFires(),
  threads: tableDdl.threads(),
  plugin_settings: tableDdl.pluginSettings(),
  task_comments: tableDdl.taskComments(),
  review_reports: tableDdl.reviewReports(),
  events: tableDdl.events(),
  event_skips: tableDdl.eventSkips(),
  mandates: tableDdl.mandates(),
  assessments: tableDdl.assessments(),
}

export const PROJECTION_DDL = PROJECTION_TABLES.map((table) => projectionTableDdl[table]).join('\n')

/** 参数化 DDL 便于直接验证指纹对 DDL 变化的敏感性。 */
export function formatOfProjection(ddl: string, kernelVersion: string): string {
  return createHash('sha256').update(`${ddl}\n${kernelVersion}`).digest('hex')
}

export function projectionFormat(kernelVersion: string): string {
  return formatOfProjection(PROJECTION_DDL, kernelVersion)
}

/** 单事务提交/回滚；调用方不得嵌套，node:sqlite 不支持嵌套事务。 */
export function withTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
