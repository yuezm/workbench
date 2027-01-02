/** 画布连线几何：绕障通道路由、绕行路径与连线标签共用的纯计算，与 React Flow 渲染无关。 */
import type { StageInput } from '@workbench/protocol/entities'
import {
  CANVAS_LAYOUT,
  layoutCanvas,
  shiftCanvasExceptionColumn,
  type CanvasColumn,
  type CanvasEdge,
  type CanvasLayout,
} from './canvas'

export interface CanvasPoint {
  x: number
  y: number
}

export interface CanvasNodeBox {
  key: string
  x: number
  y: number
  width: number
  height: number
  column: CanvasColumn
}

/** 单条连线的路由：走两列之间的绕行通道时为该通道的 x；直达时为 null。 */
export interface CanvasEdgeRoute {
  laneX: number | null
}

/** 整张画布的布局、节点矩形与连线路由（异常列会按通道数自动右移让位）。 */
export interface CanvasScene {
  layout: CanvasLayout
  boxes: CanvasNodeBox[]
  routes: Map<string, CanvasEdgeRoute>
}

/** 通道与主列卡片右缘的间距、相邻通道的间隔、进出卡片的竖直引线段长度。 */
const LANE_OFFSET = 24
const LANE_SPACING = 14
const LANE_STUB = CANVAS_LAYOUT.rowGap / 2
/** 最外侧通道与异常列卡片左缘至少留出的空隙。 */
const EXCEPTION_LANE_CLEARANCE = 12
const CORNER_RADIUS = 12
/** 同列相邻标签错开，避免竖直连线多时标签叠在一起。 */
const LABEL_SPREAD_STEP = 14

/** 所有阶段卡片的矩形，供绕行判断与通道分配共用。 */
export function canvasNodeBoxes(layout: CanvasLayout): CanvasNodeBox[] {
  return layout.slots.map((slot) => ({
    key: slot.key,
    x: slot.position.x,
    y: slot.position.y,
    width: CANVAS_LAYOUT.nodeWidth,
    height: CANVAS_LAYOUT.nodeHeight,
    column: slot.column,
  }))
}

function rectsOverlap(
  box: CanvasNodeBox,
  left: number,
  top: number,
  right: number,
  bottom: number,
): boolean {
  return box.x < right && box.x + box.width > left && box.y < bottom && box.y + box.height > top
}

/**
 * 连线是否必须绕行：目标顶边不高于来源底边（回环或上下重叠）时，直达会压过卡片；
 * 目标在下方时，来源与目标之间的卡片列走廊里只要夹着别的卡片，直达就会从中间穿过。
 */
function edgeNeedsLane(
  source: CanvasNodeBox,
  target: CanvasNodeBox,
  boxes: readonly CanvasNodeBox[],
): boolean {
  const top = source.y + source.height
  const bottom = target.y
  if (bottom <= top) return true
  const left = Math.min(source.x, target.x)
  const right = Math.max(source.x + source.width, target.x + target.width)
  return boxes.some(
    (box) =>
      box.key !== source.key &&
      box.key !== target.key &&
      rectsOverlap(box, left, top, right, bottom),
  )
}

/** 主流程卡片最右缘（含底部终点），通道基准位在主流程右侧而非旁路列右侧。 */
function mainColumnRight(boxes: readonly CanvasNodeBox[]): number {
  let right = 0
  for (const box of boxes) {
    if (box.column === 'main') right = Math.max(right, box.x + box.width)
  }
  return right
}

/**
 * 给整张图的连线分配路由：需要绕行的连线各占一条两列之间的通道（互不重叠），
 * 通道基准位在主列卡片右侧；同一目标的连线按离目标由近到远分配由内到外的通道，
 * 避免多条失败线汇入已阻塞时横臂与已有通道竖段交叉。
 */
export function planCanvasEdgeRoutes(
  edges: readonly Pick<CanvasEdge, 'id' | 'sourceKey' | 'targetKey'>[],
  boxes: readonly CanvasNodeBox[],
): Map<string, CanvasEdgeRoute> {
  const byKey = new Map(boxes.map((box) => [box.key, box]))
  const baseLaneX = mainColumnRight(boxes) + LANE_OFFSET
  const routes = new Map<string, CanvasEdgeRoute>()
  const groups = new Map<string, Array<{ id: string; verticalGap: number }>>()
  for (const edge of edges) {
    const source = byKey.get(edge.sourceKey)
    const target = byKey.get(edge.targetKey)
    if (source === undefined || target === undefined || !edgeNeedsLane(source, target, boxes)) {
      routes.set(edge.id, { laneX: null })
      continue
    }
    const verticalGap = Math.abs(source.y + source.height - target.y)
    const group = groups.get(edge.targetKey) ?? []
    group.push({ id: edge.id, verticalGap })
    groups.set(edge.targetKey, group)
  }
  const orderedGroups = [...groups.values()].sort(
    (a, b) =>
      Math.min(...a.map((item) => item.verticalGap)) -
      Math.min(...b.map((item) => item.verticalGap)),
  )
  let laneCount = 0
  for (const group of orderedGroups) {
    group.sort((a, b) => a.verticalGap - b.verticalGap)
    for (const item of group) {
      routes.set(item.id, { laneX: baseLaneX + laneCount * LANE_SPACING })
      laneCount += 1
    }
  }
  return routes
}

