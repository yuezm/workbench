// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type {
  Agent,
  Card,
  RunRow,
  Runtime,
  Task,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { OptionAction } from '@workbench/protocol/entities'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { FactDraft, View } from '@workbench/kernel/core/types'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { emptyView, testEnv } from '../support/kernel-view'

const CREATED = '2026-11-01T00:00:00.000Z'
const NOW = '2026-11-05T09:00:00.000Z'

const workflow: Workflow = { id: 'wf-1', name: '代码交付', description: '', createdAt: CREATED }

const stage = (over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id: 'st-code',
  workflowId: 'wf-1',
  name: '写代码',
  position: 0,
  entryMode: 'agent',
  agentId: 'ag-1',
  script: null,
  exits: {},
  handoffs: [],
  subtaskStageId: null,
  onChildrenSettled: null,
  spawnPolicy: null,
  instructions: '',
  acceptance: [],
  runTimeoutMs: null,
  judge: null,
  builtin: null,
  ...over,
})

const stages = (): WorkflowStage[] => [
  stage({ id: 'st-code', name: '写代码', position: 0 }),
  stage({ id: 'st-wait', name: '等CI', position: 1 }),
  stage({ id: 'st-confirm', name: '确认合并', position: 2 }),
  stage({ id: 'st-blocked', name: '已阻塞', position: 3, builtin: 'blocked', entryMode: 'none' }),
  stage({ id: 'st-done', name: '已完成', position: 4, builtin: 'done', entryMode: 'none' }),
  stage({ id: 'st-user', name: '人工确认', position: 5, entryMode: 'user' }),
]

const agent: Agent = {
  id: 'ag-1',
  name: '实现者',
  description: '',
  runtimeId: 'rt-1',
  systemPrompt: '你是实现者',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: CREATED,
}

const runtime: Runtime = {
  id: 'rt-1',
  name: '本机 dsh',
  executorKey: 'dsh',
  argsTemplate: '',
  command: 'dsh',
  profile: 'multica',
  enabled: true,
  createdAt: CREATED,
  lastProbe: null,
}

