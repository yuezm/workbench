// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type {
  Runtime,
  StageExitInput,
  StageInput,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import {
  addUserStage,
  builtinKeyOfName,
  builtinStageDraft,
  draftToInput,
  dropStageIndexes,
  dropVanishedStages,
  emptyStage,
  firstUserStageIndex,
  insertStageIndex,
  insertUserStage,
  isTerminalStage,
  isUserStage,
  nextUserStageName,
  remapExits,
  removeStageAt,
  setExitTarget,
  setExitValue,
  stageIdAfterWorkflowChange,
  toDraft,
  userStageRange,
  validateDraft,
  withBuiltinStages,
  type NormalizedStage,
  type WorkflowDraft,
} from '@workbench/client-app-ai-workflow/model/stage-draft'

/** 插入或排序时须同步重映射出口表中的 goto 下标，否则流转指向错误阶段。 */

/** 一个自己添加的阶段（只是名字 + 进入方式，字段形状与草稿一致） */
const user = (name: string, extra: Partial<StageInput> = {}): NormalizedStage => ({
  ...emptyStage(name),
  ...extra,
})

/** 只取名字，断言顺序时最好读 */
const names = (stages: readonly StageInput[]): string[] => stages.map((stage) => stage.name)
const builtins = (stages: readonly StageInput[]): Array<string | null | undefined> =>
  stages.map((stage) => stage.builtin)

describe('emptyStage / builtinStageDraft', () => {
  it('自己添加的阶段：进入时停下、流转目标与交接全空、没有内置键', () => {
    expect(emptyStage('阶段1')).toEqual({
      name: '阶段1',
      entryMode: 'none',
      builtin: null,
      exits: [],
      handoffs: [],
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
      instructions: '',
      acceptance: [],
      runTimeoutMs: null,
      notifyOnPark: false,
      minTier: 'quick',
      judge: null,
      script: null,
    })
  })

  it('内置阶段的默认值：固定名称 + 内置键 + 进入时停下', () => {
    expect(builtinStageDraft('todo')).toMatchObject({
      name: '待办',
      builtin: 'todo',
      entryMode: 'none',
      // 出口表留空：缺省（done → 下一阶段，errored → 停在这里等人）由内核保存时补齐
      exits: [],
      judge: null,
    })
    expect(builtinStageDraft('cancelled')).toMatchObject({ name: '已取消', builtin: 'cancelled' })
  })
})

describe('builtinKeyOfName', () => {
  it('按固定名称（去首尾空白）认出内置键', () => {
    expect(builtinKeyOfName('待办')).toBe('todo')
    expect(builtinKeyOfName(' 已阻塞 ')).toBe('blocked')
    expect(builtinKeyOfName('已完成')).toBe('done')
    expect(builtinKeyOfName('已取消')).toBe('cancelled')
  })

  it('不是内置名 / 没名字 → null', () => {
    expect(builtinKeyOfName('待办中')).toBeNull()
    expect(builtinKeyOfName('')).toBeNull()
    expect(builtinKeyOfName(undefined)).toBeNull()
  })
})

describe('isUserStage / isTerminalStage', () => {
  it('没有内置键的是自己添加的阶段', () => {
    expect(isUserStage(user('方案'))).toBe(true)
    expect(isUserStage(builtinStageDraft('blocked'))).toBe(false)
  })

  it('只有已完成 / 已取消是终态（自己添加的阶段永远不是）', () => {
    expect(isTerminalStage(builtinStageDraft('done'))).toBe(true)
    expect(isTerminalStage(builtinStageDraft('cancelled'))).toBe(true)
    expect(isTerminalStage(builtinStageDraft('todo'))).toBe(false)
    expect(isTerminalStage(builtinStageDraft('blocked'))).toBe(false)
    expect(isTerminalStage(user('已完成'))).toBe(false)
  })
})

