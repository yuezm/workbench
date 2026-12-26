import type { ReactElement } from 'react'
import { ListTreeIcon, UserRoundCheckIcon } from 'lucide-react'
import type { Task, WorkflowStage } from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { previewText } from '../model/task-preview'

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
}: TaskCardProps): ReactElement {
  const parentId = task.parentTaskId
  const isHandoff = task.origin === 'handoff' || task.handoffFromTaskId !== null
  const preview = previewText(task.description)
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
        'flex flex-col gap-1.5 rounded-xl border p-3',
        'bg-card bg-linear-to-b from-highlight/[0.03] to-transparent',
        'transition-[border-color,background-color,transform,box-shadow] duration-200 ease-out outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring/60',
        executing
          ? 'cursor-default border-brand/30 bg-brand/[0.04]'
          : 'cursor-grab hover:-translate-y-px hover:border-input motion-reduce:hover:translate-y-0',
        dragging && 'opacity-40',
      )}
    >
      <h3 className="text-sm font-semibold text-foreground">{task.title}</h3>
      {preview !== '' && <p className="line-clamp-2 text-xs text-muted-foreground">{preview}</p>}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint-foreground">
        {childProgress !== undefined && childProgress.total > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <ListTreeIcon className="size-3 shrink-0 translate-y-px" aria-hidden="true" />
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
            </TooltipTrigger>
            <TooltipContent>子任务完成进度</TooltipContent>
          </Tooltip>
        )}
        {parentId !== null && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                {parentTitle === undefined || parentTitle === ''
                  ? '子任务'
                  : `子任务 · ${parentTitle}`}
              </span>
            </TooltipTrigger>
            <TooltipContent>{parentId}</TooltipContent>
          </Tooltip>
        )}
        {isHandoff && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span>交接</span>
            </TooltipTrigger>
            <TooltipContent>由其它工作流阶段自动创建</TooltipContent>
          </Tooltip>
        )}
        {!executing && stage.entryMode === 'user' && (
          <span className="inline-flex items-center gap-1 text-warning">
            <UserRoundCheckIcon className="size-3 shrink-0 translate-y-px" aria-hidden="true" />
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