const task = (over: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '提 PR 并合并',
  description: '',
  workflowId: 'wf-1',
  projectId: null,
  currentStageId: 'st-confirm',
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

/** 等待人作答的 run（挂在任务当前阶段上）。 */
const waitingRun = (over: Partial<RunRow> = {}): RunRow => ({
  id: 'run-1',
  purpose: 'stage',
  taskId: 'task-1',
  conversationId: null,
  stageId: 'st-confirm',
  agentId: 'ag-1',
  runtimeId: 'rt-1',
  ruleId: null,
  rulesVersion: 0,
  executorKey: 'dsh',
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
  queueSeq: 1,
  status: 'waiting',
  prompt: '去确认',
  output: '',
  error: null,
  errorCode: null,
  exitCode: null,
  sessionId: 'sess-1',
  usage: null,
  durationMs: null,
  leaseId: null,
  attempt: 1,
  attempts: 0,
  leaseUntil: null,
  notBefore: null,
  deadlineAt: null,
  cancelRequested: false,
  deliverables: null,
  startedAt: CREATED,
  endedAt: null,
  createdAt: CREATED,
  ...over,
})

const card = (over: Partial<Card> = {}): Card => ({
  id: 'card-1',
  runId: 'run-1',
  taskId: 'task-1',
  conversationId: null,
  title: 'CI 失败了，怎么办？',
  text: '',
  kind: 'ask',
  options: ['修复', '重跑', '暂不处理', '放弃'],
  optionActions: [
    { do: 'goto', stage: '写代码' },
    { do: 'retry' },
    { do: 'await' },
    { do: 'close' },
  ],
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
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})

const view = (
  seed: {
    cards?: Card[]
    runs?: RunRow[]
    tasks?: Task[]
    stages?: WorkflowStage[]
    threads?: ThreadRow[]
    active?: string[]
  } = {},
): View =>
  emptyView({
    workflows: new Map([[workflow.id, workflow]]),
    stages: new Map((seed.stages ?? stages()).map((row) => [row.id, row])),
    agents: new Map([[agent.id, agent]]),
    runtimes: new Map([[runtime.id, runtime]]),
    tasks: new Map((seed.tasks ?? [task()]).map((row) => [row.id, row])),
    runs: new Map((seed.runs ?? [waitingRun()]).map((row) => [row.id, row])),
    cards: new Map((seed.cards ?? [card()]).map((row) => [row.id, row])),
    threads: new Map((seed.threads ?? []).map((row) => [row.id, row])),
    activeTaskIds: new Set(seed.active ?? ['task-1']),
  })

const answer = (
  target: View,
  optionIndex: number,
  environment = testEnv(),
): ReturnType<typeof decide> =>
  decide(
    target,
    { type: 'card.answer', commandId: 'cmd-1', cardId: 'card-1', optionIndex },
    NOW,
    environment,
  )

const types = (decision: ReturnType<typeof decide>): string[] =>
  decision.facts.map((fact) => fact.type)

const payloadOf = <T>(decision: ReturnType<typeof decide>, type: string): T | undefined =>
  decision.facts.find((fact) => fact.type === type)?.payload as T | undefined

/** 把本次决策的事实投影进视图的最小实现：只关心任务、run、卡三张表。 */
const apply = (target: View, facts: readonly FactDraft[]): View => {
  const next: View = {
    ...target,
    tasks: new Map(target.tasks),
    runs: new Map(target.runs),
    cards: new Map(target.cards),
  }
  for (const fact of facts) {
    const payload = fact.payload as Record<string, unknown>
    if (fact.type === 'task.moved' || fact.type === 'task.finished') {
      const row = payload.task as Task
      next.tasks.set(row.id, row)
    } else if (
      fact.type === 'run.succeeded' ||
      fact.type === 'run.failed' ||
      fact.type === 'run.cancelled' ||
      fact.type === 'run.queued'
    ) {
      const row = payload.run as RunRow
      next.runs.set(row.id, row)
    } else if (fact.type === 'card.answered' || fact.type === 'card.resolved') {
      const row = payload.card as Card
      next.cards.set(row.id, row)
    } else if (fact.type === 'task.archived') {
      const row = payload.task as Task
      next.tasks.set(row.id, row)
    }
  }
  return next
}

describe('kernel/decide 卡片选项去向：结算等待运行并流转', () => {
  it('goto：先记作答、结算等待中的 run（终态，不触发出口不续接），再进入目标阶段并排新 run', () => {
    const decision = answer(view(), 0)

    expect(decision.reject).toBeUndefined()
    expect(types(decision)).toEqual(['card.answered', 'run.succeeded', 'task.moved', 'run.queued'])
    const answered = payloadOf<{ card: Card; by: string }>(decision, 'card.answered')
    expect(answered?.card).toMatchObject({ status: 'answered', optionIndex: 0 })
    // 结算的是等待中的 run：终态 succeeded，不走出口（当前阶段是「确认合并」，没有出口表）
    const settled = payloadOf<{ run: RunRow }>(decision, 'run.succeeded')
    expect(settled?.run).toMatchObject({ id: 'run-1', status: 'succeeded', endedAt: NOW })
    // 进入目标阶段：同人工拖拽口径，清空闸门计数
    const moved = payloadOf<{ task: Task; from: string; to: string }>(decision, 'task.moved')
    expect(moved?.task.currentStageId).toBe('st-code')
    expect(moved?.task.gateFailsByStage).toEqual({})
    expect(moved?.from).toBe('st-confirm')
    expect(moved?.to).toBe('st-code')
    const queued = payloadOf<{ run: RunRow }>(decision, 'run.queued')
    expect(queued?.run).toMatchObject({ taskId: 'task-1', stageId: 'st-code', status: 'queued' })
  })

  it('goto 不套出口表与档位过滤：目标阶段 minTier=standard 也直接进入', () => {
    const target = stages().map((row) =>
      row.id === 'st-code' ? { ...row, minTier: 'standard' as const } : row,
    )
    const decision = answer(view({ stages: target }), 0)
    expect(decision.reject).toBeUndefined()
    expect(payloadOf<{ task: Task }>(decision, 'task.moved')?.task.currentStageId).toBe('st-code')
  })

  it('goto 目标等于当前阶段、不存在或重名：拒绝作答、零事实、卡片保持未答', () => {
    const cases: Array<{ stages?: WorkflowStage[]; stage: string }> = [
      { stage: '确认合并' },
      { stage: '不存在的阶段' },
      {
        stages: [...stages(), stage({ id: 'st-dup', name: '写代码', position: 9 })],
        stage: '写代码',
      },
    ]
    for (const item of cases) {
      const target = view(item.stages === undefined ? {} : { stages: item.stages })
      const seeded = card({ optionActions: [{ do: 'goto', stage: item.stage }, null, null, null] })
      target.cards.set('card-1', seeded)
      const decision = answer(target, 0)
      expect(decision.facts).toEqual([])
      expect(decision.reject).toBeDefined()
      expect(target.cards.get('card-1')?.status).toBe('open')
    }
  })

  it('retry：结算等待 run 后按人工重跑口径原地重排（保留阶段与闸门预算）', () => {
    const target = view({ tasks: [task({ gateFailsByStage: { 'st-confirm': 1 } })] })
    target.runs.set('run-1', waitingRun({ stageId: 'st-code', status: 'waiting' }))
    target.tasks.set(
      'task-1',
      task({ currentStageId: 'st-code', gateFailsByStage: { 'st-code': 2 } }),
    )
    const decision = answer(target, 1)
    expect(decision.reject).toBeUndefined()
    expect(types(decision)).toEqual(['card.answered', 'run.succeeded', 'run.queued'])
    const queued = payloadOf<{ run: RunRow }>(decision, 'run.queued')
    expect(queued?.run).toMatchObject({ stageId: 'st-code', status: 'queued', taskId: 'task-1' })
    // 任务行不变：阶段与闸门预算原样保留
    expect(decision.facts.some((fact) => fact.type === 'task.moved')).toBe(false)
    expect(target.tasks.get('task-1')?.gateFailsByStage).toEqual({ 'st-code': 2 })
  })

  it('await：结算等待 run 后停在当前阶段，无活跃 run', () => {
    const decision = answer(view(), 2)
    expect(decision.reject).toBeUndefined()
    expect(types(decision)).toEqual(['card.answered', 'run.succeeded'])
    const next = apply(view(), decision.facts)
    expect(next.tasks.get('task-1')?.currentStageId).toBe('st-confirm')
    expect([...next.runs.values()].every((row) => row.status === 'succeeded')).toBe(true)
  })

  it('close：结算等待 run 后结束并归档任务', () => {
    const decision = answer(view(), 3)
    expect(decision.reject).toBeUndefined()
    expect(types(decision)).toEqual([
      'card.answered',
      'run.succeeded',
      'task.finished',
      'task.archived',
    ])
    const finished = payloadOf<{ task: Task; outcome: string }>(decision, 'task.finished')
    expect(finished?.outcome).toBe('done')
    const archived = payloadOf<{ task: Task }>(decision, 'task.archived')
    expect(archived?.task.archivedAt).toBe(NOW)
  })

  it('选中无去向的选项：维持普通卡行为，续接等待中的 run', () => {
    const target = view({
      cards: [card({ optionActions: [null, { do: 'retry' }, null, null] })],
    })
    const decision = answer(target, 0)
    expect(types(decision)).toEqual(['card.answered', 'run.queued'])
    const queued = payloadOf<{ run: RunRow }>(decision, 'run.queued')
    expect(queued?.run).toMatchObject({ id: 'run-1', status: 'queued', turn: 2 })
  })

  it('旧数据没有 optionActions：按普通卡续接', () => {
    const legacy = card()
    delete legacy.optionActions
    const decision = answer(view({ cards: [legacy] }), 0)
    expect(types(decision)).toEqual(['card.answered', 'run.queued'])
  })
})

describe('kernel/decide 带去向的卡不过期', () => {
  const afterTimeout = '2026-11-01T00:30:00.000Z'

  it('带任何去向的 ask 卡：超时时刻不关闭、不续跑，也不排过期唤醒', () => {
    const target = view({ cards: [card({ optionActions: [null, { do: 'retry' }, null, null] })] })
    const decision = decide(target, { type: 'clock.tick' }, afterTimeout, testEnv())
    expect(decision.facts).toEqual([])
    expect(nextWakeAt(target, NOW, testEnv())).toBeNull()
  })

  it('旧数据缺 optionActions 字段：按普通卡照常超时', () => {
    const legacy = card()
    delete legacy.optionActions
    const target = view({ cards: [legacy] })
    const decision = decide(target, { type: 'clock.tick' }, afterTimeout, testEnv())
    expect(types(decision)).toEqual(['card.resolved', 'run.queued'])
  })

  it('不带去向的普通 ask 卡：超时仍关闭并续跑', () => {
    const plain = card({ optionActions: [null, null, null, null] })
    const target = view({ cards: [plain] })
    const decision = decide(target, { type: 'clock.tick' }, afterTimeout, testEnv())
    expect(types(decision)).toEqual(['card.resolved', 'run.queued'])
  })

  it('同 run 有带去向的 open 卡：普通卡也不关闭、不续跑、不排过期唤醒', () => {
    const plain = card({
      id: 'card-plain',
      title: '补充信息',
      options: ['好'],
      optionActions: [null],
      createdAt: '2026-11-01T00:00:00.000Z',
    })
    const withExit = card({ id: 'card-exit', createdAt: '2026-11-01T00:00:00.000Z' })
    const target = view({ cards: [plain, withExit] })
    const decision = decide(target, { type: 'clock.tick' }, afterTimeout, testEnv())
    expect(decision.facts).toEqual([])
    expect(nextWakeAt(target, NOW, testEnv())).toBeNull()
  })
})

describe('kernel/decide 卡片选项去向：拒绝与收口细节', () => {
  it('任务 / 工作流 / 当前阶段缺失：拒绝且零事实', () => {
    const noTask = view({ cards: [card({ taskId: null })] })
    expect(answer(noTask, 0).reject?.code).toBe('not_found')
    const noWorkflow = view({ tasks: [task({ workflowId: 'wf-missing' })] })
    expect(answer(noWorkflow, 0).reject?.code).toBe('not_found')
    const noStage = view({ tasks: [task({ currentStageId: 'st-missing' })] })
    expect(answer(noStage, 0).reject?.code).toBe('conflict')
  })

  it('retry：任务已结束 / 当前阶段不派活 / 没有可用运行时：拒绝且零事实', () => {
    const overTask = view({ tasks: [task({ currentStageId: 'st-done' })] })
    overTask.runs.set('run-1', waitingRun({ stageId: 'st-done' }))
    expect(answer(overTask, 1).reject?.code).toBe('conflict')
    const userStage = view({ tasks: [task({ currentStageId: 'st-user' })] })
    userStage.runs.set('run-1', waitingRun({ stageId: 'st-user' }))
    expect(answer(userStage, 1).reject?.code).toBe('conflict')
    const noAgent = view({ tasks: [task({ currentStageId: 'st-code' })] })
    noAgent.runs.set('run-1', waitingRun({ stageId: 'st-code' }))
    noAgent.agents.clear()
    expect(answer(noAgent, 1).reject?.code).toBe('conflict')
  })

  it('goto 到终态阶段（已完成 / 已取消）：结束任务、不排新 run', () => {
    const done = view({
      cards: [card({ optionActions: [{ do: 'goto', stage: '已完成' }, null, null, null] })],
    })
    const decision = answer(done, 0)
    expect(types(decision)).toEqual([
      'card.answered',
      'run.succeeded',
      'task.moved',
      'task.finished',
    ])
    expect(payloadOf<{ outcome: string }>(decision, 'task.finished')?.outcome).toBe('done')
    const cancelledStages = [
      ...stages(),
      stage({
        id: 'st-cancelled',
        name: '已取消',
        position: 6,
        builtin: 'cancelled',
        entryMode: 'none',
      }),
    ]
    const cancelled = view({
      stages: cancelledStages,
      cards: [card({ optionActions: [{ do: 'goto', stage: '已取消' }, null, null, null] })],
    })
    const second = answer(cancelled, 0)
    expect(payloadOf<{ outcome: string }>(second, 'task.finished')?.outcome).toBe('cancelled')
  })

  it('goto 到不派活的阶段（已阻塞 / 人工确认）：只移动、不排新 run', () => {
    for (const name of ['已阻塞', '人工确认']) {
      const target = view({
        cards: [card({ optionActions: [{ do: 'goto', stage: name }, null, null, null] })],
      })
      const decision = answer(target, 0)
      expect(types(decision)).toEqual(['card.answered', 'run.succeeded', 'task.moved'])
    }
  })

  it('close：线程内任务全部结束时收口关闭线程；有父任务时按子任务结算口径产事实', () => {
    const th: ThreadRow = {
      id: 'th-1',
      source: 'manual',
      externalRef: null,
      title: '线程',
      status: 'open',
      taskIds: ['task-1'],
      rootTaskIds: ['task-1'],
      concurrency: 1,
      notesVersion: 0,
      notes: [],
      events: [],
      lastActivityAt: CREATED,
      createdAt: CREATED,
    }
    const threaded = view({ tasks: [task({ threadId: 'th-1' })], threads: [th] })
    const decision = answer(threaded, 3)
    expect(types(decision)).toContain('thread.closed')

    const parentTask = task({ id: 'task-1', currentStageId: 'st-confirm' })
    const child = task({ id: 'task-2', parentTaskId: 'task-1', currentStageId: 'st-code' })
    const parent = view({
      tasks: [parentTask, child],
      cards: [card({ taskId: 'task-2' })],
      active: ['task-2'],
    })
    parent.runs.set('run-1', waitingRun({ taskId: 'task-2', stageId: 'st-code' }))
    const settled = answer(parent, 3)
    expect(types(settled)).toContain('task.children_settled')
  })

  it('await 后任务无活跃 run：可被人工重跑', () => {
    const target = view()
    const first = answer(target, 2)
    const next = apply(target, first.facts)
    // 视图里 run 已是终态；activeTaskIds 由宿主按 runs 重算，这里模拟重算后为空
    const after: View = { ...next, activeTaskIds: new Set() }
    const rerun = decide(
      after,
      { type: 'task.rerun', commandId: 'cmd-2', id: 'task-1' },
      NOW,
      testEnv(),
    )
    expect(rerun.reject).toBeUndefined()
    expect(types(rerun)).toEqual(['run.queued'])
  })

  it('通道回传作答与附言：card.answered 记 by / byRef / note', () => {
    const decision = decide(
      view(),
      {
        type: 'card.answer',
        commandId: 'cmd-1',
        cardId: 'card-1',
        optionIndex: 0,
        via: 'channel',
        byRef: 'ou-1',
        note: '先修再提',
      },
      NOW,
      testEnv(),
    )
    const answered = payloadOf<{ card: Card; by: string; byRef: string; note: string }>(
      decision,
      'card.answered',
    )
    expect(answered).toMatchObject({ by: 'channel', byRef: 'ou-1', note: '先修再提' })
    expect(answered?.card.answeredByRef).toBe('ou-1')
  })
})

describe('kernel/decide 回执建卡透传选项去向', () => {
  it('ask 带 optionActions：card.opened 原样落去向；同 key 更新换去向时 changes 含 optionActions', () => {
    const active = waitingRun({
      status: 'running',
      leaseId: 'run-1:1',
      leaseUntil: NOW,
      deadlineAt: NOW,
    })
    const target = view({ runs: [active], cards: [], active: [] })
    const actions: (OptionAction | null)[] = [{ do: 'goto', stage: '写代码' }, { do: 'retry' }]
    const opened = decide(
      target,
      {
        type: 'run.receipt',
        runId: 'run-1',
        receipt: {
          status: 'succeeded',
          leaseId: 'run-1:1',
          turn: 1,
          ask: [{ title: '选', options: ['A', 'B'], optionActions: actions, key: 'k' }],
        },
      },
      NOW,
      testEnv(),
    )
    const cardOpened = opened.facts.find((fact) => fact.type === 'card.opened')
    expect((cardOpened?.payload as { card: Card }).card.optionActions).toEqual(actions)

    const existing = card({ id: 'card-old', key: 'k', optionActions: [null, null] })
    const withExisting = view({
      runs: [
        waitingRun({ status: 'running', leaseId: 'run-1:1', leaseUntil: NOW, deadlineAt: NOW }),
      ],
      cards: [existing],
      active: [],
    })
    const updated = decide(
      withExisting,
      {
        type: 'run.receipt',
        runId: 'run-1',
        receipt: {
          status: 'succeeded',
          leaseId: 'run-1:1',
          turn: 1,
          ask: [{ title: '选', options: ['A', 'B'], optionActions: actions, key: 'k' }],
        },
      },
      NOW,
      testEnv(),
    )
    const updatedFact = updated.facts.find((fact) => fact.type === 'card.updated')
    const payload = updatedFact?.payload as { card: Card; changes: string[] }
    expect(payload.card.optionActions).toEqual(actions)
    expect(payload.changes).toContain('optionActions')
  })

  it('同 key 更新未带 optionActions：保留原去向、不过期；显式空数组才清空', () => {
    const active = waitingRun({
      status: 'running',
      leaseId: 'run-1:1',
      leaseUntil: NOW,
      deadlineAt: NOW,
    })
    const existing = card({
      id: 'card-old',
      key: 'k',
      options: ['A', 'B'],
      optionActions: [{ do: 'goto', stage: '写代码' }, null],
    })
    const withExisting = view({ runs: [active], cards: [existing], active: [] })
    const updated = decide(
      withExisting,
      {
        type: 'run.receipt',
        runId: 'run-1',
        receipt: {
          status: 'succeeded',
          leaseId: 'run-1:1',
          turn: 1,
          ask: [{ title: '选', options: ['A', 'B'], key: 'k' }],
        },
      },
      NOW,
      testEnv(),
    )
    const updatedFact = updated.facts.find((fact) => fact.type === 'card.updated')
    const payload = updatedFact?.payload as { card: Card; changes: string[] }
    expect(payload.card.optionActions).toEqual([{ do: 'goto', stage: '写代码' }, null])
    expect(payload.changes).not.toContain('optionActions')
    const openUpdated = view({ runs: [waitingRun()], cards: [payload.card] })
    expect(
      decide(openUpdated, { type: 'clock.tick' }, '2026-11-01T00:30:00.000Z', testEnv()).facts,
    ).toEqual([])

    const cleared = decide(
      withExisting,
      {
        type: 'run.receipt',
        runId: 'run-1',
        receipt: {
          status: 'succeeded',
          leaseId: 'run-1:1',
          turn: 1,
          ask: [{ title: '选', options: ['A', 'B'], optionActions: [null, null], key: 'k' }],
        },
      },
      NOW,
      testEnv(),
    )
    const clearedPayload = cleared.facts.find((fact) => fact.type === 'card.updated')?.payload as {
      card: Card
      changes: string[]
    }
    expect(clearedPayload.card.optionActions).toEqual([null, null])
    expect(clearedPayload.changes).toContain('optionActions')
  })

  it('同 key 更新逐项比较去向：动作或阶段不同、条数不同、旧卡无去向都算变更', () => {
    const active = waitingRun({
      status: 'running',
      leaseId: 'run-1:1',
      leaseUntil: NOW,
      deadlineAt: NOW,
    })
    const updatedOf = (existing: Card, optionActions: (OptionAction | null)[] | undefined) => {
      const target = view({ runs: [active], cards: [existing], active: [] })
      const ask = {
        title: '选',
        options: ['A', 'B'],
        key: 'k',
        ...(optionActions === undefined ? {} : { optionActions }),
      }
      const facts = decide(
        target,
        {
          type: 'run.receipt',
          runId: 'run-1',
          receipt: { status: 'succeeded', leaseId: 'run-1:1', turn: 1, ask: [ask] },
        },
        NOW,
        testEnv(),
      ).facts
      return facts.find((fact) => fact.type === 'card.updated')?.payload as {
        card: Card
        changes: string[]
      }
    }

    // 旧卡没有去向字段，新回执带了去向：按变更处理并落入新去向
    const legacy = card({ id: 'card-legacy', key: 'k', options: ['A', 'B'] })
    delete (legacy as { optionActions?: unknown }).optionActions
    const filled = updatedOf(legacy, [{ do: 'goto', stage: '写代码' }, null])
    expect(filled.card.optionActions).toEqual([{ do: 'goto', stage: '写代码' }, null])
    expect(filled.changes).toContain('optionActions')

    // 旧卡没有去向字段，新回执也没带：保持空去向且不算变更
    const stillEmpty = updatedOf(legacy, undefined)
    expect(stillEmpty.card.optionActions).toEqual([])
    expect(stillEmpty.changes).not.toContain('optionActions')

    // 动作不同算变更
    const existing = card({
      id: 'card-old',
      key: 'k',
      options: ['A', 'B'],
      optionActions: [{ do: 'goto', stage: '写代码' }, null],
    })
    const actionChanged = updatedOf(existing, [{ do: 'retry' }, null])
    expect(actionChanged.changes).toContain('optionActions')

    // goto 目标阶段不同算变更；相同不算
    const stageChanged = updatedOf(existing, [{ do: 'goto', stage: '审核' }, null])
    expect(stageChanged.changes).toContain('optionActions')
    const same = updatedOf(existing, [{ do: 'goto', stage: '写代码' }, null])
    expect(same.changes).not.toContain('optionActions')

    // 条数不同算变更
    const lengthChanged = updatedOf(existing, [{ do: 'goto', stage: '写代码' }])
    expect(lengthChanged.changes).toContain('optionActions')
  })
})

/** 仅作类型引用，保证 OptionAction 形状被测试覆盖。 */
const sampleActions: OptionAction[] = [
  { do: 'goto', stage: '写代码' },
  { do: 'retry' },
  { do: 'await' },
  { do: 'close' },
]
void sampleActions