describe('withBuiltinStages', () => {
  it('空草稿补出四件套：待办 → 已阻塞 → 已完成 → 已取消', () => {
    const stages = withBuiltinStages([])
    expect(names(stages)).toEqual(['待办', '已阻塞', '已完成', '已取消'])
    expect(builtins(stages)).toEqual(['todo', 'blocked', 'done', 'cancelled'])
    // 补齐的内置项没有 id：保存时由内核分配
    expect(stages.every((stage) => stage.id === undefined)).toBe(true)
  })

  it('自己添加的阶段排进中间区块，顺序不变', () => {
    const stages = withBuiltinStages([user('方案'), user('实现')])
    expect(names(stages)).toEqual(['待办', '方案', '实现', '已阻塞', '已完成', '已取消'])
    expect(builtins(stages)).toEqual(['todo', null, null, 'blocked', 'done', 'cancelled'])
  })

  it('幂等：已经规范的列表再跑一次，顺序与字段都不变', () => {
    const once = withBuiltinStages([
      user('方案', { exits: [{ on: 'done', do: 'goto', stageIndex: 2 }] }),
    ])
    const twice = withBuiltinStages(once)
    expect(twice).toEqual(once)
  })

  it('老数据按内置名认领：保留 id 与配置，只补上内置键', () => {
    const legacy = user('待办', { id: 's0', entryMode: 'agent', agentId: 'ag1' })
    const stages = withBuiltinStages([legacy, user('实现')])
    expect(stages[0]).toMatchObject({
      id: 's0',
      name: '待办',
      builtin: 'todo',
      entryMode: 'agent',
      agentId: 'ag1',
    })
  })

  it('显式内置键优先于名字：键与名字不符时以键为准', () => {
    const stages = withBuiltinStages([{ ...user('随意名'), builtin: 'done' }])
    expect(stages[2]).toMatchObject({ name: '随意名', builtin: 'done' })
  })

  it('同名阶段只认领第一个：多出来的仍按自己添加的阶段排进中间', () => {
    const stages = withBuiltinStages([user('待办', { id: 'a' }), user('待办', { id: 'b' })])
    expect(names(stages)).toEqual(['待办', '待办', '已阻塞', '已完成', '已取消'])
    expect(stages.map((stage) => stage.id)).toEqual(['a', 'b', undefined, undefined, undefined])
  })

  it('重映射下标：待办插到最前面，出口表里的 goto 目标整体 +1', () => {
    // A 的「完成时」指向老数组下标 2（C），「出错时」指向 0（A 自己）
    const stages = withBuiltinStages([
      user('A', {
        exits: [
          { on: 'done', do: 'goto', stageIndex: 2 },
          { on: 'errored', do: 'goto', stageIndex: 0 },
        ],
      }),
      user('B'),
      user('C'),
    ])
    expect(names(stages)).toEqual(['待办', 'A', 'B', 'C', '已阻塞', '已完成', '已取消'])
    // A 在新数组里是下标 1：2 → 3（C），0 → 1（A 自己，内核会以自指拒收，这里只管下标正确）
    expect(stages[1].exits).toEqual([
      { on: 'done', do: 'goto', stageIndex: 3 },
      { on: 'errored', do: 'goto', stageIndex: 1 },
    ])
  })

  it('判定阶段的通过 / 未通过两条出口也一起重映射', () => {
    const stages = withBuiltinStages([
      user('执行', { entryMode: 'agent' }),
      user('判定', {
        entryMode: 'agent',
        judge: { maxFails: 2 },
        exits: [
          { on: 'passed', do: 'goto', stageIndex: 1 },
          { on: 'failed', do: 'goto', stageIndex: 0 },
        ],
      }),
    ])
    // 判定在新数组里是下标 2：通过 = 1 → 2（自己，重映射只管下标），未通过 0 → 1
    expect(stages[2].judge).toEqual({ maxFails: 2 })
    expect(stages[2].exits).toEqual([
      { on: 'passed', do: 'goto', stageIndex: 2 },
      { on: 'failed', do: 'goto', stageIndex: 1 },
    ])
  })

  it('越界下标原样保留：交给保存前的悬空目标校验去指出位置', () => {
    const stages = withBuiltinStages([
      user('A', { exits: [{ on: 'done', do: 'goto', stageIndex: 9 }] }),
    ])
    expect(stages[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 9 }])
  })

  it('没有内置阶段的老数据里，名字不撞内置名的阶段不受影响', () => {
    const stages = withBuiltinStages([user('方案'), user('实现')])
    expect(stages[1].builtin).toBeNull()
    expect(stages[1].name).toBe('方案')
  })
})

describe('userStageRange / insertStageIndex / nextUserStageName', () => {
  it('用户区块从「待办」之后开始，到「已阻塞」之前结束', () => {
    expect(userStageRange(withBuiltinStages([]))).toEqual({ start: 1, end: 1 })
    expect(userStageRange(withBuiltinStages([user('A'), user('B')]))).toEqual({ start: 1, end: 3 })
  })

  it('插入位置就是用户区块末尾', () => {
    expect(insertStageIndex(withBuiltinStages([]))).toBe(1)
    expect(insertStageIndex(withBuiltinStages([user('A'), user('B')]))).toBe(3)
  })

  it('新阶段默认名按自己添加的阶段数编号，不把内置阶段算进去', () => {
    expect(nextUserStageName(withBuiltinStages([]))).toBe('阶段1')
    expect(nextUserStageName(withBuiltinStages([user('A'), user('B')]))).toBe('阶段3')
  })
})

