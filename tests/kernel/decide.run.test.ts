// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type {
  Agent,
  Conversation,
  RunRow,
  Runtime,
  StageScript,
  Task,
  Card,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type {
  RunClaimedPayload,
  RunRemovedPayload,
  RunWaitingPayload,
  StageErroredPayload,
} from '@workbench/protocol/facts'
import type { Receipt, RunHostSettledInput } from '@workbench/protocol/inputs'
import type { ReviewReport } from '@workbench/protocol/review'
import { decide } from '@workbench/kernel/decide'
import { STALL_CARD_ACK } from '@workbench/kernel/scopes/cards'
import { runAccessOf } from '@workbench/kernel/scopes/task-effects'
import {
  addressRepairFacts,
  degradedCommentText,
  noConclusionCommentText,
  receiptRetryFacts,
  stageRoundCount,
  stageTimeoutOf,
} from '@workbench/kernel/scopes/commands/run'
import type { ReviewOutcome } from '@workbench/kernel/scopes/review'
import { project } from '@workbench/kernel/scopes/project'
import type { Environment, Id, IdKind, Limits, View } from '@workbench/kernel/core/types'

const NOW = '2026-11-04T12:00:00.000Z'
const FUTURE = '2026-11-04T13:00:00.000Z'
const CREATED = '2026-01-01T00:00:00.000Z'

const limits = (over: Partial<Limits> = {}): Limits => ({
  maxStagesPerWorkflow: 50,
  maxArrayLength: 500,
  maxHops: 8,
  leaseMs: 120_000,
  heartbeatMs: 30_000,
  maxAttempts: 3,
  backoffBaseMs: 300_000,
  backoffCapMs: 3_600_000,
  runTimeoutMs: 1_800_000,
  cancelGraceMs: 3_000,
  killAfterMs: 2_000,
  maxFramesPerBatch: 500,
  ...over,
})

const runtime = (over: Partial<Runtime> = {}): Runtime => ({
  id: 'rt-1',
  name: '本机 dsh',
  executorKey: 'dsh',
  argsTemplate: '',
  command: 'dsh',
  profile: 'multica',
  enabled: true,
  createdAt: CREATED,
  lastProbe: null,
  ...over,
})

const agent = (over: Partial<Agent> = {}): Agent => ({
  id: 'ag-1',
  name: '实现者',
  description: '',
  runtimeId: 'rt-1',
  systemPrompt: 'sys',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: CREATED,
  ...over,
})

const run = (over: Partial<RunRow> = {}): RunRow => ({
  id: 'run-1',
  purpose: 'stage',
  taskId: 't-1',
  stageId: 'st-1',
  agentId: 'ag-1',
  runtimeId: 'rt-1',
  status: 'queued',
  prompt: 'prompt',
  output: '',
  error: null,
  errorCode: null,
  exitCode: null,
  sessionId: null,
  usage: null,
  durationMs: null,
  startedAt: null,
  endedAt: null,
  createdAt: CREATED,
  conversationId: null,
  ruleId: null,
  rulesVersion: 0,
  executorKey: 'dsh',
  threadId: null,
  cwd: 'C:/work',
  access: 'edit',
  skill: null,
  promptRef: null,
  eventIds: [],
  hops: 0,
  turn: 1,
  resumeSessionId: null,
  threadContextRef: null,
  queueSeq: 0,
  leaseId: null,
  attempt: 0,
  attempts: 0,
  leaseUntil: null,
  notBefore: null,
  deadlineAt: null,
  cancelRequested: false,
  deliverables: null,
  ...over,
})

interface Seed {
  events?: Map<string, import('@workbench/kernel/core/types').EventRow>
  conversations?: Conversation[]
  runs?: RunRow[]
  runtimes?: Runtime[]
  agents?: Agent[]
  tasks?: Task[]
  workflows?: Workflow[]
  stages?: WorkflowStage[]
  reviewReports?: ReviewReport[]
  cards?: Card[]
}

const view = (seed: Seed = {}): View => ({
  seq: 7,
  workflows: new Map((seed.workflows ?? []).map((row) => [row.id, row])),
  stages: new Map((seed.stages ?? []).map((row) => [row.id, row])),
  agents: new Map((seed.agents ?? []).map((row) => [row.id, row])),
  runtimes: new Map((seed.runtimes ?? []).map((row) => [row.id, row])),
  projects: new Map(),
  tasks: new Map((seed.tasks ?? []).map((row) => [row.id, row])),
  runs: new Map((seed.runs ?? []).map((row) => [row.id, row])),
  conversations: new Map((seed.conversations ?? []).map((row) => [row.id, row])),
  messages: new Map(),
  cards: new Map((seed.cards ?? []).map((row) => [row.id, row])),
  activeTaskIds: new Set(),
  threads: new Map(),
  taskComments: new Map(),
  reviewReports: new Map((seed.reviewReports ?? []).map((row) => [row.id, row])),
  events: new Map(),
  ruleSkips: [],
  rules: [],
  rulesVersion: 0,
  ruleSetReplacedAt: null,
  // A1：准入配置；null = 兼容模式
  authority: null,
  ruleFiredAt: new Map(),
  pluginSettings: [],
  pluginSettingsVersion: 0,
})

const conversation = (over: Partial<Conversation> = {}): Conversation => ({
  id: 'cv-1',
  title: '对话',
  agentId: 'ag-1',
  projectId: null,
  sessionId: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
})

const workflow = (over: Partial<Workflow> = {}): Workflow => ({
  id: 'wf-1',
  name: '研发',
  description: '',
  createdAt: CREATED,
  ...over,
})

const stage = (over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id: 'st-1',
  workflowId: 'wf-1',
  name: '待办',
  position: 0,
  entryMode: 'agent',
  agentId: 'ag-1',
  exits: {},
  judge: null,
  handoffs: [],
  ...over,
})

const task = (over: Partial<Task> = {}): Task => ({
  id: 't-1',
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
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  gateFailsByStage: {},
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})

/** 已领取的 run：默认与 `run()` 的 id 配套（leaseId = 'run-1:1'）。 */
const running = (over: Partial<RunRow> = {}): RunRow =>
  run({
    status: 'running',
    attempt: 1,
    leaseId: 'run-1:1',
    leaseUntil: '2026-11-04T12:02:00.000Z',
    deadlineAt: '2026-11-04T12:30:00.000Z',
    startedAt: NOW,
    ...over,
  })

const card = (over: Partial<Card> = {}): Card => ({
  id: 'card-1',
  runId: 'run-1',
  taskId: 't-1',
  conversationId: null,
  title: '确认',
  text: '',
  kind: 'ask',
  options: ['好'],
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
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})

/** 确定性 id 生成器：领取不产实体 id，这里只满足 `Environment` 形状。 */
const env = (over: Partial<Limits> = {}): Environment => {
  const counters = new Map<IdKind, number>()
  return {
    timezone: 'Asia/Shanghai',
    limits: limits(over),
    nextId: (kind: IdKind): Id => {
      const next = (counters.get(kind) ?? 0) + 1
      counters.set(kind, next)
      return `${kind}-new-${next}`
    },
  }
}

const claim = (
  target: View,
  runtimeId = 'rt-1',
  capacity = 8,
  environment = env(),
): ReturnType<typeof decide> =>
  decide(target, { type: 'run.claim', runtimeId, capacity }, NOW, environment)

const claimedIds = (decision: ReturnType<typeof decide>): string[] =>
  decision.facts.map((fact) => (fact.payload as RunClaimedPayload).run.id)

const receipt = (over: Partial<Receipt> = {}): Receipt => ({
  status: 'succeeded',
  leaseId: 'run-1:1',
  turn: 1,
  ...over,
})

const receive = (
  target: View,
  runId = 'run-1',
  payload: Receipt = receipt(),
  environment = env(),
): ReturnType<typeof decide> =>
  decide(target, { type: 'run.receipt', runId, receipt: payload }, NOW, environment)

/** 终态 run 行的期望值：清租约 / 超时 / 结束时刻，其余按回执覆盖。 */
const settledRow = (active: RunRow, over: Partial<RunRow> = {}): RunRow => ({
  ...active,
  output: '',
  error: null,
  errorCode: null,
  exitCode: null,
  sessionId: null,
  usage: null,
  durationMs: null,
  endedAt: NOW,
  leaseId: null,
  leaseUntil: null,
  deadlineAt: null,
  ...over,
})

const HOST = { kind: 'host', via: 'scheduler' } as const

const tick = (target: View, environment = env()): ReturnType<typeof decide> =>
  decide(target, { type: 'clock.tick' }, NOW, environment)

const cancel = (target: View, runId = 'run-1'): ReturnType<typeof decide> =>
  decide(target, { type: 'run.cancel', runId }, NOW, env())

const hostSettle = (
  target: View,
  over: Partial<RunHostSettledInput> = {},
  environment = env(),
): ReturnType<typeof decide> =>
  decide(
    target,
    { type: 'run.host_settled', runId: 'run-1', status: 'failed', ...over },
    NOW,
    environment,
  )

