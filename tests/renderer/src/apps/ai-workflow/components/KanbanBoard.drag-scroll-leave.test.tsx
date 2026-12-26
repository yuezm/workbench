import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import { KanbanBoard } from '@workbench/client-app-ai-workflow/components/KanbanBoard'
import { installFakeKernel } from '../../../../shell/fake-kernel'

function stage(
  id: string,
  name: string,
  position: number,
  entryMode: WorkflowStage['entryMode'],
): WorkflowStage {
  return {
    id,
    workflowId: 'w',
    name,
    position,
    entryMode,
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
  }
}

const wf: WorkflowWithStages = {
  id: 'w',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [stage('s0', '待办', 0, 'none'), stage('s1', '审核', 1, 'user')],
}

const task: Task = {
  id: 't1',
  title: '卡片任务',
  description: '',
  workflowId: 'w',
  projectId: 'p1',
  currentStageId: 's1',
  archivedAt: null,
  origin: 'manual',
  ruleId: null,
  externalRef: null,
  labels: [],
  threadId: null,
  parentTaskId: null,
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  createdAt: 't',
  updatedAt: 't',
}

function boardRect(left: number, right: number, top: number, bottom: number): DOMRect {
  return {
    left,
    right,
    top,
    bottom,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    toJSON: () => ({}),
  } as DOMRect
}

let frames: Map<number, FrameRequestCallback>
let nextFrameId: number

function runFrame(): void {
  const pending = [...frames.values()]
  frames.clear()
  for (const callback of pending) callback(0)
}

function setup(): { scroller: HTMLElement; unmount: () => void } {
  const view = render(
    <KanbanBoard
      workflow={wf}
      tasks={[task]}
      onMoveToStage={vi.fn()}
      onArchiveTask={vi.fn()}
      onNewTask={vi.fn()}
    />,
  )
  const scroller = document.querySelector('[data-board-scroller]') as HTMLElement
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(boardRect(100, 700, 50, 450))
  return { scroller, unmount: view.unmount }
}

function startDragAtRightEdge(): {
  target: HTMLElement
  scroller: HTMLElement
  unmount: () => void
} {
  const { scroller, unmount } = setup()
  const card = screen.getByLabelText('任务：卡片任务')
  const target = screen.getByRole('group', { name: '阶段：待办' })
  fireEvent.dragStart(card)
  fireEvent.dragOver(target, { clientX: 660, clientY: 250 })
  return { target, scroller, unmount }
}

beforeEach(() => {
  installFakeKernel()
  frames = new Map()
  nextFrameId = 0
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    nextFrameId += 1
    frames.set(nextFrameId, callback)
    return nextFrameId
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('KanbanBoard 拖动自动滚动：指针离开窗口后停滚', () => {
  // Chromium 在指针静止时不会周期派发 dragover（只在鼠标移动/松手时派发），
  // 因此持续按住边缘必须继续滚，不能靠“多久没 dragover”判停。
  it('指针停在边缘带不动（没有新的 dragover）仍持续逐帧滚动', () => {
    const { scroller } = startDragAtRightEdge()
    runFrame()
    const afterFirstFrame = scroller.scrollLeft
    expect(afterFirstFrame).toBeGreaterThan(0)

    for (let i = 0; i < 5; i += 1) runFrame()
    expect(scroller.scrollLeft).toBe(afterFirstFrame + 5 * 18)
  })

  it('拖出浏览器窗口（dragleave relatedTarget 为 null）后立即停止滚动，看板内 dragleave 不清坐标', () => {
    const { target, scroller } = startDragAtRightEdge()
    runFrame()
    const scrolled = scroller.scrollLeft
    expect(scrolled).toBeGreaterThan(0)

    // 看板内部元素间移动：relatedTarget 非空，坐标保留继续滚
    fireEvent(document.body, new MouseEvent('dragleave', { bubbles: true, relatedTarget: target }))
    runFrame()
    expect(scroller.scrollLeft).toBeGreaterThan(scrolled)

    // 拖出浏览器视口：relatedTarget 为 null，清空坐标
    const beforeWindowLeave = scroller.scrollLeft
    fireEvent(document.body, new MouseEvent('dragleave', { bubbles: true }))
    runFrame()
    expect(scroller.scrollLeft).toBe(beforeWindowLeave)
    runFrame()
    expect(scroller.scrollLeft).toBe(beforeWindowLeave)
  })

  it('window drop 与 dragend 都会清空坐标停止滚动', () => {
    const first = startDragAtRightEdge()
    runFrame()
    const scrolled = first.scroller.scrollLeft
    expect(scrolled).toBeGreaterThan(0)
    fireEvent.drop(document.body)
    runFrame()
    expect(first.scroller.scrollLeft).toBe(scrolled)
    first.unmount()

    const second = startDragAtRightEdge()
    runFrame()
    const scrolledAgain = second.scroller.scrollLeft
    expect(scrolledAgain).toBeGreaterThan(0)
    fireEvent.dragEnd(document.body)
    runFrame()
    expect(second.scroller.scrollLeft).toBe(scrolledAgain)
    second.unmount()
  })
})
