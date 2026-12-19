import type { ReactElement } from 'react'
import { ListTreeIcon, UserRoundCheckIcon } from 'lucide-react'
import type { Task, WorkflowStage } from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'
import { ThreadIcon } from './icons'

interface TaskCardProps {
  task: Task
  stage: WorkflowStage
  executing: boolean
  dragging?: boolean
  onDragStart: (task: Task) => void
  onDragEnd: () => void
  parentTitle?: string
  childProgress?: { done: number; total: number }
  onOpenTask?: (task: Task) => void
  onOpenThread?: (threadId: string) => void
}

export function TaskCard({
  task,
  stage,
  executing,
  dragging = false,
  onDragStart,
  onDragEnd,
  parentTitle,
  childProgress,
  onOpenTask,
  onOpenThread,
}: TaskCardProps): ReactElement {
  const parentId = task.parentTaskId
  const isHandoff = task.origin === 'handoff' || task.handoffFromTaskId !== null
  const threadId = task.threadId
  const openTask = (): void => onOpenTask?.(task)

  return (
    <article
      draggable={!executing}
      role="button"
      tabIndex={0}
      aria-label={`任务：${task.title}`}
      onClick={openTask}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          openTask()
        }
      }}
      onDragStart={() => onDragStart(task)}
      onDragEnd={onDragEnd}
      className={cn(
        'flex flex-col gap-1.5 rounded-xl border border-border bg-card p-3',
        'transition-colors duration-200 outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring/60',
        executing
          ? 'cursor-default border-brand/30'
          : 'cursor-grab hover:border-input active:cursor-grabbing',
        dragging && 'opacity-40',
      )}
    >
      <h3 className="text-base font-medium text-foreground">{task.title}</h3>
      {task.description && (
        <p className="line-clamp-1 text-sm text-muted-foreground">{task.description}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint-foreground">
        {childProgress !== undefined && childProgress.total > 0 && (
          <span
            className="inline-flex items-center gap-1 text-muted-foreground"
            title="子任务完成进度"
          >
            <ListTreeIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              子任务 {childProgress.done}/{childProgress.total}
            </span>
            <span className="inline-flex items-center gap-0.5" aria-hidden="true">
              {Array.from({ length: childProgress.total }, (_, index) => (
                <span
                  key={index}
                  className={cn(
                    'block h-1 w-2 rounded-sm',
                    index < childProgress.done ? 'bg-foreground' : 'bg-accent',
                  )}
                />
              ))}
            </span>
          </span>
        )}
        {parentId !== null && (
          <span title={parentId}>
            {parentTitle === undefined || parentTitle === '' ? '子任务' : `子任务 · ${parentTitle}`}
          </span>
        )}
        {isHandoff && <span title="由其它工作流阶段自动创建">交接</span>}
        {!executing && stage.entryMode === 'user' && (
          <span className="inline-flex items-center gap-1 text-warning">
            <UserRoundCheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
            等你处理
          </span>
        )}
        {executing && (
          <span className="inline-flex items-center gap-1 text-brand">
            <span
              className="size-3.5 shrink-0 animate-spin rounded-full border-[1.5px] border-brand/25 border-t-brand motion-reduce:animate-none"
              aria-hidden="true"
            />
            执行中…
          </span>
        )}
        {threadId !== null && onOpenThread !== undefined && (
          <button
            type="button"
            aria-label={`打开线程：${task.title}`}
            title="打开线程"
            onClick={(e) => {
              e.stopPropagation()
              onOpenThread(threadId)
            }}
            className={cn(
              'ml-auto inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-faint-foreground',
              'transition-colors duration-200 hover:bg-accent hover:text-foreground',
              'focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
            )}
          >
            <ThreadIcon className="size-3.5" />
            <span className="text-xs">线程</span>
          </button>
        )}
      </div>
      {executing && (
        <span
          className="block h-0.5 w-full overflow-hidden rounded-full bg-brand/10"
          aria-hidden="true"
        >
          <span className="block h-full w-2/5 animate-pulse rounded-full bg-brand" />
        </span>
      )}
    </article>
  )
}