describe('kernel/decide run.claim 领取', () => {
  it('窗口恒 1：同一智能体的三条候选，一次 capacity 8 也只领第一条', () => {
    const decision = claim(
      view({
        agents: [agent({})],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-1', createdAt: '2026-01-01T00:00:01.000Z' }),
          run({ id: 'run-2', createdAt: '2026-01-01T00:00:02.000Z' }),
          run({ id: 'run-3', createdAt: '2026-01-01T00:00:03.000Z' }),
        ],
      }),
    )

    expect(decision.reject).toBeUndefined()
    expect(claimedIds(decision)).toEqual(['run-1'])
    expect(decision.facts.every((fact) => fact.type === 'run.claimed')).toBe(true)
  })

  it('同一智能体 maxConcurrent=2：一次 capacity 8 领两条，第三条仍因窗口满留队', () => {
    const decision = claim(
      view({
        agents: [agent({ maxConcurrent: 2 })],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-1', createdAt: '2026-01-01T00:00:01.000Z' }),
          run({ id: 'run-2', createdAt: '2026-01-01T00:00:02.000Z' }),
          run({ id: 'run-3', createdAt: '2026-01-01T00:00:03.000Z' }),
        ],
      }),
    )

    expect(claimedIds(decision)).toEqual(['run-1', 'run-2'])
  })

  it('同一智能体 maxConcurrent=2：已有 1 条 running 时窗口只剩 1 个', () => {
    const decision = claim(
      view({
        agents: [agent({ maxConcurrent: 2 })],
        runtimes: [runtime()],
        runs: [
          run({
            id: 'run-running',
            status: 'running',
            attempt: 1,
            leaseId: 'run-running:1',
            leaseUntil: '2026-11-04T12:02:00.000Z',
          }),
          run({ id: 'run-queued-1', createdAt: '2026-01-01T00:00:02.000Z' }),
          run({ id: 'run-queued-2', createdAt: '2026-01-01T00:00:03.000Z' }),
        ],
      }),
    )

    expect(claimedIds(decision)).toEqual(['run-queued-1'])
  })

  it('并发窗口按智能体：两个智能体各 1，一次 capacity 8 也只能各领 1', () => {
    const decision = claim(
      view({
        agents: [agent({}), agent({ id: 'ag-2', name: '另一个' })],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-ag1-a', createdAt: '2026-01-01T00:00:01.000Z' }),
          run({ id: 'run-ag1-b', createdAt: '2026-01-01T00:00:02.000Z' }),
          run({ id: 'run-ag2-a', agentId: 'ag-2', createdAt: '2026-01-01T00:00:03.000Z' }),
          run({ id: 'run-ag2-b', agentId: 'ag-2', createdAt: '2026-01-01T00:00:04.000Z' }),
        ],
      }),
    )

    // capacity 只是单次领取上界；窗口分别由智能体算，互不占用
    expect(claimedIds(decision)).toEqual(['run-ag1-a', 'run-ag2-a'])
  })

  it('run 的智能体查不到（脏投影）：按 1 个并发位放行，不永久卡队列', () => {
    const decision = claim(
      view({
        agents: [agent({})],
        runtimes: [runtime()],
        runs: [
          run({
            id: 'run-ghost-agent',
            agentId: 'ag-missing',
            createdAt: '2026-01-01T00:00:01.000Z',
          }),
          run({ id: 'run-ghost-2', agentId: 'ag-missing', createdAt: '2026-01-01T00:00:02.000Z' }),
        ],
      }),
    )

    expect(claimedIds(decision)).toEqual(['run-ghost-agent'])
  })

  // 一条 `pnpm test` 会让别的工作流的 lint 闸门干等——这两条用例钉住「按连接分窗」。
  it('脚本窗口按连接：另一条连接上已有脚本在跑，本连接的脚本照常领取', () => {
    const decision = claim(
      view({
        runtimes: [runtime(), runtime({ id: 'rt-2', name: '第二条连接' })],
        runs: [
          run({
            id: 'run-other-running',
            agentId: null,
            runtimeId: 'rt-2',
            status: 'running',
            attempt: 1,
            leaseId: 'run-other-running:1',
            leaseUntil: '2026-11-04T12:02:00.000Z',
            startedAt: NOW,
            createdAt: '2026-01-01T00:00:01.000Z',
          }),
          run({
            id: 'run-mine',
            agentId: null,
            runtimeId: 'rt-1',
            createdAt: '2026-01-01T00:00:02.000Z',
          }),
        ],
      }),
      'rt-1',
    )

    expect(claimedIds(decision)).toEqual(['run-mine'])
  })

  it('脚本窗口按连接：同一连接上已有一条在跑，第二条继续排队', () => {
    const decision = claim(
      view({
        runtimes: [runtime()],
        runs: [
          run({
            id: 'run-running',
            agentId: null,
            status: 'running',
            attempt: 1,
            leaseId: 'run-running:1',
            leaseUntil: '2026-11-04T12:02:00.000Z',
            startedAt: NOW,
            createdAt: '2026-01-01T00:00:01.000Z',
          }),
          run({ id: 'run-queued', agentId: null, createdAt: '2026-01-01T00:00:02.000Z' }),
        ],
      }),
      'rt-1',
    )

    expect(claimedIds(decision)).toEqual([])
    expect(decision.facts).toEqual([])
  })

  it('capacity 小于候选数：只领上界条数（窗口不是唯一约束）', () => {
    const decision = claim(
      view({
        agents: [agent({})],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-1', createdAt: '2026-01-01T00:00:01.000Z' }),
          run({ id: 'run-2', createdAt: '2026-01-01T00:00:02.000Z' }),
        ],
      }),
      'rt-1',
      1,
    )

    expect(claimedIds(decision)).toEqual(['run-1'])
  })

  it('run 没有智能体（脏投影）：按 1 个并发位放行', () => {
    const decision = claim(
      view({
        agents: [agent()],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-no-agent', agentId: null, createdAt: '2026-01-01T00:00:01.000Z' }),
          run({ id: 'run-no-agent-2', agentId: null, createdAt: '2026-01-01T00:00:02.000Z' }),
        ],
      }),
    )

    expect(claimedIds(decision)).toEqual(['run-no-agent'])
  })

  it('窗口为 0 时零事实（running 已占满并发位）', () => {
    const decision = claim(
      view({
        agents: [agent({})],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-a', status: 'running', attempt: 1, leaseId: 'run-a:1' }),
          run({ id: 'run-b', status: 'running', attempt: 1, leaseId: 'run-b:1' }),
          run({ id: 'run-c' }),
        ],
      }),
    )

    expect(decision).toEqual({ facts: [] })
  })

  it('waiting 不占位：挂起等回答的 run 已释放并发位', () => {
    const decision = claim(
      view({
        agents: [agent({})],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-waiting', status: 'waiting', attempt: 1, leaseId: null }),
          run({ id: 'run-queued', createdAt: '2026-01-01T00:00:02.000Z' }),
        ],
      }),
    )

    expect(claimedIds(decision)).toEqual(['run-queued'])
  })

  it('running 占满唯一窗口则零领取；waiting 不占位', () => {
    const busy = claim(
      view({
        agents: [agent({})],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-running', status: 'running', attempt: 1, leaseId: 'run-running:1' }),
          run({ id: 'run-queued-1', createdAt: '2026-01-01T00:00:03.000Z' }),
        ],
      }),
    )
    // 窗口恒 1：running 已占满，queued 留在队里
    expect(claimedIds(busy)).toEqual([])

    const waiting = claim(
      view({
        agents: [agent({})],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-waiting', status: 'waiting', attempt: 1 }),
          run({ id: 'run-queued-1', createdAt: '2026-01-01T00:00:03.000Z' }),
          run({ id: 'run-queued-2', createdAt: '2026-01-01T00:00:04.000Z' }),
        ],
      }),
    )
    // waiting 不占位：窗口空着，先领排最前的一条
    expect(claimedIds(waiting)).toEqual(['run-queued-1'])
  })

  it('FIFO：notBefore 升序，同序按 queueSeq，再按 createdAt + id（存量兜底）', () => {
    // 每个候选挂一个自己的智能体：窗口恒 1，一次领取仍能看出全局顺序
    const many = [1, 2, 3, 4, 5, 6].map((n) => agent({ id: `ag-${n}`, name: `智能体${n}` }))
    const decision = claim(
      view({
        agents: many,
        runtimes: [runtime()],
        runs: [
          run({
            id: 'run-late',
            queueSeq: 99,
            agentId: 'ag-1',
            createdAt: '2026-01-01T00:00:03.000Z',
            notBefore: '2026-11-04T11:59:00.000Z',
          }),
          run({
            id: 'run-early',
            queueSeq: 1,
            agentId: 'ag-2',
            createdAt: '2026-01-01T00:00:01.000Z',
            notBefore: '2026-11-04T11:59:30.000Z',
          }),
          // 同一 notBefore：queueSeq 优先于 createdAt
          run({
            id: 'run-seq-b',
            queueSeq: 5,
            agentId: 'ag-3',
            createdAt: '2026-01-01T00:00:01.000Z',
          }),
          run({
            id: 'run-seq-a',
            queueSeq: 4,
            agentId: 'ag-4',
            createdAt: '2026-01-01T00:00:09.000Z',
          }),
          // 存量导入行 queueSeq=0：同值再按 createdAt、id 兜底
          run({
            id: 'run-legacy-b',
            queueSeq: 0,
            agentId: 'ag-5',
            createdAt: '2026-01-01T00:00:03.000Z',
          }),
          run({
            id: 'run-legacy-a',
            queueSeq: 0,
            agentId: 'ag-6',
            createdAt: '2026-01-01T00:00:03.000Z',
          }),
        ],
      }),
    )

    // notBefore=null 最前；同 notBefore 按 queueSeq；queueSeq 相同按 createdAt、id；再按 notBefore 先后
    expect(claimedIds(decision)).toEqual([
      'run-legacy-a',
      'run-legacy-b',
      'run-seq-a',
      'run-seq-b',
      'run-late',
      'run-early',
    ])
  })

  it('notBefore 未到不领取；恰好等于 now 可领取', () => {
    const decision = claim(
      view({
        agents: [agent({}), agent({ id: 'ag-2', name: '另一个' })],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-immediate' }),
          run({ id: 'run-due', notBefore: NOW, agentId: 'ag-2' }),
          run({ id: 'run-future', notBefore: FUTURE }),
        ],
      }),
    )

    expect(claimedIds(decision)).toEqual(['run-immediate', 'run-due'])
  })

  it('多运行时互不影响：各运行时只领自己的 run，窗口按智能体算', () => {
    const target = view({
      // 窗口恒 1：同一连接上挂两个智能体，各占各的窗口
      agents: [agent({ id: 'ag-rt1' }), agent({ id: 'ag-rt2', name: '另一个' })],
      runtimes: [runtime({ id: 'rt-1' }), runtime({ id: 'rt-2', name: '本机 dsh 2' })],
      runs: [
        run({
          id: 'run-rt1-running',
          runtimeId: 'rt-1',
          agentId: 'ag-rt1',
          status: 'running',
          attempt: 1,
        }),
        run({
          id: 'run-rt1-queued',
          runtimeId: 'rt-1',
          agentId: 'ag-rt1',
          createdAt: '2026-01-01T00:00:02.000Z',
        }),
        run({
          id: 'run-rt2-1',
          runtimeId: 'rt-2',
          agentId: 'ag-rt2',
          createdAt: '2026-01-01T00:00:03.000Z',
        }),
        run({
          id: 'run-rt2-2',
          runtimeId: 'rt-2',
          agentId: 'ag-rt2',
          createdAt: '2026-01-01T00:00:04.000Z',
        }),
        run({
          id: 'run-rt2-3',
          runtimeId: 'rt-2',
          agentId: 'ag-rt2',
          createdAt: '2026-01-01T00:00:05.000Z',
        }),
      ],
    })

    expect(claim(target, 'rt-1')).toEqual({ facts: [] })
    // rt-2 上三条候选都属于 ag-rt2，窗口恒 1，只领排最前的一条
    expect(claimedIds(claim(target, 'rt-2'))).toEqual(['run-rt2-1'])
  })

  it('窗口恒 1：running 占满后 capacity 再大也零领取', () => {
    const decision = claim(
      view({
        agents: [agent({})],
        runtimes: [runtime()],
        runs: [
          run({ id: 'run-a', status: 'running', attempt: 1 }),
          run({ id: 'run-b', status: 'running', attempt: 1 }),
          run({ id: 'run-c', createdAt: '2026-01-01T00:00:03.000Z' }),
          run({ id: 'run-d', createdAt: '2026-01-01T00:00:04.000Z' }),
        ],
      }),
    )

    expect(claimedIds(decision)).toEqual([])
  })

  it('leaseId / attempt / leaseUntil / deadlineAt 按租约与超时口径计算', () => {
    const fresh = run({ id: 'run-fresh', attempt: 0 })
    const retry = run({
      id: 'run-retry',
      attempt: 2,
      agentId: 'ag-2',
      createdAt: '2026-01-01T00:00:02.000Z',
    })
    const decision = claim(
      view({
        agents: [agent({}), agent({ id: 'ag-2', name: '另一个' })],
        runtimes: [runtime()],
        runs: [fresh, retry],
      }),
      'rt-1',
      8,
      env({ leaseMs: 1_000, runTimeoutMs: 5_000 }),
    )

    expect(decision.facts).toEqual([
      {
        type: 'run.claimed',
        actor: { kind: 'host', via: 'scheduler' },
        at: NOW,
        payload: {
          run: {
            ...fresh,
            status: 'running',
            leaseId: 'run-fresh:1',
            attempt: 1,
            leaseUntil: '2026-11-04T12:00:01.000Z',
            deadlineAt: '2026-11-04T12:00:05.000Z',
            startedAt: NOW,
          },
        },
      },
      {
        type: 'run.claimed',
        actor: { kind: 'host', via: 'scheduler' },
        at: NOW,
        payload: {
          run: {
            ...retry,
            status: 'running',
            leaseId: 'run-retry:3',
            attempt: 3,
            leaseUntil: '2026-11-04T12:00:01.000Z',
            deadlineAt: '2026-11-04T12:00:05.000Z',
            startedAt: NOW,
          },
        },
      },
    ])
  })

  it('M26：阶段配了 runTimeoutMs 就按阶段算 deadlineAt，没配 / 查不到阶段回落全局', () => {
    const decision = claim(
      view({
        // 四条候选各挂一个智能体：窗口恒 1，一次领取仍能把四种超时口径一起验掉
        agents: [1, 2, 3, 4].map((n) => agent({ id: `ag-${n}`, name: `智能体${n}` })),
        runtimes: [runtime()],
        stages: [
          stage({ id: 'st-1', runTimeoutMs: 5_400_000 }),
          stage({ id: 'st-2', runTimeoutMs: null }),
        ],
        runs: [
          run({ id: 'run-a', agentId: 'ag-1' }),
          run({
            id: 'run-b',
            agentId: 'ag-2',
            stageId: 'st-2',
            createdAt: '2026-01-01T00:00:01.000Z',
          }),
          run({
            id: 'run-c',
            agentId: 'ag-3',
            stageId: 'st-gone',
            createdAt: '2026-01-01T00:00:02.000Z',
          }),
          run({
            id: 'run-d',
            agentId: 'ag-4',
            purpose: 'chat',
            stageId: null,
            createdAt: '2026-01-01T00:00:03.000Z',
          }),
        ],
      }),
      'rt-1',
      8,
      env({ leaseMs: 1_000, runTimeoutMs: 60_000 }),
    )

    // 12:00 起算：阶段 90 min / 全局 60 s（阶段没配、阶段不存在、聊天 run 都走全局）
    expect(
      decision.facts.map((fact) => (fact.payload as RunClaimedPayload).run.deadlineAt),
    ).toEqual([
      '2026-11-04T13:30:00.000Z',
      '2026-11-04T12:01:00.000Z',
      '2026-11-04T12:01:00.000Z',
      '2026-11-04T12:01:00.000Z',
    ])
  })

  it('claim 后 run 行：status=running、租约/attempt/startedAt 落到新行，不改输入行', () => {
    const queued = run({ id: 'run-1', attempt: 1, queueSeq: 3, startedAt: null })
    const decision = claim(
      view({ runtimes: [runtime()], runs: [queued] }),
      'rt-1',
      1,
      env({ leaseMs: 1_000, runTimeoutMs: 5_000 }),
    )

    const claimed = (decision.facts[0]?.payload as RunClaimedPayload | undefined)?.run
    expect(claimed).toMatchObject({
      id: 'run-1',
      status: 'running',
      leaseId: 'run-1:2',
      attempt: 2,
      leaseUntil: '2026-11-04T12:00:01.000Z',
      deadlineAt: '2026-11-04T12:00:05.000Z',
      startedAt: NOW,
      queueSeq: 3,
    })
    // 纯函数：原 queued 行不被就地改写
    expect(queued).toMatchObject({
      status: 'queued',
      leaseId: null,
      attempt: 1,
      leaseUntil: null,
      deadlineAt: null,
      startedAt: null,
    })
  })

  it('默认限制：leaseUntil = now + 120s、deadlineAt = now + 30min', () => {
    const decision = claim(view({ runtimes: [runtime()], runs: [run({ id: 'run-1' })] }))

    expect(decision.facts).toHaveLength(1)
    expect(decision.facts[0]?.payload).toEqual({
      run: run({
        id: 'run-1',
        status: 'running',
        leaseId: 'run-1:1',
        attempt: 1,
        leaseUntil: '2026-11-04T12:02:00.000Z',
        deadlineAt: '2026-11-04T12:30:00.000Z',
        startedAt: NOW,
      }),
    })
  })

  it('无候选时零事实（不产 reject）', () => {
    expect(claim(view({ runtimes: [runtime()] }))).toEqual({ facts: [] })
  })

  it('非法 capacity 拒绝：必须是 1–8 的整数', () => {
    const target = view({ runtimes: [runtime()], runs: [run()] })

    for (const capacity of [0, 9, 1.5, Number.NaN]) {
      expect(claim(target, 'rt-1', capacity)).toEqual({
        facts: [],
        reject: { code: 'invalid_input', message: '领取数量必须是 1–8 的整数' },
      })
    }
  })

  it('运行时不存在拒绝；运行时未启用拒绝', () => {
    expect(claim(view(), 'rt-missing')).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '运行时不存在: rt-missing' },
    })

    const disabled = view({
      runtimes: [runtime({ enabled: false })],
      runs: [run()],
    })
    expect(claim(disabled)).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '运行时未启用: rt-1' },
    })
  })
})

describe('kernel/decide run.heartbeat 续租', () => {
  const heartbeat = (
    target: View,
    runId: string,
    leaseId: string,
    environment = env({ leaseMs: 1_000 }),
  ): ReturnType<typeof decide> =>
    decide(target, { type: 'run.heartbeat', runId, leaseId }, NOW, environment)

  it('leaseId 匹配当前租约：产 run.lease_extended，续租到 now + leaseMs', () => {
    const running = run({
      id: 'run-1',
      status: 'running',
      attempt: 1,
      leaseId: 'run-1:1',
      leaseUntil: '2026-11-04T12:00:30.000Z',
    })
    const target = view({ runs: [running] })

    expect(heartbeat(target, 'run-1', 'run-1:1')).toEqual({
      facts: [
        {
          type: 'run.lease_extended',
          actor: { kind: 'host', via: 'scheduler' },
          at: NOW,
          payload: {
            run: { ...running, leaseUntil: '2026-11-04T12:00:01.000Z' },
          },
        },
      ],
    })
  })

  it('leaseId 不匹配：零事实，也不产 reject（避免调度器噪音）', () => {
    const target = view({
      runs: [run({ id: 'run-1', status: 'running', attempt: 1, leaseId: 'run-1:1' })],
    })

    expect(heartbeat(target, 'run-1', 'run-1:2')).toEqual({ facts: [] })
  })

  it('run 不存在 / 尚未领取（leaseId 为空）：零事实', () => {
    const target = view({ runs: [run({ id: 'run-1', leaseId: null })] })

    expect(heartbeat(target, 'run-missing', 'run-missing:1')).toEqual({ facts: [] })
    expect(heartbeat(target, 'run-1', 'run-1:1')).toEqual({ facts: [] })
  })
})

describe('kernel/decide 重试续接（M48）', () => {
  const runningWith = (over: Partial<RunRow> = {}): RunRow =>
    run({
      id: 'run-1',
      status: 'running',
      attempt: 1,
      leaseId: 'run-1:1',
      leaseUntil: '2026-11-04T12:00:30.000Z',
      ...over,
    })

  it('心跳带会话 id：写进 run 行（被回收的轮次也留着，供重排续接）', () => {
    const decision = decide(
      view({ runs: [runningWith()] }),
      { type: 'run.heartbeat', runId: 'run-1', leaseId: 'run-1:1', sessionId: 'sess-a' },
      NOW,
      env({ leaseMs: 1_000 }),
    )

    expect(decision.facts).toHaveLength(1)
    expect((decision.facts[0]?.payload as { run: RunRow }).run.sessionId).toBe('sess-a')
  })

  it('会话 id 与行上相同：续租照产，行上不出现多余键', () => {
    const active = runningWith({ sessionId: 'sess-a' })
    const decision = decide(
      view({ runs: [active] }),
      { type: 'run.heartbeat', runId: 'run-1', leaseId: 'run-1:1', sessionId: 'sess-a' },
      NOW,
      env({ leaseMs: 1_000 }),
    )

    expect((decision.facts[0]?.payload as { run: RunRow }).run).toEqual({
      ...active,
      leaseUntil: '2026-11-04T12:00:01.000Z',
    })
  })

  it('心跳未带会话 id：行上原样保留（不清空、不报错）', () => {
    const active = runningWith({ sessionId: 'sess-a' })
    const decision = decide(
      view({ runs: [active] }),
      { type: 'run.heartbeat', runId: 'run-1', leaseId: 'run-1:1' },
      NOW,
      env({ leaseMs: 1_000 }),
    )

    expect((decision.facts[0]?.payload as { run: RunRow }).run.sessionId).toBe('sess-a')
  })

  it('重试轮（attempts>0）：领取时把上一轮的会话 id 带进 resumeSessionId', () => {
    const queued = run({ id: 'run-1', status: 'queued', attempts: 1, sessionId: 'sess-a' })
    const decision = claim(view({ runtimes: [runtime()], runs: [queued] }), 'rt-1', 1)

    expect((decision.facts[0]?.payload as RunClaimedPayload).run.resumeSessionId).toBe('sess-a')
  })

  it('首次领取（attempts=0）不续接：没有可续的会话', () => {
    const queued = run({ id: 'run-1', status: 'queued', sessionId: 'sess-a' })
    const decision = claim(view({ runtimes: [runtime()], runs: [queued] }), 'rt-1', 1)

    expect((decision.facts[0]?.payload as RunClaimedPayload).run.resumeSessionId).toBeNull()
  })

  it('卡片回答续接已写好的 resumeSessionId 不被上一轮的 sessionId 覆盖', () => {
    const queued = run({
      id: 'run-1',
      status: 'queued',
      attempts: 1,
      sessionId: 'sess-old',
      resumeSessionId: 'sess-answer',
    })
    const decision = claim(view({ runtimes: [runtime()], runs: [queued] }), 'rt-1', 1)

    expect((decision.facts[0]?.payload as RunClaimedPayload).run.resumeSessionId).toBe(
      'sess-answer',
    )
  })
})

