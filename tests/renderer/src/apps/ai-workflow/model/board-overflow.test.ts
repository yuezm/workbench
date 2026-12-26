import { describe, expect, it } from 'vitest'
import {
  boardOverflowKey,
  computeBoardOverflow,
  EMPTY_BOARD_OVERFLOW,
  type BoardStageSpan,
} from '@workbench/client-app-ai-workflow/model/board-overflow'

const span = (left: number, cards = 0): BoardStageSpan => ({ left, right: left + 256, cards })

describe('computeBoardOverflow', () => {
  it('视口宽度为 0（首帧未布局、jsdom）按无溢出处理', () => {
    expect(computeBoardOverflow({ left: 0, right: 0 }, [span(0, 2)])).toBe(EMPTY_BOARD_OVERFLOW)
    expect(computeBoardOverflow({ left: 100, right: 50 }, [span(0, 2)])).toBe(EMPTY_BOARD_OVERFLOW)
  })

  it('部分露出不算屏外：只统计完全在左 / 右侧的阶段并累加卡数', () => {
    // 视口 [400, 900]：列 100-356 完全在左；372-628、644-900 可见；916-1172 完全在右
    const stages = [span(100, 2), span(372, 1), span(644, 3), span(916, 4)]
    expect(computeBoardOverflow({ left: 400, right: 900 }, stages)).toEqual({
      hiddenLeft: 1,
      hiddenLeftCards: 2,
      hiddenRight: 1,
      hiddenRightCards: 4,
    })
  })

  it('距边不足 edge 的按可见处理，避免亚像素抖动让提示闪烁', () => {
    // 左列 right=102 与视口 left=100 差 2 > edge=1；右列 left=643 距 right=900 还远
    expect(computeBoardOverflow({ left: 100, right: 900 }, [span(-154), span(643)])).toEqual(
      EMPTY_BOARD_OVERFLOW,
    )
    // 自定义 edge=2：右列 left=898 与 right=900 差 2 → 算完全在右
    expect(computeBoardOverflow({ left: 100, right: 900 }, [span(898)], 2)).toEqual({
      hiddenLeft: 0,
      hiddenLeftCards: 0,
      hiddenRight: 1,
      hiddenRightCards: 0,
    })
  })
})

describe('boardOverflowKey', () => {
  it('四个字段任意一个不同 key 就不同，全同则一致', () => {
    const base = { hiddenLeft: 1, hiddenLeftCards: 2, hiddenRight: 3, hiddenRightCards: 4 }
    expect(boardOverflowKey(base)).toBe(boardOverflowKey({ ...base }))
    expect(boardOverflowKey({ ...base, hiddenLeft: 9 })).not.toBe(boardOverflowKey(base))
    expect(boardOverflowKey({ ...base, hiddenLeftCards: 9 })).not.toBe(boardOverflowKey(base))
    expect(boardOverflowKey({ ...base, hiddenRight: 9 })).not.toBe(boardOverflowKey(base))
    expect(boardOverflowKey({ ...base, hiddenRightCards: 9 })).not.toBe(boardOverflowKey(base))
  })
})
