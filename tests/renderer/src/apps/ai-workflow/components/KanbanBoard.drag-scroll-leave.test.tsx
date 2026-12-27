import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeKernel } from '../../../../shell/fake-kernel'
import {
  installDragRaf,
  runFrame,
  startKanbanDragAtRightEdge,
} from '../../../../kanban-drag-harness'

function mockElementFromPoint(hit: Element | null): void {
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: vi.fn(() => hit),
  })
}

beforeEach(() => {
  installFakeKernel()
  installDragRaf()
})

afterEach(() => {
  Reflect.deleteProperty(document, 'elementFromPoint')
  vi.restoreAllMocks()
})

describe('KanbanBoard 拖动自动滚动：落点同步与停止条件', () => {
  // Chromium 在指针静止时不会周期派发 dragover（只在鼠标移动/松手时派发），
  // 因此持续按住边缘必须继续滚，不能靠“多久没 dragover”判停。
  it('指针停在边缘带不动（没有新的 dragover）仍持续逐帧滚动', () => {
    const { scroller } = startKanbanDragAtRightEdge()
    runFrame()
    const afterFirstFrame = scroller.scrollLeft
    expect(afterFirstFrame).toBeGreaterThan(0)

    for (let i = 0; i < 5; i += 1) runFrame()
    expect(scroller.scrollLeft).toBe(afterFirstFrame + 5 * 18)
  })

  it('滚动中指针下命中阶段列子元素时高亮切到该列，随后落点不丢；命中 null 不抛错', () => {
    const { scroller } = startKanbanDragAtRightEdge()
    const todo = screen.getByRole('group', { name: '阶段：待办' })
    const archive = screen.getByRole('group', { name: '归档区' })

    mockElementFromPoint(todo.querySelector('span')!)
    runFrame()
    expect(todo.className).toContain('border-primary/50')

    // 命中归档区：高亮切到归档区，且归档区内部移动不清除高亮
    mockElementFromPoint(archive.querySelector('span')!)
    runFrame()
    expect(archive.className).toContain('border-primary/50')
    fireEvent.dragLeave(archive.querySelector('span')!, { relatedTarget: archive })
    expect(archive.className).toContain('border-primary/50')
    fireEvent.dragLeave(archive, { relatedTarget: document.body })
    expect(archive.className).not.toContain('border-primary/50')

    // 命中 null（指针下无元素）：不报错，原有高亮不被意外覆盖
    mockElementFromPoint(null)
    expect(() => runFrame()).not.toThrow()
    expect(scroller.scrollLeft).toBeGreaterThan(0)
  })

  it('滚到底 clamp 后 scrollLeft 不再变化时不再重复合成 dragenter', () => {
    const { scroller } = startKanbanDragAtRightEdge()
    // jsdom 不会自动 clamp scrollLeft，用 setter 模拟滚到最大值后不再变化
    let left = 0
    vi.spyOn(scroller, 'scrollLeft', 'get').mockImplementation(() => left)
    vi.spyOn(scroller, 'scrollLeft', 'set').mockImplementation((next: number) => {
      left = Math.min(next, 20)
    })
    const target = screen.getByRole('group', { name: '阶段：待办' })
    const targetEnter = vi.fn()
    target.addEventListener('dragenter', targetEnter)
    mockElementFromPoint(target)

    runFrame()
    expect(left).toBe(18)
    expect(targetEnter).toHaveBeenCalledTimes(1)
    runFrame()
    expect(left).toBe(20)
    expect(targetEnter).toHaveBeenCalledTimes(2)
    runFrame()
    runFrame()
    expect(left).toBe(20)
    expect(targetEnter).toHaveBeenCalledTimes(2)
  })

  it('拖出浏览器窗口（窗口坐标越界且 relatedTarget 为 null）后停止滚动，页内 relatedTarget=null 不误停', () => {
    const { target, scroller } = startKanbanDragAtRightEdge()
    runFrame()
    const scrolled = scroller.scrollLeft
    expect(scrolled).toBeGreaterThan(0)

    fireEvent(document.body, new MouseEvent('dragleave', { bubbles: true, relatedTarget: target }))
    runFrame()
    expect(scroller.scrollLeft).toBeGreaterThan(scrolled)

    // 非 Chromium 下 relatedTarget 可能为 null，但坐标仍在窗口内：继续滚
    fireEvent(
      document.body,
      new MouseEvent('dragleave', { bubbles: true, clientX: 660, clientY: 250 }),
    )
    const afterInWindowNull = scroller.scrollLeft
    runFrame()
    expect(scroller.scrollLeft).toBeGreaterThan(afterInWindowNull)

    // 坐标也越出视口（4 条边各验一次）：停滚
    const edges = [
      { clientX: 0, clientY: 250 },
      { clientX: 660, clientY: 0 },
      { clientX: window.innerWidth, clientY: 250 },
      { clientX: 660, clientY: window.innerHeight },
    ]
    for (const pos of edges) {
      const before = scroller.scrollLeft
      fireEvent(document.body, new MouseEvent('dragleave', { bubbles: true, ...pos }))
      runFrame()
      expect(scroller.scrollLeft).toBe(before)
      fireEvent.dragOver(target, { clientX: 660, clientY: 250 })
      runFrame()
      expect(scroller.scrollLeft).toBeGreaterThan(before)
    }
  })

  it('window drop、dragend、window blur 都会停止滚动', () => {
    const events: Array<() => void> = [
      () => fireEvent.drop(document.body),
      () => fireEvent.dragEnd(document.body),
      () => fireEvent.blur(window),
    ]
    for (const end of events) {
      const { scroller, unmount } = startKanbanDragAtRightEdge()
      runFrame()
      const scrolled = scroller.scrollLeft
      expect(scrolled).toBeGreaterThan(0)
      end()
      runFrame()
      expect(scroller.scrollLeft).toBe(scrolled)
      unmount()
    }
  })
})
