// @vitest-environment node
import fc, { type Arbitrary } from 'fast-check'
import { describe, expect, it } from 'vitest'
import type {
  JudgeConfig,
  StageExitGuard,
  StageExits,
  StagePrimary,
  Task,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { STAGE_EXIT_ACTIONS } from '@workbench/protocol/entities'
import {
  completeExits,
  archiveTask,
  enterStage,
  entryEffects,
  legacyExits,
  legacyJudge,
  moveTask,
  moveTaskToStage,
  resolveNextStage,
  applyExit,
  type StageEvent,
} from '@workbench/kernel/scopes/workflow/stage-machine'

const stage = (id: string, over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id,
  workflowId: 'wf',
  name: id,
  position: 0,
  entryMode: 'none',
  agentId: null,
  exits: {},
  judge: null,
  handoffs: [],
  ...over,
})

const workflow = (): WorkflowWithStages => ({
  id: 'wf',
  name: 'wf',
  description: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  stages: [stage('s0'), stage('s1'), stage('s2', { entryMode: 'user' })],
})

const task = (currentStageId: string | null): Task => ({
  id: 't1',
  title: 't',
  description: '',
  workflowId: 'wf',
  projectId: null,
  currentStageId,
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
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

describe('kernel 阶段状态机', () => {
  it('RUN_SUCCEEDED 推进到下一阶段', () => {
    const { task: next, effects } = moveTask(
      task('s0'),
      { type: 'RUN_SUCCEEDED', runId: 'r1' },
      workflow(),
    )

    expect(next.currentStageId).toBe('s1')
    expect(effects).toEqual([{ type: 'none' }])
  })

  it('RUN_FAILED 未配 errored 出口：自建阶段默认进入内置「已阻塞」，清空闸门预算并标记缺省失败', () => {
    const flow: WorkflowWithStages = {
      ...workflow(),
      stages: [
        stage('s0', { entryMode: 'agent', agentId: 'ag0' }),
        stage('s1', { name: '已阻塞', builtin: 'blocked' }),
        stage('s2', { name: '已完成', builtin: 'done' }),
      ],
    }

    const r = moveTask(
      { ...task('s0'), gateFailsByStage: { s0: 2, other: 1 } },
      { type: 'RUN_FAILED', runId: 'r1' },
      flow,
    )

    expect(r.task.currentStageId).toBe('s1')
    expect(r.task.gateFailsByStage).toEqual({})
    expect(r.failureDefault).toBe('errored')
    expect(r.effects).toEqual([{ type: 'none' }])
  })

  it('RUN_FAILED 显式原地等待：原地停住、不重建 run、不标记缺省失败', () => {
    const flow: WorkflowWithStages = {
      ...workflow(),
      stages: [
        stage('s0', { exits: { errored: { do: 'await' } } }),
        stage('s1', { name: '已阻塞', builtin: 'blocked' }),
      ],
    }

    const {
      task: next,
      effects,
      failureDefault,
    } = moveTask(task('s0'), { type: 'RUN_FAILED', runId: 'r1' }, flow)

    expect(next.currentStageId).toBe('s0')
    expect(effects).toEqual([])
    expect(failureDefault).toBeUndefined()
  })

  it('手动拖拽到不存在的阶段时原样返回', () => {
    const current = task('s0')

    expect(moveTaskToStage(current, 'ghost', workflow())).toEqual({ task: current, effects: [] })
  })

  it('RUN_SUCCEEDED 按 onCompleteStageId 跳过中间阶段', () => {
    const flow: WorkflowWithStages = {
      ...workflow(),
      stages: [
        stage('s0', { exits: { done: { do: 'goto', stageId: 's2' } } }),
        stage('s1'),
        stage('s2', { entryMode: 'agent', agentId: 'ag1' }),
      ],
    }

    const { task: next, effects } = moveTask(
      task('s0'),
      { type: 'RUN_SUCCEEDED', runId: 'r1' },
      flow,
    )

    expect(next.currentStageId).toBe('s2')
    expect(effects).toEqual([{ type: 'createRun', stageId: 's2', agentId: 'ag1' }])
  })

  it('RUN_FAILED 按 onRejectStageId 打回非原地并重触发进入效果', () => {
    const flow: WorkflowWithStages = {
      ...workflow(),
      stages: [
        stage('s0', { entryMode: 'agent', agentId: 'ag0' }),
        stage('s1'),
        stage('s2', { exits: { errored: { do: 'goto', stageId: 's0' } } }),
      ],
    }

    const { task: next, effects } = moveTask(task('s2'), { type: 'RUN_FAILED', runId: 'r1' }, flow)

    expect(next.currentStageId).toBe('s0')
    expect(effects).toEqual([{ type: 'createRun', stageId: 's0', agentId: 'ag0' }])
  })
})

function sStage(partial: Partial<WorkflowStage> & { id: string; position: number }): WorkflowStage {
  return {
    workflowId: 'w1',
    name: partial.id,
    entryMode: 'none',
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
    ...partial,
  }
}

function sWf(stages: WorkflowStage[]): WorkflowWithStages {
  return { id: 'w1', name: 'wf', description: '', createdAt: 't', stages }
}

function sTask(currentStageId: string | null, archivedAt: string | null = null): Task {
  return {
    id: 't1',
    title: '任务',
    description: '',
    workflowId: 'w1',
    projectId: null,
    currentStageId,
    archivedAt,
    origin: 'manual',
    ruleId: null,
    externalRef: null,
    labels: [],
    threadId: null,
    parentTaskId: null,
    handoffFromTaskId: null,
    handoffFromStageId: null,
    handoffFromRunId: null,
    createdAt: 't',
    updatedAt: 't',
  }
}

const s0 = sStage({ id: 's0', position: 0 })
const s1 = sStage({ id: 's1', position: 1 })
const s2 = sStage({ id: 's2', position: 2 })

describe('stage-machine（shared 用例并入）entryEffects', () => {
  it('none → [{none}]', () => {
    expect(entryEffects(s0)).toEqual([{ type: 'none' }])
  })
  it('user → [{waitUser}]', () => {
    expect(entryEffects(sStage({ id: 'u', position: 0, entryMode: 'user' }))).toEqual([
      { type: 'waitUser' },
    ])
  })
  it('agent 且配置了 agentId → createRun', () => {
    expect(
      entryEffects(sStage({ id: 'a', position: 0, entryMode: 'agent', agentId: 'ag1' })),
    ).toEqual([{ type: 'createRun', stageId: 'a', agentId: 'ag1' }])
  })
  it('agent 但缺 agentId（异常兜底）→ []', () => {
    expect(
      entryEffects(sStage({ id: 'a', position: 0, entryMode: 'agent', agentId: null })),
    ).toEqual([])
  })
})

describe('stage-machine（shared 用例并入）resolveNextStage', () => {
  it('显式配置且存在 → 该阶段', () => {
    const a = sStage({ id: 'a', position: 0, exits: { done: { do: 'goto', stageId: 's2' } } })
    expect(resolveNextStage(a, sWf([a, s1, s2]))?.id).toBe('s2')
  })
  it('显式配置但目标不存在 → null', () => {
    const a = sStage({ id: 'a', position: 0, exits: { done: { do: 'goto', stageId: 'ghost' } } })
    expect(resolveNextStage(a, sWf([a, s1]))).toBeNull()
  })
  it('未配置 → 下一顺序阶段', () => {
    expect(resolveNextStage(s1, sWf([s0, s1, s2]))?.id).toBe('s2')
  })
  it('未配置且已是最后 → null（终端）', () => {
    expect(resolveNextStage(s2, sWf([s0, s1, s2]))).toBeNull()
  })
  it('阶段不在工作流中 → null', () => {
    expect(resolveNextStage(sStage({ id: 'zz', position: 9 }), sWf([s0, s1]))).toBeNull()
  })
})

describe('stage-machine applyExit（M32：主去向 / M56：预算按闸门 map）', () => {
  const flow = (): WorkflowWithStages => sWf([s0, s1, s2])

  it('goto：换阶段，预算 map 原样带着（不清其它闸门）', () => {
    const r = applyExit(
      { ...sTask('s0'), gateFailsByStage: { s0: 2, s1: 1 } },
      { do: 'goto', stageId: 's1' },
      flow(),
    )

    expect(r.task.currentStageId).toBe('s1')
    expect(r.task.gateFailsByStage).toEqual({ s0: 2, s1: 1 })
  })

  it('goto 目标不存在（脏投影）→ 原样不动、零效果', () => {
    const task = sTask('s0')
    const r = applyExit(task, { do: 'goto', stageId: 'ghost' }, flow())

    expect(r.task).toBe(task)
    expect(r.effects).toEqual([])
  })

  it('await：不流转，预算原样留在任务上', () => {
    const r = applyExit({ ...sTask('s1'), gateFailsByStage: { s1: 2 } }, { do: 'await' }, flow())

    expect(r.task.currentStageId).toBe('s1')
    expect(r.task.gateFailsByStage).toEqual({ s1: 2 })
  })

  it('close：本单结束并标记归档，全部预算清空（M53：归档不再是「完成」的同义词）', () => {
    const r = applyExit({ ...sTask('s1'), gateFailsByStage: { s1: 2 } }, { do: 'close' }, flow())

    expect(r.archive).toBe(true)
    expect(r.task.archivedAt).toBeNull()
    expect(r.task.gateFailsByStage).toEqual({})
  })
})

describe('stage-machine（shared 用例并入）enterStage', () => {
  it('进入阶段：更新 currentStageId、返回效果；归档标记不被静默改写', () => {
    const userStage = sStage({ id: 'u', position: 0, entryMode: 'user' })
    const r = enterStage(sTask(null, 'archived-at'), userStage, sWf([userStage]))
    expect(r.task.currentStageId).toBe('u')
    expect(r.task.archivedAt).toBe('archived-at')
    expect(r.effects).toEqual([{ type: 'waitUser' }])
  })
})

describe('stage-machine（shared 用例并入）moveTask（自动流转）', () => {
  const flow = sWf([s0, s1, s2])

  it('当前阶段不在工作流 → 原样返回', () => {
    const t = sTask('ghost')
    const e: StageEvent = { type: 'RUN_SUCCEEDED', runId: 'r' }
    expect(moveTask(t, e, flow)).toEqual({ task: t, effects: [] })
  })

  it('归档过的任务照常流转（M53：归档不拦业务）', () => {
    const t = sTask('s1', 'archived-at')
    const r = moveTask(t, { type: 'RUN_SUCCEEDED', runId: 'r' }, flow)
    expect(r.task.currentStageId).toBe('s2')
    expect(r.task.archivedAt).toBe('archived-at')
  })

  it('RUN_SUCCEEDED 推进到下一阶段', () => {
    const r = moveTask(sTask('s1'), { type: 'RUN_SUCCEEDED', runId: 'r' }, flow)
    expect(r.task.currentStageId).toBe('s2')
    expect(r.task.archivedAt).toBeNull()
    expect(r.effects).toEqual([{ type: 'none' }])
  })

  it('RUN_SUCCEEDED 在最后阶段 → 本单结束（close 出口，命令层据此产完成 + 归档事实）', () => {
    const r = moveTask(sTask('s2'), { type: 'RUN_SUCCEEDED', runId: 'r' }, flow)
    expect(r.archive).toBe(true)
    expect(r.effects).toEqual([])
  })

  it('RUN_FAILED 未配 errored 出口：自建阶段进入内置「已阻塞」，不重触发原阶段进入效果', () => {
    const full = sWf([
      sStage({ id: 's0', position: 0, entryMode: 'agent', agentId: 'ag0' }),
      s1,
      sStage({ id: 'blocked', name: '已阻塞', position: 2, builtin: 'blocked' }),
      sStage({ id: 'done', name: '已完成', position: 3, builtin: 'done' }),
    ])
    const r = moveTask(sTask('s0'), { type: 'RUN_FAILED', runId: 'r' }, full)
    expect(r.task.currentStageId).toBe('blocked')
    expect(r.task.archivedAt).toBeNull()
    expect(r.failureDefault).toBe('errored')
    expect(r.effects).toEqual([{ type: 'none' }])
  })

  it('缺内置「已阻塞」的老数据：出错保持原地等待，不猜去向', () => {
    const r = moveTask(sTask('s2'), { type: 'RUN_FAILED', runId: 'r' }, flow)
    expect(r.task.currentStageId).toBe('s2')
    expect(r.effects).toEqual([])
    expect(r.failureDefault).toBeUndefined()
  })

  it('内置阶段保持旧缺省：出错原地等待，不因本条获得「出错进已阻塞」', () => {
    const full = sWf([
      s0,
      sStage({
        id: 'todo',
        name: '待办',
        position: 1,
        builtin: 'todo',
        entryMode: 'agent',
        agentId: 'ag0',
      }),
      sStage({ id: 'blocked', name: '已阻塞', position: 2, builtin: 'blocked' }),
    ])
    const r = moveTask(sTask('todo'), { type: 'RUN_FAILED', runId: 'r' }, full)
    expect(r.task.currentStageId).toBe('todo')
    expect(r.effects).toEqual([])
    expect(r.failureDefault).toBeUndefined()
  })

  it('进入下一阶段时若是 user 阶段 → 产生 waitUser 效果', () => {
    const userS = sStage({ id: 'u', position: 1, entryMode: 'user' })
    const f = sWf([s0, userS])
    const r = moveTask(sTask('s0'), { type: 'RUN_SUCCEEDED', runId: 'r' }, f)
    expect(r.effects).toEqual([{ type: 'waitUser' }])
  })
})

describe('stage-machine（shared 用例并入）moveTaskToStage（手动拖拽）', () => {
  const flow = sWf([s0, s1, s2])

  it('直接落到任意阶段，不套用完成后/打回目标', () => {
    // s0 配了「完成后进入 s2」，拖拽仍以落点为准
    const from = sStage({ id: 's0', position: 0, exits: { done: { do: 'goto', stageId: 's2' } } })
    const f = sWf([from, s1, s2])
    const r = moveTaskToStage(sTask('s0'), 's1', f)
    expect(r.task.currentStageId).toBe('s1')
    expect(r.task.archivedAt).toBeNull()
    expect(r.effects).toEqual([{ type: 'none' }])
  })

  it('可以往回拖', () => {
    const r = moveTaskToStage(sTask('s2'), 's0', flow)
    expect(r.task.currentStageId).toBe('s0')
  })

  it('拖到 user / agent 阶段 → 产生对应进入效果', () => {
    const userS = sStage({ id: 'u', position: 1, entryMode: 'user' })
    const agentS = sStage({ id: 'a', position: 2, entryMode: 'agent', agentId: 'ag1' })
    expect(moveTaskToStage(sTask('s0'), 'u', sWf([s0, userS])).effects).toEqual([
      { type: 'waitUser' },
    ])
    expect(moveTaskToStage(sTask('s0'), 'a', sWf([s0, agentS])).effects).toEqual([
      { type: 'createRun', stageId: 'a', agentId: 'ag1' },
    ])
  })

  it('目标阶段不存在 → 原样返回', () => {
    const t = sTask('s0')
    expect(moveTaskToStage(t, 'ghost', flow)).toEqual({ task: t, effects: [] })
  })

  it('落在当前阶段 → 原样返回', () => {
    const t = sTask('s1')
    expect(moveTaskToStage(t, 's1', flow)).toEqual({ task: t, effects: [] })
  })

  it('归档过的任务照常拖拽（M53：归档不拦业务，完成与否只看阶段）', () => {
    const t = sTask('s1', 'archived-at')
    const r = moveTaskToStage(t, 's2', flow)
    expect(r.task.currentStageId).toBe('s2')
    expect(r.task.archivedAt).toBe('archived-at')
    expect(r.effects).toEqual([{ type: 'none' }])
  })
})

describe('stage-machine（shared 用例并入）archiveTask', () => {
  it('只打归档时刻，其余字段不变（完成由阶段语义表达，M53）', () => {
    const t = sTask('s1')
    expect(archiveTask(t, 'archived-at')).toEqual({ ...t, archivedAt: 'archived-at' })
  })
})

describe('stage-machine 闸门（M11 / M56 预算按闸门）', () => {
  /** 执行 → 自测（闸门，失败退回执行）→ 结束 */
  const gateFlow = (over: Partial<WorkflowStage> = {}): WorkflowWithStages =>
    sWf([
      sStage({ id: 'exec', position: 0 }),
      sStage({
        id: 'test',
        position: 1,
        entryMode: 'agent',
        agentId: 'ag1',
        judge: { maxFails: 3 },
        exits: { passed: { do: 'goto', stageId: 'done' }, failed: { do: 'goto', stageId: 'exec' } },
        ...over,
      }),
      sStage({ id: 'done', position: 2 }),
    ])

  it('通过 → 走 onPassStageId，清掉本闸门的计数', () => {
    const r = moveTask(
      { ...sTask('test'), gateFailsByStage: { test: 2, other: 1 } },
      { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'pass' },
      gateFlow(),
    )
    expect(r.task.currentStageId).toBe('done')
    // 只清「test」这一项，别的闸门的计数不受影响
    expect(r.task.gateFailsByStage).toEqual({ other: 1 })
    expect(r.gateExhausted).toBeUndefined()
  })

  it('通过且未配 onPass → 按默认下一阶段', () => {
    const f = sWf([
      sStage({ id: 'exec', position: 0 }),
      sStage({
        id: 'test',
        position: 1,
        entryMode: 'agent',
        agentId: 'ag1',
        judge: { maxFails: 2 },
        exits: { failed: { do: 'goto', stageId: 'exec' } },
      }),
      sStage({ id: 'done', position: 2 }),
    ])
    const r = moveTask(sTask('test'), { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'pass' }, f)
    expect(r.task.currentStageId).toBe('done')
  })

  it('未通过且未达上限 → 走 onFailStageId 并累计本闸门次数', () => {
    const r = moveTask(
      sTask('test'),
      { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'fail' },
      gateFlow(),
    )
    expect(r.task.currentStageId).toBe('exec')
    expect(r.task.gateFailsByStage).toEqual({ test: 1 })
    expect(r.gateExhausted).toBeUndefined()
  })

  it('第 maxFails 次未通过 → 放行走通过分支，清掉本闸门计数并标记 gateExhausted', () => {
    const r = moveTask(
      { ...sTask('test'), gateFailsByStage: { test: 2 } },
      { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'fail' },
      gateFlow(),
    )
    expect(r.task.currentStageId).toBe('done')
    expect(r.task.gateFailsByStage).toEqual({})
    expect(r.gateExhausted).toBe(true)
  })

  it('未通过且未配失败去向：自建闸门默认进「已阻塞」，不消耗判定预算', () => {
    const f = sWf([
      sStage({ id: 'exec', position: 0 }),
      sStage({
        id: 'test',
        position: 1,
        entryMode: 'agent',
        agentId: 'ag1',
        judge: { maxFails: 3 },
        exits: { passed: { do: 'goto', stageId: 'done' } },
      }),
      sStage({ id: 'blocked', name: '已阻塞', position: 2, builtin: 'blocked' }),
      sStage({ id: 'done', position: 3 }),
    ])
    const r = moveTask(
      { ...sTask('test'), gateFailsByStage: { test: 1, other: 2 } },
      { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'fail' },
      f,
    )
    expect(r.task.currentStageId).toBe('blocked')
    expect(r.task.gateFailsByStage).toEqual({})
    expect(r.failureDefault).toBe('failed')
    expect(r.gateExhausted).toBeUndefined()
    expect(r.effects).toEqual([{ type: 'none' }])
  })

  it('未通过且显式失败出口为原地等待：原地累计次数、不重建 run', () => {
    const f = sWf([
      sStage({ id: 'exec', position: 0 }),
      sStage({
        id: 'test',
        position: 1,
        entryMode: 'agent',
        agentId: 'ag1',
        judge: { maxFails: 3 },
        exits: { passed: { do: 'goto', stageId: 'done' }, failed: { do: 'await' } },
      }),
      sStage({ id: 'blocked', name: '已阻塞', position: 2, builtin: 'blocked' }),
      sStage({ id: 'done', position: 3 }),
    ])
    const r = moveTask(sTask('test'), { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'fail' }, f)
    expect(r.task.currentStageId).toBe('test')
    expect(r.task.gateFailsByStage).toEqual({ test: 1 })
    expect(r.failureDefault).toBeUndefined()
    expect(r.effects).toEqual([])
  })

  it('第 maxFails 次未通过仍按护栏放行：不落入「已阻塞」，清空预算并标记 gateExhausted', () => {
    const f = sWf([
      sStage({
        id: 'test',
        position: 0,
        entryMode: 'agent',
        agentId: 'ag1',
        judge: { maxFails: 1 },
      }),
      sStage({ id: 'blocked', name: '已阻塞', position: 1, builtin: 'blocked' }),
      sStage({ id: 'done', name: '已完成', position: 2, builtin: 'done' }),
    ])
    const r = moveTask(
      { ...sTask('test'), gateFailsByStage: { other: 2 } },
      { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'fail' },
      f,
    )
    expect(r.task.currentStageId).toBe('done')
    expect(r.gateExhausted).toBe(true)
    expect(r.failureDefault).toBeUndefined()
    expect(r.task.gateFailsByStage).toEqual({})
  })

  it('没给 verdict → 原地停住，不消耗预算也不放行', () => {
    const before = { ...sTask('test'), gateFailsByStage: { test: 1 } }
    const r = moveTask(before, { type: 'RUN_SUCCEEDED', runId: 'r' }, gateFlow())
    expect(r.task).toEqual(before)
    expect(r.effects).toEqual([])
    expect(r.gateExhausted).toBeUndefined()
  })

  it('执行出错（RUN_FAILED）不消耗闸门预算，仍按 onReject 走', () => {
    const f = sWf([
      sStage({ id: 'exec', position: 0 }),
      sStage({
        id: 'test',
        position: 1,
        entryMode: 'agent',
        agentId: 'ag1',
        judge: { maxFails: 3 },
        exits: {
          errored: { do: 'goto', stageId: 'exec' },
          passed: { do: 'goto', stageId: 'done' },
          failed: { do: 'goto', stageId: 'exec' },
        },
      }),
      sStage({ id: 'done', position: 2 }),
    ])
    const r = moveTask(
      { ...sTask('test'), gateFailsByStage: { test: 2 } },
      { type: 'RUN_FAILED', runId: 'r' },
      f,
    )
    expect(r.task.currentStageId).toBe('exec')
    expect(r.task.gateFailsByStage).toEqual({ test: 2 })
  })

  it('非闸门阶段带 verdict 也按普通成功流转', () => {
    const r = moveTask(
      sTask('exec'),
      { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'fail' },
      gateFlow(),
    )
    expect(r.task.currentStageId).toBe('test')
    expect(r.task.gateFailsByStage ?? {}).toEqual({})
  })

  it('闸门阶段到达终点：放行后任务完成，预算清零', () => {
    const f = sWf([
      sStage({
        id: 'test',
        position: 0,
        entryMode: 'agent',
        agentId: 'ag1',
        judge: { maxFails: 1 },
        exits: {},
      }),
    ])
    const r = moveTask(sTask('test'), { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'fail' }, f)
    expect(r.archive).toBe(true)
    expect(r.task.gateFailsByStage).toEqual({})
    expect(r.gateExhausted).toBe(true)
  })

  it('人工拖拽落位视为重新开始：预算清零', () => {
    const r = moveTaskToStage(
      { ...sTask('exec'), gateFailsByStage: { test: 3, other: 1 } },
      'test',
      gateFlow(),
    )
    expect(r.task.gateFailsByStage).toEqual({})
  })
})

describe('kernel 闸门目标缺失（脏投影）', () => {
  it('闸门「通过时进入」指向已不存在的阶段：原地停住，不猜去向', () => {
    const flow: WorkflowWithStages = {
      ...workflow(),
      stages: [
        stage('s0', {
          judge: { maxFails: 2 },
          exits: { passed: { do: 'goto', stageId: 'ghost' } },
        }),
        stage('s1'),
      ],
    }

    const { task: next } = moveTask(
      task('s0'),
      { type: 'RUN_SUCCEEDED', runId: 'r1', verdict: 'pass' },
      flow,
    )
    expect(next.currentStageId).toBe('s0')
  })

  it('闸门「未通过时进入」指向已不存在的阶段：原地累计次数，不重建 run', () => {
    const flow: WorkflowWithStages = {
      ...workflow(),
      stages: [
        stage('s0', {
          judge: { maxFails: 3 },
          exits: { failed: { do: 'goto', stageId: 'ghost' } },
        }),
        stage('s1'),
      ],
    }

    const { task: next, effects } = moveTask(
      task('s0'),
      { type: 'RUN_SUCCEEDED', runId: 'r1', verdict: 'fail' },
      flow,
    )
    expect(next.currentStageId).toBe('s0')
    expect(next.gateFailsByStage).toEqual({ s0: 1 })
    expect(effects).toEqual([])
  })
})

describe('stage-machine 内置阶段（M18）', () => {
  const builtin = (
    key: 'todo' | 'blocked' | 'done' | 'cancelled',
    position: number,
  ): WorkflowStage =>
    stage(`bs-${key}`, {
      name: {
        todo: '待办',
        blocked: '已阻塞',
        done: '已完成',
        cancelled: '已取消',
      }[key],
      builtin: key,
      position,
    })

  const flow = (): WorkflowWithStages => ({
    id: 'wf',
    name: 'wf',
    description: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    stages: [
      builtin('todo', 0),
      stage('u1', { position: 1 }),
      stage('u2', { position: 2 }),
      builtin('blocked', 3),
      builtin('done', 4),
      builtin('cancelled', 5),
    ],
  })

  it('默认流转跳过「已阻塞」，用户阶段之间照常前进', () => {
    expect(resolveNextStage(stage('u1', { position: 1 }), flow())?.id).toBe('u2')
  })

  it('最后一个用户阶段成功后落入「已完成」', () => {
    expect(resolveNextStage(stage('u2', { position: 2 }), flow())?.id).toBe('bs-done')
  })

  it('「已完成」再成功 → 无下一阶段（任务走完）', () => {
    expect(resolveNextStage(builtin('done', 4), flow())).toBeNull()
  })

  it('显式配到「已阻塞」时按显式目标走（跳过规则只作用于缺省）', () => {
    const explicit = stage('u1', {
      position: 1,
      exits: { done: { do: 'goto', stageId: 'bs-blocked' } },
    })
    expect(resolveNextStage(explicit, flow())?.id).toBe('bs-blocked')
  })

  it('进入「已完成」＝完成但仍留在看板（M53：归档是另一件事），离开「已阻塞」成功后也回「已完成」', () => {
    const { task: next } = moveTask(task('u2'), { type: 'RUN_SUCCEEDED', runId: 'run-1' }, flow())
    expect(next.currentStageId).toBe('bs-done')
    expect(next.archivedAt).toBeNull()
    const fromBlocked = moveTask(
      task('bs-blocked'),
      { type: 'RUN_SUCCEEDED', runId: 'run-1' },
      flow(),
    )
    expect(fromBlocked.task.currentStageId).toBe('bs-done')
  })
})

describe('stage-machine 去向与位置无关（M29 删掉 exitsForward）', () => {
  /** s2 显式把「完成后进入」指回 s0：回路是合法边，不再被判成「不向前」 */
  const backFlow = (): WorkflowWithStages => ({
    ...workflow(),
    stages: [
      stage('s0'),
      stage('s1'),
      stage('s2', { entryMode: 'user', exits: { done: { do: 'goto', stageId: 's0' } } }),
    ],
  })

  it('成功后显式去更前的阶段：照样落过去', () => {
    const moved = moveTask(task('s2'), { type: 'RUN_SUCCEEDED', runId: 'r1' }, backFlow())

    expect(moved.task.currentStageId).toBe('s0')
    expect(moved.effects).toEqual([{ type: 'none' }])
  })

  it('未配去向 → 仍是下一个阶段（默认值只看顺序，不看位置语义）', () => {
    const moved = moveTask(task('s0'), { type: 'RUN_SUCCEEDED', runId: 'r1' }, backFlow())

    expect(moved.task.currentStageId).toBe('s1')
  })

  it('打回显式配到更前的阶段：照样落过去', () => {
    const flow: WorkflowWithStages = {
      ...workflow(),
      stages: [
        stage('s0'),
        stage('s1', { exits: { errored: { do: 'goto', stageId: 's0' } } }),
        stage('s2'),
      ],
    }
    const moved = moveTask(task('s1'), { type: 'RUN_FAILED', runId: 'r1' }, flow)

    expect(moved.task.currentStageId).toBe('s0')
  })

  it('人工拖到更前 / 更后的阶段都以落点为准', () => {
    expect(moveTaskToStage(task('s2'), 's1', workflow()).task.currentStageId).toBe('s1')
    expect(moveTaskToStage(task('s1'), 's2', workflow()).effects).toEqual([{ type: 'waitUser' }])
  })

  it('归档只打时刻，不动阶段（M53：完成与否不由归档表达）', () => {
    const done = archiveTask(task('s1'), 'archived-at')

    expect(done.archivedAt).toBe('archived-at')
    expect(done.currentStageId).toBe('s1')
  })
})

// 原地再来一轮只能由人触发（拖回阶段 / 重新执行）。
describe('stage-machine applyExit 出口只有三种动作（M34 移除 retry）', () => {
  const flow = (): WorkflowWithStages =>
    sWf([s0, s1, sStage({ id: 'ag', position: 2, entryMode: 'agent', agentId: 'ag1' })])

  it('动作表就是 goto / await / close，没有 retry', () => {
    expect(STAGE_EXIT_ACTIONS).toEqual(['goto', 'await', 'close'])
  })

  it('goto：换阶段并重建入口 run', () => {
    const r = applyExit(sTask('s0'), { do: 'goto', stageId: 'ag' }, flow())

    expect(r.task.currentStageId).toBe('ag')
    expect(r.effects).toEqual([{ type: 'createRun', stageId: 'ag', agentId: 'ag1' }])
  })

  it('await：原地不动、零效果（不再有重跑计数与「预算用尽」收口）', () => {
    const r = applyExit(sTask('ag'), { do: 'await' }, flow())

    expect(r.task.currentStageId).toBe('ag')
    expect(r.task.archivedAt).toBeNull()
    expect(r.effects).toEqual([])
    expect(Object.hasOwn(r, 'retryExhausted')).toBe(false)
  })
})

describe('stage-machine legacyJudge（老 gate 列只搬护栏）', () => {
  it('judge 已给就原样用；只有老 gate 时只取 maxFails；都没有时 null', () => {
    expect(legacyJudge({ judge: { maxFails: 2 }, gate: { maxFails: 5 } })).toEqual({ maxFails: 2 })
    expect(legacyJudge({ judge: null, gate: { maxFails: 5 } })).toBeNull()
    expect(legacyJudge({ gate: { maxFails: 3 } })).toEqual({ maxFails: 3 })
    expect(legacyJudge({})).toBeNull()
    expect(legacyJudge({ judge: undefined, gate: null })).toBeNull()
  })
})

// （不替用户猜目标阶段），其余出口原样保留。
describe('stage-machine legacyExits（M34：老 retry 归一成 await）', () => {
  it('老 exits 里的 retry → await，goto / await / close 原样', () => {
    const legacy = {
      errored: { do: 'retry', max: 2 },
      done: { do: 'goto', stageId: 's2' },
      passed: { do: 'await' },
      failed: { do: 'close' },
    } as unknown as WorkflowStage['exits']

    expect(legacyExits({ exits: legacy })).toEqual({
      errored: { do: 'await' },
      done: { do: 'goto', stageId: 's2' },
      passed: { do: 'await' },
      failed: { do: 'close' },
    })
    expect(legacyExits({ exits: {} })).toEqual({})
    // null 项丢掉（老事实里可能是显式 null）
    expect(legacyExits({ exits: { done: null } as unknown as WorkflowStage['exits'] })).toEqual({})
  })

  it('没有 exits 时按老的 onComplete / onReject / 闸门两列还原', () => {
    expect(legacyExits({ onCompleteStageId: 's1', onRejectStageId: 's0' })).toEqual({
      done: { do: 'goto', stageId: 's1' },
      errored: { do: 'goto', stageId: 's0' },
    })
    expect(legacyExits({ gate: { onPassStageId: 's2', onFailStageId: null } })).toEqual({
      passed: { do: 'goto', stageId: 's2' },
    })
    expect(legacyExits({ gate: null, onCompleteStageId: null })).toEqual({})
  })
})

//
// 阶段图是随机的：阶段数、顺序、内置终态、缺省出口、判定护栏都随机生成，任务是「任意
// 阶段 + 任意归档时刻」。断言：
// ① `completeExits` 幂等且形状封闭（非终态必有 done/errored，判定阶段才有 passed/failed）；
// ② `applyExit` 只在目标真实存在且不是当前阶段时才动任务，预算按传入值落下；
// ④ 判定预算只在 `verdict='fail'` 时累计，达到 maxFails 才放行；`RUN_FAILED` 不消耗预算。
// 固定种子，反例可复现（`FC_SEED` 换一批）。

const PROPERTY_SEED = Number(process.env.FC_SEED ?? 20261113)
const PROPERTY_RUNS = 100
const AT = '2026-01-01T00:00:00.000Z'

const judgeArb: Arbitrary<JudgeConfig | null> = fc.oneof(
  fc.constant<JudgeConfig | null>(null),
  fc.record({
    maxFails: fc.oneof(fc.constant<number | null>(null), fc.integer({ min: 1, max: 3 })),
  }),
)

const actionArb: Arbitrary<StagePrimary> = fc.oneof(
  fc
    .constantFrom('s0', 's1', 's2', 's3', 'ghost')
    .map((stageId): StagePrimary => ({ do: 'goto', stageId })),
  fc.constant<StagePrimary>({ do: 'await' }),
  fc.constant<StagePrimary>({ do: 'close' }),
)

const exitsArb: Arbitrary<StageExits> = fc
  .array(
    fc.tuple(fc.constantFrom<StageExitGuard>('done', 'errored', 'passed', 'failed'), actionArb),
    { maxLength: 4 },
  )
  .map((rows) => Object.fromEntries(rows) as StageExits)

const stageArbFor = (id: string): Arbitrary<WorkflowStage> =>
  fc
    .tuple(
      fc.constantFrom<WorkflowStage['entryMode']>('none', 'agent', 'user'),
      fc.constantFrom('ag-1', null),
      judgeArb,
      exitsArb,
      fc.constantFrom<'done' | 'cancelled' | null>('done', 'cancelled', null),
    )
    .map(([entryMode, agentId, judge, exits, builtin]) =>
      stage(id, { entryMode, agentId, judge, exits, ...(builtin === null ? {} : { builtin }) }),
    )

const stagesArb: Arbitrary<WorkflowStage[]> = fc
  .tuple(stageArbFor('s0'), stageArbFor('s1'), stageArbFor('s2'), stageArbFor('s3'))
  .chain((list) =>
    fc.tuple(fc.integer({ min: 1, max: 4 }), fc.boolean()).map(([count, reversed]) => {
      const picked = list.slice(0, count)
      return reversed ? [...picked].reverse() : picked
    }),
  )

const flowArb: Arbitrary<WorkflowWithStages> = stagesArb.map((stages) => ({
  id: 'wf',
  name: 'wf',
  description: '',
  createdAt: AT,
  stages,
}))

const judgedFlow = (maxFails: number): WorkflowWithStages => ({
  id: 'wf',
  name: 'wf',
  description: '',
  createdAt: AT,
  stages: [
    stage('s0', {
      judge: { maxFails },
      exits: { errored: { do: 'await' }, failed: { do: 'await' } },
    }),
    stage('s1'),
  ],
})

describe('stage-machine 缺省失败去向（自建 → 已阻塞，内置保持旧缺省）', () => {
  const blockedB = sStage({ id: 'bs-blocked', name: '已阻塞', position: 3, builtin: 'blocked' })
  const doneB = sStage({ id: 'bs-done', name: '已完成', position: 4, builtin: 'done' })
  const cancelledB = sStage({
    id: 'bs-cancelled',
    name: '已取消',
    position: 5,
    builtin: 'cancelled',
  })

  it('completeExits：自建 errored / failed 缺省 goto 已阻塞；内置阶段保持 await；成功缺省不变', () => {
    const stages = [
      sStage({ id: 'todo', name: '待办', position: 0, builtin: 'todo' }),
      sStage({
        id: 'builtin-gate',
        name: '内置闸门',
        position: 1,
        builtin: 'todo',
        entryMode: 'agent',
        agentId: 'ag1',
        judge: { maxFails: 2 },
      }),
      sStage({ id: 'g1', position: 2, entryMode: 'agent', agentId: 'ag1', judge: { maxFails: 2 } }),
      sStage({ id: 'u1', position: 3 }),
      blockedB,
      doneB,
      cancelledB,
    ]
    const once = completeExits(stages)
    const todo = once.find((row) => row.id === 'todo')
    const builtinGate = once.find((row) => row.id === 'builtin-gate')
    const gate = once.find((row) => row.id === 'g1')
    const custom = once.find((row) => row.id === 'u1')
    expect(custom?.exits.errored).toEqual({ do: 'goto', stageId: 'bs-blocked' })
    expect(gate?.exits.failed).toEqual({ do: 'goto', stageId: 'bs-blocked' })
    expect(gate?.exits.errored).toEqual({ do: 'goto', stageId: 'bs-blocked' })
    expect(todo?.exits.errored).toEqual({ do: 'await' })
    expect(builtinGate?.exits.errored).toEqual({ do: 'await' })
    expect(builtinGate?.exits.failed).toEqual({ do: 'await' })
    expect(custom?.exits.done).toEqual({ do: 'goto', stageId: 'bs-done' })
    expect(gate?.exits.passed).toEqual({ do: 'goto', stageId: 'u1' })
    expect(blockedB.exits).toEqual({})
    expect(completeExits(once)).toEqual(once)
  })

  it('内置终态不产生出口：完成 / 取消阶段 completeExits 后仍为空出口表', () => {
    const once = completeExits([
      sStage({ id: 'todo', name: '待办', position: 0, builtin: 'todo' }),
      blockedB,
      doneB,
      cancelledB,
    ])
    expect(once.find((row) => row.id === 'bs-done')?.exits).toEqual({})
    expect(once.find((row) => row.id === 'bs-cancelled')?.exits).toEqual({})
  })

  it('内置闸门阶段未通过且未配出口：保持原地等待，不进入已阻塞', () => {
    const builtinGate = sStage({
      id: 'todo',
      name: '待办',
      position: 0,
      builtin: 'todo',
      entryMode: 'agent',
      agentId: 'ag1',
      judge: { maxFails: 3 },
    })
    const f = sWf([builtinGate, blockedB])
    const r = moveTask(sTask('todo'), { type: 'RUN_SUCCEEDED', runId: 'r', verdict: 'fail' }, f)
    expect(r.task.currentStageId).toBe('todo')
    expect(r.task.gateFailsByStage).toEqual({ todo: 1 })
    expect(r.failureDefault).toBeUndefined()
  })

  it('缺省失败算离开阶段：进入已阻塞后不派活、无进入 run 效果', () => {
    const f = sWf([
      sStage({ id: 'u1', position: 0, entryMode: 'agent', agentId: 'ag1' }),
      blockedB,
      doneB,
    ])
    const r = moveTask(sTask('u1'), { type: 'RUN_FAILED', runId: 'r' }, f)
    expect(r.task.currentStageId).toBe('bs-blocked')
    expect(r.effects).toEqual([{ type: 'none' }])
    expect(r.failureDefault).toBe('errored')
  })

  it('显式 close / goto 失败出口原样生效，不被缺省覆盖', () => {
    const f = sWf([
      sStage({
        id: 'a',
        position: 0,
        exits: { errored: { do: 'close' } },
      }),
      sStage({
        id: 'b',
        position: 1,
        exits: { errored: { do: 'goto', stageId: 'a' } },
      }),
      blockedB,
    ])
    const closed = moveTask(sTask('a'), { type: 'RUN_FAILED', runId: 'r' }, f)
    expect(closed.archive).toBe(true)
    expect(closed.failureDefault).toBeUndefined()
    const goto = moveTask(sTask('b'), { type: 'RUN_FAILED', runId: 'r' }, f)
    expect(goto.task.currentStageId).toBe('a')
    expect(goto.failureDefault).toBeUndefined()
  })
})

describe('kernel 阶段状态机的性质（fast-check 随机生成）', () => {
  it('completeExits 幂等且形状封闭：非终态必有 done/errored，判定阶段才有 passed/failed', () => {
    fc.assert(
      fc.property(flowArb, (flow) => {
        const once = completeExits(flow.stages)
        expect(completeExits(once)).toEqual(once)
        once.forEach((row) => {
          if (row.builtin === 'done' || row.builtin === 'cancelled') {
            expect(row.exits).toEqual({})
            return
          }
          expect(row.exits.done).toBeDefined()
          expect(row.exits.errored).toBeDefined()
          if (row.judge === null) {
            expect(row.exits.passed).toBeUndefined()
            expect(row.exits.failed).toBeUndefined()
          } else {
            expect(row.exits.passed).toBeDefined()
            expect(row.exits.failed).toBeDefined()
          }
        })
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    )
  })

  it('applyExit(goto)：目标存在且不是当前阶段才换阶段，悬空目标与自指原地不动；预算 map 原样带着', () => {
    fc.assert(
      fc.property(flowArb, fc.constantFrom('s0', 's1', 's2', 's3', 'ghost'), (flow, targetId) => {
        const before = { ...task('s2'), gateFailsByStage: { s2: 9 } }
        const target = flow.stages.find((row) => row.id === targetId)
        const result = applyExit(before, { do: 'goto', stageId: targetId }, flow)
        if (target === undefined || target.id === before.currentStageId) {
          expect(result.effects).toEqual([])
          expect(result.task.currentStageId).toBe('s2')
          expect(result.task.archivedAt).toBeNull()
        } else {
          expect(result.task.currentStageId).toBe(target.id)
          expect(result.task.archivedAt).toBeNull()
          expect(result.effects).toEqual(entryEffects(target))
        }
        expect(result.task.gateFailsByStage).toEqual({ s2: 9 })
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    )
  })

  it('applyExit(close) 归档并清空预算；(await) 原地保留预算 map', () => {
    const flow = judgedFlow(1)
    const before = { ...task('s0'), gateFailsByStage: { s0: 5, other: 2 } }
    const closed = applyExit(before, { do: 'close' }, flow)
    expect(closed.archive).toBe(true)
    expect(closed.task.gateFailsByStage).toEqual({})
    expect(closed.effects).toEqual([])
    const awaited = applyExit(before, { do: 'await' }, flow)
    expect(awaited.task.archivedAt).toBeNull()
    expect(awaited.task.currentStageId).toBe('s0')
    expect(awaited.task.gateFailsByStage).toEqual({ s0: 5, other: 2 })
    expect(awaited.effects).toEqual([])
  })

  it('脏投影：当前阶段不在工作流里时 moveTask 零流转并返回同一对象（与归档无关）', () => {
    fc.assert(
      fc.property(
        flowArb,
        fc.constantFrom<string | null>(null, 'archived-at'),
        (flow, archivedAt) => {
          const row: Task = { ...task('ghost'), archivedAt, gateFailsByStage: { s2: 2 } }
          const result = moveTask(row, { type: 'RUN_SUCCEEDED', runId: 'r1' }, flow)
          expect(result.task).toBe(row)
          expect(result.effects).toEqual([])
        },
      ),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    )
  })

  it('moveTaskToStage：目标缺失 / 已在目标时原样返回，否则落位并清空预算', () => {
    fc.assert(
      fc.property(flowArb, fc.constantFrom('s0', 's1', 's2', 's3', 'ghost'), (flow, targetId) => {
        const before = { ...task('s0'), gateFailsByStage: { s0: 3 } }
        const target = flow.stages.find((row) => row.id === targetId)
        const result = moveTaskToStage(before, targetId, flow)
        if (target === undefined || target.id === before.currentStageId) {
          expect(result).toEqual({ task: before, effects: [] })
          return
        }
        expect(result.task.currentStageId).toBe(target.id)
        expect(result.task.gateFailsByStage).toEqual({})
        expect(result.effects).toEqual(entryEffects(target))
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    )
  })

  it('判定失败且显式原地等待：累计到 maxFails 才放行，放行时清空并标 gateExhausted', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 3 }), (maxFails) => {
        const flow = judgedFlow(maxFails)
        let current: Task = task('s0')
        for (let round = 1; round <= maxFails; round += 1) {
          const result = moveTask(
            current,
            { type: 'RUN_SUCCEEDED', runId: 'r1', verdict: 'fail' },
            flow,
          )
          current = result.task
          const exhausted = round === maxFails
          expect(result.gateExhausted).toBe(exhausted ? true : undefined)
          expect(current.gateFailsByStage).toEqual(exhausted ? {} : { s0: round })
          expect(current.currentStageId).toBe(exhausted ? 's1' : 's0')
        }
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    )
  })

  it('执行出错且显式原地等待不消耗判定预算：RUN_FAILED 保预算并停在原阶段', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3 }), (fails) => {
        const flow = judgedFlow(3)
        const result = moveTask(
          { ...task('s0'), gateFailsByStage: fails > 0 ? { s0: fails } : {} },
          { type: 'RUN_FAILED', runId: 'r1' },
          flow,
        )
        expect(result.task.currentStageId).toBe('s0')
        expect(result.task.gateFailsByStage).toEqual(fails > 0 ? { s0: fails } : {})
        expect(result.gateExhausted).toBeUndefined()
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS },
    )
  })
})

describe('闸门→修复阶段→闸门 / 整链重跑 的预算（M56：按闸门记，别的闸门通过不清它）', () => {
  const repairFlow = (maxFails: number): WorkflowWithStages => ({
    id: 'wf',
    name: 'wf',
    description: '',
    createdAt: AT,
    stages: [
      stage('g', {
        position: 0,
        entryMode: 'agent',
        judge: { maxFails },
        exits: {
          failed: { do: 'goto', stageId: 'fix' },
          passed: { do: 'goto', stageId: 'tail' },
        },
      }),
      stage('fix', {
        position: 1,
        entryMode: 'agent',
        exits: { done: { do: 'goto', stageId: 'g' } },
      }),
      stage('tail', { position: 2 }),
    ],
  })

  it('连续两次 fail 跨修复阶段仍能累计到 maxFails 并放行', () => {
    const flow = repairFlow(2)
    const first = moveTask(task('g'), { type: 'RUN_SUCCEEDED', runId: 'r1', verdict: 'fail' }, flow)
    expect(first.task.currentStageId).toBe('fix')
    expect(first.task.gateFailsByStage).toEqual({ g: 1 })
    expect(first.gateExhausted).toBeUndefined()

    const repairDone = moveTask(first.task, { type: 'RUN_SUCCEEDED', runId: 'r2' }, flow)
    expect(repairDone.task.currentStageId).toBe('g')
    expect(repairDone.task.gateFailsByStage).toEqual({ g: 1 })

    const second = moveTask(
      repairDone.task,
      { type: 'RUN_SUCCEEDED', runId: 'r3', verdict: 'fail' },
      flow,
    )
    expect(second.gateExhausted).toBe(true)
    expect(second.task.currentStageId).toBe('tail')
    expect(second.task.gateFailsByStage).toEqual({})
  })

  it('闸门通过只清自己那一项，别的闸门的计数保留', () => {
    const flow = repairFlow(3)
    const start: Task = { ...task('g'), gateFailsByStage: { g: 2, other: 1 } }
    const passed = moveTask(start, { type: 'RUN_SUCCEEDED', runId: 'r1', verdict: 'pass' }, flow)
    expect(passed.task.currentStageId).toBe('tail')
    expect(passed.task.gateFailsByStage).toEqual({ other: 1 })
  })

  it('整链重跑：后一道闸门 fail 的计数，在前一道闸门 pass 时不被清零', () => {
    const flow: WorkflowWithStages = {
      id: 'wf',
      name: 'wf',
      description: '',
      createdAt: AT,
      stages: [
        stage('g1', {
          position: 0,
          entryMode: 'agent',
          judge: { maxFails: 3 },
          exits: { passed: { do: 'goto', stageId: 'g2' }, failed: { do: 'goto', stageId: 'fix1' } },
        }),
        stage('g2', {
          position: 1,
          entryMode: 'agent',
          judge: { maxFails: 3 },
          exits: {
            passed: { do: 'goto', stageId: 'tail' },
            failed: { do: 'goto', stageId: 'fix2' },
          },
        }),
        stage('fix1', {
          position: 2,
          entryMode: 'agent',
          exits: { done: { do: 'goto', stageId: 'g1' } },
        }),
        stage('fix2', {
          position: 3,
          entryMode: 'agent',
          exits: { done: { do: 'goto', stageId: 'g1' } },
        }),
        stage('tail', { position: 4 }),
      ],
    }
    // g2 第一次 fail：{ g2: 1 } → fix2 → 回到 g1
    let t = moveTask(task('g2'), { type: 'RUN_SUCCEEDED', runId: 'r1', verdict: 'fail' }, flow).task
    expect(t.currentStageId).toBe('fix2')
    expect(t.gateFailsByStage).toEqual({ g2: 1 })
    t = moveTask(t, { type: 'RUN_SUCCEEDED', runId: 'r2' }, flow).task
    expect(t.currentStageId).toBe('g1')
    // g1 通过（整链重跑的起点）——不能清掉 g2 的计数
    t = moveTask(t, { type: 'RUN_SUCCEEDED', runId: 'r3', verdict: 'pass' }, flow).task
    expect(t.currentStageId).toBe('g2')
    expect(t.gateFailsByStage).toEqual({ g2: 1 })
    // g2 再次 fail → 累计到 2
    t = moveTask(t, { type: 'RUN_SUCCEEDED', runId: 'r4', verdict: 'fail' }, flow).task
    expect(t.gateFailsByStage).toEqual({ g2: 2 })
  })
})
