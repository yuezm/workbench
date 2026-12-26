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

  it('边缘带与步长可配置；窄看板按半宽收窄边缘带避免左右重叠', () => {
    expect(dragScrollDelta({ x: 150, y: 250 }, viewport, 100, 5)).toBe(-5)
    expect(dragScrollDelta({ x: 650, y: 250 }, viewport, 100, 5)).toBe(5)
    const narrow = { left: 100, right: 200, top: 0, bottom: 100 }
    expect(dragScrollDelta({ x: 140, y: 50 }, narrow)).toBe(-18)
    expect(dragScrollDelta({ x: 150, y: 50 }, narrow)).toBe(0)
    expect(dragScrollDelta({ x: 160, y: 50 }, narrow)).toBe(18)
  })
})
