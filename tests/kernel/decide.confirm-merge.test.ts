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
import {
  MERGE_BLOCKED_CARD_KEY,
  MERGE_BLOCKED_OPTION_ACTIONS,
  MERGE_BLOCKED_OPTIONS,
  MERGE_CONFIRM_CARD_KEY,
  MERGE_CONFIRM_OPTION_ACTIONS,
  MERGE_CONFIRM_OPTIONS,
  isMergeConfirmCard,
  mergeBlockedAsk,
  mergeConfirmAsk,
} from '@workbench/host-code-host/confirm-merge'
import type { MergeStatusResult } from '@workbench/protocol/connector'
import type { FactDraft, View } from '@workbench/kernel/core/types'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { emptyView, testEnv } from '../support/kernel-view'

const CREATED = '2026-11-01T00:00:00.000Z'
const NOW = '2026-11-05T09:00:00.000Z'
const AFTER_TIMEOUT = '2026-11-01T00:30:00.000Z'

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
  stage({ id: 'st-merge', name: '合并', position: 3 }),
  stage({ id: 'st-blocked', name: '已阻塞', position: 4, builtin: 'blocked', entryMode: 'none' }),
  stage({ id: 'st-done', name: '已完成', position: 5, builtin: 'done', entryMode: 'none' }),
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
  title: '确认合并 PR #12',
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
  prompt: '确认合并',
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

const view = (
  seed: {
    cards?: Card[]
    runs?: RunRow[]
    tasks?: Task[]
  } = {},
): View =>
  emptyView({
    workflows: new Map([[workflow.id, workflow]]),
    stages: new Map(stages().map((row) => [row.id, row])),
    agents: new Map([[agent.id, agent]]),
    runtimes: new Map([[runtime.id, runtime]]),
    tasks: new Map((seed.tasks ?? [task()]).map((row) => [row.id, row])),
    runs: new Map((seed.runs ?? [waitingRun()]).map((row) => [row.id, row])),
    cards: new Map((seed.cards ?? []).map((row) => [row.id, row])),
    activeTaskIds: new Set(['task-1']),
  })

/** 运行中的 run（带租约），用来投递回执建卡。 */
const runningRun = (): RunRow =>
  waitingRun({ status: 'running', leaseId: 'run-1:1', leaseUntil: NOW, deadlineAt: NOW })

const deliver = (
  target: View,
  ask: ReturnType<typeof mergeConfirmAsk>,
): ReturnType<typeof decide> =>
  decide(
    target,
    {
      type: 'run.receipt',
      runId: 'run-1',
      receipt: { status: 'succeeded', leaseId: 'run-1:1', turn: 1, ask: [ask] },
    },
    NOW,
    testEnv(),
  )

/** 建卡后把事实投影进视图，得到「卡已打开、run 等待作答」的状态。 */
const openedWith = (ask: ReturnType<typeof mergeConfirmAsk>): View => {
  const target = view({ runs: [runningRun()] })
  return apply(target, deliver(target, ask).facts)
}

const answer = (target: View, optionIndex: number): ReturnType<typeof decide> =>
  decide(
    target,
    { type: 'card.answer', commandId: 'cmd-1', cardId: 'card-next', optionIndex },
    NOW,
    testEnv(),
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
    if (
      fact.type === 'task.moved' ||
      fact.type === 'task.finished' ||
      fact.type === 'task.archived'
    ) {
      const row = payload.task as Task
      next.tasks.set(row.id, row)
    } else if (
      fact.type === 'run.succeeded' ||
      fact.type === 'run.failed' ||
      fact.type === 'run.cancelled' ||
      fact.type === 'run.queued' ||
      fact.type === 'run.waiting'
    ) {
      const row = payload.run as RunRow
      next.runs.set(row.id, row)
    } else if (
      fact.type === 'card.opened' ||
      fact.type === 'card.answered' ||
      fact.type === 'card.resolved' ||
      fact.type === 'card.updated'
    ) {
      const row = payload.card as Card
      next.cards.set(row.id, row)
    }
  }
  return next
}

/** 投影口径：有 queued / running / waiting 的 stage run 才算执行中。 */
const activeTaskIdsOf = (target: View): string[] =>
  [...target.runs.values()]
    .filter(
      (row) =>
        row.purpose === 'stage' &&
        row.taskId !== null &&
        (row.status === 'queued' || row.status === 'running' || row.status === 'waiting'),
    )
    .map((row) => row.taskId as string)

