// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { StageInput } from '@workbench/protocol/entities'
import { CANVAS_LAYOUT, type CanvasLayout } from '@workbench/client-app-ai-workflow/model/canvas'
import {
  canvasNodeBoxes,
  edgeLabelPoint,
  laneEdgePath,
  planCanvasEdgeRoutes,
  planCanvasScene,
  type CanvasNodeBox,
} from '@workbench/client-app-ai-workflow/model/canvas-geometry'
import { withBuiltinStages } from '@workbench/client-app-ai-workflow/model/stage-draft'

const box = (
  key: string,
  x: number,
  y: number,
  width = 224,
  height = 112,
  column: CanvasNodeBox['column'] = 'main',
): CanvasNodeBox => ({
  key,
  x,
  y,
  width,
  height,
  column,
})

function agent(name: string): StageInput {
  return { name, entryMode: 'agent' }
}

describe('节点矩形', () => {
  it('把阶段卡片展开成绕行判断用的矩形，并标明所属列', () => {
    const layout: CanvasLayout = {
      slots: [
        { key: 'a', index: 0, stageName: 'A', column: 'main', position: { x: 0, y: 0 } },
        { key: 'b', index: 1, stageName: 'B', column: 'exception', position: { x: 450, y: 160 } },
      ],
    }
    expect(canvasNodeBoxes(layout)).toEqual([
      { key: 'a', x: 0, y: 0, width: 224, height: 112, column: 'main' },
      { key: 'b', x: 450, y: 160, width: 224, height: 112, column: 'exception' },
    ])
  })
})

describe('连线路由分配', () => {
  const base = [box('s', 0, 0), box('t', 0, 320)]

  it('相邻阶段直达，不占通道', () => {
    const boxes = [box('s', 0, 0), box('t', 0, 160)]
    const routes = planCanvasEdgeRoutes([{ id: 'e', sourceKey: 's', targetKey: 't' }], boxes)
    expect(routes.get('e')).toEqual({ laneX: null })
  })

  it('跨过中间卡片时走主列右侧的独立通道；同目标的连线按来源离目标由近到远占由内到外的通道', () => {
    const boxes = [box('s', 0, 0), box('t', 0, 320), box('mid', 0, 480), box('far', 0, 640)]
    const routes = planCanvasEdgeRoutes(
      [
        { id: 'skip-1', sourceKey: 's', targetKey: 'far' },
        { id: 'direct', sourceKey: 's', targetKey: 't' },
        { id: 'skip-2', sourceKey: 't', targetKey: 'far' },
      ],
      boxes,
    )
    // 主列最右缘 224 + 通道间距 24 = 248，后续通道间隔 14
    // skip-2 来源更靠近目标占内侧通道，skip-1 占外侧，横臂不交叉
    expect(routes.get('skip-1')).toEqual({ laneX: 262 })
    expect(routes.get('direct')).toEqual({ laneX: null })
    expect(routes.get('skip-2')).toEqual({ laneX: 248 })
  })

  it('不同目标分组按最近来源距离排：回环比远距离失败线先占更内侧通道', () => {
    const boxes = [box('top', 0, 0), box('mid', 0, 160), box('bottom', 0, 320), box('far', 0, 640)]
    const routes = planCanvasEdgeRoutes(
      [
        { id: 'far-edge', sourceKey: 'top', targetKey: 'far' },
        { id: 'loop', sourceKey: 'bottom', targetKey: 'top' },
      ],
      boxes,
    )
    // loop 纵向跨度 320 比 far-edge 跨度 528 更近，先占 248
    expect(routes.get('loop')).toEqual({ laneX: 248 })
    expect(routes.get('far-edge')).toEqual({ laneX: 262 })
  })

  it('回环（目标在来源上方）一律绕主列右侧通道', () => {
    const boxes = [box('top', 0, 0), box('bottom', 0, 160)]
    const routes = planCanvasEdgeRoutes(
      [{ id: 'loop', sourceKey: 'bottom', targetKey: 'top' }],
      boxes,
    )
    expect(routes.get('loop')).toEqual({ laneX: 248 })
  })

  it('目标顶边高于来源底边（上下重叠）时也绕行', () => {
    const boxes = [box('s', 0, 0), box('overlap', 0, 100)]
    const routes = planCanvasEdgeRoutes(
      [{ id: 'overlap', sourceKey: 's', targetKey: 'overlap' }],
      boxes,
    )
    expect(routes.get('overlap')).toEqual({ laneX: 248 })
  })

  it('异常列卡片不改变主列右侧通道基准位', () => {
    const boxes = [
      box('s', 0, 0),
      box('middle', 0, 160),
      box('t', 0, 320),
      box('blocked', 320, 320, 224, 112, 'exception'),
    ]
    const routes = planCanvasEdgeRoutes([{ id: 'e', sourceKey: 's', targetKey: 't' }], boxes)
    // 主列最右缘仍是 224，异常列即使在同一行也不把通道推到最右侧
    expect(routes.get('e')).toEqual({ laneX: 248 })
  })

  it('走廊里与来源/目标不交叠的卡片不触发绕行', () => {
    const cases: CanvasNodeBox[] = [
      // 在走廊右侧：x 不满足小于右边界
      box('right', 300, 160),
      // 在走廊左侧：x + width 不满足大于左边界
      box('left', -224, 160),
      // 在走廊下方：y 不满足小于下边界（与目标顶边齐平）
      box('below', 0, 320),
      // 在走廊上方：y + height 不满足大于上边界（与来源底边齐平）
      box('above', 0, 0, 224, 112),
    ]
    for (const extra of cases) {
      const routes = planCanvasEdgeRoutes(
        [{ id: 'e', sourceKey: 's', targetKey: 't' }],
        [...base, extra],
      )
      expect(routes.get('e')).toEqual({ laneX: null })
    }
  })

  it('走廊里有卡片与来源目标都不同且相交时绕行', () => {
    const routes = planCanvasEdgeRoutes(
      [{ id: 'e', sourceKey: 's', targetKey: 't' }],
      [...base, box('middle', 0, 160)],
    )
    expect(routes.get('e')).toEqual({ laneX: 248 })
  })

  it('异常列卡片夹在走廊里时也只占主列右侧通道', () => {
    const routes = planCanvasEdgeRoutes(
      [{ id: 'e', sourceKey: 's', targetKey: 't' }],
      [
        box('s', 0, 0),
        box('blocked', 320, 160, 224, 112, 'exception'),
        box('t', 320, 320, 224, 112, 'exception'),
      ],
    )
    expect(routes.get('e')).toEqual({ laneX: 248 })
  })

  it('找不到来源或目标的连线不绕行', () => {
    const routes = planCanvasEdgeRoutes(
      [
        { id: 'no-source', sourceKey: 'ghost', targetKey: 't' },
        { id: 'no-target', sourceKey: 's', targetKey: 'ghost' },
      ],
      base,
    )
    expect(routes.get('no-source')).toEqual({ laneX: null })
    expect(routes.get('no-target')).toEqual({ laneX: null })
  })
})

