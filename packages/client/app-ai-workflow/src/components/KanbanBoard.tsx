import { Fragment, useState, type DragEvent, type ReactElement } from 'react'
import { ArchiveIcon, BellIcon, PlusIcon } from 'lucide-react'
import type { Task, WorkflowWithStages } from '@workbench/protocol/entities'
import { phaseOfTask } from '../model/task-phase'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { cn } from '@workbench/client-ui-kit/cn'
import { useKernelView } from '@workbench/client-shell/useKernelView'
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
}

const DONE_TARGET = '__done__'

export function KanbanBoard({
  workflow,
  tasks,
  onMoveToStage,
  onArchiveTask,
  onNewTask,
  onOpenTask,
  pendingCount = 0,
  onOpenPending,
}: KanbanBoardProps): ReactElement {
  const [dragging, setDragging] = useState<Task | null>(null)
  const [overTarget, setOverTarget] = useState<string | null>(null)
  const [archivedOpen, setArchivedOpen] = useState(false)

  const boardTasks = tasks.filter((t) => t.workflowId === workflow.id)
  const activeTasks = boardTasks
    .filter((t) => t.archivedAt === null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const archivedTasks = boardTasks.filter((t) => t.archivedAt !== null)
  const archivedCount = archivedTasks.length

  const executingIds = new Set(useKernelView('tasks.executing') ?? [])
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

  const stopDrag = (): void => {
    setDragging(null)
    setOverTarget(null)
  }

  const allowDrop = (target: string, event: DragEvent<HTMLElement>): void => {
    if (dragging === null || draggingExecuting) return
    event.preventDefault()
    setOverTarget(target)
  }

  const dropOnStage = (stageId: string, event: DragEvent<HTMLElement>): void => {
    event.preventDefault()
    const task = dragging
    stopDrag()
    if (!task || executingIds.has(task.id) || task.currentStageId === stageId) return
    onMoveToStage(task.id, stageId)
  }

  const dropOnDone = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault()
    const task = dragging
    stopDrag()
    if (task && !executingIds.has(task.id)) onArchiveTask(task.id)
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center gap-3">
        <h2 className="text-lg font-semibold text-foreground">{workflow.name}</h2>
        {executingCount > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-sm bg-primary/10 px-2 py-0.5 text-xs text-brand">
            <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />
            {executingCount} 个任务执行中
          </span>
        )}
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
                  <BellIcon className="size-3.5" />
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
                  <ArchiveIcon className="size-3.5" />
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {archivedCount}
                  </span>
                </Button>
              )}
            </TooltipTrigger>
            <TooltipContent>{archivedCount === 0 ? '还没有归档任务' : '已归档任务'}</TooltipContent>
          </Tooltip>
          <Button
            type="button"
            variant="default"
            size="icon-sm"
            aria-label="新建任务"
            onClick={onNewTask}
          >
            <PlusIcon className="size-4" />
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden pb-2">
          {workflow.stages.map((stage, index) => {
            const cards = activeTasks.filter((t) => t.currentStageId === stage.id)
            const isOver = overTarget === stage.id
            return (
              <Fragment key={stage.id}>
                {index > 0 && (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    // 每列连同分界线只占 272px：偶数 CSS 列距在 125%/150% 缩放下仍落在整设备像素上
                    className="mr-1.75 ml-2 w-px shrink-0 bg-border/60"
                  />
                )}
                <div
                  role="group"
                  aria-label={`阶段：${stage.name}`}
                  onDragOver={(e) => allowDrop(stage.id, e)}
                  onDragLeave={() => setOverTarget(null)}
                  onDrop={(e) => dropOnStage(stage.id, e)}
                  className={cn(
                    'flex min-h-0 w-64 shrink-0 flex-col gap-2 rounded-xl border p-2',
                    'animate-rise transition-[background-color,border-color,box-shadow] duration-200',
                    isOver
                      ? 'border-primary/50 bg-primary/[0.06] ring-1 ring-primary/20'
                      : 'border-border/60 bg-muted/40',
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
                    {cards.length === 0 ? (
                      <div
                        className={cn(
                          'flex flex-1 items-center justify-center rounded-lg px-3 text-xs transition-colors duration-200',
                          dragging
                            ? 'border border-dashed border-primary/40 bg-primary/[0.04] py-6 text-muted-foreground'
                            : 'text-faint-foreground',
                        )}
                      >
                        {dragging ? '拖到这里' : '空'}
                      </div>
                    ) : (
                      cards.map((task) => (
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
                      ))
                    )}
                  </div>
                </div>
              </Fragment>
            )
          })}
        </div>

        <div
          role="group"
          aria-label="归档区"
          onDragOver={(e) => allowDrop(DONE_TARGET, e)}
          onDragLeave={() => setOverTarget(null)}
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
