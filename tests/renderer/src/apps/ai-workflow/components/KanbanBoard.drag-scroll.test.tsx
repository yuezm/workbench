import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeKernel } from '../../../../shell/fake-kernel'
import {
  frameCount,
  installDragRaf,
  runFrame,
  setupKanbanDrag,
  startKanbanDragAtRightEdge,
} from '../../../../kanban-drag-harness'

beforeEach(() => {
  installFakeKernel()
  installDragRaf()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('KanbanBoard 拖动时横向自动滚动', () => {
  it('拖动卡片贴近看板左右边缘才自动横向滚动，指针在中间或看板外不滚', () => {
    const { scroller } = setupKanbanDrag()
    const card = screen.getByLabelText('任务：卡片任务')
    const target = screen.getByRole('group', { name: '阶段：待办' })
    fireEvent.dragStart(card)

    // 还没出现落点坐标：不滚也不排帧
    expect(frameCount()).toBe(0)
    runFrame()
    expect(scroller.scrollLeft).toBe(0)

    // 右缘内：持续按住逐帧向右滚（连续两次 dragover 不重复排帧）
    fireEvent.dragOver(target, { clientX: 660, clientY: 250 })
    fireEvent.dragOver(target, { clientX: 660, clientY: 250 })
    expect(frameCount()).toBe(1)
    runFrame()
    const afterOneFrame = scroller.scrollLeft
    expect(afterOneFrame).toBeGreaterThan(0)
    runFrame()
    expect(scroller.scrollLeft).toBeGreaterThan(afterOneFrame)

    // 看板中部：不滚，也不再排帧；再次进入边缘带时恢复滚动
    const atMiddle = scroller.scrollLeft
    fireEvent.dragOver(target, { clientX: 400, clientY: 250 })
    runFrame()
    expect(scroller.scrollLeft).toBe(atMiddle)
    runFrame()
    expect(frameCount()).toBe(0)
    fireEvent.dragOver(target, { clientX: 400, clientY: 250 })
    expect(frameCount()).toBe(0)
    fireEvent.dragOver(target, { clientX: 660, clientY: 250 })
    runFrame()
    expect(scroller.scrollLeft).toBeGreaterThan(atMiddle)

    // 纵向在看板外（归档区）：不滚
    const afterResume = scroller.scrollLeft
    fireEvent.dragOver(screen.getByRole('group', { name: '归档区' }), {
      clientX: 660,
      clientY: 500,
    })
    runFrame()
    expect(scroller.scrollLeft).toBe(afterResume)

    // 左缘内：向左滚
    fireEvent.dragOver(target, { clientX: 140, clientY: 250 })
    runFrame()
    expect(scroller.scrollLeft).toBeLessThan(afterResume)
  })

  it('看板没有横向溢出时不启动自动滚动循环', () => {
    const { scroller } = setupKanbanDrag({ scrollWidth: 600, clientWidth: 600 })
    fireEvent.dragStart(screen.getByLabelText('任务：卡片任务'))
    fireEvent.dragOver(screen.getByRole('group', { name: '阶段：待办' }), {
      clientX: 660,
      clientY: 250,
    })
    runFrame()
    runFrame()
    expect(scroller.scrollLeft).toBe(0)
    expect(frameCount()).toBe(0)
  })

  it('同一实例第二次拖动重新挂载循环与监听', () => {
    const { scroller } = setupKanbanDrag()
    const card = screen.getByLabelText('任务：卡片任务')
    const target = screen.getByRole('group', { name: '阶段：待办' })

    fireEvent.dragStart(card)
    fireEvent.dragOver(target, { clientX: 660, clientY: 250 })
    runFrame()
    const first = scroller.scrollLeft
    expect(first).toBeGreaterThan(0)
    fireEvent.dragEnd(card)
    runFrame()
    expect(scroller.scrollLeft).toBe(first)

    fireEvent.dragStart(card)
    fireEvent.dragOver(target, { clientX: 140, clientY: 250 })
    runFrame()
    expect(scroller.scrollLeft).toBeLessThan(first)
    fireEvent.dragEnd(card)
    expect(frameCount()).toBe(0)
  })

  it('拖动结束或组件卸载后移除 window 监听并取消 rAF，不再横向滚动', () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame')
    const trackedTypes = ['dragover', 'dragleave', 'drop', 'dragend', 'blur']

    const first = startKanbanDragAtRightEdge()
    runFrame()
    const scrolled = first.scroller.scrollLeft
    expect(scrolled).toBeGreaterThan(0)
    fireEvent.dragEnd(first.card)
    runFrame()
    expect(first.scroller.scrollLeft).toBe(scrolled)
    expect(frameCount()).toBe(0)
    expect(frameCount()).toBe(0)

    // 卸载后派发 window dragover 也不应留下任何排帧或滚动
    first.unmount()
    fireEvent.dragOver(window, { clientX: 660, clientY: 250 })
    expect(frameCount()).toBe(0)
    runFrame()
    expect(first.scroller.scrollLeft).toBe(scrolled)

    const added = addSpy.mock.calls.filter(([type]) => trackedTypes.includes(String(type)))
    expect(added.map(([type]) => String(type)).sort()).toEqual([...trackedTypes].sort())
    for (const [type, fn] of added) {
      expect(removeSpy).toHaveBeenCalledWith(type, fn)
    }
    expect(cancelSpy).toHaveBeenCalled()
  })
})
