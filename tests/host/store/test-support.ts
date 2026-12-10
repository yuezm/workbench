/**
 * store 测试夹具：内存 SQLite（v2 全量 schema + 账本表）、十四张投影表的样例行、投影快照。
 *
 * 只被 `src/host/store/*.test.ts` import，不参与运行时装配；测试注入确定性 now / newId，
 * 因此断言可以逐列全等，不依赖时钟与随机数。
 */
import { DatabaseSync } from 'node:sqlite'
import type {
  Agent,
  Card,
  Conversation,
  Message,
  Project,
  RunEventRow,
  RunRow,
  Runtime,
  RuntimeProbe,
  Task,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { ThreadRow } from '@workbench/protocol/thread'
import { COMMANDS_SQL, FACTS_SQL, SCHEMA_SQL } from '@workbench/host-store/schema'

export const SAMPLE_AT = '2026-01-01T00:00:00.000Z'

/** 内存库：建 v2 全部表 + facts / projection_meta（与 openDatabase 之后的库结构一致）。 */
export function createMemoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec(SCHEMA_SQL)
  db.exec(FACTS_SQL)
  db.exec(COMMANDS_SQL)
  return db
}

/** 确定性 id 生成器：按给定顺序发 id。 */
export function sequenceIds(...ids: string[]): () => string {
  let index = 0
  return () => {
    const id = ids[index]
    index += 1
    return id
  }
}