describe('kernel/decide run.receipt 回执', () => {
  it('成功回执：run.succeeded 写终态并清租约/超时；任务不在视图时零流转', () => {
    const active = running()
    const decision = receive(
      view({ runs: [active] }),
      'run-1',
      receipt({
        output: '完成',
        sessionId: 'sess-1',
        usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 3, cacheWriteTokens: 4 },
        exitCode: 0,
        durationMs: 1_234,
        // 成功回执即使带了失败文案也不落库
        error: '不该出现在成功终态',
      }),
    )

    expect(decision).toEqual({
      facts: [
        {
          type: 'run.succeeded',
          actor: HOST,
          at: NOW,
          payload: {
            run: settledRow(active, {
              status: 'succeeded',
              output: '完成',
              sessionId: 'sess-1',
              usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 3, cacheWriteTokens: 4 },
              exitCode: 0,
              durationMs: 1_234,
            }),
          },
        },
      ],
    })
  })

  it('失败回执：errorCode 缺省 run_failed，写 exitCode/durationMs 与失败文案', () => {
    const active = running()
    const decision = receive(
      view({ runs: [active] }),
      'run-1',
      receipt({
        status: 'failed',
        exitCode: 1,
        durationMs: 900,
        error: '启动失败：找不到可执行文件',
      }),
    )

    expect(decision).toEqual({
      facts: [
        {
          type: 'run.failed',
          actor: HOST,
          at: NOW,
          payload: {
            run: settledRow(active, {
              status: 'failed',
              error: '启动失败：找不到可执行文件',
              errorCode: 'run_failed',
              exitCode: 1,
              durationMs: 900,
            }),
          },
        },
      ],
    })

    // 回执带 errorCode 时按原值归类，不再回退 run_failed
    const timeout = receive(
      view({ runs: [running()] }),
      'run-1',
      receipt({ status: 'failed', errorCode: 'timeout' }),
    )
    expect((timeout.facts[0]?.payload as { run: RunRow }).run.errorCode).toBe('timeout')
  })

  it('取消回执：errorCode 缺省 cancelled，且不推进阶段', () => {
    const active = running()
    const decision = receive(
      view({
        runs: [active],
        workflows: [workflow()],
        stages: [stage()],
        tasks: [task()],
      }),
      'run-1',
      receipt({ status: 'cancelled' }),
    )

    expect(decision.facts).toEqual([
      {
        type: 'run.cancelled',
        actor: HOST,
        at: NOW,
        payload: {
          run: settledRow(active, { status: 'cancelled', errorCode: 'cancelled' }),
        },
      },
    ])
  })

  it('迟到回执（旧 attempt 的 leaseId）：只记 receipt_rejected，不改状态', () => {
    const active = running({ attempt: 2, leaseId: 'run-1:2' })
    const decision = receive(
      view({ runs: [active] }),
      'run-1',
      receipt({ leaseId: 'run-1:1', turn: 1 }),
    )

    expect(decision).toEqual({
      facts: [
        {
          type: 'run.receipt_rejected',
          actor: HOST,
          at: NOW,
          payload: { runId: 'run-1', leaseId: 'run-1:1', turn: 1, reason: 'lease_mismatch' },
        },
      ],
    })
  })

  it('轮次不匹配（旧 turn）：只记 receipt_rejected', () => {
    const active = running({ attempt: 2, leaseId: 'run-1:2', turn: 2 })
    const decision = receive(
      view({ runs: [active] }),
      'run-1',
      receipt({ leaseId: 'run-1:2', turn: 1 }),
    )

    expect(decision).toEqual({
      facts: [
        {
          type: 'run.receipt_rejected',
          actor: HOST,
          at: NOW,
          payload: { runId: 'run-1', leaseId: 'run-1:2', turn: 1, reason: 'turn_mismatch' },
        },
      ],
    })
  })

  it('重复终态（run 已落任意终态）：只记 receipt_rejected', () => {
    for (const status of ['succeeded', 'failed', 'cancelled'] as const) {
      const done = running({ status, leaseId: null, endedAt: NOW })
      const decision = receive(
        view({ runs: [done] }),
        'run-1',
        receipt({ leaseId: 'run-1:1', turn: 1 }),
      )

      expect(decision).toEqual({
        facts: [
          {
            type: 'run.receipt_rejected',
            actor: HOST,
            at: NOW,
            payload: { runId: 'run-1', leaseId: 'run-1:1', turn: 1, reason: 'terminal' },
          },
        ],
      })
    }
  })

  it('未知 run：reject not_found，不伪造审计事实', () => {
    expect(receive(view(), 'run-missing')).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '运行不存在: run-missing' },
    })
  })

  it('回执带 ask：先建卡再 run.waiting（释放租约/超时，且不占并发位）', () => {
    const active = running({ sessionId: 'sess-old' })
    const decision = receive(
      view({ runs: [active] }),
      'run-1',
      receipt({
        status: 'succeeded',
        ask: [{ title: '确认', options: ['好'] }],
        sessionId: 'sess-wait',
      }),
    )

    expect(decision.facts).toEqual([
      {
        type: 'card.opened',
        actor: HOST,
        at: NOW,
        payload: {
          card: {
            id: 'card-new-1',
            runId: 'run-1',
            taskId: 't-1',
            conversationId: null,
            title: '确认',
            text: '',
            kind: 'ask',
            options: ['好'],
            optionActions: [],
            key: null,
            version: 1,
            status: 'open',
            delivery: 'pending',
            deliveryRef: null,
            deliveryAttempts: 0,
            nextDeliveryAt: null,
            deliveryGivenUp: false,
            deliveryRefs: {},
            answeredByRef: null,
            optionIndex: null,
            answeredBy: null,
            answeredAt: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
      },
      {
        type: 'run.waiting',
        actor: HOST,
        at: NOW,
        payload: {
          run: {
            ...active,
            status: 'waiting',
            sessionId: 'sess-wait',
            leaseId: null,
            leaseUntil: null,
            deadlineAt: null,
          },
          cardIds: ['card-new-1'],
        },
      },
    ])

    // 用同一视图再领取：waiting 不占位，下一条 queued 可以被领取
    const waiting = (decision.facts[1]?.payload as RunWaitingPayload).run
    const nextClaim = claim(
      view({
        agents: [agent({})],
        runtimes: [runtime()],
        runs: [waiting, run({ id: 'run-2', createdAt: '2026-01-01T00:00:02.000Z' })],
      }),
    )
    expect(claimedIds(nextClaim)).toEqual(['run-2'])
  })

  it('回执 ask 且没带 sessionId：保留 run 上已有的会话 id', () => {
    const active = running({ sessionId: 'sess-old' })
    const decision = receive(
      view({ runs: [active] }),
      'run-1',
      receipt({ ask: [{ title: '确认', options: ['好'] }] }),
    )

    const waiting = (decision.facts[1]?.payload as RunWaitingPayload).run
    expect(waiting.sessionId).toBe('sess-old')
  })

  it('M58 抬档：结算前按硬信号抬档，同批产 task.tier_changed 且流转按新档解析', () => {
    const active = running()
    // 描述命中「发布」→ 不可逆动作 → 抬到 full（闸门阶段不再被跳过）
    const current = task({ currentStageId: 'st-1', description: '改完直接发布到生产' })
    const decision = receive(
      view({
        runs: [active],
        workflows: [workflow()],
        stages: [
          stage({ id: 'st-1', position: 0 }),
          stage({ id: 'st-2', position: 1, minTier: 'standard', judge: { maxFails: null } }),
        ],
        tasks: [current],
      }),
      'run-1',
      receipt({ output: 'ok' }),
    )

    const types = decision.facts.map((fact) => fact.type)
    expect(types).toEqual(['run.succeeded', 'task.tier_changed', 'task.moved'])
    const raised = decision.facts[1]?.payload as {
      from: string
      to: string
      signal: string
      reason: string
    }
    expect(raised).toMatchObject({ from: 'quick', to: 'full', signal: 'irreversible' })
    expect(raised.reason).toContain('发布')
    // 流转按新档解析：进了闸门（若仍按 quick，会被过滤到「已完成」）
    const moved = decision.facts[2]?.payload as { to: string }
    expect(moved.to).toBe('st-2')
  })

  it('成功且还有下一阶段：产 task.moved 到下一阶段（updatedAt=now）', () => {
    const active = running()
    const current = task({ currentStageId: 'st-1' })
    const decision = receive(
      view({
        runs: [active],
        workflows: [workflow()],
        stages: [stage({ id: 'st-1', position: 0 }), stage({ id: 'st-2', position: 1 })],
        tasks: [current],
      }),
      'run-1',
      receipt({ output: 'ok' }),
    )

    expect(decision.facts).toEqual([
      {
        type: 'run.succeeded',
        actor: HOST,
        at: NOW,
        payload: { run: settledRow(active, { status: 'succeeded', output: 'ok' }) },
      },
      {
        type: 'task.moved',
        actor: HOST,
        at: NOW,
        payload: {
          task: { ...current, currentStageId: 'st-2', updatedAt: NOW, gateFailsByStage: {} },
          from: 'st-1',
          to: 'st-2',
        },
      },
    ])
  })

  it('成功且已是最后阶段（close 出口）：产 task.finished + task.archived，不留 from===to 的 task.moved（M53）', () => {
    const active = running()
    const current = task()
    const decision = receive(
      view({
        runs: [active],
        workflows: [workflow()],
        stages: [stage({ id: 'st-1', position: 0 })],
        tasks: [current],
      }),
      'run-1',
      receipt(),
    )

    const settled = { ...current, updatedAt: NOW, gateFailsByStage: {} }
    // close 是「原地结束」：阶段没动，就不该多一条 task.moved
    expect(decision.facts.slice(1).map((fact) => fact.type)).toEqual([
      'task.finished',
      'task.archived',
    ])
    expect(decision.facts[1]).toEqual({
      type: 'task.finished',
      actor: HOST,
      at: NOW,
      payload: { task: settled, outcome: 'done' },
    })
    expect(decision.facts[2]).toEqual({
      type: 'task.archived',
      actor: HOST,
      at: NOW,
      payload: { task: { ...settled, archivedAt: NOW } },
    })
  })

  it('失败且显式原地等待：零流转效果，不重建 run', () => {
    const decision = receive(
      view({
        runs: [running()],
        workflows: [workflow()],
        stages: [stage({ id: 'st-1', position: 0, exits: { errored: { do: 'await' } } })],
        tasks: [task({ currentStageId: 'st-1' })],
      }),
      'run-1',
      receipt({ status: 'failed' }),
    )

    expect(decision.facts).toHaveLength(1)
    expect(decision.facts[0]?.type).toBe('run.failed')
  })

  it('失败且未配置 errored 出口：默认进已阻塞，只落已阻塞相关事实', () => {
    const current = task({ currentStageId: 'st-2' })
    const decision = receive(
      view({
        runs: [running()],
        workflows: [workflow()],
        stages: [
          stage({ id: 'st-1', position: 0 }),
          stage({ id: 'st-2', position: 1 }),
          stage({
            id: 'st-blocked',
            name: '已阻塞',
            position: 2,
            entryMode: 'none',
            agentId: null,
            builtin: 'blocked',
          }),
        ],
        tasks: [current],
      }),
      'run-1',
      receipt({ status: 'failed' }),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.failed',
      'task.moved',
      'task.comment_added',
      'card.opened',
    ])
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-blocked' })
  })

  it('失败且显式配置打回目标：产 task.moved 到该阶段', () => {
    const current = task({ currentStageId: 'st-2' })
    const decision = receive(
      view({
        runs: [running()],
        workflows: [workflow()],
        stages: [
          stage({ id: 'st-1', position: 0 }),
          stage({ id: 'st-2', position: 1, exits: { errored: { do: 'goto', stageId: 'st-1' } } }),
        ],
        tasks: [current],
      }),
      'run-1',
      receipt({ status: 'failed' }),
    )

    expect(decision.facts[1]).toEqual({
      type: 'task.moved',
      actor: HOST,
      at: NOW,
      payload: {
        task: { ...current, currentStageId: 'st-1', updatedAt: NOW, gateFailsByStage: {} },
        from: 'st-2',
        to: 'st-1',
      },
    })
  })

  it('任务已结束（停在终态阶段）/ 阶段无效：只落终态，零流转事实', () => {
    const completed = task({ currentStageId: 'st-done' })
    const completedDecision = receive(
      view({
        runs: [running()],
        workflows: [workflow()],
        stages: [
          stage(),
          stage({ id: 'st-done', position: 9, builtin: 'done', entryMode: 'none', agentId: null }),
        ],
        tasks: [completed],
      }),
      'run-1',
      receipt(),
    )
    expect(completedDecision.facts).toHaveLength(1)

    const invalid = task({ currentStageId: 'st-missing' })
    const invalidDecision = receive(
      view({
        runs: [running()],
        workflows: [workflow()],
        stages: [stage()],
        tasks: [invalid],
      }),
      'run-1',
      receipt(),
    )
    expect(invalidDecision.facts).toHaveLength(1)
    expect(invalidDecision.facts[0]?.type).toBe('run.succeeded')
  })

  it('运行数据缺挂载（stage 缺 taskId / 工作流已删 / chat 缺 conversationId）：只落终态', () => {
    const stageRun = running({
      id: 'run-no-task',
      taskId: null,
      stageId: null,
      leaseId: 'run-no-task:1',
    })
    expect(
      receive(view({ runs: [stageRun] }), 'run-no-task', receipt({ leaseId: 'run-no-task:1' }))
        .facts,
    ).toHaveLength(1)

    // 任务在，但它引用的工作流不在视图里
    expect(
      receive(view({ runs: [running()], stages: [stage()], tasks: [task()] }), 'run-1', receipt())
        .facts,
    ).toHaveLength(1)

    const chatRun = running({
      id: 'run-no-cv',
      purpose: 'chat',
      taskId: null,
      stageId: null,
      conversationId: null,
      leaseId: 'run-no-cv:1',
    })
    expect(
      receive(view({ runs: [chatRun] }), 'run-no-cv', receipt({ leaseId: 'run-no-cv:1' })).facts,
    ).toHaveLength(1)
  })

  it('聊天终态：产 assistant message.appended（挂 runId，content=output）', () => {
    const chat = running({
      id: 'run-chat',
      purpose: 'chat',
      taskId: null,
      stageId: null,
      conversationId: 'cv-1',
      leaseId: 'run-chat:1',
    })
    const decision = receive(
      view({ runs: [chat], conversations: [conversation()] }),
      'run-chat',
      receipt({ leaseId: 'run-chat:1', output: '你好' }),
    )

    expect(decision.facts).toEqual([
      {
        type: 'run.succeeded',
        actor: HOST,
        at: NOW,
        payload: { run: settledRow(chat, { status: 'succeeded', output: '你好' }) },
      },
      {
        type: 'message.appended',
        actor: HOST,
        at: NOW,
        payload: {
          conversationId: 'cv-1',
          messageId: 'message-new-1',
          role: 'assistant',
          content: '你好',
          runId: 'run-chat',
          error: null,
        },
      },
    ])
  })

  it('聊天失败终态：run.error 与 message.error 都用回执失败文案', () => {
    const chat = running({
      id: 'run-chat',
      purpose: 'chat',
      taskId: null,
      stageId: null,
      conversationId: 'cv-1',
      leaseId: 'run-chat:1',
    })
    const decision = receive(
      view({ runs: [chat], conversations: [conversation()] }),
      'run-chat',
      receipt({ leaseId: 'run-chat:1', status: 'failed', error: '进程崩溃' }),
    )

    expect(decision.facts[0]).toEqual({
      type: 'run.failed',
      actor: HOST,
      at: NOW,
      payload: {
        run: settledRow(chat, { status: 'failed', error: '进程崩溃', errorCode: 'run_failed' }),
      },
    })
    expect(decision.facts[1]).toEqual({
      type: 'message.appended',
      actor: HOST,
      at: NOW,
      payload: {
        conversationId: 'cv-1',
        messageId: 'message-new-1',
        role: 'assistant',
        content: '',
        runId: 'run-chat',
        error: '进程崩溃',
      },
    })
  })
})

describe('kernel/decide 删除任务与 run.removed（D13）', () => {
  const removeTask = (target: View): ReturnType<typeof decide> =>
    decide(target, { type: 'task.remove', commandId: 'cmd-1', id: 't-1' }, NOW, env())

  it('task.remove：先按入队序删该任务的全部 run，再删任务', () => {
    const decision = removeTask(
      view({
        tasks: [task()],
        runs: [
          run({ id: 'run-b', queueSeq: 2 }),
          run({ id: 'run-a', queueSeq: 1 }),
          run({ id: 'run-other', taskId: 't-2', queueSeq: 3 }),
        ],
      }),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.removed',
      'run.removed',
      'task.removed',
    ])
    expect(
      decision.facts.slice(0, 2).map((fact) => (fact.payload as RunRemovedPayload).runId),
    ).toEqual(['run-a', 'run-b'])
    expect((decision.facts[2]?.payload as { task: Task }).task.id).toBe('t-1')
  })

  it('task.remove：任务没有 run 时只产 task.removed', () => {
    const decision = removeTask(view({ tasks: [task()] }))

    expect(decision.facts.map((fact) => fact.type)).toEqual(['task.removed'])
  })

  it('workflow.remove：级联删任务时逐任务先删 run 再删任务', () => {
    const decision = decide(
      view({
        workflows: [workflow()],
        stages: [stage({ id: 'st-1', position: 0 })],
        tasks: [task({ id: 't-1' }), task({ id: 't-2' })],
        runs: [
          run({ id: 'run-1', taskId: 't-1', queueSeq: 1 }),
          run({ id: 'run-2', taskId: 't-1', queueSeq: 2 }),
          run({ id: 'run-3', taskId: 't-2', queueSeq: 3 }),
        ],
      }),
      { type: 'workflow.remove', commandId: 'cmd-1', id: 'wf-1' },
      NOW,
      env(),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'workflow.removed',
      'stage.deleted',
      'run.removed',
      'run.removed',
      'task.removed',
      'run.removed',
      'task.removed',
    ])
    expect(
      decision.facts
        .filter((fact) => fact.type === 'run.removed')
        .map((fact) => (fact.payload as RunRemovedPayload).runId),
    ).toEqual(['run-1', 'run-2', 'run-3'])
  })

  it('删除事实序列自洽：project 折叠后得到 runs / tasks 删除（重建等价）', () => {
    const decision = removeTask(
      view({
        tasks: [task()],
        runs: [run({ id: 'run-a', queueSeq: 1 }), run({ id: 'run-b', queueSeq: 2 })],
      }),
    )

    const changes = decision.facts.flatMap((fact, index) => project({ ...fact, seq: index + 1 }))

    expect(changes).toEqual([
      { table: 'runs', key: 'run-a', row: null },
      { table: 'runs', key: 'run-b', row: null },
      { table: 'tasks', key: 't-1', row: null },
    ])
  })
})

