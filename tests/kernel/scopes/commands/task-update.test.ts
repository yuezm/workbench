// @vitest-environment node
/**
 * `task.update`（M56）：任务建好之后只允许改描述，而且只在「待办」阶段。
 *
 * 三条口径各有一个用例：改成功（整行事实、标题不动、时间去空白）、重复保存不产事实、
 * 离开待办一律拒（自己添加的阶段 / 内置「已阻塞」各一，文案点名当前阶段）。
 */
import { describe, expect, it } from 'vitest'
import type { Task, WorkflowStage } from '@workbench/protocol/entities'
import type { Input } from '@workbench/protocol/inputs'
import { updateTask } from '@workbench/kernel/scopes/commands/task'
import { TEST_AT, emptyView } from '../../../support/kernel-view'

const CREATED = '2026-11-20T09:00:00.000Z'

const stage = (over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id: 'st-todo',
  workflowId: 'wf-1',
  name: '待办',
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
  builtin: 'todo',
  ...over,
})

const task = (over: Partial<Task> = {}): Task => ({
  id: 't-1',
  title: '把按钮改成绿色',
  description: '原来的描述',
  workflowId: 'wf-1',
  projectId: null,
  currentStageId: 'st-todo',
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
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})

const view = (over: Parameters<typeof emptyView>[0] = {}) =>
  emptyView({
    stages: new Map([
      ['st-todo', stage()],
      ['st-work', stage({ id: 'st-work', name: '实现', position: 1, builtin: null })],
      ['st-blocked', stage({ id: 'st-blocked', name: '已阻塞', position: 2, builtin: 'blocked' })],
    ]),
    tasks: new Map([['t-1', task()]]),
    ...over,
  })

const update = (over: Parameters<typeof emptyView>[0] = {}, description = '新的描述') =>
  updateTask(
    view(over),
    {
      type: 'task.update',
      commandId: 'c-1',
      id: 't-1',
      patch: { description },
    } as Extract<Input, { type: 'task.update' }>,
    TEST_AT,
  )

describe('kernel/decide task.update', () => {
  it('待办阶段：产一条 task.updated，描述去首尾空白、标题不动、updatedAt 刷新', () => {
    const decision = update({}, '  改成蓝色，并补一条用例  ')
    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual(['task.updated'])
    const fact = decision.facts[0]!
    expect(fact.at).toBe(TEST_AT)
    expect(fact.actor).toEqual({ kind: 'owner', via: 'ui' })
    expect((fact.payload as { task: Task }).task).toEqual({
      ...task(),
      description: '改成蓝色，并补一条用例',
      updatedAt: TEST_AT,
    })
  })

  it('去空白后与原描述相同：零事实（重复保存不刷 updatedAt）', () => {
    expect(update({}, ' 原来的描述 ').facts).toEqual([])
  })

  it('清空描述也认（空串是合法正文，详情页写「没有描述」）', () => {
    const decision = update({}, '')
    expect((decision.facts[0]?.payload as { task: Task }).task.description).toBe('')
  })

  it('当前阶段缺失（脏投影）：按「未开始」处理，仍能改', () => {
    const decision = update({ tasks: new Map([['t-1', task({ currentStageId: null })]]) })
    expect(decision.facts.map((fact) => fact.type)).toEqual(['task.updated'])
  })

  it('自己添加的阶段：拒绝，文案点名当前阶段（描述已经进过提示词）', () => {
    const decision = update({
      tasks: new Map([['t-1', task({ currentStageId: 'st-work' })]]),
    })
    expect(decision.reject).toEqual({
      code: 'conflict',
      message: '只有停在「待办」的任务可以修改描述（当前：实现）',
    })
    expect(decision.facts).toEqual([])
  })

  it('内置「已阻塞」同样拒（阶段语义是进行中，不是待办）', () => {
    const decision = update({
      tasks: new Map([['t-1', task({ currentStageId: 'st-blocked' })]]),
    })
    expect(decision.reject?.message).toBe('只有停在「待办」的任务可以修改描述（当前：已阻塞）')
  })

  it('阶段 id 指向不存在的行：脏投影退「未知阶段」，不猜', () => {
    const decision = update({ tasks: new Map([['t-1', task({ currentStageId: 'st-ghost' })]]) })
    // 缺失的阶段按「未开始」（`taskPhaseOf(undefined)`）→ 允许改
    expect(decision.facts.map((fact) => fact.type)).toEqual(['task.updated'])
  })

  it('任务不存在：not_found', () => {
    const decision = updateTask(
      view({ tasks: new Map() }),
      {
        type: 'task.update',
        commandId: 'c-1',
        id: 't-404',
        patch: { description: 'x' },
      } as Extract<Input, { type: 'task.update' }>,
      TEST_AT,
    )
    expect(decision.reject).toEqual({ code: 'not_found', message: '任务不存在: t-404' })
  })
})
