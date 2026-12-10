// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Task, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import { applyExit, moveTask } from '@workbench/kernel/scopes/workflow/stage-machine'
import {
  enterable,
  firstEnterableStage,
  stageTier,
  taskTier,
  tierRank,
} from '@workbench/kernel/scopes/workflow/tier'

const AT = '2026-01-01T00:00:00.000Z'

const stage = (id: string, over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id,
  workflowId: 'wf',
  name: id,
  position: 0,
  entryMode: 'agent',
  agentId: 'ag-1',
  exits: {},
  judge: null,
  handoffs: [],
  minTier: 'quick',
  ...over,
})

const wf = (stages: WorkflowStage[]): WorkflowWithStages => ({
  id: 'wf',
  name: 'wf',
  description: '',
  defaultTier: 'quick',
  createdAt: AT,
  stages: stages.map((item, position) => ({ ...item, position })),
})

const task = (over: Partial<Task> = {}): Task => ({
  id: 't-1',
  title: '任务',
  description: '',
  workflowId: 'wf',
  projectId: null,
  currentStageId: 'impl',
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

describe('kernel/workflow/tier 档位序与缺省', () => {
  it('tierRank 按 quick < standard < full', () => {
    expect(tierRank('quick')).toBe(0)
    expect(tierRank('standard')).toBe(1)
    expect(tierRank('full')).toBe(2)
  })

  it('缺省：任务与阶段都按 quick（老事实缺字段时不过滤任何阶段）', () => {
    expect(taskTier({})).toBe('quick')
    expect(stageTier({})).toBe('quick')
  })
})

describe('kernel/workflow/tier enterable', () => {
  it('内置阶段永远可进入（快档任务必须能落到「已完成」）', () => {
    const done = stage('done', { builtin: 'done', entryMode: 'none', minTier: 'full' })
    expect(enterable(done, 'quick')).toBe(true)
    expect(enterable(done, 'standard')).toBe(true)
  })

  it('自己添加的阶段：最低档位 ≤ 任务档位才进得去', () => {
    const impl = stage('impl', { minTier: 'quick' })
    const gate = stage('gate', { minTier: 'standard' })
    const signoff = stage('signoff', { minTier: 'full' })
    expect(enterable(impl, 'quick')).toBe(true)
    expect(enterable(gate, 'quick')).toBe(false)
    expect(enterable(gate, 'standard')).toBe(true)
    expect(enterable(signoff, 'standard')).toBe(false)
    expect(enterable(signoff, 'full')).toBe(true)
  })
})

describe('kernel/workflow/tier firstEnterableStage', () => {
  const flow = wf([
    stage('todo', { builtin: 'todo', entryMode: 'none' }),
    stage('impl', { minTier: 'quick' }),
    stage('gate', { minTier: 'standard' }),
    stage('signoff', { minTier: 'full', entryMode: 'user' }),
    stage('done', { builtin: 'done', entryMode: 'none' }),
  ])

  it('目标本身可进入：直接返回它', () => {
    expect(firstEnterableStage(flow, 'impl', 'quick')?.id).toBe('impl')
    expect(firstEnterableStage(flow, 'gate', 'standard')?.id).toBe('gate')
  })

  it('目标被过滤：沿 position 往后找第一个可进入的阶段', () => {
    // quick 任务撞上闸门 → 落到内置「已完成」，而不是停住
    expect(firstEnterableStage(flow, 'gate', 'quick')?.id).toBe('done')
    // standard 任务撞上人工验收（full）→ 也落到「已完成」
    expect(firstEnterableStage(flow, 'signoff', 'standard')?.id).toBe('done')
    // full 任务从闸门起 → 先到闸门自己
    expect(firstEnterableStage(flow, 'gate', 'full')?.id).toBe('gate')
  })

  it('中间被过滤、后面有可进入阶段：落到后面那个（不是直接跳到终点）', () => {
    const withSecond = wf([
      stage('impl', { minTier: 'quick' }),
      stage('gate', { minTier: 'standard' }),
      stage('polish', { minTier: 'quick' }),
      stage('done', { builtin: 'done', entryMode: 'none' }),
    ])
    expect(firstEnterableStage(withSecond, 'gate', 'quick')?.id).toBe('polish')
  })

  it('目标阶段不存在（脏投影）：返回 null，调用方原地停住', () => {
    expect(firstEnterableStage(flow, 'ghost', 'quick')).toBeNull()
  })

  it('从目标起往后没有任何可进入阶段：返回 null（调用方原地停住，不猜终点）', () => {
    const onlyFull = wf([stage('impl', { minTier: 'full' })])
    expect(firstEnterableStage(onlyFull, 'impl', 'quick')).toBeNull()
  })
})

describe('kernel/workflow/tier 与出口表联动（M59）', () => {
  const flow = wf([
    stage('impl', { exits: {} }),
    stage('gate', { minTier: 'standard', judge: { maxFails: null } }),
    stage('done', { builtin: 'done', entryMode: 'none' }),
  ])

  it('快档任务完成执行阶段：跳过闸门，直接进内置「已完成」', () => {
    const result = applyExit(task(), { do: 'goto', stageId: 'gate' }, flow)
    expect(result.task.currentStageId).toBe('done')
    expect(result.effects).toEqual([{ type: 'none' }])
  })

  it('满档任务完成执行阶段：正常进闸门', () => {
    const result = applyExit(task({ tier: 'full' }), { do: 'goto', stageId: 'gate' }, flow)
    expect(result.task.currentStageId).toBe('gate')
  })

  it('moveTask 走缺省出口时同样被过滤（保存期的 fallback 是具体 stageId）', () => {
    // impl 的 done 出口缺省 → 下一个自己添加的阶段（gate），quick 任务应跳过它
    const result = moveTask(task(), { type: 'RUN_SUCCEEDED', runId: 'run-1' }, flow)
    expect(result.task.currentStageId).toBe('done')
  })

  it('全为 quick 阶段时过滤恒不生效（老工作流行为不变）', () => {
    const legacy = wf([
      stage('impl', { exits: {} }),
      stage('gate', { judge: { maxFails: null } }),
      stage('done', { builtin: 'done', entryMode: 'none' }),
    ])
    const result = moveTask(task(), { type: 'RUN_SUCCEEDED', runId: 'run-1' }, legacy)
    expect(result.task.currentStageId).toBe('gate')
  })
})