/** 通道数超过初始列间距能容纳的数量时，旁路「已阻塞」需要右移的距离。 */
function exceptionColumnShift(layout: CanvasLayout, laneCount: number): number {
  const firstException = layout.slots.find((slot) => slot.column === 'exception')
  if (firstException === undefined || laneCount === 0) return 0
  const mainRight = layout.slots
    .filter((slot) => slot.column === 'main')
    .reduce((max, slot) => Math.max(max, slot.position.x + CANVAS_LAYOUT.nodeWidth), 0)
  const outermostLaneX = mainRight + LANE_OFFSET + (laneCount - 1) * LANE_SPACING
  const requiredX = outermostLaneX + EXCEPTION_LANE_CLEARANCE
  return Math.max(0, requiredX - firstException.position.x)
}

/**
 * 组合布局、节点矩形与连线路由：先按基准列距排通道，通道会压到异常列时把异常列右移，
 * 再按新矩形重算路由（路由只依赖主列与目标是否被挡，通道 x 不随异常列移动）。
 */
export function planCanvasScene(
  stages: readonly StageInput[],
  edges: readonly Pick<CanvasEdge, 'id' | 'sourceKey' | 'targetKey'>[],
): CanvasScene {
  const baseLayout = layoutCanvas(stages)
  const baseBoxes = canvasNodeBoxes(baseLayout)
  const baseRoutes = planCanvasEdgeRoutes(edges, baseBoxes)
  const laneCount = [...baseRoutes.values()].filter((route) => route.laneX !== null).length
  const shift = exceptionColumnShift(baseLayout, laneCount)
  if (shift === 0) return { layout: baseLayout, boxes: baseBoxes, routes: baseRoutes }
  const layout = shiftCanvasExceptionColumn(baseLayout, shift)
  const boxes = canvasNodeBoxes(layout)
  return { layout, boxes, routes: planCanvasEdgeRoutes(edges, boxes) }
}

/** 正交折线逐拐角倒圆；共线或重复点直接连线，不产生拐角。 */
function roundedOrthogonalPath(points: readonly CanvasPoint[], radius: number): string {
  const [start, ...rest] = points
  let d = `M ${start.x},${start.y}`
  for (let i = 0; i < rest.length; i += 1) {
    const at = rest[i]
    const next = rest[i + 1]
    if (next === undefined) {
      d += ` L ${at.x},${at.y}`
      continue
    }
    const prev = i === 0 ? start : rest[i - 1]
    const inX = at.x - prev.x
    const inY = at.y - prev.y
    const outX = next.x - at.x
    const outY = next.y - at.y
    if (inX * outY === inY * outX) {
      d += ` L ${at.x},${at.y}`
      continue
    }
    const inLen = Math.hypot(inX, inY)
    const outLen = Math.hypot(outX, outY)
    const r = Math.min(radius, inLen / 2, outLen / 2)
    d += ` L ${at.x - (inX / inLen) * r},${at.y - (inY / inLen) * r} Q ${at.x},${at.y} ${at.x + (outX / outLen) * r},${at.y + (outY / outLen) * r}`
  }
  return d
}

/**
 * 绕行连线：从来源出口先走行间空隙下/上到通道起点，横穿进右侧独立通道，沿通道到目标上方空隙，
 * 再横穿回目标顶部入口。回环（目标在上方）走同一折线向上，路径对方向无假设。
 */
export function laneEdgePath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  laneX: number,
): string {
  const laneStartY = sourceY + LANE_STUB
  const laneEndY = targetY - LANE_STUB
  return roundedOrthogonalPath(
    [
      { x: sourceX, y: sourceY },
      { x: sourceX, y: laneStartY },
      { x: laneX, y: laneStartY },
      { x: laneX, y: laneEndY },
      { x: targetX, y: laneEndY },
      { x: targetX, y: targetY },
    ],
    CORNER_RADIUS,
  )
}

export function edgeLabelPoint(
  source: CanvasPoint,
  target: CanvasPoint,
  index: number,
  route: CanvasEdgeRoute,
): CanvasPoint {
  const spread = ((index % 3) - 1) * LABEL_SPREAD_STEP
  const sourceY = source.y + CANVAS_LAYOUT.nodeHeight
  const targetY = target.y
  const midY = (sourceY + targetY) / 2
  if (route.laneX !== null) {
    return { x: route.laneX, y: midY + spread }
  }
  const sourceX = source.x + CANVAS_LAYOUT.nodeWidth / 2
  const targetX = target.x + CANVAS_LAYOUT.nodeWidth / 2
  return { x: (sourceX + targetX) / 2 + spread, y: midY }
}