describe('firstUserStageIndex', () => {
  it('落在第一个自己添加的阶段上；只有内置阶段时回到待办', () => {
    expect(firstUserStageIndex(withBuiltinStages([user('A'), user('B')]))).toBe(1)
    expect(firstUserStageIndex(withBuiltinStages([]))).toBe(0)
  })
})

describe('insertUserStage', () => {
  it('插到用户区块末尾并返回新下标', () => {
    const result = insertUserStage(withBuiltinStages([user('A')]), user('B'))
    expect(names(result.stages)).toEqual(['待办', 'A', 'B', '已阻塞', '已完成', '已取消'])
    expect(result.index).toBe(2)
  })

  it('插入点之后的出口表目标 +1（指向「已阻塞 / 已完成」的目标不会差一位）', () => {
    const stages = withBuiltinStages([
      user('A', {
        exits: [
          { on: 'done', do: 'goto', stageIndex: 3 },
          { on: 'errored', do: 'goto', stageIndex: 0 },
        ],
      }),
      user('B', {
        entryMode: 'agent',
        judge: { maxFails: 3 },
        exits: [
          { on: 'passed', do: 'goto', stageIndex: 3 },
          { on: 'failed', do: 'goto', stageIndex: 0 },
        ],
      }),
    ])
    // 「已阻塞」在下标 3：插入一个用户阶段后变 4
    const result = insertUserStage(stages, user('C'))
    expect(names(result.stages)).toEqual(['待办', 'A', 'B', 'C', '已阻塞', '已完成', '已取消'])
    expect(result.stages[1].exits).toEqual([
      { on: 'done', do: 'goto', stageIndex: 4 },
      { on: 'errored', do: 'goto', stageIndex: 1 },
    ])
    expect(result.stages[2].judge).toEqual({ maxFails: 3 })
    expect(result.stages[2].exits).toEqual([
      { on: 'passed', do: 'goto', stageIndex: 4 },
      { on: 'failed', do: 'goto', stageIndex: 1 },
    ])
  })

  it('空出口表保持为空：判定者与出口都不凭空补', () => {
    const result = insertUserStage(withBuiltinStages([]), user('A'))
    expect(result.stages[1].exits).toEqual([])
    expect(result.stages[1].judge).toBeNull()
  })
})

const draft = (...stages: readonly StageInput[]): StageInput[] => [
  builtinStageDraft('todo'),
  ...stages,
  builtinStageDraft('blocked'),
  builtinStageDraft('done'),
  builtinStageDraft('cancelled'),
]

describe('dropStageIndexes', () => {
  it('删掉中间一个阶段：后面的下标整体前移，指向它的出口清空', () => {
    // 下标：0 待办 / 1 A / 2 B / 3 C / 4 已阻塞 / 5 已完成 / 6 已取消
    const stages = draft(
      user('A', { id: 'a', exits: [{ on: 'done', do: 'goto', stageIndex: 2 }] }),
      user('B', {
        id: 'b',
        entryMode: 'agent',
        judge: { maxFails: 2 },
        exits: [
          { on: 'passed', do: 'goto', stageIndex: 1 },
          { on: 'failed', do: 'goto', stageIndex: 4 },
        ],
      }),
      user('C', {
        id: 'c',
        exits: [{ on: 'errored', do: 'goto', stageIndex: 1 }],
        subtaskStageId: 'b',
      }),
    )
    const next = dropStageIndexes(stages, [2])
    expect(names(next)).toEqual(['待办', 'A', 'C', '已阻塞', '已完成', '已取消'])
    // A 原来指向 B（2）→ 清成「未指定」；C 原来指向 A（1）保持 1
    expect(next[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: null }])
    expect(next[2]).toMatchObject({ subtaskStageId: 'b' })
    expect(next[2].exits).toEqual([{ on: 'errored', do: 'goto', stageIndex: 1 }])
  })

  it('判定两侧的出口一起重映射；一次删多个下标按新顺序压紧', () => {
    const stages = draft(
      user('A', { id: 'a' }),
      user('B', {
        id: 'b',
        entryMode: 'agent',
        judge: { maxFails: 2 },
        exits: [
          { on: 'done', do: 'goto', stageIndex: 4 },
          { on: 'passed', do: 'goto', stageIndex: 4 },
          { on: 'failed', do: 'goto', stageIndex: 0 },
        ],
      }),
      user('C', { id: 'c' }),
    )
    // 删掉「待办」之后的第一项与最后一项 → 只剩 B
    const next = dropStageIndexes(stages, [1, 3])
    expect(names(next)).toEqual(['待办', 'B', '已阻塞', '已完成', '已取消'])
    // 已阻塞原来在下标 4：删掉 1、3 之后变 2；失败退回「待办」仍在下标 0
    expect(next[1].exits).toEqual([
      { on: 'done', do: 'goto', stageIndex: 2 },
      { on: 'passed', do: 'goto', stageIndex: 2 },
      { on: 'failed', do: 'goto', stageIndex: 0 },
    ])
    expect(next[1].judge).toEqual({ maxFails: 2 })
  })

  it('越界下标原样保留：交给保存前的悬空目标校验去指出位置', () => {
    const next = dropStageIndexes(
      draft(user('A', { id: 'a', exits: [{ on: 'done', do: 'goto', stageIndex: 99 }] })),
      [2],
    )
    expect(next[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 98 }])
  })
})