describe('kernel/decide clock.tick 时间到期', () => {
  it('租约过期：attempts+1、回 queued、notBefore=now+backoff，清租约与超时', () => {
    const active = running({ leaseUntil: NOW, deadlineAt: FUTURE })
    const decision = tick(
      view({ runs: [active] }),
      env({ backoffBaseMs: 1_000, backoffCapMs: 10_000 }),
    )

    expect(decision.facts).toEqual([
      {
        type: 'run.abandoned',
        actor: { kind: 'host', via: 'timer' },
        at: NOW,
        payload: {
          run: {
            ...active,
            status: 'queued',
            attempts: 1,
            notBefore: '2026-11-04T12:00:01.000Z',
            leaseId: null,
            leaseUntil: null,
            deadlineAt: null,
          },
        },
      },
    ])
  })

  it('退避按 attempts 指数递增：第二次失败 = base × 2', () => {
    const active = running({ leaseUntil: NOW, deadlineAt: FUTURE, attempts: 1 })
    const decision = tick(
      view({ runs: [active] }),
      env({ backoffBaseMs: 1_000, backoffCapMs: 10_000 }),
    )

    expect((decision.facts[0]?.payload as { run: RunRow }).run).toMatchObject({
      attempts: 2,
      notBefore: '2026-11-04T12:00:02.000Z',
    })
  })

  it('退避封顶 backoffCapMs', () => {
    const active = running({ leaseUntil: NOW, deadlineAt: FUTURE, attempts: 5 })
    const decision = tick(
      view({ runs: [active] }),
      env({ backoffBaseMs: 1_000, backoffCapMs: 3_000, maxAttempts: 10 }),
    )

    expect((decision.facts[0]?.payload as { run: RunRow }).run.notBefore).toBe(
      '2026-11-04T12:00:03.000Z',
    )
  })

  it('attempts 达到 maxAttempts：落 run.failed{executor_lost}，不再入队', () => {
    const active = running({ leaseUntil: NOW, deadlineAt: FUTURE, attempts: 2 })
    const decision = tick(view({ runs: [active] }), env({ maxAttempts: 3 }))

    expect(decision.facts).toEqual([
      {
        type: 'run.failed',
        actor: { kind: 'host', via: 'timer' },
        at: NOW,
        payload: {
          run: settledRow(active, { status: 'failed', errorCode: 'executor_lost', attempts: 3 }),
        },
      },
    ])
  })

  it('取消后崩溃：租约过期直接落 run.cancelled，不再重排执行', () => {
    const active = running({ cancelRequested: true, leaseUntil: NOW, deadlineAt: FUTURE })
    const decision = tick(view({ runs: [active] }))

    expect(decision.facts).toEqual([
      {
        type: 'run.cancelled',
        actor: { kind: 'host', via: 'timer' },
        at: NOW,
        payload: {
          run: {
            ...active,
            status: 'cancelled',
            error: '已取消',
            errorCode: 'cancelled',
            endedAt: NOW,
            leaseId: null,
            leaseUntil: null,
            deadlineAt: null,
          },
        },
      },
    ])
  })

  it('deadlineAt 到期：优先落 run.failed{timeout}（即使租约也过期）', () => {
    const active = running({ leaseUntil: NOW, deadlineAt: NOW })
    const decision = tick(view({ runs: [active] }))

    expect(decision.facts).toEqual([
      {
        type: 'run.failed',
        actor: { kind: 'host', via: 'timeout' },
        at: NOW,
        payload: {
          run: settledRow(active, { status: 'failed', errorCode: 'timeout', durationMs: 0 }),
        },
      },
    ])
  })

  it('deadlineAt 到期：durationMs = now − startedAt，超时 run 的耗时不留空', () => {
    const active = running({
      leaseUntil: NOW,
      deadlineAt: NOW,
      startedAt: '2026-11-04T11:00:00.000Z',
    })
    const decision = tick(view({ runs: [active] }))

    expect((decision.facts[0]?.payload as { run: RunRow }).run.durationMs).toBe(3_600_000)
  })

  it('deadlineAt 到期但 startedAt 为空：durationMs 保持 null', () => {
    const active = running({ leaseUntil: NOW, deadlineAt: NOW, startedAt: null })
    const decision = tick(view({ runs: [active] }))

    expect((decision.facts[0]?.payload as { run: RunRow }).run.durationMs).toBeNull()
  })

  it('downtimeMs 补时：在跑 run 的 deadlineAt 顺延，leaseUntil 不动，本轮不判超时', () => {
    const active = running({ leaseUntil: NOW, deadlineAt: NOW })
    const decision = decide(
      view({ runs: [active] }),
      { type: 'clock.tick', downtimeMs: 1_800_000 },
      NOW,
      env(),
    )

    expect(decision.facts).toEqual([
      {
        type: 'run.lease_extended',
        actor: HOST,
        at: NOW,
        payload: { run: { ...active, deadlineAt: '2026-11-04T12:30:00.000Z' } },
      },
    ])
  })

  it('downtimeMs 补时只改 running：waiting / 终态不动（零事实后按原规则走）', () => {
    const waiting = running({ status: 'waiting', leaseUntil: null, deadlineAt: null })
    const decision = decide(
      view({ runs: [waiting] }),
      { type: 'clock.tick', downtimeMs: 1_800_000 },
      NOW,
      env(),
    )

    expect(decision.facts).toEqual([])
  })

  it('未到期 / 终态 / waiting：零事实', () => {
    expect(tick(view({ runs: [running({ leaseUntil: FUTURE, deadlineAt: FUTURE })] }))).toEqual({
      facts: [],
    })
    expect(
      tick(view({ runs: [running({ status: 'succeeded', leaseUntil: NOW, deadlineAt: NOW })] })),
    ).toEqual({ facts: [] })
    expect(
      tick(view({ runs: [running({ status: 'waiting', leaseUntil: NOW, deadlineAt: NOW })] })),
    ).toEqual({ facts: [] })
  })
})

describe('kernel/decide run.cancel 取消', () => {
  it('queued / running / waiting 可取消：产 run.cancel_requested 并标记 cancelRequested', () => {
    for (const status of ['queued', 'running', 'waiting'] as const) {
      const active = run({ status, leaseId: status === 'queued' ? null : 'run-1:1' })
      expect(cancel(view({ runs: [active] }))).toEqual({
        facts: [
          {
            type: 'run.cancel_requested',
            actor: { kind: 'owner', via: 'ui' },
            at: NOW,
            payload: { run: { ...active, cancelRequested: true }, by: 'owner' },
          },
        ],
      })
    }
  })

  it('终态 reject conflict；不存在 reject not_found', () => {
    expect(cancel(view({ runs: [run({ status: 'succeeded' })] }))).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '运行已结束，无法取消: run-1' },
    })
    expect(cancel(view(), 'run-missing')).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '运行不存在: run-missing' },
    })
  })

  it('重复取消：零事实（幂等）', () => {
    expect(cancel(view({ runs: [run({ status: 'running', cancelRequested: true })] }))).toEqual({
      facts: [],
    })
  })
})

describe('kernel/decide run.host_settled 宿主兜底', () => {
  it('failed：默认 executor_lost，写 error/output/session/usage/duration 并清租约', () => {
    const active = running({ sessionId: 'sess-old' })
    const usage = { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 }
    const decision = hostSettle(view({ runs: [active] }), {
      status: 'failed',
      leaseId: 'run-1:1',
      turn: 1,
      error: '执行器不可达',
      output: '部分输出',
      sessionId: 'sess-new',
      usage,
      durationMs: 500,
    })

    expect(decision).toEqual({
      facts: [
        {
          type: 'run.failed',
          actor: HOST,
          at: NOW,
          payload: {
            run: settledRow(active, {
              status: 'failed',
              error: '执行器不可达',
              errorCode: 'executor_lost',
              output: '部分输出',
              sessionId: 'sess-new',
              usage,
              durationMs: 500,
            }),
          },
        },
      ],
    })
  })

  it('cancelled：默认 errorCode cancelled，actor host/cancel', () => {
    const active = running()
    const decision = hostSettle(view({ runs: [active] }), {
      status: 'cancelled',
      error: '已取消',
    })

    expect(decision.facts).toEqual([
      {
        type: 'run.cancelled',
        actor: { kind: 'host', via: 'cancel' },
        at: NOW,
        payload: {
          run: settledRow(active, {
            status: 'cancelled',
            error: '已取消',
            errorCode: 'cancelled',
          }),
        },
      },
    ])
  })

  it('显式 errorCode（timeout）按原值归类', () => {
    const decision = hostSettle(view({ runs: [running()] }), {
      status: 'failed',
      errorCode: 'timeout',
    })

    expect((decision.facts[0]?.payload as { run: RunRow }).run.errorCode).toBe('timeout')
  })

  it('迟到（leaseId / turn 不匹配）与重复（run 已终态）：零事实（幂等）', () => {
    expect(
      hostSettle(view({ runs: [running({ leaseId: 'run-1:2' })] }), { leaseId: 'run-1:1' }),
    ).toEqual({ facts: [] })
    expect(hostSettle(view({ runs: [running({ turn: 2 })] }), { turn: 1 })).toEqual({ facts: [] })
    expect(hostSettle(view({ runs: [running({ status: 'succeeded' })] }))).toEqual({ facts: [] })
  })

  it('未知 run reject not_found；succeeded 状态不产成功终态', () => {
    expect(hostSettle(view(), { runId: 'run-missing' })).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '运行不存在: run-missing' },
    })
    expect(hostSettle(view({ runs: [running()] }), { status: 'succeeded' })).toEqual({
      facts: [],
    })
  })
})

describe('kernel/decide 对话输入（T14a 已实现，不再 unsupported）', () => {
  it('chat.create 走已实现分支：缺智能体时 not_found', () => {
    expect(
      decide(view(), { commandId: 'm5-chat', type: 'chat.create', agentId: 'ag-404' }, NOW, env()),
    ).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '智能体不存在: ag-404' },
    })
  })
})

describe('kernel/decide 闸门流转（M11）', () => {
  const gateStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({
      id: 'st-2',
      position: 1,
      name: '自测',
      judge: { maxFails: 2 },

      exits: { passed: { do: 'goto', stageId: 'st-3' }, failed: { do: 'goto', stageId: 'st-1' } },
      ...over,
    })

  const gateView = (taskOver: Partial<Task> = {}): View =>
    view({
      runs: [running({ stageId: 'st-2' })],
      workflows: [{ id: 'wf-1', name: '研发', description: '', createdAt: CREATED }],
      stages: [stage({ id: 'st-1', position: 0 }), gateStage(), stage({ id: 'st-3', position: 2 })],
      tasks: [task({ currentStageId: 'st-2', ...taskOver })],
    })

  it('pass 且证据齐全 → 走通过分支', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({ verdict: 'pass', checks: [{ cmd: 'pnpm check', exitCode: 0 }] }),
    )
    expect(decision.reject).toBeUndefined()
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-3' })
    // 通过即进下一阶段：判定预算清零（覆盖完整才算 pass）
    expect((moved?.payload as { task: Task }).task.gateFailsByStage).toEqual({})
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(true)
  })

  it('说 pass 但证据里有非 0 退出码 → 视为没结论，原地不动', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({ verdict: 'pass', checks: [{ cmd: 'pnpm check', exitCode: 1 }] }),
    )
    expect(
      decision.facts.some((fact) => fact.type === 'task.moved' || fact.type === 'task.finished'),
    ).toBe(false)
  })

  it('说 pass 但拿不出证据 → 视为没结论', () => {
    const decision = receive(gateView(), 'run-1', receipt({ verdict: 'pass' }))
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
  })

  it('fail 未达上限 → 走未通过分支并累计次数', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [{ key: 'R1', severity: 'high', claim: '未通过', requiredAction: '修复' }],
      }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-1' })
    expect((moved?.payload as { task: Task }).task.gateFailsByStage).toEqual({ 'st-2': 1 })
  })

  it('修复阶段完成后回到同一闸门：累计次数不被清零（回环保留）', () => {
    // st-1 是修复阶段（非闸门），它 done 的默认去向是下一个自添加阶段 st-2（还是同一闸门）。
    // 这里 gateFails=1 必须在 st-1 → st-2 这一跳保留，否则闸门计数每轮归零、maxFails 永远到不了。
    const repairView = view({
      runs: [running({ stageId: 'st-1' })],
      workflows: [{ id: 'wf-1', name: '研发', description: '', createdAt: CREATED }],
      stages: [stage({ id: 'st-1', position: 0 }), gateStage(), stage({ id: 'st-3', position: 2 })],
      tasks: [task({ currentStageId: 'st-1', gateFailsByStage: { 'st-2': 1 } })],
    })
    const decision = receive(repairView, 'run-1', receipt({}))
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-1', to: 'st-2' })
    expect((moved?.payload as { task: Task }).task.gateFailsByStage).toEqual({ 'st-2': 1 })
  })

  it('判 fail 但没有任何阻断 findings：视为没结论并自动补回执，不流转', () => {
    const decision = receive(gateView(), 'run-1', receipt({ verdict: 'fail', findings: [] }))
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    const text = (comment?.payload as { comment: { text: string } }).comment.text
    expect(text).toContain('没有 blocker / high 的 findings')
    expect(decision.facts.some((fact) => fact.type === 'review.reported')).toBe(false)
  })

  it('判 fail 且回执里没有 findings 字段：同样按缺少阻断项处理', () => {
    const decision = receive(gateView(), 'run-1', receipt({ verdict: 'fail' }))
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    const text = (comment?.payload as { comment: { text: string } }).comment.text
    expect(text).toContain('没有 blocker / high 的 findings')
  })

  it('判 fail 只有 medium/low findings 也不足以作为 fail 依据', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [{ key: 'S1', severity: 'low', claim: '小建议', requiredAction: '可选改进' }],
      }),
    )
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'review.reported')).toBe(false)
  })

  it('fail 达上限 → 放行、打 gate:degraded 标签、记一条反馈', () => {
    const decision = receive(
      gateView({ gateFailsByStage: { 'st-2': 1 } }),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [{ key: 'R1', severity: 'high', claim: '未通过', requiredAction: '修复' }],
      }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    const movedTask = (moved?.payload as { task: Task }).task
    expect(movedTask.currentStageId).toBe('st-3')
    expect(movedTask.labels).toContain('gate:degraded')
    expect(movedTask.gateFailsByStage).toEqual({})
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    expect(comment?.payload).toMatchObject({
      comment: { taskId: 't-1', author: 'system' },
    })
  })
})

