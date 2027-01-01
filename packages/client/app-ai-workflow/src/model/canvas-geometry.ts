/** 画布连线几何：回环弧线与连线标签共用的纯计算，与 React Flow 渲染无关。 */
import type { CanvasEdge } from './canvas'
import { CANVAS_LAYOUT } from './canvas'

export interface CanvasPoint {
  x: number
  y: number
}

const LOOP_LIFT_MIN = 72
const LOOP_LIFT_MAX = 120
const LOOP_LIFT_RATIO = 0.25
const LOOP_BEND_MIN = 48
/** 标签与弧顶的间距，避免压住描边。 */
const LOOP_LABEL_GAP = 12
/** 同列相邻标签错开，避免水平连线多时标签叠在一起。 */
const LABEL_SPREAD_STEP = 14

/** 回环抬升量按水平跨度取比例并夹在上下限内；路径与标签共用同一值，改一处两边同步。 */
export function loopLift(sourceX: number, targetX: number): number {
  return Math.max(
    LOOP_LIFT_MIN,
    Math.min(LOOP_LIFT_MAX, Math.abs(sourceX - targetX) * LOOP_LIFT_RATIO),
  )
}

export function loopPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
): string {
  const lift = loopLift(sourceX, targetX)
  const bend = Math.max(LOOP_BEND_MIN, Math.abs(sourceX - targetX) / 2)
  return `M ${sourceX},${sourceY} C ${sourceX + bend},${sourceY - lift} ${targetX - bend},${targetY - lift} ${targetX},${targetY}`
}

export function edgeLabelPoint(
  edge: Pick<CanvasEdge, 'kind'>,
  source: CanvasPoint,
  target: CanvasPoint,
  index: number,
): CanvasPoint {
  const sourceX = source.x + CANVAS_LAYOUT.nodeWidth
  const sourceY = source.y + CANVAS_LAYOUT.nodeHeight / 2
  const targetX = target.x
  const targetY = target.y + CANVAS_LAYOUT.nodeHeight / 2
  if (edge.kind === 'loop') {
    return {
      x: (sourceX + targetX) / 2,
      y: Math.min(sourceY, targetY) - loopLift(sourceX, targetX) - LOOP_LABEL_GAP,
    }
  }
  const spread = ((index % 3) - 1) * LABEL_SPREAD_STEP
  return {
    x: (sourceX + targetX) / 2,
    y: (sourceY + targetY) / 2 + spread,
  }
}