/** 捕获同步调用的错误，供断言 `StoreError.code`（不吞错：没抛就失败）。 */
export function captureError(fn: () => unknown): Error {
  try {
    fn()
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
  throw new Error('预期抛错，但调用没有抛错')
}

export const sampleProbe: RuntimeProbe = {
  state: 'ready',
  path: 'C:\\tools\\dsh.exe',
  cliVersion: '1.2.3',
  protocolVersion: 2,
  pluginVersion: '0.1.0',
  error: null,
  output: 'ok',
  elapsedMs: 12,
  checkedAt: SAMPLE_AT,
}

export const sample = {
  runtime(overrides: Partial<Runtime> = {}): Runtime {
    return {
      id: 'rt-1',
      name: '本机 dsh',
      executorKey: 'dsh',
      argsTemplate: '',
      command: 'dsh',
      profile: 'multica',
      enabled: true,
      createdAt: SAMPLE_AT,
      lastProbe: null,
      ...overrides,
    }
  },
  /** M27：智能体带执行配置（模型 / 思考强度 / 并发 / 权限 / 工作目录 / 环境变量） */
  agent(overrides: Partial<Agent> = {}): Agent {
    return {
      id: 'ag-1',
      name: '实现者',
      description: '',
      runtimeId: 'rt-1',
      systemPrompt: '',
      model: null,
      reasoningEffort: null,
      maxConcurrent: 1,
      permissionMode: 'workspace-write',
      workdir: null,
      env: {},
      createdAt: SAMPLE_AT,
      ...overrides,
    }
  },
  workflow(overrides: Partial<Workflow> = {}): Workflow {
    return {
      id: 'wf-1',
      name: '默认流程',
      description: '',
      // M58：手工任务的默认档位
      defaultTier: 'quick',
      createdAt: SAMPLE_AT,
      ...overrides,
    }
  },
  /** M10：项目样例行（任务的容器与执行工作目录） */
  project(overrides: Partial<Project> = {}): Project {
    return {
      id: 'pj-1',
      name: '工作台',
      path: 'D:/work',
      description: '',
      createdAt: SAMPLE_AT,
      updatedAt: SAMPLE_AT,
      ...overrides,
    }
  },
  stage(overrides: Partial<WorkflowStage> = {}): WorkflowStage {
    return {
      id: 'st-1',
      workflowId: 'wf-1',
      name: '待办',
      position: 0,
      entryMode: 'none',
      // M18：自己添加的阶段 builtin 为 null；内置阶段由内核 / 启动补齐写成固定键
      builtin: null,
      agentId: null,
      exits: {},
      judge: null,
      handoffs: [],
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
      instructions: '',
      acceptance: [],
      runTimeoutMs: null,
      // M55：进入这个阶段时不喊人
      notifyOnPark: false,
      // M58：最低档位（quick = 所有档都能进）
      minTier: 'quick',
      // M40：不是脚本阶段
      script: null,
      ...overrides,
    }
  },
  task(overrides: Partial<Task> = {}): Task {
    return {
      id: 'tk-1',
      title: '任务',
      description: '',
      workflowId: 'wf-1',
      projectId: null,
      currentStageId: 'st-1',
      archivedAt: null,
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
      // M11/M56 闸门预算：按闸门分开的 map
      gateFailsByStage: {},
      // M58：档位（只升不降）
      tier: 'quick',
      createdAt: SAMPLE_AT,
      updatedAt: SAMPLE_AT,
      ...overrides,
    }
  },
  run(overrides: Partial<RunRow> = {}): RunRow {
    return {
      id: 'run-1',
      purpose: 'stage',
      taskId: 'tk-1',
      stageId: 'st-1',
      agentId: 'ag-1',
      runtimeId: 'rt-1',
      status: 'queued',
      ruleId: null,
      rulesVersion: 0,
      executorKey: 'dsh',
      threadId: null,
      cwd: 'D:/work',
      access: 'edit',
      skill: null,
      promptRef: null,
      eventIds: [],
      hops: 0,
      turn: 1,
      resumeSessionId: null,
      threadContextRef: null,
      queueSeq: 1,
      prompt: '做点什么',
      output: '',
      error: null,
      errorCode: null,
      exitCode: null,
      sessionId: null,
      usage: null,
      durationMs: null,
      startedAt: null,
      endedAt: null,
      createdAt: SAMPLE_AT,
      conversationId: null,
      leaseId: null,
      attempt: 0,
      attempts: 0,
      leaseUntil: null,
      notBefore: null,
      deadlineAt: null,
      cancelRequested: false,
      deliverables: null,
      // M40：不是脚本轮
      script: null,
      // M49：判定证据（投影边界把缺省归一成空数组，夹具跟着投影形状走）
      checks: [],
      ...overrides,
    }
  },
  runEvent(overrides: Partial<RunEventRow> = {}): RunEventRow {
    return {
      runId: 'run-1',
      seq: 1,
      type: 'text',
      text: 'hi',
      ...overrides,
    }
  },
  conversation(overrides: Partial<Conversation> = {}): Conversation {
    return {
      id: 'cv-1',
      title: '新对话',
      agentId: 'ag-1',
      projectId: null,
      threadId: null,
      sessionId: null,
      archivedAt: null,
      createdAt: SAMPLE_AT,
      updatedAt: SAMPLE_AT,
      ...overrides,
    }
  },
  message(overrides: Partial<Message> = {}): Message {
    return {
      id: 'ms-1',
      conversationId: 'cv-1',
      role: 'user',
      content: '你好',
      error: null,
      createdAt: SAMPLE_AT,
      ...overrides,
    }
  },
  card(overrides: Partial<Card> = {}): Card {
    return {
      id: 'card-1',
      runId: 'run-1',
      taskId: 'tk-1',
      conversationId: null,
      title: '选一个',
      text: '做哪个？',
      kind: 'ask',
      options: ['甲', '乙'],
      key: null,
      version: 1,
      status: 'open',
      delivery: 'pending',
      deliveryRef: null,
      deliveryRefs: {},
      deliveryAttempts: 0,
      nextDeliveryAt: null,
      deliveryGivenUp: false,
      optionIndex: null,
      answeredBy: null,
      answeredByRef: null,
      answeredAt: null,
      createdAt: SAMPLE_AT,
      updatedAt: SAMPLE_AT,
      ...overrides,
    }
  },
  thread(overrides: Partial<ThreadRow> = {}): ThreadRow {
    return {
      id: 'th-1',
      source: 'github',
      externalRef: 'issue-1',
      title: 'Issue 一号',
      status: 'open',
      taskIds: [],
      rootTaskIds: [],
      concurrency: 1,
      notesVersion: 0,
      notes: [],
      events: [],
      lastActivityAt: SAMPLE_AT,
      createdAt: SAMPLE_AT,
      ...overrides,
    }
  },
}

/** 十四表列清单（与 `projection-apply` 的写列一一对应）与快照排序键；快照只取这些列。 */
const PROJECTION_COLUMNS: Record<string, { columns: readonly string[]; orderBy: string }> = {
  tasks: {
    columns: [
      'id',
      'title',
      'description',
      'workflow_id',
      'current_stage_id',
      'archived_at',
      'origin',
      'rule_id',
      'external_ref',
      'labels_json',
      'thread_id',
      'parent_task_id',
      'project_id',
      'created_at',
      'updated_at',
    ],
    orderBy: 'id',
  },
  projects: {
    columns: ['id', 'name', 'path', 'description', 'created_at', 'updated_at'],
    orderBy: 'id',
  },
  workflows: { columns: ['id', 'name', 'description', 'created_at'], orderBy: 'id' },
  workflow_stages: {
    columns: [
      'id',
      'workflow_id',
      'name',
      'position',
      'entry_mode',
      'builtin',
      'agent_id',
      'exits_json',
      'handoffs_json',
      'judge_json',
      'created_at',
    ],
    orderBy: 'id',
  },
  agents: {
    columns: [
      'id',
      'name',
      'description',
      'runtime_id',
      'system_prompt',
      'model',
      'reasoning_effort',
      'max_concurrent',
      'permission_mode',
      'workdir',
      'env_json',
      'created_at',
    ],
    orderBy: 'id',
  },
  runtimes: {
    columns: [
      'id',
      'name',
      'executor_key',
      'command',
      'profile',
      'args_template',
      'enabled',
      'last_probe_json',
      'created_at',
    ],
    orderBy: 'id',
  },
  runs: {
    columns: [
      'id',
      'purpose',
      'task_id',
      'stage_id',
      'agent_id',
      'runtime_id',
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
      'status',
      'prompt',
      'output',
      'error',
      'error_code',
      'exit_code',
      'session_id',
      'usage_json',
      'duration_ms',
      'lease_id',
      'attempt',
      'attempts',
      'lease_until',
      'not_before',
      'deadline_at',
      'cancel_requested',
      'started_at',
      'ended_at',
      'created_at',
    ],
    orderBy: 'id',
  },
  run_events: {
    columns: ['run_id', 'seq', 'type', 'payload_json', 'created_at'],
    orderBy: 'run_id, seq',
  },
  conversations: {
    columns: ['id', 'title', 'agent_id', 'session_id', 'created_at', 'updated_at'],
    orderBy: 'id',
  },
  messages: {
    columns: ['id', 'conversation_id', 'role', 'content', 'error', 'created_at'],
    orderBy: 'id',
  },
  cards: {
    columns: [
      'id',
      'run_id',
      'task_id',
      'conversation_id',
      'title',
      'text',
      'options_json',
      'key',
      'version',
      'status',
      'delivery',
      'delivery_ref',
      'delivery_refs_json',
      'delivery_attempts',
      'next_delivery_at',
      'delivery_given_up',
      'option_index',
      'answered_by',
      'answered_by_ref',
      'answered_at',
      'created_at',
      'updated_at',
    ],
    orderBy: 'id',
  },
  rule_sets: {
    columns: ['id', 'version', 'replaced_at', 'rules_json'],
    orderBy: 'id',
  },
  rule_fires: {
    columns: ['id', 'rule_id', 'version', 'scheduled_for', 'fired_at', 'task_id'],
    orderBy: 'id',
  },
  threads: {
    columns: [
      'id',
      'source',
      'external_ref',
      'title',
      'status',
      'task_ids_json',
      'root_task_ids_json',
      'concurrency',
      'notes_version',
      'notes_json',
      'events_json',
      'last_activity_at',
      'created_at',
    ],
    orderBy: 'id',
  },
  events: {
    columns: [
      'id',
      'source',
      'type',
      'subject',
      'summary',
      'detail_ref',
      'link',
      'hops',
      'origin_run_id',
      'dedupe_key',
      'received_at',
    ],
    orderBy: 'received_at, id',
  },
  event_skips: {
    columns: ['id', 'rule_id', 'event_id', 'version', 'skipped_at', 'replayed_at'],
    orderBy: 'id',
  },
  plugin_settings: {
    columns: ['id', 'version', 'replaced_at', 'settings_json'],
    orderBy: 'id',
  },
}

/** 十四表逐行快照（列固定、按表内排序键），用于「增量 vs 重建」逐表全等比较。 */
export function dumpProjection(db: DatabaseSync): Record<string, unknown[]> {
  const snapshot: Record<string, unknown[]> = {}
  for (const [table, spec] of Object.entries(PROJECTION_COLUMNS)) {
    snapshot[table] = db
      .prepare(`SELECT ${spec.columns.join(', ')} FROM ${table} ORDER BY ${spec.orderBy}`)
      .all() as unknown as unknown[]
  }
  return snapshot
}

export function countRows(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as unknown as { n: number }
  return row.n
}
