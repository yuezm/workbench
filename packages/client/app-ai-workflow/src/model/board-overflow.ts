/** 看板横向溢出测算：只算「完全在视口外」的阶段，部分露出交给边缘渐隐提示 */
export interface BoardStageSpan {
  left: number
  right: number
  /** 该阶段列当前卡片数（用于提示被挡在屏外的任务量） */
  cards: number
}

export interface BoardOverflow {
  hiddenLeft: number
  hiddenLeftCards: number
  hiddenRight: number
  hiddenRightCards: number
}

export const EMPTY_BOARD_OVERFLOW: BoardOverflow = {
  hiddenLeft: 0,
  hiddenLeftCards: 0,
  hiddenRight: 0,
  hiddenRightCards: 0,
}

/**
 * 视口宽度为 0（首帧未布局、jsdom）时按无溢出处理；
 * 距边不足 `edge` 像素的算完全在屏外，避免亚像素抖动让提示闪烁。
 */
export function computeBoardOverflow(
  viewport: { left: number; right: number },
  stages: readonly BoardStageSpan[],
  edge = 1,
): BoardOverflow {
  if (viewport.right - viewport.left <= 0) return EMPTY_BOARD_OVERFLOW
  let hiddenLeft = 0
  let hiddenLeftCards = 0
  let hiddenRight = 0
  let hiddenRightCards = 0
  for (const stage of stages) {
    if (stage.right <= viewport.left + edge) {
      hiddenLeft += 1
      hiddenLeftCards += stage.cards
    } else if (stage.left >= viewport.right - edge) {
      hiddenRight += 1
      hiddenRightCards += stage.cards
    }
  }
  return { hiddenLeft, hiddenLeftCards, hiddenRight, hiddenRightCards }
}

/** 溢出结果是否与上一帧一致（避免滚动时每像素都触发重渲染） */
export function boardOverflowKey(overflow: BoardOverflow): string {
  return `${overflow.hiddenLeft}:${overflow.hiddenLeftCards}:${overflow.hiddenRight}:${overflow.hiddenRightCards}`
}
