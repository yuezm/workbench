// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type {
  StageExitInput,
  StageInput,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import {
  CANVAS_LAYOUT,
  buildCanvasGraph,
  canvasDraftFor,
  canvasGuardsOf,
  canvasStageAccessibleName,
  canvasStageName,
  isExceptionStage,
  layoutCanvas,
  shiftCanvasExceptionColumn,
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

describe('画布节点可访问名与出口手柄', () => {
  it('卡片与列表共用的可访问名含阶段名与类别，内置另标', () => {
    expect(canvasStageAccessibleName({ name: ' 写代码 ', entryMode: 'agent' }, 1)).toBe(
      '阶段 写代码，智能体',
    )
    expect(canvasStageAccessibleName({ name: '待办', entryMode: 'none', builtin: 'todo' }, 0)).toBe(
      '阶段 待办，不交接，内置',
    )
    expect(
      canvasStageAccessibleName({ name: '评审', entryMode: 'script', judge: { maxFails: 2 } }, 2),
    ).toBe('阶段 评审，脚本闸门')
    expect(canvasStageAccessibleName({ name: '  ', entryMode: 'user' }, 2)).toBe(
      '阶段 阶段3，交给用户',
    )
  })

  it('阶段名统一去空白，空白回落为序号名', () => {
    expect(canvasStageName({ name: ' 实现 ' }, 0)).toBe('实现')
    expect(canvasStageName({ name: '   ' }, 4)).toBe('阶段5')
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
  it('主列排待办与自建阶段，底部并排已完成/已取消且整组居中；已阻塞在右侧与主流程垂直居中', () => {
    const stages = normalized([
      agent('写代码'),
      gate('评审', 2),
      { name: '验收', entryMode: 'user' },
    ])
    const layout = layoutCanvas(stages)
    const rowStep = CANVAS_LAYOUT.nodeHeight + CANVAS_LAYOUT.rowGap
    const names = ['待办', '写代码', '评审', '验收', '已阻塞', '已完成', '已取消']
    const popupRight =
      CANVAS_LAYOUT.nodeWidth / 2 + CANVAS_LAYOUT.nodeWidth + CANVAS_LAYOUT.rowGap / 2

    // slots 保持草稿阶段输入顺序，DOM 顺序与阶段定义一致
    expect(layout.slots.map((slot) => slot.stageName)).toEqual(names)
    expect(layout.slots.map((slot) => slot.index)).toEqual(names.map((_, index) => index))
    const expectedPositions = [
      { column: 'main', x: 0, y: 0 },
      { column: 'main', x: 0, y: rowStep },
      { column: 'main', x: 0, y: rowStep * 2 },
      { column: 'main', x: 0, y: rowStep * 3 },
      // 已阻塞在整条主流程（待办 0 到底部终点底边）高度上垂直居中
      { column: 'exception', x: popupRight + CANVAS_LAYOUT.columnGap, y: rowStep * 2 },
      // 底部一行并排：已完成左、已取消右，整组中心对齐主列中心线 112
      { column: 'main', x: -136, y: rowStep * 4 },
      { column: 'main', x: 136, y: rowStep * 4 },
    ]
    for (const [at, slot] of layout.slots.entries()) {
      const spec = expectedPositions[at]
      expect(slot.column).toBe(spec.column)
      expect(slot.position).toEqual({ x: spec.x, y: spec.y })
    }
    expect(layout).not.toHaveProperty('terminal')
  })

  it('异常旁路按内置已阻塞识别，已完成 / 已取消与待办留在主流程', () => {
    const stages = normalized([])
    expect(stages.filter(isExceptionStage).map((stage) => stage.builtin)).toEqual(['blocked'])
    expect(
      stages.filter((stage) => !isExceptionStage(stage)).map((stage) => stage.builtin),
    ).toEqual(['todo', 'done', 'cancelled'])
  })

  it('异常旁路右移只动已阻塞，主流程卡片不动；非正偏移原样返回', () => {
    const layout = layoutCanvas(normalized([agent('写代码')]))
    expect(shiftCanvasExceptionColumn(layout, 0)).toBe(layout)
    expect(shiftCanvasExceptionColumn(layout, -12)).toBe(layout)
    const shifted = shiftCanvasExceptionColumn(layout, 20)
    for (const [at, slot] of shifted.slots.entries()) {
      const original = layout.slots[at]
      expect(slot.position.y).toBe(original.position.y)
      expect(slot.position.x).toBe(original.position.x + (slot.column === 'exception' ? 20 : 0))
    }
  })

  it('没有内置阶段时只纵向排自建阶段；只有终态时底部单张居中', () => {
    const layout = layoutCanvas([agent('唯一')])
    expect(layout.slots.map((slot) => slot.stageName)).toEqual(['唯一'])
    expect(layout.slots[0]).toMatchObject({ column: 'main', position: { x: 0, y: 0 } })

    const onlyEnd = layoutCanvas([{ name: '已完成', entryMode: 'none', builtin: 'done' }])
    expect(onlyEnd.slots).toEqual([
      {
        key: 'builtin:done',
        index: 0,
        stageName: '已完成',
        column: 'main',
        position: { x: 0, y: 0 },
      },
    ])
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

  it('显式 goto 画实线不叠文字，显式 await 不画线只留等待标签', () => {
    const { edges, waits } = buildCanvasGraph(stages)
    const done = edgeOf(edges, '写代码', 'done')
    expect(done.kind).toBe('explicit')
    expect(done.dashed).toBe(false)
    expect(done.label).toBeNull()
    expect(done.targetName).toBe('评审')

    // 显式配置后该触发键不再画默认出口线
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

  it('指向更早阶段的出口画回环弧线（失败类虚线），闸门配了 maxFails 时只带 N 次后放行标签', () => {
    const { edges } = buildCanvasGraph(stages)
    const loop = edgeOf(edges, '评审', 'failed')
    expect(loop.kind).toBe('loop')
    expect(loop.dashed).toBe(true)
    expect(loop.targetName).toBe('写代码')
    expect(loop.label).toBe('2 次后放行')
  })

  it('闸门没配护栏时回环不叠文字；正向回环画实线', () => {
    const noGuard = normalized([
      agent('写代码'),
      gate('评审', null, [{ on: 'failed', do: 'goto', stageIndex: 0 }]),
    ])
    const loop = edgeOf(buildCanvasGraph(noGuard).edges, '评审', 'failed')
    expect(loop.kind).toBe('loop')
    expect(loop.label).toBeNull()
    expect(loop.dashed).toBe(true)
    const passLoop = normalized([
      agent('写代码'),
      gate('评审', null, [{ on: 'passed', do: 'goto', stageIndex: 0 }]),
    ])
    const positive = edgeOf(buildCanvasGraph(passLoop).edges, '评审', 'passed')
    expect(positive.kind).toBe('loop')
    expect(positive.label).toBeNull()
    expect(positive.dashed).toBe(false)
  })

  it('旧 close 出口折算为进入已完成且不叠文字，未配置的成功出口实线、失败出口虚线', () => {
    const { edges } = buildCanvasGraph(stages)
    const close = edgeOf(edges, '评审', 'passed')
    expect(close.kind).toBe('explicit')
    expect(close.targetKey).toBe('builtin:done')
    expect(close.targetName).toBe('已完成')
    expect(close.label).toBeNull()
    expect(close.dashed).toBe(false)

    // 评审 errored 未配置 → 进入已阻塞，画虚线不叠文字
    const failedDefault = edgeOf(edges, '评审', 'errored')
    expect(failedDefault.kind).toBe('default-failure')
    expect(failedDefault.dashed).toBe(true)
    expect(failedDefault.label).toBeNull()
    expect(failedDefault.targetName).toBe('已阻塞')

    // 合代码没有显式出口：完成默认去已完成（实线），出错默认去已阻塞（虚线）
    const lastDone = edgeOf(edges, '合代码', 'done')
    expect(lastDone.kind).toBe('default-success')
    expect(lastDone.dashed).toBe(false)
    expect(lastDone.label).toBeNull()
    expect(lastDone.targetName).toBe('已完成')
    const lastErr = edgeOf(edges, '合代码', 'errored')
    expect(lastErr.dashed).toBe(true)
    expect(lastErr.label).toBeNull()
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
    expect(next.label).toBeNull()
    expect(next.dashed).toBe(false)
    // 自建阶段（含交给用户）都算下一个可进入阶段；走到最后的下一步是已完成
    const userNext = edgeOf(buildCanvasGraph(more).edges, '第二步', 'done')
    expect(userNext.targetName).toBe('验收')

    // 用户阶段、不交接、内置阶段没有手柄也没有出线
    for (const name of ['待办', '已阻塞', '已完成', '已取消', '验收']) {
      expect(edges.some((edge) => edge.sourceName === name)).toBe(false)
    }
  })

  it('没有内置完成/阻塞阶段：末段没有默认成功去向，默认失败不画线；缺 exits 按未配置', () => {
    const bare: StageInput[] = [
      { name: '第一步', entryMode: 'agent' },
      { name: '闸门', entryMode: 'agent', judge: { maxFails: 1 } },
    ]
    const { edges } = buildCanvasGraph(bare)
    const firstDone = edgeOf(edges, '第一步', 'done')
    expect(firstDone).toMatchObject({
      kind: 'default-success',
      targetName: '闸门',
      dashed: false,
    })
    expect(edges.some((edge) => edge.sourceName === '第一步' && edge.guard === 'errored')).toBe(
      false,
    )
    expect(edges.some((edge) => edge.sourceName === '闸门' && edge.guard === 'passed')).toBe(false)
    expect(edges.some((edge) => edge.sourceName === '闸门' && edge.guard === 'errored')).toBe(false)
  })

  it('没有内置已完成时旧 close 出口被丢弃，按未配置回落默认出口', () => {
    const bare: StageInput[] = [agent('唯一', [{ on: 'done', do: 'close' }])]
    const { edges } = buildCanvasGraph(bare)
    expect(edges).toEqual([])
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

  it('已有工作流整份还原：阶段 id 转回下标，close 折算为进入已完成，await 保留，缺失目标落成未指定', () => {
    const base = (id: string, name: string, position: number): WorkflowStage => ({
      id,
      workflowId: 'w1',
      name,
      position,
      entryMode: 'none',
      builtin: null,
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
        { ...base('s0', '待办', 0), builtin: 'todo' },
        {
          ...base('s1', '写代码', 1),
          entryMode: 'agent',
          agentId: 'ag1',
          exits: {
            done: { do: 'goto', stageId: 's2' },
            errored: { do: 'await' },
          },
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
          ...base('s2', '评审', 2),
          entryMode: 'script',
          script: {
            runtimeId: 'rt1',
            steps: [{ label: '检查', args: [] }],
            cwd: null,
            env: {},
            timeoutMs: null,
          },
          exits: { passed: { do: 'goto', stageId: 'gone' }, failed: { do: 'close' } },
          judge: { maxFails: 2 },
        },
        { ...base('s3', '已阻塞', 3), builtin: 'blocked' },
      ],
    }

    const draft = canvasDraftFor(workflow)
    expect(draft.name).toBe('研发')
    expect(draft.description).toBe('日常')
    expect(draft.stages.map((stage) => stage.name)).toEqual([
      '待办',
      '写代码',
      '评审',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(draft.stages.map((stage) => stage.builtin)).toEqual([
      'todo',
      null,
      null,
      'blocked',
      'done',
      'cancelled',
    ])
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
      id: 's2',
      script: { runtimeId: 'rt1', steps: [{ label: '检查', args: [] }] },
      exits: [
        { on: 'passed', do: 'goto', stageIndex: null },
        { on: 'failed', do: 'goto', stageIndex: 4 },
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

  it('老数据缺可选字段与空流转目标：按未配置 / 未指定还原', () => {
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
    const draft = canvasDraftFor(raw)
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
