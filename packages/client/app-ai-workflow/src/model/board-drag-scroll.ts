/** 拖动卡片时贴住看板左右边缘的自动横向滚动。 */
export const DRAG_SCROLL_EDGE = 64
export const DRAG_SCROLL_STEP = 18

export interface DragScrollViewport {
  left: number
  right: number
  top: number
  bottom: number
}

export interface DragScrollPointer {
  x: number
  y: number
}

/** 返回单帧应滚动的像素（负向左、正向右），0 表示不滚；窄看板按半宽收窄边缘带，避免左右重叠。 */
export function dragScrollDelta(
  pointer: DragScrollPointer,
  viewport: DragScrollViewport,
  edge = DRAG_SCROLL_EDGE,
  step = DRAG_SCROLL_STEP,
): number {
  const { left, right, top, bottom } = viewport
  if (pointer.x < left || pointer.x > right || pointer.y < top || pointer.y > bottom) return 0
  const zone = Math.min(edge, (right - left) / 2)
  if (pointer.x < left + zone) return -step
  if (pointer.x > right - zone) return step
  return 0
}
