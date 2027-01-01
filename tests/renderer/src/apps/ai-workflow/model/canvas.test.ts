import { describe, expect, it } from 'vitest'
import type {
  StageExitInput,
  StageInput,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import {
  CANVAS_ENTRY_LABEL,
  CANVAS_TERMINAL_ID,
  CANVAS_TERMINAL_LABEL,
  buildCanvasGraph,
  canvasDraftFor,
  canvasEntryKind,
  canvasGuardsOf,
  layoutCanvas,
  type CanvasEdge,
} from '@workbench/client-app-ai-workflow/model/canvas'
import { withBuiltinStages } from '@workbench/client-app-ai-workflow/model/stage-draft'
import { SOP_TEMPLATES } from '@workbench/client-app-ai-workflow/model/sop-templates'

function agent(name: string, exits: readonly StageExitInput[] = []): StageInput {
  return { name, entryMode: 'agent', exits }
}

function gate(
  name: string,
  maxFails: number | null,
  exits: readonly StageExitInput[] = [],
  entryMode: 'agent' | 'script' = 'agent',
): StageInput {
  return { name, entryMode, judge: { maxFails }, exits }
}

function normalized(users: readonly StageInput[]) {
  return withBuiltinStages(users)
}

function edgeOf(edges: readonly CanvasEdge[], sourceName: string, guard: string): CanvasEdge {
  const found = edges.find((edge) => edge.sourceName === sourceName && edge.guard === guard)
  if (found === undefined) throw new Error(`missing edge ${sourceName}/${guard}`)
  return found
}

describe('画布节点类别与出口手柄', () => {
  it('入口类别按判定者区分闸门，标签用界面口径', () => {
    expect(canvasEntryKind({ name: 'a', entryMode: 'none' })).toBe('none')
    expect(canvasEntryKind({ name: 'a', entryMode: 'agent' })).toBe('agent')
    expect(canvasEntryKind({ name: 'a', entryMode: 'script' })).toBe('script')
    expect(canvasEntryKind({ name: 'a', entryMode: 'user' })).toBe('user')
    expect(canvasEntryKind({ name: 'a', entryMode: 'agent', judge: { maxFails: 1 } })).toBe('gate')
    expect(canvasEntryKind({ name: 'a', entryMode: 'script', judge: { maxFails: 1 } })).toBe(
      'script-gate',
    )
    expect(CANVAS_ENTRY_LABEL).toEqual({
      none: '不交接',
      agent: '智能体',
      script: '执行脚本',
      gate: '智能体闸门',
      'script-gate': '脚本闸门',
      user: '交给用户',
    })
  })

  it('手柄按触发键给：智能体与脚本完成/出错，闸门通过/未通过/出错，其余无手柄', () => {
    expect(canvasGuardsOf(agent('a'))).toEqual(['done', 'errored'])
    expect(canvasGuardsOf({ name: 's', entryMode: 'script' })).toEqual(['done', 'errored'])
    expect(canvasGuardsOf(gate('g', 2))).toEqual(['passed', 'failed', 'errored'])
    expect(canvasGuardsOf(gate('sg', 2, [], 'script'))).toEqual(['passed', 'failed', 'errored'])
    expect(canvasGuardsOf({ name: 'none', entryMode: 'none' })).toEqual([])
    expect(canvasGuardsOf({ name: 'user', entryMode: 'user' })).toEqual([])
    expect(canvasGuardsOf({ name: '待办', entryMode: 'none', builtin: 'todo' })).toEqual([])
    // 内置阶段即使带了判定者也不给手柄
    expect(canvasGuardsOf({ name: '待办', entryMode: 'agent', builtin: 'todo' })).toEqual([])
  })
})

describe('自动布局', () => {
  it('主行从左到右是待办、自建阶段、已完成、已取消，已阻塞单独旁路行，终端在最右', () => {
    const stages = normalized([
      agent('写代码'),
      gate('评审', 2),
      { name: '验收', entryMode: 'user' },
    ])
    const layout = layoutCanvas(stages)
    const byName = new Map(layout.slots.map((slot) => [slot.stageName, slot.position]))

    const mainNames = ['待办', '写代码', '评审', '验收', '已完成', '已取消']
    const mainY = byName.get('待办')!.y
    for (const name of mainNames) expect(byName.get(name)!.y).toBe(mainY)
    const xs = mainNames.map((name) => byName.get(name)!.x)
    expect(xs).toEqual([...xs].sort((a, b) => a - b))
    expect(new Set(xs).size).toBe(xs.length)

    const blocked = byName.get('已阻塞')!
    expect(blocked.y).toBeGreaterThan(mainY)
    expect(layout.terminal.position.x).toBeGreaterThan(xs[xs.length - 1])
    expect(layout.terminal.position.y).toBe(mainY)
    expect(layout.terminal.stageName).toBe(CANVAS_TERMINAL_LABEL)
    // 节点输出顺序：主行、旁路、终端
    expect(layout.slots.map((slot) => slot.stageName)).toEqual([...mainNames, '已阻塞'])
    expect(layout.terminal.key).toBe(CANVAS_TERMINAL_ID)
  })

  it('没有已阻塞内置阶段时只排主行，终端仍紧跟在最右', () => {
    const layout = layoutCanvas([agent('唯一')])
    expect(layout.slots.map((slot) => slot.stageName)).toEqual(['唯一'])
    expect(layout.slots[0].position).toEqual({ x: 0, y: 0 })
    expect(layout.terminal.position.x).toBeGreaterThan(layout.slots[0].position.x)
  })
})

describe('只读出口连线', () => {
  // 出口下标是输入阶段序（落草稿时 withBuiltinStages 会按内置阶段重排整体重映射）
  const stages = normalized([
    agent('写代码', [
      { on: 'done', do: 'goto', stageIndex: 1 },
      { on: 'errored', do: 'await' },
    ]),
    gate('评审', 2, [
      { on: 'failed', do: 'goto', stageIndex: 0 },
      { on: 'passed', do: 'close' },
    ]),
    { name: '验收', entryMode: 'user' },
    agent('合代码'),
  ])

  it('显式 goto 画实线带触发键与目标阶段名，显式 await 不画线只留等待标签', () => {
    const { edges, waits } = buildCanvasGraph(stages)
    const done = edgeOf(edges, '写代码', 'done')
    expect(done.kind).toBe('explicit')
    expect(done.dashed).toBe(false)
    expect(done.label).toBe('完成 → 评审')
    expect(done.targetName).toBe('评审')

    // 显式配置后该触发键不再画默认虚线
    expect(
      edges.filter((edge) => edge.sourceName === '写代码' && edge.guard === 'done'),
    ).toHaveLength(1)
    // await 不产生连线，只记在来源阶段的等待标签上
    expect(edges.some((edge) => edge.sourceName === '写代码' && edge.guard === 'errored')).toBe(
      false,
    )
    const codeIndex = stages.findIndex((stage) => stage.name === '写代码')
    expect(waits[stages[codeIndex].id ?? 'stage:1']?.errored).toBe('停在这里等人')
  })

  it('指向更早阶段的出口画回环弧线，闸门配了 maxFails 时标签补 N 次后放行', () => {
    const { edges } = buildCanvasGraph(stages)
    const loop = edgeOf(edges, '评审', 'failed')
    expect(loop.kind).toBe('loop')
    expect(loop.dashed).toBe(false)
    expect(loop.targetName).toBe('写代码')
    expect(loop.label).toBe('未通过 → 写代码 · 2 次后放行')
  })

  it('闸门没配护栏时回环标签不标次数', () => {
    const noGuard = normalized([
      agent('写代码'),
      gate('评审', null, [{ on: 'failed', do: 'goto', stageIndex: 0 }]),
    ])
    const loop = edgeOf(buildCanvasGraph(noGuard).edges, '评审', 'failed')
    expect(loop.kind).toBe('loop')
    expect(loop.label).toBe('未通过 → 写代码')
  })

  it('close 指到结束并归档终端，未配置的触发键画浅色虚线默认出口', () => {
    const { edges } = buildCanvasGraph(stages)
    const close = edgeOf(edges, '评审', 'passed')
    expect(close.kind).toBe('close')
    expect(close.targetKey).toBe(CANVAS_TERMINAL_ID)
    expect(close.label).toBe('通过 → 结束并归档')
    expect(close.dashed).toBe(false)

    // 评审 errored 未配置 → 默认：已阻塞
    const failedDefault = edgeOf(edges, '评审', 'errored')
    expect(failedDefault.kind).toBe('default-failure')
    expect(failedDefault.dashed).toBe(true)
    expect(failedDefault.label).toBe('默认：已阻塞')
    expect(failedDefault.targetName).toBe('已阻塞')

    // 合代码没有显式出口：完成默认去已完成，出错默认去已阻塞
    const lastDone = edgeOf(edges, '合代码', 'done')
    expect(lastDone.kind).toBe('default-success')
    expect(lastDone.dashed).toBe(true)
    expect(lastDone.label).toBe('默认：下一阶段')
    expect(lastDone.targetName).toBe('已完成')
    const lastErr = edgeOf(edges, '合代码', 'errored')
    expect(lastErr.label).toBe('默认：已阻塞')
    expect(lastErr.targetName).toBe('已阻塞')
  })

  it('默认成功出口指向下一个非阻塞自建阶段；无手柄阶段不画出口线', () => {
    const { edges } = buildCanvasGraph(stages)
    // 写代码 done 是显式；补一条无显式出口的智能体阶段验证默认下一个自建阶段
    const more = normalized([
      agent('第一步'),
      agent('第二步'),
      { name: '验收', entryMode: 'user' },
      agent('第三步'),
    ])
    const next = edgeOf(buildCanvasGraph(more).edges, '第一步', 'done')
    expect(next.kind).toBe('default-success')
    expect(next.targetName).toBe('第二步')
    expect(next.label).toBe('默认：下一阶段')
    // 自建阶段（含交给用户）都算下一个可进入阶段；走到最后的下一步是已完成
    const userNext = edgeOf(buildCanvasGraph(more).edges, '第二步', 'done')
    expect(userNext.targetName).toBe('验收')

    // 用户阶段、不交接、内置阶段没有手柄也没有出线
    for (const name of ['待办', '已阻塞', '已完成', '已取消', '验收']) {
      expect(edges.some((edge) => edge.sourceName === name)).toBe(false)
    }
  })

  it('没有内置完成/阻塞阶段：末段默认成功去终端，默认失败不画线；缺 exits 按未配置', () => {
    const bare: StageInput[] = [
      { name: '第一步', entryMode: 'agent' },
      { name: '闸门', entryMode: 'agent', judge: { maxFails: 1 } },
    ]
    const { edges } = buildCanvasGraph(bare)
    const firstDone = edgeOf(edges, '第一步', 'done')
    expect(firstDone).toMatchObject({
      kind: 'default-success',
      targetName: '闸门',
      dashed: true,
    })
    expect(edges.some((edge) => edge.sourceName === '第一步' && edge.guard === 'errored')).toBe(
      false,
    )
    const lastDone = edgeOf(edges, '闸门', 'passed')
    expect(lastDone.kind).toBe('default-success')
    expect(lastDone.targetKey).toBe(CANVAS_TERMINAL_ID)
    expect(lastDone.targetName).toBe(CANVAS_TERMINAL_LABEL)
    expect(lastDone.label).toBe('默认：下一阶段')
    expect(edges.some((edge) => edge.sourceName === '闸门' && edge.guard === 'errored')).toBe(false)
  })
})

describe('画布草稿', () => {
  it('空白新建只带四个内置阶段；未知模板按空白处理', () => {
    const blank = canvasDraftFor(null)
    expect(blank.name).toBe('')
    expect(blank.stages.map((stage) => stage.builtin)).toEqual([
      'todo',
      'blocked',
      'done',
      'cancelled',
    ])
    expect(canvasDraftFor(null, 'nope').stages.map((stage) => stage.builtin)).toEqual([
      'todo',
      'blocked',
      'done',
      'cancelled',
    ])
  })

  it('已知模板预填名称、描述与阶段，保存前不落库', () => {
    const template = SOP_TEMPLATES.find((item) => item.id === 'dev-delivery')!
    const draft = canvasDraftFor(null, 'dev-delivery')
    expect(draft.name).toBe(template.name)
    expect(draft.description).toBe(template.description)
    expect(
      draft.stages.filter((stage) => stage.builtin == null).map((stage) => stage.name),
    ).toEqual(template.stages.map((stage) => stage.name))
  })

  it('已有工作流还原为草稿：出口目标按 id 换回阶段下标', () => {
    const stage = (
      id: string,
      name: string,
      position: number,
      entryMode: WorkflowStage['entryMode'],
      builtin: WorkflowStage['builtin'] = null,
    ): WorkflowStage => ({
      id,
      workflowId: 'w1',
      name,
      position,
      entryMode,
      builtin,
      agentId: null,
      exits: {},
      judge: null,
      handoffs: [],
    })
    const workflow: WorkflowWithStages = {
      id: 'w1',
      name: '研发',
      description: '日常',
      createdAt: 't',
      stages: [
        stage('s0', '待办', 0, 'none', 'todo'),
        stage('s1', '写代码', 1, 'agent'),
        stage('s2', '评审', 2, 'agent'),
        stage('s3', '已阻塞', 3, 'none', 'blocked'),
        stage('s4', '已完成', 4, 'none', 'done'),
        stage('s5', '已取消', 5, 'none', 'cancelled'),
      ],
    }
    workflow.stages[1].exits = { done: { do: 'goto', stageId: 's2' }, errored: { do: 'await' } }
    workflow.stages[2].judge = { maxFails: 3 }
    workflow.stages[2].exits = { failed: { do: 'goto', stageId: 's1' }, passed: { do: 'close' } }

    const draft = canvasDraftFor(workflow)
    expect(draft.name).toBe('研发')
    expect(draft.description).toBe('日常')
    const code = draft.stages.find((item) => item.id === 's1')!
    expect(code.exits).toEqual([
      { on: 'done', do: 'goto', stageIndex: 2 },
      { on: 'errored', do: 'await' },
    ])
    const review = draft.stages.find((item) => item.id === 's2')!
    expect(review.judge).toEqual({ maxFails: 3 })
    expect(review.exits).toEqual([
      { on: 'passed', do: 'close' },
      { on: 'failed', do: 'goto', stageIndex: 1 },
    ])
  })
})