describe('kernel/decide 闸门标签与放行留痕（M11 补充）', () => {
  const gateStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({
      id: 'st-2',
      position: 1,
      name: '自测',
      judge: { maxFails: 2 },

      exits: { passed: { do: 'goto', stageId: 'st-3' }, failed: { do: 'goto', stageId: 'st-1' } },
      ...over,
    })

  const gateView = (taskOver: Partial<Task> = {}): View =>
    view({
      runs: [running({ stageId: 'st-2' })],
      workflows: [{ id: 'wf-1', name: '研发', description: '', createdAt: CREATED }],
      stages: [stage({ id: 'st-1', position: 0 }), gateStage(), stage({ id: 'st-3', position: 2 })],
      tasks: [task({ currentStageId: 'st-2', ...taskOver })],
    })

  it('降级放行同时重置全部闸门预算，避免下游沿用旧计数再次静默放行', () => {
    const decision = receive(
      gateView({ gateFailsByStage: { 'st-2': 1, 'st-3': 2 } }),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [{ key: 'R1', severity: 'high', claim: '未通过', requiredAction: '修复' }],
      }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    const movedTask = (moved?.payload as { task: Task }).task
    expect(movedTask.gateFailsByStage).toEqual({})
    expect(movedTask.labels).toContain('gate:degraded')
  })

  it('fail 达上限且任务已有 gate:degraded 标签：标签不重复追加', () => {
    const decision = receive(
      gateView({ gateFailsByStage: { 'st-2': 1 }, labels: ['gate:degraded'] }),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [{ key: 'R1', severity: 'high', claim: '未通过', requiredAction: '修复' }],
      }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    const movedTask = (moved?.payload as { task: Task }).task
    expect(movedTask.labels.filter((label) => label === 'gate:degraded')).toHaveLength(1)
  })

  it('放行留痕的文案：闸门配置缺省时次数按 0 算，配置齐全时用配置值', () => {
    const tail =
      '，按配置放行（任务已打 gate:degraded 标签）。已重置各闸门评审预算，下游验收须按事实重新判定，不得因本闸门降级而跳过。'
    expect(degradedCommentText('自测', undefined)).toBe(`闸门「自测」已连续 0 次未通过${tail}`)
    expect(degradedCommentText('自测', null)).toBe(`闸门「自测」已连续 0 次未通过${tail}`)
    expect(degradedCommentText('自测', 2)).toBe(`闸门「自测」已连续 2 次未通过${tail}`)
  })
})
describe('kernel/decide run.receipt 评审结论（M14）', () => {
  const reviewStages = (): WorkflowStage[] => [
    stage({
      id: 'st-review',
      name: '评审',
      position: 0,
      exits: { errored: { do: 'goto', stageId: 'st-fix' } },
    }),
    stage({ id: 'st-fix', name: '修复', position: 1 }),
    stage({ id: 'st-done', name: '归档', position: 2, entryMode: 'none', agentId: null }),
    stage({
      id: 'st-blocked',
      name: '已阻塞',
      position: 3,
      entryMode: 'user',
      agentId: null,
      builtin: 'blocked',
    }),
  ]

  const seeded = (over: Partial<ReviewReport> = {}): ReviewReport => ({
    id: 'run-review:1',
    taskId: 't-1',
    stageId: 'st-review',
    runId: 'run-review',
    threadId: null,
    rev: 1,
    verdict: 'fail',
    checks: [{ cmd: 'pnpm check', exitCode: 1 }],
    findings: [
      {
        id: 'run-review:1#R1',
        key: 'R1',
        severity: 'high',
        location: 'src/a.ts:64',
        claim: 'BOM 文件被判非法 JSON',
        evidence: null,
        requiredAction: '改成 utf-8-sig 后复跑',
        status: 'open',
        note: null,
        addressedByRunId: null,
        updatedAt: CREATED,
      },
    ],
    artifact: null,
    createdAt: CREATED,
    updatedAt: CREATED,
    ...over,
  })

  const reviewView = (taskOver: Partial<Task> = {}, reportOver: Partial<ReviewReport> = {}): View =>
    view({
      runs: [running({ stageId: 'st-fix' })],
      // 修复轮 blocked 时会自动补一轮「只交 addresses」的回执，派活要能查到智能体与运行时
      agents: [agent()],
      runtimes: [runtime()],
      workflows: [workflow()],
      stages: reviewStages(),
      tasks: [task({ currentStageId: 'st-fix', ...taskOver })],
      reviewReports: [seeded(reportOver)],
    })

  it('评审轮回执带 verdict + findings：产 review.reported（rev / id / 判定证据入行）', () => {
    const decision = receive(
      view({ runs: [running()], workflows: [workflow()], stages: reviewStages(), tasks: [task()] }),
      'run-1',
      receipt({
        verdict: 'fail',
        checks: [{ cmd: 'pnpm check', exitCode: 1 }],
        findings: [
          {
            key: 'R1',
            severity: 'high',
            claim: 'BOM',
            requiredAction: '复跑',
            location: 'src/a.ts:1',
          },
          { key: 'R2', severity: 'low', claim: '文案', requiredAction: '改文案' },
        ],
      }),
    )
    const reported = decision.facts.find((fact) => fact.type === 'review.reported')
    const row = (reported?.payload as { report: ReviewReport }).report
    expect(row.id).toBe('run-1:1')
    expect(row.rev).toBe(1)
    expect(row.verdict).toBe('fail')
    expect(row.findings.map((item) => item.id)).toEqual(['run-1:1#R1', 'run-1:1#R2'])
    expect(row.checks).toEqual([{ cmd: 'pnpm check', exitCode: 1 }])
  })

  it('修复轮没逐条回应：停在原阶段，并自动补一轮「只交 addresses」的回执', () => {
    const decision = receive(reviewView(), 'run-1', receipt())
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.finished')).toBe(false)
    const comment = decision.facts.find(
      (fact) =>
        fact.type === 'task.comment_added' &&
        (fact.payload as { comment: { text: string } }).comment.text.includes('未处置条目'),
    )
    expect(comment).toBeDefined()
    // 自动补一轮：同一阶段、续接会话、提示词只讲逐条回应，且把 finding id 内联
    const queued = decision.facts.find((fact) => fact.type === 'run.queued')
    const row = (queued?.payload as { run: RunRow } | undefined)?.run
    expect(row?.stageId).toBe('st-fix')
    expect(row?.turn).toBe(2)
    expect(row?.prompt).toContain('补回执')
    expect(row?.prompt).toContain('run-review:1#R1')
    expect(row?.prompt).toContain('checkRef')
  })

  it('修复轮逐条回应且检查通过：照常前进到下一阶段', () => {
    const decision = receive(
      reviewView(),
      'run-1',
      receipt({
        addresses: [{ findingId: 'run-review:1#R1', disposition: 'fixed', checkRef: 'cmd-0' }],
        checks: [{ cmd: 'cmd-0', exitCode: 0 }],
      }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-done')
    expect(decision.facts.some((fact) => fact.type === 'review.addressed')).toBe(true)
  })

  it('rejected / deferred 带理由也算处置完成（留痕后放行）', () => {
    const decision = receive(
      reviewView(),
      'run-1',
      receipt({
        addresses: [{ findingId: 'run-review:1#R1', disposition: 'deferred', note: '下轮一起改' }],
      }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-done')
  })

  it('建议项（medium / low）没回应：不阻断，照常前进且不补回执', () => {
    const decision = receive(
      reviewView(
        {},
        {
          findings: [
            {
              id: 'run-review:1#O1',
              key: 'O1',
              severity: 'medium',
              location: null,
              claim: '命名可以再短一点',
              evidence: null,
              requiredAction: '可选',
              status: 'open',
              note: null,
              addressedByRunId: null,
              updatedAt: CREATED,
            },
            {
              id: 'run-review:1#N1',
              key: 'N1',
              severity: 'low',
              location: null,
              claim: '注释措辞',
              evidence: null,
              requiredAction: '可选',
              status: 'open',
              note: null,
              addressedByRunId: null,
              updatedAt: CREATED,
            },
          ],
        },
      ),
      'run-1',
      receipt(),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-done')
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.comment_added')).toBe(false)
  })

  it('同一阶段已经补过两轮（含本轮 3 轮）：预算内，继续补一轮回执', () => {
    const twice = view({
      runs: [
        running({ stageId: 'st-fix' }),
        run({ id: 'run-0', stageId: 'st-fix', status: 'succeeded', endedAt: CREATED }),
        run({ id: 'run-0b', stageId: 'st-fix', status: 'succeeded', endedAt: CREATED }),
      ],
      agents: [agent()],
      runtimes: [runtime()],
      workflows: [workflow()],
      stages: reviewStages(),
      tasks: [task({ currentStageId: 'st-fix' })],
      reviewReports: [seeded()],
    })
    const decision = receive(twice, 'run-1', receipt())
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'stage.errored')).toBe(false)
    expect(
      decision.facts.some(
        (fact) =>
          fact.type === 'task.comment_added' &&
          (fact.payload as { comment: { text: string } }).comment.text.includes('未处置条目'),
      ),
    ).toBe(true)
  })

  it('补轮预算用尽（含本轮 4 轮）：转阶段错误、进「已阻塞」、产停机卡，不再派活', () => {
    const exhausted = view({
      runs: [
        running({ stageId: 'st-fix' }),
        run({ id: 'run-0', stageId: 'st-fix', status: 'succeeded', endedAt: CREATED }),
        run({ id: 'run-0b', stageId: 'st-fix', status: 'succeeded', endedAt: CREATED }),
        run({ id: 'run-0c', stageId: 'st-fix', status: 'succeeded', endedAt: CREATED }),
      ],
      agents: [agent()],
      runtimes: [runtime()],
      workflows: [workflow()],
      stages: reviewStages(),
      tasks: [task({ currentStageId: 'st-fix' })],
      reviewReports: [seeded()],
    })
    const decision = receive(exhausted, 'run-1', receipt())
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
    const errored = decision.facts.find((fact) => fact.type === 'stage.errored')
    expect(errored).toBeDefined()
    expect((errored?.payload as StageErroredPayload).reason).toBe('review_unaddressed')
    expect((errored?.payload as StageErroredPayload).findings).toEqual(['run-review:1#R1'])
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-blocked')
    // 停机卡：ask 同口径打扰（系统通知 / IM 都投），但挂在终态 run 上、不阻塞任何续接
    const card = decision.facts.find((fact) => fact.type === 'card.opened')
    const row = (card?.payload as { card: Card }).card
    expect(row.kind).toBe('stall')
    expect(row.options).toEqual([STALL_CARD_ACK])
    expect(row.runId).toBe('run-1')
    // 同一批不能被「run 结束收卡」立刻收掉
    expect(decision.facts.some((fact) => fact.type === 'card.resolved')).toBe(false)
  })

  it('评审轮 fail：同批进入修复轮，提示词直接带清单与 addresses 出口（不等报告落库）', () => {
    const gateStages = (): WorkflowStage[] => [
      stage({
        id: 'st-review',
        name: '评审',
        position: 0,
        judge: { maxFails: null },
        acceptance: ['无阻断项'],
        exits: { failed: { do: 'goto', stageId: 'st-fix' } },
      }),
      stage({ id: 'st-fix', name: '修复', position: 1 }),
      stage({ id: 'st-done', name: '归档', position: 2, entryMode: 'none', agentId: null }),
    ]
    const decision = receive(
      view({
        runs: [running({ stageId: 'st-review' })],
        agents: [agent()],
        runtimes: [runtime()],
        workflows: [workflow()],
        stages: gateStages(),
        tasks: [task({ currentStageId: 'st-review' })],
      }),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [
          { key: 'R1', severity: 'high', claim: 'BOM', requiredAction: '复跑冒烟' },
          { key: 'O1', severity: 'medium', claim: '命名', requiredAction: '可选' },
        ],
      }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-fix')
    const queued = decision.facts.find((fact) => fact.type === 'run.queued')
    const prompt = (queued?.payload as { run: RunRow } | undefined)?.run.prompt ?? ''
    expect(prompt).toContain('## 待修复清单（报告 rev 1，fail，阻断 1 条 / 建议 1 条）')
    expect(prompt).toContain('- run-1:1#R1 [high]')
    expect(prompt).toContain('run-1:1#R1')
    expect(prompt).toContain('submit_addresses')
    expect(prompt).not.toContain('## 回执块')
  })

  it('打回轮带上本批新报告，而不是定位到的旧 rev（M55：findingId 必须能对上）', () => {
    const gateStages = (): WorkflowStage[] => [
      stage({
        id: 'st-review',
        name: '评审',
        position: 0,
        judge: { maxFails: null },
        exits: { failed: { do: 'goto', stageId: 'st-fix' } },
      }),
      stage({ id: 'st-fix', name: '修复', position: 1 }),
      stage({ id: 'st-done', name: '归档', position: 2, entryMode: 'none', agentId: null }),
    ]
    // 视图里已有上一版报告（rev 1，条目 R6）：`locateReport` 会定位到它
    const stale = seeded({
      id: 'run-old:1',
      runId: 'run-old',
      stageId: 'st-review',
      findings: [
        {
          id: 'run-old:1#R6',
          key: 'R6',
          severity: 'high',
          location: null,
          claim: '上一版的问题',
          evidence: null,
          requiredAction: '补测',
          status: 'open',
          note: null,
          addressedByRunId: null,
          updatedAt: CREATED,
        },
      ],
    })
    const decision = receive(
      view({
        runs: [running({ stageId: 'st-review' })],
        agents: [agent()],
        runtimes: [runtime()],
        workflows: [workflow()],
        stages: gateStages(),
        tasks: [task({ currentStageId: 'st-review' })],
        reviewReports: [stale],
      }),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [{ key: 'R7', severity: 'high', claim: '新问题', requiredAction: '修它' }],
      }),
    )
    const queued = decision.facts.find((fact) => fact.type === 'run.queued')
    const prompt = (queued?.payload as { run: RunRow } | undefined)?.run.prompt ?? ''
    expect(prompt).toContain('run-1:2#R7')
    expect(prompt).not.toContain('run-old:1#R6')
  })
})

describe('kernel/commands/run addressRepairFacts', () => {
  const fixStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({ id: 'st-1', name: '修复', position: 0, exits: {}, ...over })

  const report = (): ReviewReport => ({
    id: 'run-review:1',
    taskId: 't-1',
    stageId: 'st-review',
    runId: 'run-review',
    threadId: null,
    rev: 1,
    verdict: 'fail',
    checks: [],
    findings: [],
    artifact: null,
    createdAt: CREATED,
    updatedAt: CREATED,
  })

  const outcome = (withReport = true): ReviewOutcome => ({
    facts: [],
    blocked: true,
    report: withReport ? report() : undefined,
  })

  const base = (
    over: Partial<{
      stages: WorkflowStage[]
      tasks: Task[]
      runs: RunRow[]
    }> = {},
  ): View =>
    view({
      stages: over.stages ?? [fixStage()],
      tasks: over.tasks ?? [task()],
      runs: over.runs ?? [run({ stageId: 'st-1' })],
      agents: [agent()],
      runtimes: [runtime()],
      workflows: [workflow()],
    })

  const noFacts = (target: View, row = run({ stageId: 'st-1' }), review = outcome()): boolean =>
    addressRepairFacts(target, row, review, NOW, env()).length === 0

  it('没有报告 / 任务缺失 / 阶段缺失：零事实（不编造派活）', () => {
    expect(noFacts(base(), run({ stageId: 'st-1' }), outcome(false))).toBe(true)
    expect(noFacts(base({ tasks: [] }))).toBe(true)
    expect(noFacts(base(), run({ stageId: 'st-gone' }))).toBe(true)
  })

  it('闸门阶段：零事实（闸门补回执走 reask）；修复阶段预算用尽（含本轮 4 轮）：零事实交给阶段错误', () => {
    const gated = base({ stages: [fixStage({ judge: { maxFails: null } })] })
    expect(noFacts(gated)).toBe(true)
    const exhausted = base({
      runs: [
        run({ id: 'run-1', stageId: 'st-1', status: 'running' }),
        run({ id: 'run-0', stageId: 'st-1', status: 'succeeded' }),
        run({ id: 'run-0b', stageId: 'st-1', status: 'succeeded' }),
        run({ id: 'run-0c', stageId: 'st-1', status: 'succeeded' }),
      ],
    })
    expect(noFacts(exhausted)).toBe(true)
  })

  it('修复阶段第一次缺处置：派一轮续接的补回执，提示词内联清单', () => {
    const facts = addressRepairFacts(base(), run({ stageId: 'st-1' }), outcome(), NOW, env())
    expect(facts).toHaveLength(1)
    const queued = (facts[0]?.payload as { run: RunRow }).run
    expect(queued).toMatchObject({ purpose: 'stage', stageId: 'st-1', status: 'queued', turn: 2 })
    expect(queued.prompt).toContain('补回执')
    expect(queued.prompt).toContain('addresses')
  })
})

// 缺条目 fail-closed / 无 sessionId 续接 / unmetAcceptance / repairCommentText）。
// 现在执行阶段只看执行器跑完没有：`run.succeeded` 即业务成功，一律走 `exits.done`。
describe('kernel/commands/run 验收归属（M34）', () => {
  const execStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({ exits: { done: { do: 'goto', stageId: 'st-done' } }, ...over })

  /** 「已完成」内置阶段：默认流转的终点，用来验证「跑完就前进」。 */
  const doneStage = (): WorkflowStage =>
    stage({
      id: 'st-done',
      name: '已完成',
      position: 1,
      entryMode: 'none',
      agentId: null,
      builtin: 'done',
    })

  const baseSeed = (over: Partial<Seed> = {}): Seed => ({
    runs: [running({ sessionId: 'ss-1' })],
    runtimes: [runtime()],
    agents: [agent()],
    workflows: [workflow()],
    tasks: [task()],
    stages: [execStage(), doneStage()],
    ...over,
  })

  const submit = (target: View, body: Receipt, environment = env()): ReturnType<typeof decide> =>
    decide(target, { type: 'run.receipt', runId: 'run-1', receipt: body }, NOW, environment)

  it('执行阶段 run.succeeded → 一组流转事实（moved + finished）、零 run.queued、零评论（黄金用例）', () => {
    const decision = submit(view(baseSeed()), receipt())

    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.succeeded',
      'task.moved',
      'task.finished',
    ])
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-done')
    // 结算行照旧：终态 + 清租约 + 结束时刻（执行阶段不额外读任何业务结论）
    const settled = (decision.facts[0]?.payload as { run: RunRow }).run
    expect(settled.status).toBe('succeeded')
    expect(settled.leaseId).toBeNull()
    expect(settled.endedAt).toBe(NOW)
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.comment_added')).toBe(false)
  })

  it('执行阶段带了 verdict / checks 也不读：判定只由闸门给', () => {
    const decision = submit(
      view(baseSeed()),
      receipt({ verdict: 'fail', checks: [{ cmd: 'pnpm check', exitCode: 1 }] }),
    )

    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'review.reported',
      'run.succeeded',
      'task.moved',
      'task.finished',
    ])
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-done')
    expect((moved?.payload as { task: Task }).task.gateFailsByStage).toEqual({})
    expect(decision.facts.some((fact) => fact.type === 'task.finished')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'task.comment_added')).toBe(false)
  })

  it('执行阶段残留验收条目（老库 / 脏投影）也不续轮、不产评论', () => {
    const decision = submit(
      view(
        baseSeed({
          stages: [execStage({ acceptance: ['pnpm check 退出码 0'] }), doneStage()],
        }),
      ),
      receipt(),
    )

    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.succeeded',
      'task.moved',
      'task.finished',
    ])
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.comment_added')).toBe(false)
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-done')
  })

  it('stageRoundCount 按 (任务, 阶段) 数 stage run：派生轮数，不新增列', () => {
    const target = view({
      runs: [
        run({ id: 'r1', stageId: 'st-1' }),
        run({ id: 'r2', stageId: 'st-1' }),
        run({ id: 'r3', stageId: 'st-2' }),
        run({ id: 'r4', purpose: 'chat', stageId: 'st-1' }),
      ],
    })
    expect(stageRoundCount(target, 't-1', 'st-1')).toBe(2)
    expect(stageRoundCount(target, 't-1', 'st-2')).toBe(1)
    expect(stageRoundCount(target, 't-9', 'st-1')).toBe(0)
  })
})

