import {
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type ReactElement,
} from 'react'
import {
  ArchiveIcon,
  BellIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  UserRoundCheckIcon,
} from 'lucide-react'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import type { Task, WorkflowWithStages } from '@workbench/protocol/entities'
import { phaseOfTask } from '../model/task-phase'
import {
  boardOverflowKey,
  computeBoardOverflow,
  EMPTY_BOARD_OVERFLOW,
  type BoardOverflow,
} from '../model/board-overflow'
import { dragScrollDelta } from '../model/board-drag-scroll'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { cn } from '@workbench/client-ui-kit/cn'
import { ArchivedTasksDialog } from './ArchivedTasksDialog'
import { TaskCard } from './TaskCard'

interface KanbanBoardProps {
  workflow: WorkflowWithStages
  tasks: Task[]
  onMoveToStage: (taskId: string, stageId: string) => void
  onArchiveTask: (taskId: string) => void
  onNewTask: () => void
  onOpenTask?: (task: Task) => void
  pendingCount?: number
  onOpenPending?: () => void
  /** 当前工作区空板时，提示默认目录里同工作流的未归档任务数 */
  defaultDirTaskCount?: number
  onOpenDefaultDir?: () => void
}

const DONE_TARGET = '__done__'

/** 一列连同列距占 272px（w-64 256 + gap-4 16）；翻页按整列走 */
const COLUMN_STEP = 272

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function dropTargetUnder(x: number, y: number): Element | null {
  return (
    document.elementFromPoint(x, y)?.closest('[data-stage-column], [data-archive-zone]') ?? null
  )
}