describe('dropVanishedStages', () => {
  it('库里有 / 没 id 的阶段都留着：新阶段还没 id，不能当成「已删除」', () => {
    const stages = draft(user('A', { id: 'a' }), user('B'))
    expect(dropVanishedStages(stages, new Set(['a']))).toEqual(stages)
  })

  it('id 已不在库里的阶段丢掉，并清掉指向它的子任务落点', () => {
    const stages = draft(
      user('A', { id: 'a', exits: [{ on: 'done', do: 'goto', stageIndex: 2 }] }),
      user('B', { id: 'gone', subtaskStageId: 'a' }),
      user('C', {
        id: 'c',
        subtaskStageId: 'gone',
        exits: [{ on: 'errored', do: 'goto', stageIndex: 4 }],
      }),
    )
    const live = new Set(['a', 'c'])
    const next = dropVanishedStages(stages, live)
    expect(names(next)).toEqual(['待办', 'A', 'C', '已阻塞', '已完成', '已取消'])
    // A 原来指向 B（2，已被别处删掉）→ 清成「未指定」；C 的子任务落点指向已删阶段 → 清空，
    // 指向「已阻塞」的出错出口跟着前移一位
    expect(next[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: null }])
    expect(next[2]).toMatchObject({ subtaskStageId: null })
    expect(next[2].exits).toEqual([{ on: 'errored', do: 'goto', stageIndex: 3 }])
  })

  it('内置项本来就没有 id：不算「已删除」，原样提交由内核补齐', () => {
    const stages = draft()
    expect(dropVanishedStages(stages, new Set())).toEqual(stages)
  })
})

describe('stageIdAfterWorkflowChange（规则弹窗换工作流后的起始阶段）', () => {
  it('新流程里还有这个阶段：保留原值', () => {
    expect(stageIdAfterWorkflowChange([{ id: 's1' }, { id: 's2' }], 's2')).toBe('s2')
  })

  it('新流程里没有这个阶段：回到首阶段（空串），避免提交悬空 id', () => {
    expect(stageIdAfterWorkflowChange([{ id: 's1' }], 's2')).toBe('')
  })

  it('新流程读不到（工作流被删 / 还没同步）：同样回到首阶段', () => {
    expect(stageIdAfterWorkflowChange(undefined, 's1')).toBe('')
  })
})

describe('remapExits（出口表下标重映射的公共入口）', () => {
  it('出口表缺失（老数据 / 半迁移）：按空表处理', () => {
    const calls: number[] = []
    expect(
      remapExits(undefined, (index) => {
        calls.push(index)
        return index
      }),
    ).toEqual([])
    expect(calls).toEqual([])
  })

  it('只有 goto 会重映射，其余动作（停在这里等人 / 结束归档）原样保留', () => {
    const calls: number[] = []
    const exits: StageExitInput[] = [
      { on: 'done', do: 'goto', stageIndex: 3 },
      { on: 'errored', do: 'await' },
    ]
    expect(
      remapExits(exits, (index) => {
        calls.push(index)
        return index + 1
      }),
    ).toEqual([
      { on: 'done', do: 'goto', stageIndex: 4 },
      { on: 'errored', do: 'await' },
    ])
    // 非 goto 的出口不该进重映射函数
    expect(calls).toEqual([3])
  })
})

/** 模拟读取下标后被并发改写，使重映射收到 null 以覆盖各函数的兜底。 */
function exitTurningNull(): StageExitInput {
  let reads = 0
  const exit = { on: 'done', do: 'goto' } as StageExitInput
  Object.defineProperty(exit, 'stageIndex', {
    enumerable: true,
    configurable: true,
    get: () => (++reads === 1 ? 2 : null),
  })
  return exit
}

