import { useState, type DragEvent, type ReactElement } from 'react'
import { stageKindOf, type Task, type WorkflowWithStages } from '@workbench/protocol/entities'
import { phaseOfTask } from '../model/task-phase'
import { Button } from '@workbench/client-ui-primitives/button'
import { cn } from '@workbench/client-ui-kit/cn'
import { useKernelView } from '@workbench/client-shell/useKernelView'
import { STAGE_KIND_META } from '../model/stage-kinds'
import { ArchivedTasksDialog } from './ArchivedTasksDialog'
import { TaskCard } from './TaskCard'

interface KanbanBoardProps {
  workflow: WorkflowWithStages
  tasks: Task[]
  onMoveToStage: (taskId: string, stageId: string) => void
  onArchiveTask: (taskId: string) => void
  onNewTask: () => void
  onOpenTask?: (task: Task) => void
  onOpenThread?: (threadId: string) => void
}

/** 「归档」落点：不是阶段（不叫「已完成」，免得和同名阶段混淆），用哨兵值参与高亮判断 */
const DONE_TARGET = '__done__'

function BoardIcon(): ReactElement {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
    >
      <rect x="3" y="4" width="5" height="16" rx="1.5" />
      <rect x="10" y="4" width="5" height="10" rx="1.5" />
      <rect x="17" y="4" width="4" height="13" rx="1.5" />
    </svg>
  )
}

export function KanbanBoard({
  workflow,
  tasks,
  onMoveToStage,
  onArchiveTask,
  onNewTask,
  onOpenTask,
  onOpenThread,
}: KanbanBoardProps): ReactElement {
  const [dragging, setDragging] = useState<Task | null>(null)
  const [overTarget, setOverTarget] = useState<string | null>(null)
  const [archivedOpen, setArchivedOpen] = useState(false)

  const boardTasks = tasks.filter((t) => t.workflowId === workflow.id)

  /** 列内按最近活动倒序：视图给的是创建升序，不翻过来老卡永远压在下面 */
  const activeTasks = boardTasks
    .filter((t) => t.archivedAt === null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const archivedTasks = boardTasks.filter((t) => t.archivedAt !== null)
  const archivedCount = archivedTasks.length

  const executingIds = new Set(useKernelView('tasks.executing') ?? [])
  /** 执行中的任务不给落点：内核会拒绝，别让人白拖一次再吃错误 */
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
    // 执行中的任务不接落点：既不高亮，也不 preventDefault（不 preventDefault 就不会 drop）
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
    // 执行中的任务归档必被内核拒绝（task.complete）：落点侧再兜一层
    if (task && !executingIds.has(task.id)) onArchiveTask(task.id)
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-medium text-foreground">
          <span className="text-brand">
            <BoardIcon />
          </span>
          工作流「{workflow.name}」
          <span className="text-xs font-normal text-faint-foreground">拖拽换阶段</span>
        </h2>
        <Button type="button" variant="default" size="sm" onClick={onNewTask}>
          新建任务
        </Button>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 gap-3 overflow-x-auto pb-2">
          {workflow.stages.map((stage, index) => {
            const cards = activeTasks.filter((t) => t.currentStageId === stage.id)
            const isOver = overTarget === stage.id
            const kindMeta = STAGE_KIND_META[stageKindOf(stage)]
            return (
              <div
                key={stage.id}
                role="group"
                aria-label={`阶段：${stage.name}`}
                onDragOver={(e) => allowDrop(stage.id, e)}
                onDragLeave={() => setOverTarget(null)}
                onDrop={(e) => dropOnStage(stage.id, e)}
                className={cn(
                  // 固定列宽（不随列数拉伸）：列再多就横向滚动，卡片宽度稳定、扫读节奏一致
                  'flex w-64 shrink-0 flex-col gap-2.5 rounded-xl border p-2.5',
                  'animate-rise transition-colors duration-150',
                  isOver
                    ? 'border-ring/60 bg-primary/[0.07]'
                    : 'border-border bg-card hover:border-input',
                )}
                style={{ animationDelay: `${index * 60}ms` }}
              >
                <div className="flex items-center justify-between px-1.5 pt-0.5 pb-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn('size-1.5 shrink-0 rounded-full', kindMeta.dot)}
                      aria-hidden="true"
                    />
                    {/* 列头只留阶段名：状态由圆点颜色表达，不再旁挂类别文案 */}
                    <span className="truncate text-base font-medium text-foreground">
                      {stage.name}
                    </span>
                  </div>
                  <span className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                    {cards.length}
                  </span>
                </div>
                {cards.length === 0 ? (
                  <p className="grid place-items-center py-4 text-sm text-faint-foreground">
                    {dragging ? '拖到这里' : '空'}
                  </p>
                ) : (
                  cards.map((task) => (
                    <TaskCard
                      key={task.id}
                      task={task}
                      stage={stage}
                      executing={executingIds.has(task.id)}
                      dragging={dragging?.id === task.id}
                      parentTitle={
                        task.parentTaskId === null ? undefined : titleById.get(task.parentTaskId)
                      }
                      childProgress={childStats.get(task.id)}
                      onOpenTask={onOpenTask}
                      onOpenThread={onOpenThread}
                      onDragStart={setDragging}
                      onDragEnd={stopDrag}
                    />
                  ))
                )}
                <div className="h-px w-full bg-accent" aria-hidden="true" />
              </div>
            )
          })}
        </div>

        {/* 终端落点：看板最下面一条横排（不挤占阶段列宽度），拖到这里 = 任务走完、归档出看板 */}
        <div
          role="group"
          aria-label="归档区"
          onDragOver={(e) => allowDrop(DONE_TARGET, e)}
          onDragLeave={() => setOverTarget(null)}
          onDrop={dropOnDone}
          className={cn(
            'flex w-full shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed px-3 py-2',
            'transition-colors duration-150',
            overTarget === DONE_TARGET
              ? 'border-success/60 bg-success/[0.07]'
              : 'border-border/70 bg-transparent',
          )}
        >
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-base font-medium text-muted-foreground">归档</span>
            <span className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums">
              {archivedCount}
            </span>
          </div>
          <p className="flex min-w-40 flex-1 flex-wrap items-center justify-center gap-x-2 rounded-lg px-3 py-1.5 text-sm text-faint-foreground">
            <span>{dragging ? '松手归档' : '拖到这里归档'}</span>
            <span aria-hidden="true">·</span>
            <span>执行中的任务不能归档</span>
          </p>
          {/* 归档不是删除：给一条回看入口，能翻出已归档的任务（做完的 / 取消的 / 不想跟了的） */}
          <Button
            type="button"
            variant="quiet"
            size="xs"
            className="shrink-0"
            aria-label="查看归档任务"
            title={archivedCount === 0 ? '还没有归档任务' : '查看已归档的任务'}
            disabled={archivedCount === 0}
            onClick={() => setArchivedOpen(true)}
          >
            查看归档
          </Button>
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
