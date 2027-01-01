// @vitest-environment node
/**
 * 票 07：「合并」脚本阶段的出口与合并失败卡。
 * 成功回执（纯文本、无 ask）走 done 出口进入「已完成」；失败卡回执挂起等待、不过期，
 * 选项去向：重试合并→原地重跑合并阶段、退回写代码→「写代码」、原地等待→原地等待。
 */
import { describe, expect, it } from 'vitest'
import type {
  Card,
  RunRow,
  StageScript,
  Task,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import {
  MERGE_FAILED_CARD_TITLE,
  MERGE_FAILED_OPTION_ACTIONS,
  MERGE_FAILED_OPTIONS,
  mergeFailedAsk,
} from '@workbench/host-code-host/confirm-merge'
import type { FactDraft, View } from '@workbench/kernel/core/types'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { emptyView, testEnv } from '../support/kernel-view'

const CREATED = '2026-11-01T00:00:00.000Z'
const NOW = '2026-11-05T09:00:00.000Z'
const AFTER_TIMEOUT = '2026-11-01T00:30:00.000Z'
const PR_URL = 'https://github.com/acme/repo/pull/12'

const workflow: Workflow = { id: 'wf-1', name: '代码交付', description: '', createdAt: CREATED }

const scriptOf = (over: Partial<StageScript> = {}): StageScript => ({
  runtimeId: 'rt-1',
  steps: [{ label: '合并', args: ['out/server/workbench-code-host.cjs', 'do-merge'] }],
  cwd: null,
  env: {},
  timeoutMs: null,
  ...over,
})

const stage = (over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id: 'st-code',
  workflowId: 'wf-1',
  name: '写代码',
  position: 0,
  entryMode: 'none',
  agentId: null,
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
  stage({ id: 'st-confirm', name: '确认合并', position: 1 }),
  stage({ id: 'st-merge', name: '合并', position: 2, entryMode: 'script', script: scriptOf() }),
  stage({ id: 'st-blocked', name: '已阻塞', position: 3, builtin: 'blocked', entryMode: 'none' }),
  stage({ id: 'st-done', name: '已完成', position: 4, builtin: 'done', entryMode: 'none' }),
]

const task = (over: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '合并 PR #12',
  description: '',
  workflowId: 'wf-1',
  projectId: null,
  currentStageId: 'st-merge',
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

const runningRun = (over: Partial<RunRow> = {}): RunRow => ({
  id: 'run-1',
  purpose: 'stage',
  taskId: 'task-1',
  conversationId: null,
  stageId: 'st-merge',
  agentId: null,
  runtimeId: 'rt-1',
  ruleId: null,
  rulesVersion: 0,
  executorKey: 'command',
  threadId: null,
  cwd: 'D:/repo',
  access: 'edit',
  skill: null,
  promptRef: null,
  eventIds: [],
  hops: 0,
  turn: 1,
  resumeSessionId: null,
  threadContextRef: null,
  queueSeq: 1,
  status: 'running',
  prompt: '',
  output: '',
  error: null,
  errorCode: null,
  exitCode: null,
  sessionId: null,
  usage: null,
  durationMs: null,
  leaseId: 'run-1:1',
  attempt: 1,
  attempts: 0,
  leaseUntil: NOW,
  notBefore: null,
  deadlineAt: NOW,
  cancelRequested: false,
  deliverables: null,
  startedAt: CREATED,
  endedAt: null,
  createdAt: CREATED,
  script: scriptOf(),
  ...over,
})

const runtime = {
  id: 'rt-1',
  name: '本机 node',
  executorKey: 'command',
  argsTemplate: '',
  command: 'node',
  profile: '',
  enabled: true,
  createdAt: CREATED,
  lastProbe: null,
}

const view = (seed: { cards?: Card[]; runs?: RunRow[]; tasks?: Task[] } = {}): View =>
  emptyView({
    workflows: new Map([[workflow.id, workflow]]),
    stages: new Map(stages().map((row) => [row.id, row])),
    runtimes: new Map([[runtime.id, runtime]]),
    tasks: new Map((seed.tasks ?? [task()]).map((row) => [row.id, row])),
    runs: new Map((seed.runs ?? [runningRun()]).map((row) => [row.id, row])),
    cards: new Map((seed.cards ?? []).map((row) => [row.id, row])),
    activeTaskIds: new Set(['task-1']),
  })

const types = (decision: ReturnType<typeof decide>): string[] =>
  decision.facts.map((fact) => fact.type)

const payloadOf = <T>(decision: ReturnType<typeof decide>, type: string): T | undefined =>
  decision.facts.find((fact) => fact.type === type)?.payload as T | undefined

/** 最小投影：只关心任务、run、卡三张表。 */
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

const activeTaskIdsOf = (target: View): string[] =>
  [...target.runs.values()]
    .filter(
      (row) =>
        row.purpose === 'stage' &&
        row.taskId !== null &&
        (row.status === 'queued' || row.status === 'running' || row.status === 'waiting'),
    )
    .map((row) => row.taskId as string)

const failAsk = mergeFailedAsk({
  reasons: ['CI 不通过（失败检查：lint），拒绝合并。'],
  prUrl: PR_URL,
})

/** 投递「合并」脚本阶段的回执（成功或带失败卡）。 */
const deliver = (
  target: View,
  receipt: { output: string; ask?: (typeof failAsk)[] },
): ReturnType<typeof decide> =>
  decide(
    target,
    {
      type: 'run.receipt',
      runId: 'run-1',
      receipt: { status: 'succeeded', leaseId: 'run-1:1', turn: 1, ...receipt },
    },
    NOW,
    testEnv(),
  )

/** 建卡后把事实投影进视图，得到「失败卡已打开、run 等待作答」的状态。 */
const openedWith = (): View => {
  const target = view()
  return apply(target, deliver(target, { output: '合并失败', ask: [failAsk] }).facts)
}

const answer = (target: View, optionIndex: number): ReturnType<typeof decide> =>
  decide(
    target,
    { type: 'card.answer', commandId: 'cmd-1', cardId: 'card-next', optionIndex },
    NOW,
    testEnv(),
  )

describe('kernel/decide 合并阶段：成功回执走 done 出口进入「已完成」', () => {
  it('脚本纯文本成功回执（无 ask）：run.succeeded → 任务移入已完成并结束，无新 run', () => {
    const target = view()
    const decision = deliver(target, { output: '已合并：github PR/MR #12 ' + PR_URL })
    expect(decision.reject).toBeUndefined()
    expect(types(decision)).toEqual(['run.succeeded', 'task.moved', 'task.finished'])
    expect(payloadOf<{ from: string; to: string }>(decision, 'task.moved')).toMatchObject({
      from: 'st-merge',
      to: 'st-done',
    })
    expect(payloadOf<{ outcome: string }>(decision, 'task.finished')).toMatchObject({
      outcome: 'done',
    })
    expect(types(decision)).not.toContain('run.queued')
    expect(types(decision)).not.toContain('card.opened')
  })
})

describe('kernel/decide 合并阶段：合并失败卡建卡、不过期与选项去向', () => {
  it('失败卡回执：建卡「合并失败」（无键、选项与去向固定），run 挂起等待，不自动重排合并', () => {
    const target = view()
    const decision = deliver(target, { output: '合并失败', ask: [failAsk] })
    expect(decision.reject).toBeUndefined()
    expect(types(decision)).toContain('card.opened')
    expect(types(decision)).toContain('run.waiting')
    expect(types(decision)).not.toContain('run.queued')
    expect(types(decision)).not.toContain('run.succeeded')
    const card = payloadOf<{ card: Card }>(decision, 'card.opened')?.card
    expect(card).toMatchObject({
      key: null,
      title: MERGE_FAILED_CARD_TITLE,
      status: 'open',
      options: [...MERGE_FAILED_OPTIONS],
      optionActions: [...MERGE_FAILED_OPTION_ACTIONS],
      taskId: 'task-1',
    })
    expect(card?.text).toContain(`PR/MR 链接：${PR_URL}`)
    expect(card?.text).toContain('- CI 不通过（失败检查：lint），拒绝合并。')
    const waiting = payloadOf<{ run: RunRow }>(decision, 'run.waiting')?.run
    expect(waiting).toMatchObject({ id: 'run-1', status: 'waiting' })
    expect(activeTaskIdsOf(apply(target, decision.facts))).toEqual(['task-1'])
  })

  it('失败卡未作答：超过卡片超时时刻也不关闭、不续跑，不排过期唤醒；任务停在合并阶段', () => {
    const next = openedWith()
    expect(next.cards.get('card-next')?.status).toBe('open')
    const tick = decide(next, { type: 'clock.tick' }, AFTER_TIMEOUT, testEnv())
    expect(tick.facts).toEqual([])
    expect(nextWakeAt(next, NOW, testEnv())).toBeNull()
    expect(apply(next, tick.facts).cards.get('card-next')?.status).toBe('open')
    expect(next.runs.get('run-1')?.status).toBe('waiting')
    expect(activeTaskIdsOf(next)).toEqual(['task-1'])
  })

  it('重试合并（推荐）：原地重跑合并脚本阶段，任务不动、旧等待 run 结算、排新的脚本 run', () => {
    const base = openedWith()
    const retry = answer(base, 0)
    expect(retry.reject).toBeUndefined()
    expect(types(retry)).toEqual(['card.answered', 'run.succeeded', 'run.queued'])
    const queued = payloadOf<{ run: RunRow }>(retry, 'run.queued')?.run
    expect(queued).toMatchObject({ stageId: 'st-merge', status: 'queued', taskId: 'task-1' })
    expect(queued?.script?.steps[0]?.args).toEqual([
      'out/server/workbench-code-host.cjs',
      'do-merge',
    ])
    expect(apply(base, retry.facts).tasks.get('task-1')?.currentStageId).toBe('st-merge')
  })

  it('退回写代码：任务移回「写代码」，无新合并 run', () => {
    const base = openedWith()
    const back = answer(base, 1)
    expect(back.reject).toBeUndefined()
    expect(types(back)).toEqual(['card.answered', 'run.succeeded', 'task.moved'])
    expect(payloadOf<{ from: string; to: string }>(back, 'task.moved')).toMatchObject({
      from: 'st-merge',
      to: 'st-code',
    })
    expect(apply(base, back.facts).tasks.get('task-1')?.currentStageId).toBe('st-code')
  })

  it('原地等待：任务停在合并阶段、无活跃 run、不合并也不归档', () => {
    const base = openedWith()
    const paused = answer(base, 2)
    expect(paused.reject).toBeUndefined()
    expect(types(paused)).toEqual(['card.answered', 'run.succeeded'])
    const next = apply(base, paused.facts)
    expect(next.tasks.get('task-1')?.currentStageId).toBe('st-merge')
    expect(next.tasks.get('task-1')?.archivedAt).toBeNull()
    expect(activeTaskIdsOf(next)).toEqual([])
  })
})