// `exitCode=0` 的 `checks` 用 `acceptance: n` 指向。漏一条按「没给结论」：
// 零流转、不消耗 gateFails。
describe('kernel/decide 闸门验收覆盖（M34）', () => {
  const gateStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({
      id: 'st-2',
      position: 1,
      name: '自测',
      judge: { maxFails: 2 },
      acceptance: ['pnpm check 退出码 0', '覆盖每条验收标准', '不改 schema'],
      exits: { passed: { do: 'goto', stageId: 'st-3' }, failed: { do: 'goto', stageId: 'st-1' } },
      ...over,
    })

  const gateView = (taskOver: Partial<Task> = {}): View =>
    view({
      runs: [running({ stageId: 'st-2' })],
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-1', position: 0 }),
        gateStage(),
        stage({ id: 'st-3', position: 2, entryMode: 'none', agentId: null }),
      ],
      tasks: [task({ currentStageId: 'st-2', ...taskOver })],
    })

  const transitionOf = (decision: ReturnType<typeof decide>): string[] =>
    decision.facts
      .filter((fact) => fact.type === 'task.moved' || fact.type === 'task.finished')
      .map((fact) => fact.type)

  it('回执没有 verdict：没给结论（零流转、不烧预算，并留一句「为什么停」）', () => {
    const decision = receive(gateView(), 'run-1', receipt())

    expect(decision.reject).toBeUndefined()
    expect(transitionOf(decision)).toEqual([])
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(true)
    expect(
      (
        decision.facts.find((fact) => fact.type === 'run.succeeded')?.payload as {
          run: RunRow
        }
      ).run.id,
    ).toBe('run-1')
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    const payload = (comment?.payload as { comment: { author: string; text: string } }).comment
    expect(payload.author).toBe('system')
    const text = payload.text
    expect(text).toContain('闸门「自测」没给结论')
    // R4：真正的原因是「没有 verdict」，不是「第 1 条验收缺证据」
    expect(text).toContain('没有 `verdict`')
    expect(text).not.toContain('第 1 条验收')
  })

  it('P0：字段被插件层拒收（verdict 写成 passed）→ 说出真正原因，不是「没有 verdict」', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        receiptIssues: [{ key: 'verdict', reason: 'verdict: 只能是 pass / fail' }],
        checks: [{ cmd: 'pnpm check', exitCode: 0, acceptance: 1 }],
      }),
    )

    expect(decision.reject).toBeUndefined()
    expect(transitionOf(decision)).toEqual([])
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    const text = (comment?.payload as { comment: { text: string } }).comment.text
    expect(text).toContain('被拒收')
    expect(text).toContain('只能是 pass / fail')
    expect(text).not.toContain('没有 `verdict`')
  })

  it('P0：被拒的键与闸门无关（notices）时不改归类，仍说「没有 verdict」', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        receiptIssues: [{ key: 'notices', reason: 'notices: 形状或长度超出上限（string）' }],
      }),
    )

    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    const text = (comment?.payload as { comment: { text: string } }).comment.text
    expect(text).toContain('没有 `verdict`')
    expect(text).not.toContain('被拒收')
  })

  it('验收 3 条只用 2 条证据覆盖 → 零流转，gateFails 不变', () => {
    const decision = receive(
      gateView({ gateFailsByStage: { 'st-2': 1 } }),
      'run-1',
      receipt({
        verdict: 'pass',
        checks: [
          { cmd: 'pnpm check', exitCode: 0, acceptance: 1 },
          { cmd: 'pnpm lint', exitCode: 0, acceptance: 2 },
        ],
      }),
    )

    expect(decision.reject).toBeUndefined()
    expect(transitionOf(decision)).toEqual([])
    // run 照常落终态，只是任务不动（停在闸门等人补证据）
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'task.finished')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    expect((comment?.payload as { comment: { text: string } }).comment.text).toContain('没给结论')
  })

  it('验收 3 条全被覆盖 → 走 passed', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        verdict: 'pass',
        checks: [
          { cmd: 'pnpm check', exitCode: 0, acceptance: 1 },
          { cmd: 'pnpm lint', exitCode: 0, acceptance: 2 },
          { cmd: 'git diff --stat', exitCode: 0, acceptance: 3 },
        ],
      }),
    )

    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-3' })
  })

  it('覆盖某条验收的 checks 退出码非 0 → 仍算未覆盖（零流转）', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        verdict: 'pass',
        checks: [
          { cmd: 'pnpm check', exitCode: 0, acceptance: 1 },
          { cmd: 'pnpm lint', exitCode: 0, acceptance: 2 },
          { cmd: 'git diff --stat', exitCode: 2, acceptance: 3 },
        ],
      }),
    )

    expect(decision.reject).toBeUndefined()
    expect(transitionOf(decision)).toEqual([])
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(true)
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    expect((comment?.payload as { comment: { text: string } }).comment.text).toContain('没给结论')
  })

  it('与验收无关的多余 checks 不顶替：少了某条的指向就停在闸门', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        verdict: 'pass',
        checks: [
          { cmd: 'pnpm check', exitCode: 0, acceptance: 1 },
          { cmd: 'pnpm lint', exitCode: 0, acceptance: 2 },
          { cmd: 'pnpm typecheck', exitCode: 0 },
        ],
      }),
    )

    expect(decision.reject).toBeUndefined()
    expect(transitionOf(decision)).toEqual([])
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(true)
  })

  it('闸门没声明验收条目：只要有全 0 的 checks 就 pass', () => {
    const decision = receive(
      view({
        runs: [running({ stageId: 'st-2' })],
        workflows: [workflow()],
        stages: [
          stage({ id: 'st-1', position: 0 }),
          gateStage({ acceptance: [] }),
          stage({ id: 'st-3', position: 2, entryMode: 'none', agentId: null }),
        ],
        tasks: [task({ currentStageId: 'st-2' })],
      }),
      'run-1',
      receipt({ verdict: 'pass', checks: [{ cmd: 'pnpm check', exitCode: 0 }] }),
    )

    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-3')
    expect((moved?.payload as { task: Task }).task.gateFailsByStage).toEqual({})
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
  })

  it('acceptance 序号越界（指向不存在的验收）：不顶替，仍算没给结论', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        verdict: 'pass',
        checks: [
          { cmd: 'pnpm check', exitCode: 0, acceptance: 1 },
          { cmd: 'pnpm lint', exitCode: 0, acceptance: 2 },
          { cmd: 'pnpm test', exitCode: 0, acceptance: 9 },
        ],
      }),
    )

    expect(decision.reject).toBeUndefined()
    expect(transitionOf(decision)).toEqual([])
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    expect((comment?.payload as { comment: { text: string } }).comment.text).toContain('没给结论')
  })

  it('两条证据指向同一条验收：第三条无人覆盖，仍停在闸门', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        verdict: 'pass',
        checks: [
          { cmd: 'pnpm check', exitCode: 0, acceptance: 1 },
          { cmd: 'pnpm check --fix', exitCode: 0, acceptance: 1 },
          { cmd: 'pnpm lint', exitCode: 0, acceptance: 2 },
        ],
      }),
    )

    expect(decision.reject).toBeUndefined()
    expect(transitionOf(decision)).toEqual([])
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    expect((comment?.payload as { comment: { text: string } }).comment.text).toContain('没给结论')
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
  })

  it('全部覆盖且有 findings：结论照常放行，清单另存为评审报告（M14 留档）', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        verdict: 'pass',
        checks: [
          { cmd: 'pnpm check', exitCode: 0, acceptance: 1 },
          { cmd: 'pnpm lint', exitCode: 0, acceptance: 2 },
          { cmd: 'git diff --stat', exitCode: 0, acceptance: 3 },
        ],
        findings: [
          {
            key: 'R1',
            severity: 'low',
            claim: '命名可以更清楚',
            requiredAction: '重命名后复跑 pnpm check',
          },
        ],
      }),
    )

    expect(decision.facts.some((fact) => fact.type === 'review.reported')).toBe(true)
    expect(transitionOf(decision)).toEqual(['task.moved'])
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-3')
  })
})

describe('kernel/runAccessOf（M28：闸门阶段至少 full）', () => {
  it('闸门阶段强制 full；非闸门阶段按智能体权限折算', () => {
    expect(runAccessOf({ judge: { maxFails: 1 } }, 'workspace-write')).toBe('full')
    expect(runAccessOf({ judge: { maxFails: 1 } }, 'read-only')).toBe('full')
    expect(runAccessOf({ judge: null }, 'workspace-write')).toBe('edit')
    expect(runAccessOf({ judge: null }, 'danger-full-access')).toBe('full')
    expect(runAccessOf({ judge: null }, 'read-only')).toBe('read')
  })
})

describe('kernel/decide 阶段交付物（M28）', () => {
  it('回执 deliverables 落到终态 run 行；没声明时保留上一轮的值', () => {
    const active = running()
    const decision = receive(
      view({ runs: [active] }),
      'run-1',
      receipt({
        deliverables: {
          branch: 'feat/x',
          base: 'develop',
          worktree: null,
          commits: ['57be895'],
          files: ['src/a.ts', 'src/b.ts'],
          gates: [{ cmd: 'pnpm check', exitCode: 0 }],
        },
      }),
    )
    const settled = (decision.facts[0]?.payload as { run: RunRow }).run
    expect(settled.deliverables).toEqual({
      branch: 'feat/x',
      base: 'develop',
      worktree: null,
      commits: ['57be895'],
      files: ['src/a.ts', 'src/b.ts'],
      gates: [{ cmd: 'pnpm check', exitCode: 0 }],
    })

    // 续接轮没重复声明：沿用上一轮（否则下游会以为交付物消失了）
    const continued = receive(
      view({
        runs: [
          running({
            deliverables: {
              branch: 'feat/x',
              base: 'develop',
              worktree: null,
              commits: [],
              files: [],
              gates: [],
            },
          }),
        ],
      }),
      'run-1',
      receipt({ deliverables: undefined }),
    )
    const kept = (continued.facts[0]?.payload as { run: RunRow }).run
    expect(kept.deliverables?.branch).toBe('feat/x')
  })

  it('只声明一部分（校验允许的形状）也落成五项齐全：缺项补 null / 空数组', () => {
    const decision = receive(
      view({ runs: [running()] }),
      'run-1',
      // `{branch}` 是 validate 明确放行的形状；不补齐的话下游读 `commits.length` 会崩
      receipt({ deliverables: { branch: 'feat/x' } }),
    )
    const settled = (decision.facts[0]?.payload as { run: RunRow }).run
    expect(settled.deliverables).toEqual({
      branch: 'feat/x',
      base: null,
      worktree: null,
      commits: [],
      files: [],
      gates: [],
    })
  })
})

// 执行出错只走 `exits.errored`：自建阶段缺省进「已阻塞」，显式 await 原地停住，都不自动重建 run、不打 `stage:failed`。
describe('kernel/decide 出错不自动重跑（M34）', () => {
  it('errored 缺省 → 自建阶段进已阻塞：run.failed + 移动 + 评论 + 停机卡，无 run.queued / 无 stage.errored', () => {
    const decision = receive(
      view({
        workflows: [workflow()],
        agents: [agent()],
        runtimes: [runtime()],
        stages: [
          stage({ entryMode: 'user' }),
          stage({
            id: 'st-blocked',
            name: '已阻塞',
            position: 2,
            entryMode: 'none',
            agentId: null,
            builtin: 'blocked',
          }),
        ],
        tasks: [task()],
        runs: [running()],
      }),
      'run-1',
      receipt({ status: 'failed', errorCode: 'run_failed' }),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.failed',
      'task.moved',
      'task.comment_added',
      'card.opened',
    ])
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.finished')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'stage.errored')).toBe(false)
  })

  it('errored 显式 await → 停在本阶段等人：只有 run.failed，无 run.queued / 无收口', () => {
    const decision = receive(
      view({
        workflows: [workflow()],
        agents: [agent()],
        runtimes: [runtime()],
        stages: [stage({ entryMode: 'user', exits: { errored: { do: 'await' } } })],
        tasks: [task()],
        runs: [running()],
      }),
      'run-1',
      receipt({ status: 'failed', errorCode: 'run_failed' }),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual(['run.failed'])
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.finished')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.comment_added')).toBe(false)
  })

  it('errored 显式 goto 修复阶段 → 由出口表决定，返工不靠阶段内重跑', () => {
    const decision = receive(
      view({
        workflows: [workflow()],
        agents: [agent()],
        runtimes: [runtime()],
        stages: [
          stage({ id: 'st-1', position: 0, exits: { errored: { do: 'goto', stageId: 'st-fix' } } }),
          stage({ id: 'st-fix', position: 1, entryMode: 'agent', agentId: 'ag-1' }),
        ],
        tasks: [task()],
        runs: [running()],
      }),
      'run-1',
      receipt({ status: 'failed', errorCode: 'run_failed' }),
    )

    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect((moved?.payload as { to: string }).to).toBe('st-fix')
    const queued = decision.facts.find((fact) => fact.type === 'run.queued')
    expect((queued?.payload as { run: RunRow }).run.stageId).toBe('st-fix')
  })
})

