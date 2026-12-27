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

describe('KanbanBoard 拖动时横向自动滚动', () => {
  it('拖动卡片贴近看板左右边缘才自动横向滚动，指针在中间或看板外不滚', () => {
    const { scroller } = setup()
    const card = screen.getByLabelText('任务：卡片任务')
    const target = screen.getByRole('group', { name: '阶段：待办' })
    fireEvent.dragStart(card)

    // 还没出现落点坐标：不滚
    runFrame()
    expect(scroller.scrollLeft).toBe(0)

    // 右缘 40px 内：持续按住逐帧向右滚
    fireEvent.dragOver(target, { clientX: 660, clientY: 250 })
    runFrame()
    const afterOneFrame = scroller.scrollLeft
    expect(afterOneFrame).toBeGreaterThan(0)
    runFrame()
    expect(scroller.scrollLeft).toBeGreaterThan(afterOneFrame)

    // 看板中部：不滚
    const atMiddle = scroller.scrollLeft
    fireEvent.dragOver(target, { clientX: 400, clientY: 250 })
    runFrame()
    expect(scroller.scrollLeft).toBe(atMiddle)

    // 纵向在看板外（归档区）：不滚
    fireEvent.dragOver(screen.getByRole('group', { name: '归档区' }), {
      clientX: 660,
      clientY: 500,
    })
    runFrame()
    expect(scroller.scrollLeft).toBe(atMiddle)

    // 左缘 40px 内：向左滚
    fireEvent.dragOver(target, { clientX: 140, clientY: 250 })
    runFrame()
    expect(scroller.scrollLeft).toBeLessThan(atMiddle)
  })

  it('拖动结束或组件卸载后不再横向滚动', () => {
    const first = setup()
    const firstCard = screen.getByLabelText('任务：卡片任务')
    fireEvent.dragStart(firstCard)
    fireEvent.dragOver(screen.getByRole('group', { name: '阶段：待办' }), {
      clientX: 660,
      clientY: 250,
    })
    runFrame()
    const scrolled = first.scroller.scrollLeft
    expect(scrolled).toBeGreaterThan(0)
    fireEvent.dragEnd(firstCard)
    runFrame()
    expect(first.scroller.scrollLeft).toBe(scrolled)
    first.unmount()

    const second = setup()
    const secondCard = screen.getByLabelText('任务：卡片任务')
    fireEvent.dragStart(secondCard)
    fireEvent.dragOver(screen.getByRole('group', { name: '阶段：待办' }), {
      clientX: 660,
      clientY: 250,
    })
    runFrame()
    const beforeUnmount = second.scroller.scrollLeft
    expect(beforeUnmount).toBeGreaterThan(0)
    second.unmount()
    runFrame()
    expect(second.scroller.scrollLeft).toBe(beforeUnmount)
  })
})