describe('下标在读取与重映射之间变空：三个入口都原样留空', () => {
  it('withBuiltinStages：重映射函数收到空下标时留 null（交给保存前的悬空校验）', () => {
    const stages = withBuiltinStages([user('A', { exits: [exitTurningNull()] })])
    expect(stages[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: null }])
  })

  it('dropStageIndexes：删别的阶段时，读到空下标的出口保持为空', () => {
    const stages = draft(user('A', { exits: [exitTurningNull()] }), user('B', { id: 'b' }))
    const next = dropStageIndexes(stages, [2])
    expect(next[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: null }])
  })

  it('insertUserStage：插入后重映射读到空下标时保持为空', () => {
    const result = insertUserStage(draft(user('A', { exits: [exitTurningNull()] })), user('B'))
    expect(result.stages[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: null }])
  })
})

describe('阶段缺 exits 字段（老数据）', () => {
  it('withBuiltinStages：没有出口表的阶段按空表补齐', () => {
    const stage = user('A')
    delete (stage as { exits?: unknown }).exits
    const out = withBuiltinStages([stage])
    expect(out[1].exits).toEqual([])
  })

  it('dropStageIndexes / insertUserStage：缺出口表同样按空表处理', () => {
    const a = user('A')
    delete (a as { exits?: unknown }).exits
    expect(dropStageIndexes(draft(a), [2])[1].exits).toEqual([])
    const b = user('B')
    delete (b as { exits?: unknown }).exits
    expect(insertUserStage(draft(b), user('C')).stages[1].exits).toEqual([])
  })
})

describe('toDraft（既有工作流还原为草稿）', () => {
  const workflow = (): WorkflowWithStages => ({
    id: 'w',
    name: '研发',
    description: '说明',
    createdAt: 't',
    stages: [
      {
        id: 's0',
        workflowId: 'w',
        name: '待办',
        position: 0,
        entryMode: 'none',
        agentId: null,
        exits: {},
        judge: null,
        handoffs: [],
      },
      {
        id: 's1',
        workflowId: 'w',
        name: '开发',
        position: 1,
        entryMode: 'agent',
        agentId: 'ag1',
        exits: {
          done: { do: 'goto', stageId: 's2' },
          errored: { do: 'await' },
        },
        judge: null,
        handoffs: [{ on: 'done', workflowId: 'w2', stageId: 'b0' }],
        subtaskStageId: 's2',
        onChildrenSettled: 'wake',
        spawnPolicy: 'off',
        instructions: '写代码',
        acceptance: [],
        runTimeoutMs: 600_000,
        notifyOnPark: true,
        minTier: 'full',
      },
      {
        id: 's2',
        workflowId: 'w',
        name: '评审',
        position: 2,
        entryMode: 'agent',
        agentId: 'ag1',
        exits: { passed: { do: 'goto', stageId: 'gone' }, failed: { do: 'close' } },
        judge: { maxFails: 2 },
        handoffs: [],
      },
      {
        id: 's3',
        workflowId: 'w',
        name: '已阻塞',
        position: 3,
        entryMode: 'none',
        agentId: null,
        builtin: 'blocked',
        exits: {},
        judge: null,
        handoffs: [],
      },
    ],
  })

  it('没有工作流：空白草稿带四个内置阶段', () => {
    expect(toDraft(null)).toEqual({
      name: '',
      description: '',
      stages: withBuiltinStages([]),
    })
  })

  it('阶段 id 转回下标，await / close 原样保留，缺失的流转目标落成未指定', () => {
    const draft = toDraft(workflow())
    expect(draft.name).toBe('研发')
    expect(draft.description).toBe('说明')
    expect(names(draft.stages)).toEqual(['待办', '开发', '评审', '已阻塞', '已完成', '已取消'])
    expect(builtins(draft.stages)).toEqual(['todo', null, null, 'blocked', 'done', 'cancelled'])
    expect(draft.stages[1]).toMatchObject({
      id: 's1',
      entryMode: 'agent',
      agentId: 'ag1',
      exits: [
        { on: 'done', do: 'goto', stageIndex: 2 },
        { on: 'errored', do: 'await' },
      ],
      handoffs: [{ on: 'done', workflowId: 'w2', stageId: 'b0' }],
      subtaskStageId: 's2',
      onChildrenSettled: 'wake',
      spawnPolicy: 'off',
      instructions: '写代码',
      acceptance: [],
      runTimeoutMs: 600_000,
      notifyOnPark: true,
      minTier: 'full',
      judge: null,
      script: null,
    })
    expect(draft.stages[2]).toMatchObject({
      exits: [
        { on: 'passed', do: 'goto', stageIndex: null },
        { on: 'failed', do: 'close' },
      ],
      judge: { maxFails: 2 },
    })
    // 视图里缺省的可选字段按草稿默认值补齐
    expect(draft.stages[0]).toMatchObject({
      name: '待办',
      builtin: 'todo',
      instructions: '',
      acceptance: [],
      notifyOnPark: false,
      minTier: 'quick',
      script: null,
    })
  })

  it('老数据缺可选字段与空流转目标：按未配置/未指定还原', () => {
    const raw = {
      id: 'w',
      name: '旧',
      description: '',
      createdAt: 't',
      stages: [
        {
          id: 's0',
          workflowId: 'w',
          name: '待办',
          position: 0,
          entryMode: 'none',
          builtin: 'todo',
          agentId: null,
          exits: {},
          judge: null,
          handoffs: [],
        },
        {
          id: 's1',
          workflowId: 'w',
          name: '开发',
          position: 1,
          entryMode: 'agent',
          agentId: 'ag1',
          judge: null,
          exits: {
            done: { do: 'goto', stageId: '' },
            errored: { do: 'goto', stageId: null },
          },
        },
        { id: 's2', workflowId: 'w', name: '走', position: 2, entryMode: 'none', judge: null },
      ],
    } as unknown as WorkflowWithStages
    const draft = toDraft(raw)
    const dev = draft.stages.find((stage) => stage.id === 's1')!
    expect(dev.exits).toEqual([
      { on: 'done', do: 'goto', stageIndex: null },
      { on: 'errored', do: 'goto', stageIndex: null },
    ])
    expect(dev).toMatchObject({
      builtin: null,
      script: null,
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
      instructions: '',
      acceptance: [],
      runTimeoutMs: null,
      notifyOnPark: false,
      minTier: 'quick',
      judge: null,
    })
    const walk = draft.stages.find((stage) => stage.id === 's2')!
    expect(walk.exits).toEqual([])
    expect(walk.handoffs).toBeUndefined()
  })
})