describe('画布场景（主流程 + 右侧已阻塞旁路）', () => {
  it('通道数在列间距容量内时已阻塞不右移，失败线走主流程右侧通道', () => {
    const stages = withBuiltinStages([agent('第一步'), agent('第二步'), agent('第三步')])
    const scene = planCanvasScene(stages, [
      { id: 'jump', sourceKey: 'stage:1', targetKey: 'stage:3' },
    ])
    // 主流程右缘：底部并排的已取消右缘 136 + 224 = 360；已阻塞在 360 + 96 = 456
    const exceptionX = 456
    const baseLaneX = 360 + 24
    expect(scene.layout.slots.find((slot) => slot.column === 'exception')!.position.x).toBe(
      exceptionX,
    )
    expect(scene.routes.get('jump')).toEqual({ laneX: baseLaneX })
    expect(scene.boxes.find((item) => item.key === 'builtin:blocked')).toMatchObject({
      x: exceptionX,
      column: 'exception',
    })
  })

  it('通道数超出列间距容量时已阻塞整体右移，通道仍紧贴主流程右侧且不压已阻塞卡片', () => {
    const stages = withBuiltinStages([
      agent('S1'),
      agent('S2'),
      agent('S3'),
      agent('S4'),
      agent('S5'),
      agent('S6'),
    ])
    const scene = planCanvasScene(stages, [
      { id: 'f1', sourceKey: 'stage:1', targetKey: 'builtin:blocked' },
      { id: 'f2', sourceKey: 'stage:2', targetKey: 'builtin:blocked' },
      { id: 'f3', sourceKey: 'stage:3', targetKey: 'builtin:blocked' },
      { id: 'f4', sourceKey: 'stage:4', targetKey: 'builtin:blocked' },
      { id: 'f5', sourceKey: 'stage:5', targetKey: 'builtin:blocked' },
      { id: 'loop', sourceKey: 'stage:6', targetKey: 'stage:1' },
    ])
    // 主流程：待办 + 6 个自建共 7 行，底部第 8 行并排已完成/已取消；已阻塞初始 x=360+96=456
    const blocked = scene.layout.slots.find((slot) => slot.key === 'builtin:blocked')!
    expect(blocked.position.x).toBe(466)
    expect(scene.layout.slots.find((slot) => slot.key === 'builtin:done')!.position).toEqual({
      x: -136,
      y: 1120,
    })
    expect(scene.layout.slots.find((slot) => slot.key === 'builtin:cancelled')!.position).toEqual({
      x: 136,
      y: 1120,
    })
    expect(scene.layout.slots.find((slot) => slot.key === 'stage:1')!.position).toEqual({
      x: 0,
      y: CANVAS_LAYOUT.nodeHeight + CANVAS_LAYOUT.rowGap,
    })
    // 五条失败线按离已阻塞由近到远占 384..440，回环占最外侧 454，离已阻塞左缘 466 留 12 空隙
    expect(scene.routes.get('f3')).toEqual({ laneX: 384 })
    expect(scene.routes.get('f2')).toEqual({ laneX: 398 })
    expect(scene.routes.get('f4')).toEqual({ laneX: 412 })
    expect(scene.routes.get('f1')).toEqual({ laneX: 426 })
    expect(scene.routes.get('f5')).toEqual({ laneX: 440 })
    expect(scene.routes.get('loop')).toEqual({ laneX: 454 })
    expect(scene.boxes.find((item) => item.key === 'builtin:blocked')!.x).toBe(466)
  })

  it('没有已阻塞旁路或没有需要绕行的连线时不做旁路偏移', () => {
    const bare = planCanvasScene(
      [agent('A'), agent('B')],
      [{ id: 'loop', sourceKey: 'stage:1', targetKey: 'stage:0' }],
    )
    expect(bare.routes.get('loop')).toEqual({ laneX: 248 })

    const direct = planCanvasScene(withBuiltinStages([agent('A')]), [])
    expect(direct.routes.size).toBe(0)
    expect(direct.layout.slots.find((slot) => slot.column === 'exception')!.position.x).toBe(456)
  })
})

