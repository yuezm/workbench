import { act, fireEvent, render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import type { Task, WorkflowWithStages } from '@workbench/protocol/entities'
import { KanbanBoard } from '@workbench/client-app-ai-workflow/components/KanbanBoard'

export const dragWorkflow: WorkflowWithStages = {
  id: 'w',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [
    {
      id: 's0',
      workflowId: 'w',
      name: '待办',
      position: 0,
      entryMode: 'none',
      agentId: null,
      exits: {},
      judge: null,
      handoffs: [],
    },
    {
      id: 's1',
      workflowId: 'w',
      name: '审核',
      position: 1,
      entryMode: 'user',
      agentId: null,
      exits: {},
      judge: null,
      handoffs: [],
    },
  ],
}

export const dragTask: Task = {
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

export function boardRect(left: number, right: number, top: number, bottom: number): DOMRect {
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

let frames = new Map<number, FrameRequestCallback>()
let nextFrameId = 0

export function resetDragFrames(): void {
  frames = new Map()
  nextFrameId = 0
}

export function frameCount(): number {
  return frames.size
}

export function runFrame(): void {
  const pending = [...frames.values()]
  frames.clear()
  act(() => {
    for (const callback of pending) callback(0)
  })
}

export function installDragRaf(): void {
  resetDragFrames()
  if (typeof document.elementFromPoint !== 'function') {
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => null,
    })
  }
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    nextFrameId += 1
    frames.set(nextFrameId, callback)
    return nextFrameId
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id)
  })
}

export function setupKanbanDrag(options?: { scrollWidth?: number; clientWidth?: number }): {
  scroller: HTMLElement
  unmount: () => void
  onMoveToStage: ReturnType<typeof vi.fn>
  onArchiveTask: ReturnType<typeof vi.fn>
} {
  const onMoveToStage = vi.fn()
  const onArchiveTask = vi.fn()
  const view = render(
    <KanbanBoard
      workflow={dragWorkflow}
      tasks={[dragTask]}
      onMoveToStage={onMoveToStage}
      onArchiveTask={onArchiveTask}
      onNewTask={vi.fn()}
    />,
  )
  const scroller = document.querySelector('[data-board-scroller]') as HTMLElement
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(boardRect(100, 700, 50, 450))
  vi.spyOn(scroller, 'scrollWidth', 'get').mockReturnValue(options?.scrollWidth ?? 1600)
  vi.spyOn(scroller, 'clientWidth', 'get').mockReturnValue(options?.clientWidth ?? 600)
  return { scroller, unmount: view.unmount, onMoveToStage, onArchiveTask }
}

export function startKanbanDragAtRightEdge(): {
  target: HTMLElement
  card: HTMLElement
  scroller: HTMLElement
  unmount: () => void
  onMoveToStage: ReturnType<typeof vi.fn>
  onArchiveTask: ReturnType<typeof vi.fn>
} {
  const { scroller, unmount, onMoveToStage, onArchiveTask } = setupKanbanDrag()
  const card = screen.getByLabelText('任务：卡片任务')
  const target = screen.getByRole('group', { name: '阶段：待办' })
  fireEvent.dragStart(card)
  fireEvent.dragOver(target, { clientX: 660, clientY: 250 })
  return { target, card, scroller, unmount, onMoveToStage, onArchiveTask }
}