describe('validateDraft（保存前校验）', () => {
  const runtime = (over: Partial<Runtime> = {}): Runtime => ({
    id: 'rt',
    name: '本机命令',
    executorKey: 'command',
    command: 'pnpm',
    profile: '',
    argsTemplate: '',
    enabled: true,
    createdAt: 't',
    lastProbe: null,
    ...over,
  })
  const draftOf = (stages: readonly StageInput[], name = '流'): WorkflowDraft => ({
    name,
    description: '',
    stages: withBuiltinStages(stages),
  })

  it('工作流名称为空（含纯空白）', () => {
    expect(validateDraft(draftOf([], '   '), [])).toEqual({ name: '工作流名称必填' })
  })

  it('阶段名称为空或去空白后重复：指出出错下标', () => {
    expect(validateDraft(draftOf([user('')]), [])).toEqual({
      stageIndex: 1,
      stageName: '阶段名称必填',
    })
    expect(validateDraft(draftOf([user('进行中'), user(' 进行中 ')]), [])).toEqual({
      stageIndex: 2,
      stageName: '阶段名称「进行中」重复，请保持阶段名唯一',
    })
  })

  it('流转目标越界：指出悬空目标所在的阶段', () => {
    const dangling = user('A', { exits: [{ on: 'done', do: 'goto', stageIndex: 99 }] })
    expect(validateDraft(draftOf([dangling]), [])).toEqual({
      stageIndex: 1,
      form: '「A」的流转目标已不在阶段列表里，请重新选择',
      formSection: 'exit',
    })
    const unset = user('A', { exits: [{ on: 'done', do: 'goto', stageIndex: null }] })
    expect(validateDraft(draftOf([unset]), [])).toEqual({
      stageIndex: 1,
      form: '「A」的流转目标还没选，请选择目标阶段',
      formSection: 'exit',
    })
    const self = user('A', { exits: [{ on: 'done', do: 'goto', stageIndex: 1 }] })
    expect(validateDraft(draftOf([self]), [])).toEqual({
      stageIndex: 1,
      form: '「A」的流转目标不能指向自己',
      formSection: 'exit',
    })
    // 非 goto 的出口不参与目标校验
    const awaitExit = user('A', { exits: [{ on: 'done', do: 'await' }] })
    expect(validateDraft(draftOf([awaitExit]), [])).toEqual({})
  })

  it('脚本阶段缺运行时 / 运行时失效 / 运行时没有命令：分别给出可操作的提示', () => {
    const missing = user('S', { entryMode: 'script', script: null })
    expect(validateDraft(draftOf([missing]), [runtime()])).toEqual({
      stageIndex: 1,
      formSection: 'who',
      form: '「S」选了执行脚本但还没选运行时：先到「设置 → Harness」页新建一条（执行器选「通用命令」，命令填 pnpm 这类），再回来选它',
    })
    const stale = user('S', {
      entryMode: 'script',
      script: { runtimeId: 'gone', steps: [], cwd: null, env: {}, timeoutMs: null },
    })
    expect(validateDraft(draftOf([stale]), [runtime()])).toEqual({
      stageIndex: 1,
      formSection: 'who',
      form: '「S」的脚本运行时已停用或被删除，请重新选择',
    })
    const blank = user('S', {
      entryMode: 'script',
      script: { runtimeId: 'rt', steps: [], cwd: null, env: {}, timeoutMs: null },
    })
    expect(validateDraft(draftOf([blank]), [runtime({ command: '  ' })])).toEqual({
      stageIndex: 1,
      formSection: 'who',
      form: '「S」的脚本运行时「本机命令」没有命令：命令只来自运行时，先到「设置 → Harness」页把它补上',
    })
    expect(validateDraft(draftOf([blank]), [runtime()])).toEqual({})
  })

  it('脚本闸门：验收与脚本步骤必须互相兜住，错误指向验收小节', () => {
    const script = (stepAcceptance?: number) => ({
      runtimeId: 'rt',
      steps: [
        {
          label: '',
          args: [],
          ...(stepAcceptance === undefined ? {} : { acceptance: stepAcceptance }),
        },
      ],
      cwd: null,
      env: {},
      timeoutMs: null,
    })
    const unmapped = user('G', {
      entryMode: 'script',
      judge: { maxFails: 2 },
      acceptance: ['第一条'],
      script: script(),
    })
    expect(validateDraft(draftOf([unmapped]), [runtime()])).toEqual({
      stageIndex: 1,
      form: '「G」的第 1 条验收没有脚本步骤指向它',
      formSection: 'acceptance',
    })
    const outOfRange = user('G', {
      entryMode: 'script',
      judge: { maxFails: 2 },
      acceptance: ['第一条'],
      script: script(2),
    })
    expect(validateDraft(draftOf([outOfRange]), [runtime()])).toEqual({
      stageIndex: 1,
      form: '「G」的脚本步骤指向了不存在的验收（第 2 条）',
      formSection: 'acceptance',
    })
    // 空行与自带序号的条目按归一后的口径计：一条  等于没有验收
    const normalized = user('G', {
      entryMode: 'script',
      judge: { maxFails: 2 },
      acceptance: ['', '1. 第一条'],
      script: script(1),
    })
    expect(validateDraft(draftOf([normalized]), [runtime()])).toEqual({})
    const blankOnly = user('G', {
      entryMode: 'script',
      judge: { maxFails: 2 },
      acceptance: ['  '],
      script: script(),
    })
    expect(validateDraft(draftOf([blankOnly]), [runtime()])).toEqual({})
    // 执行脚本（非闸门）不核对验收映射
    const plainScript = user('S', {
      entryMode: 'script',
      acceptance: ['第一条'],
      script: script(),
    })
    expect(validateDraft(draftOf([plainScript]), [runtime()])).toEqual({})
  })

  it('脚本闸门旧草稿缺验收清单或步骤表：按空清单处理，不拦保存', () => {
    const noAcceptance = user('G', {
      entryMode: 'script',
      judge: { maxFails: 2 },
      acceptance: undefined,
      script: {
        runtimeId: 'rt',
        steps: [{ label: '', args: [] }],
        cwd: null,
        env: {},
        timeoutMs: null,
      },
    })
    expect(validateDraft(draftOf([noAcceptance]), [runtime()])).toEqual({})
    const noSteps = user('G', {
      entryMode: 'script',
      judge: { maxFails: 2 },
      acceptance: [],
      script: { runtimeId: 'rt' } as never,
    })
    expect(validateDraft(draftOf([noSteps]), [runtime()])).toEqual({})
  })
})