export function KanbanBoard({
  workflow,
  tasks,
  onMoveToStage,
  onArchiveTask,
  onNewTask,
  onOpenTask,
  pendingCount = 0,
  onOpenPending,
  defaultDirTaskCount = 0,
  onOpenDefaultDir,
}: KanbanBoardProps): ReactElement {
  const showDefaultDirHint = defaultDirTaskCount > 0 && onOpenDefaultDir !== undefined
  const [dragging, setDragging] = useState<Task | null>(null)
  const dragActive = dragging !== null
  const [overTarget, setOverTarget] = useState<string | null>(null)
  const [archivedOpen, setArchivedOpen] = useState(false)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const [overflow, setOverflow] = useState<BoardOverflow>(EMPTY_BOARD_OVERFLOW)

  const boardTasks = tasks.filter((t) => t.workflowId === workflow.id)
  const activeTasks = boardTasks
    .filter((t) => t.archivedAt === null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const archivedTasks = boardTasks.filter((t) => t.archivedAt !== null)
  const archivedCount = archivedTasks.length

  const executingIds = new Set(useKernelViewState('tasks.executing').data ?? [])
  const executingCount = activeTasks.filter((task) => executingIds.has(task.id)).length
  const draggingExecuting = dragging !== null && executingIds.has(dragging.id)
  const titleById = new Map(boardTasks.map((task) => [task.id, task.title]))
  const childStats = new Map<string, { done: number; total: number }>()
  for (const task of boardTasks) {
    if (task.parentTaskId === null) continue
    const stats = childStats.get(task.parentTaskId) ?? { done: 0, total: 0 }
    stats.total += 1
    if (phaseOfTask(task, [workflow]) === 'finished') stats.done += 1
    childStats.set(task.parentTaskId, stats)
  }

  const stageOf = (task: Task) =>
    task.currentStageId === null
      ? undefined
      : workflow.stages.find((stage) => stage.id === task.currentStageId)
  // 与卡片上的状态徽标同一口径：无活跃 run 且落在 user 阶段即「等你处理」
  const waitingUserCount = activeTasks.filter((task) => {
    if (executingIds.has(task.id)) return false
    return stageOf(task)?.entryMode === 'user'
  }).length
  const blockedCount = activeTasks.filter((task) => stageOf(task)?.builtin === 'blocked').length

  /** 列多时首屏只露出前几列：测出屏外阶段与卡数，给边缘渐隐、方向按钮与概况提示 */
  useEffect(() => {
    // 滚动容器始终渲染；effect 在 ref 挂上之后才跑
    const scroller = scrollerRef.current!
    const measure = (): void => {
      const box = scroller.getBoundingClientRect()
      if (box.right - box.left <= 0) {
        setOverflow(EMPTY_BOARD_OVERFLOW)
        return
      }
      const stages = Array.from(scroller.querySelectorAll<HTMLElement>('[data-stage-column]')).map(
        (column) => {
          const rect = column.getBoundingClientRect()
          return { left: rect.left, right: rect.right, cards: Number(column.dataset.cardCount) }
        },
      )
      const next = computeBoardOverflow({ left: box.left, right: box.right }, stages)
      setOverflow((prev) => (boardOverflowKey(prev) === boardOverflowKey(next) ? prev : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    scroller.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
    // 任务数/阶段数变化会改变列内卡片数或可视列数，需重新测算
  }, [workflow.id, workflow.stages.length, activeTasks.length])

  /** 原生拖拽只在贴边极窄处自动滚动，这里放宽到两侧边缘带；按住贴近边缘即可滚到屏外阶段 */
  useEffect(() => {
    if (!dragActive) return
    const scroller = scrollerRef.current!
    let pointer: { x: number; y: number } | null = null
    let frame: number | null = null
    const startLoop = (): void => {
      if (frame === null) frame = requestAnimationFrame(step)
    }
    const onDragOver = (event: DragEvent): void => {
      pointer = { x: event.clientX, y: event.clientY }
      if (dragScrollDelta(pointer, scroller.getBoundingClientRect()) !== 0) startLoop()
    }
    // 拖出浏览器窗口后不再派发 dragover：离开文档 / 松手 / 结束都要清空坐标，避免按过期坐标一直滚
    const clearPointer = (): void => {
      pointer = null
    }
    const onDragLeave = (event: DragEvent): void => {
      if (
        event.relatedTarget === null &&
        (event.clientX <= 0 ||
          event.clientY <= 0 ||
          event.clientX >= window.innerWidth ||
          event.clientY >= window.innerHeight)
      ) {
        clearPointer()
      }
    }
    const step = (): void => {
      frame = null
      if (pointer === null || scroller.scrollWidth <= scroller.clientWidth) return
      const box = scroller.getBoundingClientRect()
      const delta = dragScrollDelta(pointer, box)
      if (delta === 0) return
      const prevLeft = scroller.scrollLeft
      scroller.scrollLeft = prevLeft + delta
      if (scroller.scrollLeft !== prevLeft) {
        // 指针静止时浏览器不派发 dragover，落点重判与原生 drop 目标更新靠 dragenter 冒泡触发 React 的 preventDefault
        const target = dropTargetUnder(pointer.x, pointer.y)
        target?.dispatchEvent(
          new DragEvent('dragenter', {
            bubbles: true,
            cancelable: true,
            clientX: pointer.x,
            clientY: pointer.y,
          }),
        )
      }
      startLoop()
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', clearPointer)
    window.addEventListener('dragend', clearPointer)
    window.addEventListener('blur', clearPointer)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', clearPointer)
      window.removeEventListener('dragend', clearPointer)
      window.removeEventListener('blur', clearPointer)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [dragActive])

  const scrollColumns = (direction: -1 | 1): void => {
    scrollerRef.current!.scrollBy({
      left: direction * COLUMN_STEP,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    })
  }

  const stopDrag = (): void => {
    setDragging(null)
    setOverTarget(null)
  }

  const allowDrop = (target: string, event: ReactDragEvent<HTMLElement>): void => {
    if (dragging === null || draggingExecuting) return
    event.preventDefault()
    setOverTarget(target)
  }

  const leaveTarget = (event: ReactDragEvent<HTMLElement>): void => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    setOverTarget(null)
  }

  const dropOnStage = (stageId: string, event: ReactDragEvent<HTMLElement>): void => {
    event.preventDefault()
    const task = dragging
    stopDrag()
    if (!task || executingIds.has(task.id) || task.currentStageId === stageId) return
    onMoveToStage(task.id, stageId)
  }

  const dropOnDone = (event: ReactDragEvent<HTMLElement>): void => {
    event.preventDefault()
    const task = dragging
    stopDrag()
    if (task && !executingIds.has(task.id)) onArchiveTask(task.id)
  }

  const hiddenLeftText =
    overflow.hiddenLeftCards > 0
      ? `向左看 ${overflow.hiddenLeft} 个阶段 · ${overflow.hiddenLeftCards} 张卡`
      : `向左看 ${overflow.hiddenLeft} 个阶段`
  const hiddenRightText =
    overflow.hiddenRightCards > 0
      ? `向右看 ${overflow.hiddenRight} 个阶段 · ${overflow.hiddenRightCards} 张卡`
      : `向右看 ${overflow.hiddenRight} 个阶段`

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center gap-3">
        <h2 className="text-lg font-semibold text-foreground">{workflow.name}</h2>
        <div className="ml-auto flex items-center gap-1">
          {pendingCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`待你处理 ${pendingCount} 项`}
                  onClick={onOpenPending}
                  disabled={onOpenPending === undefined}
                >
                  <BellIcon className="size-3.5 translate-y-px" />
                  <span className="text-xs text-warning tabular-nums">{pendingCount}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>待处理 {pendingCount}</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              {archivedCount === 0 ? (
                <span
                  tabIndex={0}
                  aria-label="还没有归档任务"
                  className="inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="查看归档任务"
                    disabled
                    tabIndex={-1}
                  >
                    <ArchiveIcon className="size-3.5" />
                  </Button>
                </span>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="查看归档任务"
                  onClick={() => setArchivedOpen(true)}
                >
                  <ArchiveIcon className="size-3.5 translate-y-px" />
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {archivedCount}
                  </span>
                </Button>
              )}
            </TooltipTrigger>
            <TooltipContent>{archivedCount === 0 ? '还没有归档任务' : '已归档任务'}</TooltipContent>
          </Tooltip>
          <Button type="button" variant="default" size="sm" onClick={onNewTask}>
            <PlusIcon className="size-4" aria-hidden="true" />
            新建任务
          </Button>
        </div>
      </div>

      <div
        role="group"
        aria-label="看板概况"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
      >
        <span>
          共 <span className="text-foreground tabular-nums">{activeTasks.length}</span> 张卡
        </span>
        {waitingUserCount > 0 && (
          <span className="inline-flex items-center gap-1 text-warning">
            <UserRoundCheckIcon className="size-3 translate-y-px" aria-hidden="true" />
            等你处理 <span className="tabular-nums">{waitingUserCount}</span>
          </span>
        )}
        {executingCount > 0 && (
          <span className="inline-flex items-center gap-1.5 text-brand">
            <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />
            执行中 <span className="tabular-nums">{executingCount}</span>
          </span>
        )}
        {blockedCount > 0 && (
          <span className="text-destructive">
            已阻塞 <span className="tabular-nums">{blockedCount}</span>
          </span>
        )}
        {(overflow.hiddenLeft > 0 || overflow.hiddenRight > 0) && (
          <span className="ml-auto inline-flex items-center gap-1">
            {overflow.hiddenLeft > 0 && (
              <Button type="button" variant="quiet" size="xs" onClick={() => scrollColumns(-1)}>
                <ChevronLeftIcon className="size-3" aria-hidden="true" />
                {hiddenLeftText}
              </Button>
            )}
            {overflow.hiddenRight > 0 && (
              <Button type="button" variant="quiet" size="xs" onClick={() => scrollColumns(1)}>
                {hiddenRightText}
                <ChevronRightIcon className="size-3" aria-hidden="true" />
              </Button>
            )}
          </span>
        )}
      </div>

      {activeTasks.length === 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed border-border bg-card px-4 py-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-sm text-muted-foreground">
              {archivedCount > 0
                ? `看板里没有进行中的任务（${archivedCount} 个已归档）。新建一个任务开始吧。`
                : '还没有任务。新建一个任务，它会出现在所选的起始阶段列里。'}
            </p>
            {showDefaultDirHint && (
              <p className="text-xs text-faint-foreground">
                默认目录还有 {defaultDirTaskCount} 个未归档任务。
              </p>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {showDefaultDirHint && (
              <Button type="button" variant="secondary" size="sm" onClick={onOpenDefaultDir}>
                查看默认目录
              </Button>
            )}
            <Button type="button" variant="quiet" size="sm" onClick={onNewTask}>
              创建第一个任务
            </Button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
        <div className="relative min-h-0 min-w-0 flex-1">
          <div
            ref={scrollerRef}
            data-board-scroller=""
            className="flex h-full min-h-0 min-w-0 gap-4 overflow-x-auto overflow-y-hidden pb-2"
          >
            {workflow.stages.map((stage, index) => {
              const cards = activeTasks.filter((t) => t.currentStageId === stage.id)
              const isOver = overTarget === stage.id
              return (
                <div
                  key={stage.id}
                  role="group"
                  aria-label={`阶段：${stage.name}`}
                  data-stage-column={stage.id}
                  data-card-count={cards.length}
                  onDragEnter={(e) => allowDrop(stage.id, e)}
                  onDragOver={(e) => allowDrop(stage.id, e)}
                  onDragLeave={leaveTarget}
                  onDrop={(e) => dropOnStage(stage.id, e)}
                  className={cn(
                    'flex min-h-0 w-64 shrink-0 flex-col gap-2 rounded-xl border p-2',
                    'animate-rise transition-[background-color,border-color,box-shadow] duration-200',
                    isOver
                      ? 'border-primary/50 bg-primary/[0.06] ring-1 ring-primary/20'
                      : 'border-border/70 bg-muted/60',
                  )}
                  style={{ animationDelay: `${index * 60}ms` }}
                >
                  <div className="flex shrink-0 items-center gap-2 px-2 pt-1 pb-0.5">
                    <span className="truncate text-sm font-medium text-foreground">
                      {stage.name}
                    </span>
                    <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-sm bg-background px-1.5 py-0.5 text-xs text-faint-foreground tabular-nums">
                      {cards.length}
                    </span>
                  </div>
                  {/* 卡片区自己滚；负边距让出焦点环位置，固定 gutter 让滚动条落在列右内边距里、不挤卡片宽度 */}
                  <div className="-mt-1 -mr-2 -mb-2 -ml-1 flex min-h-0 flex-1 [scrollbar-gutter:stable] flex-col gap-2 overflow-y-auto pt-1 pb-2 pl-1">
                    {cards.length === 0
                      ? dragging && (
                          <p className="grid place-items-center rounded-lg border border-dashed border-border py-4 text-sm text-faint-foreground">
                            拖到这里
                          </p>
                        )
                      : cards.map((task) => (
                          <TaskCard
                            key={task.id}
                            task={task}
                            stage={stage}
                            executing={executingIds.has(task.id)}
                            dragging={dragging?.id === task.id}
                            parentTitle={
                              task.parentTaskId === null
                                ? undefined
                                : titleById.get(task.parentTaskId)
                            }
                            childProgress={childStats.get(task.id)}
                            onOpenTask={onOpenTask}
                            onDragStart={setDragging}
                            onDragEnd={stopDrag}
                          />
                        ))}
                  </div>
                </div>
              )
            })}
          </div>
          {overflow.hiddenLeft > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-12 bg-linear-to-r from-background to-transparent"
            />
          )}
          {overflow.hiddenRight > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-linear-to-l from-background to-transparent"
            />
          )}
        </div>

        <div
          role="group"
          aria-label="归档区"
          data-archive-zone=""
          onDragEnter={(e) => allowDrop(DONE_TARGET, e)}
          onDragOver={(e) => allowDrop(DONE_TARGET, e)}
          onDragLeave={leaveTarget}
          onDrop={dropOnDone}
          className={cn(
            'mt-1 flex h-8 w-full shrink-0 items-center justify-center gap-2 rounded-lg border border-dashed text-xs transition-colors duration-200',
            overTarget === DONE_TARGET
              ? 'border-primary/50 bg-primary/[0.06] text-foreground'
              : dragging
                ? 'border-border text-faint-foreground'
                : 'border-transparent text-faint-foreground',
          )}
        >
          {dragging && <span>{draggingExecuting ? '执行中的任务不能归档' : '松手归档'}</span>}
        </div>
      </div>

      {archivedOpen && (
        <ArchivedTasksDialog
          workflow={workflow}
          tasks={archivedTasks}
          onOpenTask={onOpenTask}
          onClose={() => setArchivedOpen(false)}
        />
      )}
    </section>
  )
}
