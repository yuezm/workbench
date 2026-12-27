// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { dragScrollDelta } from '@workbench/client-app-ai-workflow/model/board-drag-scroll'

const viewport = { left: 100, right: 700, top: 50, bottom: 450 }

describe('dragScrollDelta', () => {
  it('左右边缘带内按固定步长反向 / 正向滚动，中间为 0', () => {
    expect(dragScrollDelta({ x: 100, y: 250 }, viewport)).toBe(-18)
    expect(dragScrollDelta({ x: 163, y: 250 }, viewport)).toBe(-18)
    expect(dragScrollDelta({ x: 164, y: 250 }, viewport)).toBe(0)
    expect(dragScrollDelta({ x: 400, y: 250 }, viewport)).toBe(0)
    expect(dragScrollDelta({ x: 636, y: 250 }, viewport)).toBe(0)
    expect(dragScrollDelta({ x: 637, y: 250 }, viewport)).toBe(18)
    expect(dragScrollDelta({ x: 700, y: 250 }, viewport)).toBe(18)
  })

  it('指针在看板矩形外（含左右与上下）不滚', () => {
    expect(dragScrollDelta({ x: 99, y: 250 }, viewport)).toBe(0)
    expect(dragScrollDelta({ x: 701, y: 250 }, viewport)).toBe(0)
    expect(dragScrollDelta({ x: 400, y: 49 }, viewport)).toBe(0)
    expect(dragScrollDelta({ x: 400, y: 451 }, viewport)).toBe(0)
  })

  it('窄看板按半宽收窄边缘带避免左右重叠', () => {
    const narrow = { left: 100, right: 200, top: 0, bottom: 100 }
    expect(dragScrollDelta({ x: 140, y: 50 }, narrow)).toBe(-18)
    expect(dragScrollDelta({ x: 150, y: 50 }, narrow)).toBe(0)
    expect(dragScrollDelta({ x: 160, y: 50 }, narrow)).toBe(18)
  })

  it('临界宽度 128 / 奇数半宽 / 零宽看板不产生重叠或 NaN', () => {
    const exact = { left: 0, right: 128, top: 0, bottom: 100 }
    expect(dragScrollDelta({ x: 63.9, y: 50 }, exact)).toBe(-18)
    expect(dragScrollDelta({ x: 64, y: 50 }, exact)).toBe(0)
    expect(dragScrollDelta({ x: 64.1, y: 50 }, exact)).toBe(18)

    const odd = { left: 0, right: 125, top: 0, bottom: 100 }
    expect(dragScrollDelta({ x: 62.4, y: 50 }, odd)).toBe(-18)
    expect(dragScrollDelta({ x: 62.5, y: 50 }, odd)).toBe(0)
    expect(dragScrollDelta({ x: 62.6, y: 50 }, odd)).toBe(18)

    const zero = { left: 100, right: 100, top: 0, bottom: 100 }
    expect(dragScrollDelta({ x: 100, y: 50 }, zero)).toBe(0)
    expect(dragScrollDelta({ x: 101, y: 50 }, zero)).toBe(0)
  })
})