describe('绕行通道折线', () => {
  it('从来源出口下到行间空隙，经右侧通道下行，再回到目标顶部入口', () => {
    expect(laneEdgePath(112, 272, 112, 640, 272)).toBe(
      'M 112,272 L 112,284 Q 112,296 124,296 L 260,296 Q 272,296 272,308 L 272,604 Q 272,616 260,616 L 124,616 Q 112,616 112,628 L 112,640',
    )
  })

  it('回环沿同一条通道折返向上，最后从上方进入目标顶部', () => {
    expect(laneEdgePath(112, 432, 112, 160, 286)).toBe(
      'M 112,432 L 112,444 Q 112,456 124,456 L 274,456 Q 286,456 286,444 L 286,148 Q 286,136 274,136 L 124,136 Q 112,136 112,148 L 112,160',
    )
  })

  it('纵向通道长度为零时退化为水平直线，不产生圆角', () => {
    expect(laneEdgePath(56, 112, 112, 160, 272)).toBe(
      'M 56,112 L 56,124 Q 56,136 68,136 L 272,136 L 272,136 L 124,136 Q 112,136 112,148 L 112,160',
    )
  })
})

describe('连线标签定位', () => {
  it('绕行连线的标签贴在所属通道上，按顺序在中点上下错开', () => {
    const source = { x: 0, y: 160 }
    const target = { x: 56, y: 1120 }
    for (const [index, y] of [
      [0, 682],
      [1, 696],
      [2, 710],
    ] as const) {
      expect(edgeLabelPoint(source, target, index, { laneX: 272 })).toEqual({ x: 272, y })
    }
  })

  it('直达连线标签在竖直中点，按顺序在 -14 / 0 / +14 间横向错开', () => {
    const source = { x: 0, y: 0 }
    const target = { x: 0, y: 400 }
    const direct = { laneX: null }
    expect(edgeLabelPoint(source, target, 0, direct)).toEqual({
      x: 98,
      y: 256,
    })
    expect(edgeLabelPoint(source, target, 1, direct)).toEqual({
      x: 112,
      y: 256,
    })
    expect(edgeLabelPoint(source, target, 2, direct)).toEqual({ x: 126, y: 256 })
    expect(edgeLabelPoint(source, target, 3, direct)).toEqual({ x: 98, y: 256 })
  })

  it('横向错开的卡片之间标签取两端卡片中心的水平中点', () => {
    expect(edgeLabelPoint({ x: 0, y: 0 }, { x: 100, y: 400 }, 1, { laneX: null })).toEqual({
      x: 162,
      y: 256,
    })
  })
})