describe('draftToInput（保存前归一）', () => {
  it('名称去空白、按入口类别收掉不展示字段、终态清空出口与派单', () => {
    const draft: WorkflowDraft = {
      name: ' 研发 ',
      description: '说明',
      stages: [
        builtinStageDraft('todo'),
        {
          ...emptyStage(' 实现 '),
          entryMode: 'agent',
          agentId: 'ag1',
          instructions: '做',
          acceptance: ['执行阶段不收'],
          runTimeoutMs: 600_000,
          exits: [
            { on: 'done', do: 'goto', stageIndex: 2 },
            { on: 'passed', do: 'goto', stageIndex: 1 },
            { on: 'errored', do: 'await' },
          ],
        },
        builtinStageDraft('blocked'),
        {
          ...builtinStageDraft('done'),
          entryMode: 'agent',
          agentId: 'ag1',
          exits: [{ on: 'done', do: 'goto', stageIndex: 1 }],
          handoffs: [{ on: 'done', workflowId: 'w2', stageId: null }],
        },
        builtinStageDraft('cancelled'),
      ],
    }
    const input = draftToInput(draft)
    expect(input.name).toBe('研发')
    expect(input.description).toBe('说明')
    expect(input.stages[1]).toEqual({
      name: '实现',
      entryMode: 'agent',
      builtin: null,
      agentId: 'ag1',
      script: null,
      exits: [
        { on: 'done', do: 'goto', stageIndex: 2 },
        { on: 'errored', do: 'await' },
      ],
      handoffs: [],
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
      instructions: '做',
      acceptance: [],
      runTimeoutMs: 600_000,
      notifyOnPark: false,
      minTier: 'quick',
      judge: null,
    })
    expect(input.stages[3]).toMatchObject({
      name: '已完成',
      builtin: 'done',
      exits: [],
      handoffs: [],
    })
  })

  it('旧草稿缺可选字段：闸门与非派活阶段按缺省值归一', () => {
    const raw = {
      name: ' 旧 ',
      stages: [
        {
          id: 'g1',
          name: '门',
          entryMode: 'agent',
          judge: { maxFails: 2 },
          exits: [],
          instructions: '看',
          acceptance: ['注'],
        },
        { id: 'n1', name: '人', entryMode: 'none', exits: [] },
      ],
    } as unknown as WorkflowDraft
    const input = draftToInput(raw)
    expect(input.description).toBe('')
    expect(input.stages[0]).toMatchObject({
      id: 'g1',
      name: '门',
      handoffs: [],
      acceptance: ['注'],
      subtaskStageId: null,
    })
    expect(input.stages[1]).toMatchObject({
      id: 'n1',
      handoffs: [],
      notifyOnPark: false,
      minTier: 'quick',
      exits: [],
    })
  })
})

