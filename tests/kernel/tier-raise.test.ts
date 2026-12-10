// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { RunRow, Task } from '@workbench/protocol/entities'
import type { View } from '@workbench/kernel/core/types'
import { consecutiveRunFails, spawnedChildren } from '@workbench/kernel/scopes/commands/run'
import { tierTaskCommand } from '@workbench/kernel/scopes/commands/task'

const AT = '2026-01-01T00:00:00.000Z'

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
  spawnedByRunId: null,
  batchNo: null,
  spawnKey: null,
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  gateFailsByStage: {},
  tier: 'quick',
  createdAt: AT,
  updatedAt: AT,
  ...over,
})

const run = (over: Partial<RunRow> = {}): RunRow =>
  ({
    id: 'run-1',
    purpose: 'stage',
    taskId: 't-1',
    stageId: 'st-1',
    agentId: 'ag-1',
    runtimeId: 'rt-1',
    status: 'failed',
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
    queueSeq: 0,
    prompt: '',
    output: '',
    error: null,
    errorCode: null,
    exitCode: null,
    sessionId: null,
    usage: null,
    durationMs: null,
    leaseId: null,
    attempt: 0,
    attempts: 0,
    leaseUntil: null,
    notBefore: null,
    deadlineAt: null,
    cancelRequested: false,
    deliverables: null,
    checks: [],
    startedAt: null,
    endedAt: null,
    createdAt: AT,
    ...over,
  }) as RunRow

const view = (over: Partial<View> = {}): View =>
  ({
    seq: 0,
    tasks: new Map(),
    runs: new Map(),
    ...over,
  }) as unknown as View

describe('kernel/consecutiveRunFails（M58 执行连败信号）', () => {
  it('从最近一轮往前数连续失败；遇到成功就停', () => {
    const rows = [
      run({ id: 'r1', status: 'failed', queueSeq: 1 }),
      run({ id: 'r2', status: 'succeeded', queueSeq: 2 }),
      run({ id: 'r3', status: 'failed', queueSeq: 3 }),
      run({ id: 'r4', status: 'failed', queueSeq: 4 }),
    ]
    const map = new Map(rows.map((row) => [row.id, row]))
    expect(consecutiveRunFails(view({ runs: map }), 't-1', 'st-1')).toBe(2)
  })

  it('排队中的轮次跳过（它们还没有结论），不打断连续计数', () => {
    const rows = [
      run({ id: 'r1', status: 'failed', queueSeq: 1 }),
      run({ id: 'r2', status: 'queued', queueSeq: 2 }),
      run({ id: 'r3', status: 'running', queueSeq: 3 }),
      run({ id: 'r4', status: 'waiting', queueSeq: 4 }),
    ]
    const map = new Map(rows.map((row) => [row.id, row]))
    expect(consecutiveRunFails(view({ runs: map }), 't-1', 'st-1')).toBe(1)
  })

  it('别的任务 / 别的阶段的失败不算数', () => {
    const rows = [
      run({ id: 'r1', status: 'failed', queueSeq: 1, taskId: 't-2' }),
      run({ id: 'r2', status: 'failed', queueSeq: 2, stageId: 'st-2' }),
    ]
    const map = new Map(rows.map((row) => [row.id, row]))
    expect(consecutiveRunFails(view({ runs: map }), 't-1', 'st-1')).toBe(0)
  })
})

describe('kernel/spawnedChildren（M58 拆解膨胀信号）', () => {
  it('数出本轮派生的子任务', () => {
    const tasks = new Map([
      ['a', task({ id: 'a', spawnedByRunId: 'run-1' })],
      ['b', task({ id: 'b', spawnedByRunId: 'run-1' })],
      ['c', task({ id: 'c', spawnedByRunId: 'run-2' })],
      ['d', task({ id: 'd' })],
    ])
    expect(spawnedChildren(view({ tasks }), 'run-1')).toBe(2)
  })
})

describe('kernel/tierTaskCommand（M58 人工改档）', () => {
  it('升档：产 task.tier_changed，signal=manual', () => {
    const tasks = new Map([['t-1', task({ tier: 'quick' })]])
    const result = tierTaskCommand(
      view({ tasks }),
      { type: 'task.tier', commandId: 'c1', id: 't-1', tier: 'full', reason: '要发布' },
      AT,
    )
    expect(result.facts).toHaveLength(1)
    const fact = result.facts[0]
    expect(fact.type).toBe('task.tier_changed')
    expect(fact.payload).toMatchObject({
      from: 'quick',
      to: 'full',
      signal: 'manual',
      reason: '要发布',
    })
  })

  it('降档也允许（只升不降约束的是自动抬档，不是人）', () => {
    const tasks = new Map([['t-1', task({ tier: 'full' })]])
    const result = tierTaskCommand(
      view({ tasks }),
      { type: 'task.tier', commandId: 'c2', id: 't-1', tier: 'quick' },
      AT,
    )
    expect(result.facts[0]?.payload).toMatchObject({ from: 'full', to: 'quick', reason: '' })
  })

  it('目标档位与当前相同 → 零事实（不刷 updatedAt）', () => {
    const tasks = new Map([['t-1', task({ tier: 'standard' })]])
    const result = tierTaskCommand(
      view({ tasks }),
      { type: 'task.tier', commandId: 'c3', id: 't-1', tier: 'standard' },
      AT,
    )
    expect(result).toEqual({ facts: [] })
  })

  it('任务不存在 → 拒收', () => {
    const result = tierTaskCommand(
      view(),
      { type: 'task.tier', commandId: 'c4', id: 'ghost', tier: 'full' },
      AT,
    )
    expect(result).toMatchObject({ reject: { code: 'not_found' } })
  })

  it('老任务没有档位字段：按 quick 起算', () => {
    const legacy = task()
    delete (legacy as { tier?: unknown }).tier
    const tasks = new Map([['t-1', legacy]])
    const result = tierTaskCommand(
      view({ tasks }),
      { type: 'task.tier', commandId: 'c5', id: 't-1', tier: 'standard' },
      AT,
    )
    expect(result.facts[0]?.payload).toMatchObject({ from: 'quick', to: 'standard' })
  })
})