const confirmInput = {
  task: '确认合并 PR #12',
  solution: '接入连接器 CLI 与确认卡',
  impact: 'packages/core/protocol、packages/host/code-host',
  review: '通过，无阻断项',
  acceptance: '通过，全部检查绿灯',
  prUrl: 'https://github.com/acme/repo/pull/12',
  prNumber: 12,
}

const blockedStatus: MergeStatusResult = {
  platform: 'github',
  pr: {
    number: 12,
    url: 'https://github.com/acme/repo/pull/12',
    headSha: 'abc123',
    head: 'feat/merge',
    target: 'main',
  },
  mergeable: false,
  reasons: ['ci 检查未通过', '存在冲突文件'],
  mergeableState: 'blocked',
}

describe('kernel/decide 确认合并阶段：确认卡建卡与不过期', () => {
  it('ask_user 确认卡回执：建卡键 merge、标题带 PR 编号、选项与去向原样落库，run 挂起等待', () => {
    const target = view({ runs: [runningRun()] })
    const decision = deliver(target, mergeConfirmAsk(confirmInput))
    expect(decision.reject).toBeUndefined()
    expect(types(decision)).toContain('card.opened')
    expect(types(decision)).toContain('run.waiting')
    const card = payloadOf<{ card: Card }>(decision, 'card.opened')?.card
    expect(card).toMatchObject({
      key: MERGE_CONFIRM_CARD_KEY,
      title: '确认合并 PR #12',
      status: 'open',
      options: [...MERGE_CONFIRM_OPTIONS],
      optionActions: [...MERGE_CONFIRM_OPTION_ACTIONS],
    })
    expect(card?.text).toContain('PR/MR 链接：https://github.com/acme/repo/pull/12')
    const waiting = payloadOf<{ run: RunRow }>(decision, 'run.waiting')?.run
    expect(waiting).toMatchObject({ id: 'run-1', status: 'waiting' })
    const next = apply(target, decision.facts)
    expect(activeTaskIdsOf(next)).toEqual(['task-1'])
  })

  it('确认卡未作答：超过卡片超时时刻也不关闭、不续跑，且不排过期唤醒；任务保持执行中', () => {
    const target = view({ runs: [runningRun()] })
    const opened = deliver(target, mergeConfirmAsk(confirmInput))
    const next = apply(target, opened.facts)
    expect(next.cards.get('card-next')?.status).toBe('open')

    const tick = decide(next, { type: 'clock.tick' }, AFTER_TIMEOUT, testEnv())
    expect(tick.facts).toEqual([])
    expect(nextWakeAt(next, NOW, testEnv())).toBeNull()
    expect(apply(next, tick.facts).cards.get('card-next')?.status).toBe('open')
    expect(next.runs.get('run-1')?.status).toBe('waiting')
    expect(activeTaskIdsOf(next)).toEqual(['task-1'])
  })

  it('普通无去向 ask 卡对照：超时时刻关闭并续跑', () => {
    const target = view({
      cards: [
        {
          id: 'card-plain',
          runId: 'run-1',
          taskId: 'task-1',
          conversationId: null,
          title: '普通询问',
          text: '',
          kind: 'ask',
          options: ['好的'],
          optionActions: [null],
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
        },
      ],
    })
    const tick = decide(target, { type: 'clock.tick' }, AFTER_TIMEOUT, testEnv())
    expect(types(tick)).toEqual(['card.resolved', 'run.queued'])
  })

  it('确认卡三种去向：确认合并进入「合并」；暂不合并停在确认合并且无活跃 run；退回修改去「写代码」', () => {
    const base = openedWith(mergeConfirmAsk(confirmInput))
    // 确认合并（推荐）：进入「合并」阶段并排新 run
    const confirm = answer(base, 0)
    expect(confirm.reject).toBeUndefined()
    expect(types(confirm)).toEqual(['card.answered', 'run.succeeded', 'task.moved', 'run.queued'])
    expect(
      payloadOf<{ task: Task; from: string; to: string }>(confirm, 'task.moved'),
    ).toMatchObject({
      from: 'st-confirm',
      to: 'st-merge',
    })
    expect(payloadOf<{ run: RunRow }>(confirm, 'run.queued')?.run).toMatchObject({
      stageId: 'st-merge',
      status: 'queued',
    })
    // 暂不合并：停在「确认合并」，无活跃 run
    const awaitDecision = answer(base, 1)
    expect(types(awaitDecision)).toEqual(['card.answered', 'run.succeeded'])
    const paused = apply(base, awaitDecision.facts)
    expect(paused.tasks.get('task-1')?.currentStageId).toBe('st-confirm')
    expect(activeTaskIdsOf(paused)).toEqual([])
    // 退回修改：回到「写代码」
    const back = answer(base, 2)
    expect(types(back)).toEqual(['card.answered', 'run.succeeded', 'task.moved', 'run.queued'])
    expect(payloadOf<{ task: Task; from: string; to: string }>(back, 'task.moved')).toMatchObject({
      from: 'st-confirm',
      to: 'st-code',
    })
    expect(payloadOf<{ run: RunRow }>(back, 'run.queued')?.run).toMatchObject({
      stageId: 'st-code',
      status: 'queued',
    })
  })

  it('合并护栏判据 isMergeConfirmCard：作答后的确认卡只有选「确认合并（推荐）」才算确认', () => {
    const base = apply(
      view({ runs: [runningRun()] }),
      deliver(view({ runs: [runningRun()] }), mergeConfirmAsk(confirmInput)).facts,
    )
    const confirmed = apply(base, answer(base, 0).facts).cards.get('card-next')
    expect(confirmed).toBeDefined()
    expect(isMergeConfirmCard(confirmed!)).toBe(true)
    for (const optionIndex of [1, 2]) {
      const other = apply(base, answer(base, optionIndex).facts).cards.get('card-next')
      expect(isMergeConfirmCard(other!)).toBe(false)
    }
    // 未作答的确认卡也不算确认项
    expect(isMergeConfirmCard(base.cards.get('card-next')!)).toBe(false)
  })
})