describe('addUserStage / removeStageAt（草稿增删）', () => {
  it('添加阶段：插到用户区块末尾，名称按自建阶段数编号，后续出口下标顺延', () => {
    const stages = withBuiltinStages([
      user('A', { exits: [{ on: 'done', do: 'goto', stageIndex: 3 }] }),
    ])
    // 待办 0 / A 1 / 已阻塞 2 / 已完成 3 / 已取消 4
    const result = addUserStage(stages)
    expect(names(result.stages)).toEqual(['待办', 'A', '阶段2', '已阻塞', '已完成', '已取消'])
    expect(result.index).toBe(2)
    expect(result.stages[2]).toMatchObject({ name: '阶段2', builtin: null, entryMode: 'none' })
    // 「已完成」从下标 3 顺延到 4
    expect(result.stages[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 4 }])
  })

  it('删除阶段：清掉指向它的出口，选中落到被删位置；越界下标原样返回', () => {
    const stages = withBuiltinStages([
      user('A', { id: 'a', exits: [{ on: 'done', do: 'goto', stageIndex: 1 }] }),
      user('B', { id: 'b' }),
      user('C', { id: 'c' }),
    ])
    // 待办 0 / A 1 / B 2 / C 3 / 已阻塞 4 / 已完成 5 / 已取消 6；A 指向 B（下标 2）
    const removed = removeStageAt(stages, 3, 2)
    expect(names(removed.stages)).toEqual(['待办', 'A', 'C', '已阻塞', '已完成', '已取消'])
    expect(removed.stages[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: null }])
    expect(removed.selected).toBe(2)

    const last = removeStageAt(stages, 3, 3)
    expect(last.selected).toBe(3)

    const same = removeStageAt(stages, 2, 9)
    expect(same.stages).toEqual(stages)
    expect(same.stages).not.toBe(stages)
    expect(same.selected).toBe(2)
  })
})

describe('setExitValue / setExitTarget（出口表补丁）', () => {
  const exits: StageExitInput[] = [
    { on: 'done', do: 'goto', stageIndex: 1 },
    { on: 'errored', do: 'await' },
  ]

  it('default 清掉该触发键的显式配置，其它行保留', () => {
    expect(setExitValue(exits, 'done', 'default')).toEqual([{ on: 'errored', do: 'await' }])
  })

  it('goto 设为未指定目标；await / close 直接设；替换同触发键原行', () => {
    expect(setExitValue(exits, 'done', 'goto')).toEqual([
      { on: 'errored', do: 'await' },
      { on: 'done', do: 'goto', stageIndex: null },
    ])
    expect(setExitValue(exits, 'done', 'close')).toEqual([
      { on: 'errored', do: 'await' },
      { on: 'done', do: 'close' },
    ])
    expect(setExitValue([], 'errored', 'await')).toEqual([{ on: 'errored', do: 'await' }])
  })

  it('改目标下标：只改写匹配触发键的 goto 行', () => {
    expect(setExitTarget(exits, 'done', 4)).toEqual([
      { on: 'done', do: 'goto', stageIndex: 4 },
      { on: 'errored', do: 'await' },
    ])
    expect(setExitTarget(exits, 'failed', 2)).toEqual(exits)
  })
})