describe('脚本轮（M40）：退出码即闸门结论', () => {
  const scriptOf = (over: Partial<StageScript> = {}): StageScript => ({
    runtimeId: 'rt-1',
    steps: [{ label: '', args: ['check'] }],
    cwd: null,
    env: {},
    timeoutMs: null,
    ...over,
  })

  const scriptRun = (over: Partial<RunRow> = {}): RunRow =>
    running({ stageId: 'st-2', agentId: null, script: scriptOf(), ...over })

  const judgeStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({
      id: 'st-2',
      position: 1,
      name: '自测',
      entryMode: 'script',
      agentId: null,
      script: scriptOf(),
      judge: { maxFails: 2 },
      exits: { passed: { do: 'goto', stageId: 'st-3' }, failed: { do: 'goto', stageId: 'st-1' } },
      ...over,
    })

  const scriptView = (over: Partial<WorkflowStage> = {}, runOver: Partial<RunRow> = {}): View =>
    view({
      workflows: [workflow()],
      agents: [agent()],
      runtimes: [runtime()],
      stages: [
        stage({ id: 'st-1', position: 0 }),
        judgeStage(over),
        stage({ id: 'st-3', position: 2 }),
      ],
      tasks: [task({ currentStageId: 'st-2' })],
      runs: [scriptRun(runOver)],
    })

  it('退出码 0 → 走通过分支，且证据随终态 run 行落库（M49）', () => {
    const checks = [{ cmd: '类型', exitCode: 0, acceptance: 1 }]
    const decision = receive(
      scriptView({ acceptance: ['类型检查'] }),
      'run-1',
      receipt({ status: 'succeeded', exitCode: 0, checks }),
    )
    expect(decision.reject).toBeUndefined()
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-3' })
    // 闸门读一次就丢等于没有证据：checks 跟着 run 行走，任务详情才看得见哪一步没过
    const succeeded = decision.facts.find((fact) => fact.type === 'run.succeeded')
    expect((succeeded?.payload as { run: RunRow }).run.checks).toEqual(checks)
  })

  it('退出码非 0：结算归一成 succeeded（跑完了），业务判 fail 走未通过分支', () => {
    const decision = receive(
      scriptView(),
      'run-1',
      receipt({ status: 'failed', errorCode: 'exit_nonzero', exitCode: 1 }),
    )
    const succeeded = decision.facts.find((fact) => fact.type === 'run.succeeded')
    expect(succeeded).toBeDefined()
    expect((succeeded?.payload as { run: RunRow }).run.exitCode).toBe(1)
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-1' })
    expect((moved?.payload as { task: Task }).task.gateFailsByStage).toEqual({ 'st-2': 1 })
  })

  it('退出码非 0：把脚本失败输出回流成一条可读的任务评论（返工反馈 P1）', () => {
    const decision = receive(
      scriptView(),
      'run-1',
      receipt({
        status: 'failed',
        errorCode: 'exit_nonzero',
        exitCode: 1,
        output: 'RUN src/a.test.ts\n  ✕ adds\n  Expected 2, received 3',
      }),
    )
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    const payload = comment?.payload as { comment: { author: string; text: string } } | undefined
    expect(payload?.comment.author).toBe('system')
    expect(payload?.comment.text).toContain('未通过')
    expect(payload?.comment.text).toContain('失败用例（1 个）：\n- adds')
    expect(payload?.comment.text).not.toContain('Expected 2, received 3')
  })

  it('退出码非 0：退回写代码的下一轮提示词带上本轮闸门评论与执行索引', () => {
    const target = scriptView({}, { threadId: 'th-1' })
    const owner = target.tasks.get('t-1')
    expect(owner).toBeDefined()
    owner!.threadId = 'th-1'
    target.threads.set('th-1', {
      id: 'th-1',
      source: 'manual',
      externalRef: null,
      title: '自测线程',
      status: 'open',
      taskIds: ['t-1'],
      rootTaskIds: ['t-1'],
      concurrency: 1,
      notesVersion: 1,
      notes: [{ id: 'note-1', author: 'owner', text: '背景', at: CREATED }],
      events: [],
      lastActivityAt: CREATED,
      createdAt: CREATED,
    })

    const decision = receive(
      target,
      'run-1',
      receipt({
        status: 'failed',
        errorCode: 'exit_nonzero',
        exitCode: 1,
        output: '断言失败：期望 2 实得 3',
      }),
    )
    const queued = decision.facts.find((fact) => fact.type === 'run.queued')
    const prompt = (queued?.payload as { run: RunRow } | undefined)?.run.prompt ?? ''

    expect(prompt).toContain('闸门「自测」未通过（退出码 1）')
    expect(prompt).toContain('- 第1轮 · 自测 · succeeded')
    expect(prompt).toContain('run-1 ·')
    // 本批新建的事实仍不能让旧 view 被改写：原对象里的 run 还是 running、评论表仍然空
    expect(target.runs.get('run-1')?.status).toBe('running')
    expect(target.taskComments.size).toBe(0)
  })

  it('拿不到退出码（超时 / 起不来）→ 没给结论：原地停、不消耗预算', () => {
    const decision = receive(
      scriptView(),
      'run-1',
      receipt({ status: 'failed', errorCode: 'timeout' }),
    )
    expect(decision.facts.some((fact) => fact.type === 'run.failed')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
  })

  // 决定「逐条验收是否都被证明」，不再有「脚本闸门只能配一条验收」这条限制。
  it('验收 3 条：回执块给全 0 且逐条指向 → 走通过分支', () => {
    const decision = receive(
      scriptView({ acceptance: ['类型检查', '单测', 'lint'] }),
      'run-1',
      receipt({
        exitCode: 0,
        checks: [
          { cmd: 'node tsc.js', exitCode: 0, acceptance: 1 },
          { cmd: 'node test.js', exitCode: 0, acceptance: 2 },
          { cmd: 'node lint.js', exitCode: 0, acceptance: 3 },
        ],
      }),
    )
    expect(decision.reject).toBeUndefined()
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-3' })
  })

  it('验收 3 条：证据漏一条 → 零流转（原地等人补证据，不烧预算）', () => {
    const decision = receive(
      scriptView({ acceptance: ['类型检查', '单测', 'lint'] }),
      'run-1',
      receipt({
        exitCode: 0,
        checks: [
          { cmd: 'node tsc.js', exitCode: 0, acceptance: 1 },
          { cmd: 'node test.js', exitCode: 0, acceptance: 2 },
        ],
      }),
    )
    expect(decision.reject).toBeUndefined()
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    expect((comment?.payload as { comment: { text: string } }).comment.text).toContain('没给结论')
  })

  it('退出码 0 但证据里有非 0 → 判未通过（退出码不替证据翻案）', () => {
    const decision = receive(
      scriptView({ acceptance: ['类型检查', '单测'] }),
      'run-1',
      receipt({
        exitCode: 0,
        checks: [
          { cmd: 'node tsc.js', exitCode: 0, acceptance: 1 },
          { cmd: 'node test.js', exitCode: 1, acceptance: 2 },
        ],
      }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-1' })
    expect((moved?.payload as { task: Task }).task.gateFailsByStage).toEqual({ 'st-2': 1 })
  })

  it('退出码 0 且没给 checks：验收条目只是配置记录，结论按退出码', () => {
    const decision = receive(
      scriptView({ acceptance: ['类型检查', '单测'] }),
      'run-1',
      receipt({ exitCode: 0 }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-3' })
  })

  it('退出码非 0 + 证据全 0：退出码是进程事实，仍判未通过', () => {
    const decision = receive(
      scriptView({ acceptance: ['类型检查'] }),
      'run-1',
      receipt({
        status: 'failed',
        errorCode: 'exit_nonzero',
        exitCode: 1,
        checks: [{ cmd: 'node tsc.js', exitCode: 0, acceptance: 1 }],
      }),
    )
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-1' })
    expect((moved?.payload as { task: Task }).task.gateFailsByStage).toEqual({ 'st-2': 1 })
  })

  it('非闸门脚本阶段：退出码非 0 仍是执行出错，走 errored 分支', () => {
    const decision = receive(
      scriptView(
        {
          judge: null,
          exits: { errored: { do: 'goto', stageId: 'st-3' } },
        },
        {},
      ),
      'run-1',
      receipt({ status: 'failed', errorCode: 'exit_nonzero', exitCode: 1 }),
    )
    expect(decision.facts.some((fact) => fact.type === 'run.failed')).toBe(true)
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-3' })
  })

  it('超时优先级：脚本自己的超时 > 阶段超时 > 全局缺省', () => {
    const timeoutOf = stageTimeoutOf(scriptView({ runTimeoutMs: 1_800_000 }), limits())
    expect(timeoutOf(scriptRun({ script: scriptOf({ timeoutMs: 300_000 }) }))).toBe(300_000)
    expect(timeoutOf(scriptRun())).toBe(1_800_000)
    const plain = stageTimeoutOf(scriptView({ runTimeoutMs: null }), limits())
    expect(plain(scriptRun())).toBe(limits().runTimeoutMs)
  })

  it('脚本阶段的工作目录跟随上游交付的 worktree（B：不在项目主仓空跑）', () => {
    const worktree = 'D:\\\\wt\\\\feat-x'
    const v = view({
      workflows: [workflow()],
      agents: [agent()],
      runtimes: [runtime()],
      stages: [
        stage({ id: 'st-code', position: 0, entryMode: 'agent', agentId: 'ag-1' }),
        judgeStage(),
        stage({ id: 'st-3', position: 2 }),
      ],
      tasks: [task({ currentStageId: 'st-code' })],
      runs: [
        running({
          id: 'run-1',
          stageId: 'st-code',
          agentId: 'ag-1',
          deliverables: {
            branch: 'feat/x',
            base: 'develop',
            worktree,
            commits: ['a'],
            files: [],
            gates: [],
          },
        }),
      ],
    })
    const decision = receive(
      v,
      'run-1',
      receipt({ status: 'succeeded', deliverables: { branch: 'feat/x', worktree } }),
    )
    const queued = decision.facts
      .filter((fact) => fact.type === 'run.queued')
      .map((fact) => (fact.payload as { run: RunRow }).run)
    expect(queued).toHaveLength(1)
    expect(queued[0]?.stageId).toBe('st-2')
    expect(queued[0]?.cwd).toBe(worktree)
  })

  it('上游没声明 worktree：脚本阶段回落到原口径（不凭空切目录）', () => {
    const v = view({
      workflows: [workflow()],
      agents: [agent()],
      runtimes: [runtime()],
      stages: [
        stage({ id: 'st-code', position: 0, entryMode: 'agent', agentId: 'ag-1' }),
        judgeStage(),
        stage({ id: 'st-3', position: 2 }),
      ],
      tasks: [task({ currentStageId: 'st-code' })],
      runs: [running({ id: 'run-1', stageId: 'st-code', agentId: 'ag-1' })],
    })
    const decision = receive(v, 'run-1', receipt({ status: 'succeeded' }))
    const queued = decision.facts
      .filter((fact) => fact.type === 'run.queued')
      .map((fact) => (fact.payload as { run: RunRow }).run)
    expect(queued).toHaveLength(1)
    expect(queued[0]?.stageId).toBe('st-2')
    expect(queued[0]?.cwd).toBe('')
  })

  it('等CI 脚本轮：later 回执回 queued 到点复查（保留原 prompt），不落终态也不流转阶段', () => {
    const LATER = '2026-11-04T12:02:00.000Z'
    const decision = receive(
      scriptView({ judge: null }, { prompt: '等CI 脚本上下文' }),
      'run-1',
      receipt({ status: 'succeeded', exitCode: 0, later: LATER }),
    )
    const queued = decision.facts
      .filter((fact) => fact.type === 'run.queued')
      .map((fact) => (fact.payload as { run: RunRow }).run)
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({
      status: 'queued',
      turn: 2,
      notBefore: LATER,
      prompt: '等CI 脚本上下文',
    })
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
  })

  it('等CI 脚本轮：成功回执（无回执块）走 done 出口进入下一阶段', () => {
    const decision = receive(
      scriptView({ judge: null }),
      'run-1',
      receipt({ status: 'succeeded', exitCode: 0, output: 'CI 通过' }),
    )
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(true)
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-3' })
    // 进入下一阶段（agent 入口）新排一轮入口 run
    const queued = decision.facts.filter((fact) => fact.type === 'run.queued')
    expect(queued).toHaveLength(1)
  })

  it('等CI 脚本轮：失败卡回执挂起等答，卡片带选项去向；不走 done 出口', () => {
    const decision = receive(
      scriptView({ judge: null }),
      'run-1',
      receipt({
        status: 'succeeded',
        exitCode: 0,
        ask: [
          {
            title: 'CI 失败',
            text: 'lint 失败',
            options: ['让智能体重修（推荐）', '重跑 CI', '暂不处理', '放弃'],
            optionActions: [
              { do: 'goto', stage: '写代码' },
              { do: 'retry' },
              { do: 'await' },
              { do: 'goto', stage: '已阻塞' },
            ],
          },
        ],
      }),
    )
    const opened = decision.facts.find((fact) => fact.type === 'card.opened')
    expect(opened?.payload).toMatchObject({
      card: {
        title: 'CI 失败',
        options: ['让智能体重修（推荐）', '重跑 CI', '暂不处理', '放弃'],
        optionActions: [
          { do: 'goto', stage: '写代码' },
          { do: 'retry' },
          { do: 'await' },
          { do: 'goto', stage: '已阻塞' },
        ],
      },
    })
    expect(decision.facts.some((fact) => fact.type === 'run.waiting')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
  })
})

describe('kernel/decide 闸门无结论的留痕文案（M49 / R4）', () => {
  const gate = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({ id: 'st-2', position: 1, name: '自测', judge: { maxFails: 2 }, ...over })

  it('没给 verdict：点明「回执里没有 verdict」，不误报验收缺证据', () => {
    const text = noConclusionCommentText(gate({ acceptance: ['类型检查'] }), {
      kind: 'missing_verdict',
    })
    expect(text).toContain('没有 `verdict`')
    expect(text).not.toContain('第 1 条验收')
  })

  it('pass 但一条证据都没有：说出来，并说明 pass 的门槛', () => {
    const text = noConclusionCommentText(gate(), { kind: 'no_checks' })
    expect(text).toContain('一条 `checks` 都没有')
    expect(text).toContain('`pass` 必须带全 0 的证据')
  })

  it('pass 但证据里有非 0：别为了让流程前进而填 pass', () => {
    const text = noConclusionCommentText(gate(), { kind: 'checks_not_zero' })
    expect(text).toContain('证据里有非 0 退出码')
    expect(text).toContain('不要为了让流程前进而填 pass')
  })

  it('某条验收没被覆盖：点出第几条与证据条数', () => {
    const text = noConclusionCommentText(gate({ acceptance: ['类型检查', '单测'] }), {
      kind: 'uncovered',
      index: 2,
      total: 1,
    })
    expect(text).toContain('第 2 条验收没有全 0 的证据（本轮 1 条）')
  })

  it('拿不到退出码：点出原因码', () => {
    const text = noConclusionCommentText(gate(), { kind: 'no_exit_code', errorCode: 'timeout' })
    expect(text).toContain('没拿到退出码（timeout）')
  })

  it('P0 字段被拒收：把插件层给的原因原样带出来（最多三条，多的折成「等 n 条」）', () => {
    const text = noConclusionCommentText(gate(), {
      kind: 'invalid_fields',
      issues: [
        { key: 'verdict', reason: 'verdict: 只能是 pass / fail' },
        { key: 'checks', reason: 'checks: 每条需要 cmd（非空）与 exitCode（整数）' },
      ],
    })
    expect(text).toContain('回执里有字段被拒收')
    expect(text).toContain('verdict: 只能是 pass / fail')
    expect(text).toContain('checks: 每条需要 cmd')

    const many = noConclusionCommentText(gate(), {
      kind: 'invalid_fields',
      issues: Array.from({ length: 4 }, (_, index) => ({
        key: `k${index}`,
        reason: `k${index}: 原因 ${index}`,
      })),
    })
    expect(many).toContain('等 4 条')
  })
})

describe('kernel/decide 闸门回执补救（P2/P3）', () => {
  const stages = (): WorkflowStage[] => [
    stage({ id: 'st-1', name: '实现', position: 0 }),
    stage({
      id: 'st-2',
      name: '评审闸门',
      position: 1,
      judge: { maxFails: 3 },
      acceptance: ['正确性', '可读性'],
      exits: { passed: { do: 'goto', stageId: 'st-3' }, failed: { do: 'goto', stageId: 'st-1' } },
    }),
    stage({
      id: 'st-3',
      name: '完成',
      position: 2,
      entryMode: 'none',
      agentId: null,
      builtin: 'done',
    }),
    stage({
      id: 'st-blocked',
      name: '已阻塞',
      position: 3,
      entryMode: 'user',
      agentId: null,
      builtin: 'blocked',
    }),
  ]

  const gateView = (runs?: RunRow[]): View =>
    view({
      workflows: [workflow()],
      stages: stages(),
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [task({ currentStageId: 'st-2' })],
      runs: runs ?? [running({ stageId: 'st-2' })],
    })

  it('第一次没给结论：自动补一轮回执（同阶段 / 标记 promptRef / 提示词带被拒原因），任务不挪', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({ receiptIssues: [{ key: 'verdict', reason: 'verdict: 只能是 pass / fail' }] }),
    )

    expect(decision.reject).toBeUndefined()
    expect(decision.facts.some((fact) => fact.type === 'stage.errored')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
    const queued = decision.facts.find((fact) => fact.type === 'run.queued')
    expect(queued).toBeDefined()
    const next = (queued?.payload as { run: RunRow }).run
    expect(next.stageId).toBe('st-2')
    expect(next.promptRef).toBe('receipt-repair')
    expect(next.prompt).toContain('补回执（只做这一件）')
    expect(next.prompt).toContain('verdict: 只能是 pass / fail')
    // 机器接管这件事要说清楚，别再写「停在原地」
    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    const text = (comment?.payload as { comment: { text: string } }).comment.text
    expect(text).toContain('已自动补一轮回执')
  })

  it('已经补过一轮仍没结论：进「已阻塞」+ 停机卡，不伪造 fail、不派修复轮', () => {
    const decision = receive(
      gateView([running({ stageId: 'st-2', promptRef: 'receipt-repair' })]),
      'run-1',
      receipt(),
    )

    const errored = decision.facts.find((fact) => fact.type === 'stage.errored')
    expect((errored?.payload as StageErroredPayload).reason).toBe('receipt_invalid')
    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-blocked' })
    expect(decision.facts.some((fact) => fact.type === 'card.opened')).toBe(true)
    // 业务上是 pass 的样子：不能翻译成「没过」去派修复轮
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
    expect(decision.facts.some((fact) => fact.type === 'task.comment_added')).toBe(true)
  })

  it('补过一轮但这次给了可用结论：照常走 passed（补救不拦正常流转）', () => {
    const decision = receive(
      gateView([running({ stageId: 'st-2', promptRef: 'receipt-repair' })]),
      'run-1',
      receipt({
        verdict: 'pass',
        checks: [
          { cmd: 'pnpm check', exitCode: 0, acceptance: 1 },
          { cmd: 'pnpm lint', exitCode: 0, acceptance: 2 },
        ],
      }),
    )

    const moved = decision.facts.find((fact) => fact.type === 'task.moved')
    expect(moved?.payload).toMatchObject({ from: 'st-2', to: 'st-3' })
    expect(decision.facts.some((fact) => fact.type === 'stage.errored')).toBe(false)
  })

  it('人工拖回后重跑一轮（不是补轮）：预算重新给一次，仍会补回执', () => {
    const earlier = run({
      id: 'run-0',
      stageId: 'st-2',
      promptRef: 'receipt-repair',
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    const current = running({ stageId: 'st-2', createdAt: '2026-01-02T00:00:00.000Z' })
    const decision = receive(gateView([earlier, current]), 'run-1', receipt())

    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'stage.errored')).toBe(false)
  })

  it('脚本闸门没给结论：不补回执轮（结论来自退出码），直接收口', () => {
    const scriptStages = stages().map((item) =>
      item.id === 'st-2' ? { ...item, entryMode: 'script' as const, agentId: null } : item,
    )
    const target = view({
      workflows: [workflow()],
      stages: scriptStages,
      tasks: [task({ currentStageId: 'st-2' })],
      runs: [running({ stageId: 'st-2' })],
    })

    const decision = receive(target, 'run-1', receipt())
    expect(decision.facts.some((fact) => fact.type === 'stage.errored')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
  })

  it('pass 但 checks 被拒收：说「字段被拒」，不是「没有证据」', () => {
    const decision = receive(
      gateView(),
      'run-1',
      receipt({
        verdict: 'pass',
        receiptIssues: [
          { key: 'checks', reason: 'checks: 每条需要 cmd（非空）与 exitCode（整数）' },
        ],
      }),
    )

    const comment = decision.facts.find((fact) => fact.type === 'task.comment_added')
    const text = (comment?.payload as { comment: { text: string } }).comment.text
    expect(text).toContain('被拒收')
    expect(text).toContain('每条需要 cmd')
    expect(text).not.toContain('一条 `checks` 都没有')
  })

  it('补过回执的判据只看本阶段：别的阶段/别的任务补过，不耽误这一次', () => {
    const current = running({ stageId: 'st-2', createdAt: '2026-01-02T00:00:00.000Z' })
    const elsewhere = run({
      id: 'run-x',
      taskId: 't-2',
      stageId: 'st-1',
      promptRef: 'receipt-repair',
      createdAt: '2026-01-03T00:00:00.000Z',
    })
    const decision = receive(gateView([current, elsewhere]), 'run-1', receipt())

    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'stage.errored')).toBe(false)
  })

  it('同阶段的更早一轮排在后面：按 createdAt 取最近，不看插入顺序', () => {
    const newest = running({ stageId: 'st-2', createdAt: '2026-01-03T00:00:00.000Z' })
    const olderRepair = run({
      id: 'run-0',
      stageId: 'st-2',
      promptRef: 'receipt-repair',
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    const decision = receive(gateView([newest, olderRepair]), 'run-1', receipt())

    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(true)
  })

  it('run 没有归属任务 / 任务已不在视图：不补回执（不猜归属）', () => {
    const gateStage = stages()[1] as WorkflowStage
    const reason = { kind: 'missing_verdict' as const }
    const orphan = { ...running({ taskId: null }), status: 'succeeded' as const }
    const dangling = { ...running({ taskId: 't-gone' }), status: 'succeeded' as const }

    expect(receiptRetryFacts(view(), orphan, gateStage, reason, NOW, env())).toEqual([])
    expect(
      receiptRetryFacts(view({ stages: stages() }), dangling, gateStage, reason, NOW, env()),
    ).toEqual([])
  })
})

describe('kernel/decide 缺省失败进入已阻塞', () => {
  const blockedStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({
      id: 'st-blocked',
      name: '已阻塞',
      position: 3,
      entryMode: 'none',
      agentId: null,
      builtin: 'blocked',
      ...over,
    })
  const doneStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({
      id: 'st-done',
      name: '已完成',
      position: 4,
      entryMode: 'none',
      agentId: null,
      builtin: 'done',
      ...over,
    })
  const workStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({ id: 'st-1', name: '写代码', position: 0, ...over })
  const gateStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({
      id: 'st-2',
      name: '审代码',
      position: 1,
      entryMode: 'agent',
      agentId: 'ag-1',
      judge: { maxFails: 3 },
      ...over,
    })

  const failureView = (over: Partial<Seed> = {}): View =>
    view({
      workflows: [workflow()],
      agents: [agent()],
      runtimes: [runtime()],
      stages: [workStage(), blockedStage(), doneStage()],
      tasks: [task({ currentStageId: 'st-1' })],
      runs: [running()],
      ...over,
    })

  interface CommentRow {
    id: string
    taskId: string
    author: string
    text: string
    createdAt: string
  }

  const commentsOf = (facts: ReadonlyArray<{ type: string; payload: unknown }>): CommentRow[] =>
    facts
      .filter((fact) => fact.type === 'task.comment_added')
      .map((fact) => (fact.payload as { comment: CommentRow }).comment)

  it('自建阶段执行出错且未配 errored 出口：同批进已阻塞，记移动、系统评论与停机卡，不产 stage.errored、不派活', () => {
    const decision = receive(
      failureView(),
      'run-1',
      receipt({ status: 'failed', errorCode: 'run_failed' }),
    )
    const expectedText =
      '阶段「写代码」出错（触发键 errored）：任务已进入「已阻塞」，处理完拖回该阶段即可继续。'

    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.failed',
      'task.moved',
      'task.comment_added',
      'card.opened',
    ])
    expect(decision.facts[0].payload).toEqual({
      run: settledRow(running(), { status: 'failed', errorCode: 'run_failed' }),
    })
    expect(decision.facts[1].payload).toEqual({
      task: task({ currentStageId: 'st-blocked', updatedAt: NOW }),
      from: 'st-1',
      to: 'st-blocked',
    })
    expect(commentsOf(decision.facts)).toEqual([
      {
        id: 'task-comment-new-1',
        taskId: 't-1',
        author: 'system',
        text: expectedText,
        createdAt: NOW,
      },
    ])
    expect(decision.facts[3].payload).toEqual({
      card: card({
        id: 'card-new-1',
        title: '任务停机待接手：任务',
        text: expectedText,
        kind: 'stall',
        options: [STALL_CARD_ACK],
        key: 'stall',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    })
  })

  it('同任务视图里已有未关闭停机卡：原地更新该卡，不重复开新卡', () => {
    const existing = card({ id: 'card-stall', kind: 'stall', taskId: 't-1', title: '旧标题' })
    const decision = receive(
      failureView({ cards: [existing] }),
      'run-1',
      receipt({ status: 'failed', errorCode: 'run_failed' }),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.failed',
      'task.moved',
      'task.comment_added',
      'card.updated',
    ])
    const updated = decision.facts.find((fact) => fact.type === 'card.updated')
    expect((updated?.payload as { card: Card }).card).toMatchObject({
      id: 'card-stall',
      kind: 'stall',
      version: 2,
      title: '任务停机待接手：任务',
      delivery: 'pending',
    })
  })

  it('闸门未通过未达 maxFails 且未配 failed 出口：默认进已阻塞，不产 stage.errored、不消耗判定预算', () => {
    const decision = receive(
      view({
        workflows: [workflow()],
        agents: [agent()],
        runtimes: [runtime()],
        stages: [workStage(), gateStage(), blockedStage(), doneStage()],
        tasks: [task({ currentStageId: 'st-2', gateFailsByStage: { 'st-2': 1, other: 2 } })],
        runs: [running({ stageId: 'st-2' })],
      }),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [{ key: 'R1', severity: 'high', claim: '未通过', requiredAction: '修复' }],
      }),
    )
    const expectedTask = task({
      currentStageId: 'st-blocked',
      updatedAt: NOW,
      tier: 'standard',
    })
    const failedText =
      '阶段「审代码」未通过（触发键 failed）：任务已进入「已阻塞」，处理完拖回该阶段即可继续。'

    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'review.reported',
      'run.succeeded',
      'task.tier_changed',
      'task.moved',
      'task.comment_added',
      'task.comment_added',
      'card.opened',
    ])
    expect(decision.facts[1].payload).toEqual({
      run: {
        ...settledRow(running({ stageId: 'st-2' }), { status: 'succeeded' }),
        verdict: 'fail',
      },
    })
    expect(decision.facts[2].payload).toEqual({
      task: task({
        currentStageId: 'st-2',
        updatedAt: NOW,
        gateFailsByStage: { 'st-2': 1, other: 2 },
        tier: 'standard',
      }),
      from: 'quick',
      to: 'standard',
      signal: 'gate-fails',
      reason: '闸门已连续未通过 2 次',
    })
    expect(decision.facts[3].payload).toEqual({
      task: expectedTask,
      from: 'st-2',
      to: 'st-blocked',
    })
    expect(commentsOf(decision.facts)).toEqual([
      {
        id: 'task-comment-new-1',
        taskId: 't-1',
        author: 'system',
        text: '闸门「审代码」未通过（退出码 未知），已进入「已阻塞」；这一轮没有可回流的输出。',
        createdAt: NOW,
      },
      {
        id: 'task-comment-new-2',
        taskId: 't-1',
        author: 'system',
        text: failedText,
        createdAt: NOW,
      },
    ])
    expect(decision.facts[6].payload).toEqual({
      card: card({
        id: 'card-new-1',
        title: '任务停机待接手：任务',
        text: failedText,
        kind: 'stall',
        options: [STALL_CARD_ACK],
        key: 'stall',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    })
  })

  it('闸门未通过已达 maxFails：按护栏放行改走 passed，打降级标签并清空预算，不落已阻塞', () => {
    const decision = receive(
      view({
        workflows: [workflow()],
        agents: [agent()],
        runtimes: [runtime()],
        stages: [workStage(), gateStage({ judge: { maxFails: 2 } }), blockedStage(), doneStage()],
        tasks: [task({ currentStageId: 'st-2', gateFailsByStage: { 'st-2': 1 } })],
        runs: [running({ stageId: 'st-2' })],
      }),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [{ key: 'R1', severity: 'high', claim: '未通过', requiredAction: '修复' }],
      }),
    )
    const expectedTask = task({
      currentStageId: 'st-done',
      updatedAt: NOW,
      tier: 'standard',
      labels: ['gate:degraded'],
    })

    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'review.reported',
      'run.succeeded',
      'task.tier_changed',
      'task.moved',
      'task.finished',
      'task.comment_added',
    ])
    expect(decision.facts[1].payload).toEqual({
      run: {
        ...settledRow(running({ stageId: 'st-2' }), { status: 'succeeded' }),
        verdict: 'fail',
      },
    })
    expect(decision.facts[2].payload).toEqual({
      task: task({
        currentStageId: 'st-2',
        updatedAt: NOW,
        gateFailsByStage: { 'st-2': 1 },
        tier: 'standard',
      }),
      from: 'quick',
      to: 'standard',
      signal: 'gate-fails',
      reason: '闸门已连续未通过 1 次',
    })
    expect(decision.facts[3].payload).toEqual({
      task: expectedTask,
      from: 'st-2',
      to: 'st-done',
    })
    expect(decision.facts[4].payload).toEqual({ task: expectedTask, outcome: 'done' })
    expect(commentsOf(decision.facts)).toEqual([
      {
        id: 'task-comment-new-1',
        taskId: 't-1',
        author: 'system',
        text: '闸门「审代码」已连续 2 次未通过，按配置放行（任务已打 gate:degraded 标签）。已重置各闸门评审预算，下游验收须按事实重新判定，不得因本闸门降级而跳过。',
        createdAt: NOW,
      },
    ])
  })

  it('显式配置的 await 仍原地停住：无移动、无评论、无停机卡', () => {
    const decision = receive(
      view({
        workflows: [workflow()],
        agents: [agent()],
        runtimes: [runtime()],
        stages: [
          workStage({ exits: { errored: { do: 'await' } } }),
          gateStage({ exits: { failed: { do: 'await' } } }),
          blockedStage(),
          doneStage(),
        ],
        tasks: [task({ currentStageId: 'st-1' })],
        runs: [running()],
      }),
      'run-1',
      receipt({ status: 'failed', errorCode: 'run_failed' }),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual(['run.failed'])
    expect(decision.facts[0].payload).toEqual({
      run: settledRow(running(), { status: 'failed', errorCode: 'run_failed' }),
    })
  })

  it('内置阶段保持旧缺省：出错原地等待，不因本条进已阻塞', () => {
    const builtinTodo = stage({
      id: 'st-todo',
      name: '待办',
      position: 0,
      builtin: 'todo',
      entryMode: 'agent',
      agentId: 'ag-1',
    })
    const decision = receive(
      view({
        workflows: [workflow()],
        agents: [agent()],
        runtimes: [runtime()],
        stages: [builtinTodo, blockedStage(), doneStage()],
        tasks: [task({ currentStageId: 'st-todo' })],
        runs: [running({ stageId: 'st-todo' })],
      }),
      'run-1',
      receipt({ status: 'failed', errorCode: 'run_failed' }),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual(['run.failed'])
    expect(decision.facts[0].payload).toEqual({
      run: settledRow(running({ stageId: 'st-todo' }), {
        status: 'failed',
        errorCode: 'run_failed',
      }),
    })
  })

  it('脚本闸门未通过且未配 failed 出口：同样默认进已阻塞，不消耗预算', () => {
    const script = {
      runtimeId: 'rt-1',
      steps: [{ label: '', args: ['check'] }],
      cwd: null,
      env: {},
      timeoutMs: null,
    }
    const scriptGate = gateStage({
      id: 'st-2',
      name: '跑检查',
      position: 1,
      entryMode: 'script',
      agentId: null,
      script,
      judge: { maxFails: 3 },
    })
    const decision = receive(
      view({
        workflows: [workflow()],
        agents: [agent()],
        runtimes: [runtime()],
        stages: [workStage(), scriptGate, blockedStage(), doneStage()],
        tasks: [task({ currentStageId: 'st-2', gateFailsByStage: { 'st-2': 1 } })],
        runs: [running({ stageId: 'st-2', agentId: null, script })],
      }),
      'run-1',
      receipt({ status: 'failed', errorCode: 'exit_nonzero', exitCode: 1 }),
    )
    const expectedTask = task({
      currentStageId: 'st-blocked',
      updatedAt: NOW,
      tier: 'standard',
    })
    const failedText =
      '阶段「跑检查」未通过（触发键 failed）：任务已进入「已阻塞」，处理完拖回该阶段即可继续。'

    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.succeeded',
      'task.tier_changed',
      'task.moved',
      'task.comment_added',
      'task.comment_added',
      'card.opened',
    ])
    expect(decision.facts[0].payload).toEqual({
      run: settledRow(running({ stageId: 'st-2', agentId: null, script }), {
        status: 'succeeded',
        exitCode: 1,
      }),
    })
    expect(decision.facts[1].payload).toEqual({
      task: task({
        currentStageId: 'st-2',
        updatedAt: NOW,
        gateFailsByStage: { 'st-2': 1 },
        tier: 'standard',
      }),
      from: 'quick',
      to: 'standard',
      signal: 'gate-fails',
      reason: '闸门已连续未通过 1 次',
    })
    expect(decision.facts[2].payload).toEqual({
      task: expectedTask,
      from: 'st-2',
      to: 'st-blocked',
    })
    expect(commentsOf(decision.facts)).toEqual([
      {
        id: 'task-comment-new-1',
        taskId: 't-1',
        author: 'system',
        text: '闸门「跑检查」未通过（退出码 1），已进入「已阻塞」；这一轮没有可回流的输出。',
        createdAt: NOW,
      },
      {
        id: 'task-comment-new-2',
        taskId: 't-1',
        author: 'system',
        text: failedText,
        createdAt: NOW,
      },
    ])
    expect(decision.facts[5].payload).toEqual({
      card: card({
        id: 'card-new-1',
        title: '任务停机待接手：任务',
        text: failedText,
        kind: 'stall',
        options: [STALL_CARD_ACK],
        key: 'stall',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    })
  })

  it('闸门显式把 failed 配成原地等待：停留原位并累计预算，不落已阻塞', () => {
    const decision = receive(
      view({
        workflows: [workflow()],
        agents: [agent()],
        runtimes: [runtime()],
        stages: [
          workStage(),
          gateStage({ exits: { failed: { do: 'await' } } }),
          blockedStage(),
          doneStage(),
        ],
        tasks: [task({ currentStageId: 'st-2' })],
        runs: [running({ stageId: 'st-2' })],
      }),
      'run-1',
      receipt({
        verdict: 'fail',
        findings: [{ key: 'R1', severity: 'high', claim: '未通过', requiredAction: '修复' }],
      }),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual(['review.reported', 'run.succeeded'])
    expect(decision.facts[1].payload).toEqual({
      run: {
        ...settledRow(running({ stageId: 'st-2' }), { status: 'succeeded' }),
        verdict: 'fail',
      },
    })
  })
})