describe('kernel/decide 确认合并阶段：不可合并卡', () => {
  it('不可合并卡建卡：键 merge-blocked、标题「不可合并」、正文含原因/状态/链接，run 挂起等待且不过期', () => {
    const target = view({ runs: [runningRun()] })
    const decision = deliver(target, mergeBlockedAsk(blockedStatus))
    const card = payloadOf<{ card: Card }>(decision, 'card.opened')?.card
    expect(card).toMatchObject({
      key: MERGE_BLOCKED_CARD_KEY,
      title: '不可合并',
      status: 'open',
      options: [...MERGE_BLOCKED_OPTIONS],
      optionActions: [...MERGE_BLOCKED_OPTION_ACTIONS],
    })
    expect(card?.text).toContain('https://github.com/acme/repo/pull/12')
    expect(card?.text).toContain('- ci 检查未通过')
    expect(card?.text).toContain('- 存在冲突文件')
    expect(card?.text).toContain('平台可合并状态：blocked')
    // 不可合并卡不是确认卡：键不同、未作答也不算确认项
    expect(card?.key).not.toBe(MERGE_CONFIRM_CARD_KEY)
    expect(isMergeConfirmCard(card!)).toBe(false)

    const next = apply(target, decision.facts)
    const tick = decide(next, { type: 'clock.tick' }, AFTER_TIMEOUT, testEnv())
    expect(tick.facts).toEqual([])
    expect(nextWakeAt(next, NOW, testEnv())).toBeNull()
    expect(next.runs.get('run-1')?.status).toBe('waiting')
  })

  it('不可合并卡三种去向：重新检查原地重跑；退回写代码去「写代码」；暂不处理停在确认合并无活跃 run', () => {
    const base = openedWith(mergeBlockedAsk(blockedStatus))
    const retry = answer(base, 0)
    expect(retry.reject).toBeUndefined()
    expect(types(retry)).toEqual(['card.answered', 'run.succeeded', 'run.queued'])
    expect(payloadOf<{ run: RunRow }>(retry, 'run.queued')?.run).toMatchObject({
      stageId: 'st-confirm',
      status: 'queued',
    })
    const back = answer(base, 1)
    expect(types(back)).toEqual(['card.answered', 'run.succeeded', 'task.moved', 'run.queued'])
    expect(payloadOf<{ task: Task }>(back, 'task.moved')?.task.currentStageId).toBe('st-code')
    const awaitDecision = answer(base, 2)
    expect(types(awaitDecision)).toEqual(['card.answered', 'run.succeeded'])
    const paused = apply(base, awaitDecision.facts)
    expect(paused.tasks.get('task-1')?.currentStageId).toBe('st-confirm')
    expect(activeTaskIdsOf(paused)).toEqual([])
  })
})
