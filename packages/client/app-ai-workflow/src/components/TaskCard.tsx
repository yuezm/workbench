import type { ReactElement } from 'react'
import type { Task, WorkflowStage } from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'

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

const HINTS: Record<WorkflowStage['entryMode'], string> = {
  none: '拖动推进',
  user: '等待你处理',
  agent: '可拖走重试',
  script: '等待执行脚本',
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
  /** 交接任务由其它工作流创建；origin 或来源任务任一非空即可判 */
  const isHandoff = task.origin === 'handoff' || task.handoffFromTaskId !== null
  const threadId = task.threadId

  /** 卡片既是拖拽源也是详情入口：键盘走 Enter / Space，鼠标点卡片任意空白处即可 */
  const openTask = (): void => onOpenTask?.(task)

  return (
    <article
      draggable={!executing}
      role="button"
      tabIndex={0}
      aria-label={`任务：${task.title}`}
      onClick={openTask}
      onKeyDown={(e) => {
        // 只处理卡片本体上的按键：卡片内的「线程」按钮自己处理
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          openTask()
        }
      }}
      onDragStart={() => onDragStart(task)}
      onDragEnd={onDragEnd}
      className={cn(
        'flex flex-col gap-2 rounded-xl border border-border bg-muted p-3',
        'shadow-[0_1px_0_rgb(255_255_255/4%)_inset] transition-all duration-200',
        'focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
        executing
          ? 'cursor-default'
          : 'cursor-grab hover:border-input hover:bg-accent active:cursor-grabbing',
        dragging && 'opacity-40',
      )}
    >
      <h3 className="text-base font-medium text-foreground">{task.title}</h3>
      {task.description && (
        <p className="line-clamp-3 text-sm text-muted-foreground">{task.description}</p>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-faint-foreground">
        {childProgress !== undefined && childProgress.total > 0 && (
          <span
            className="rounded-sm bg-primary/15 px-1.5 py-0.5 text-xs text-brand"
            title="子任务完成进度"
          >
            子任务 {childProgress.done}/{childProgress.total}
          </span>
        )}
        {parentId !== null && (
          <span
            className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-faint-foreground"
            title={parentId}
          >
            {parentTitle === undefined || parentTitle === '' ? '子任务' : `子任务 · ${parentTitle}`}
          </span>
        )}
        {isHandoff && (
          <span
            className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-faint-foreground"
            title="由其它工作流阶段自动创建"
          >
            交接
          </span>
        )}
        {/* 档位不显示 quick：它是缺省，标出来只是噪音 */}
        {(task.tier ?? 'quick') !== 'quick' && (
          <span
            className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-faint-foreground"
            title={`档位：${task.tier}（决定这单走不走进闸门 / 人工验收）`}
          >
            {task.tier === 'full' ? '全档' : '标准'}{' '}
          </span>
        )}
        {executing && (
          <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />
        )}
        {executing ? '执行中…' : HINTS[stage.entryMode]}
        {threadId !== null && onOpenThread !== undefined && (
          <button
            type="button"
            aria-label={`打开线程：${task.title}`}
            onClick={(e) => {
              // 线程入口不触发卡片的详情跳转
              e.stopPropagation()
              onOpenThread(threadId)
            }}
            className={cn(
              'ml-auto rounded-md px-1.5 py-0.5 text-sm font-medium text-brand',
              'transition-colors duration-200 hover:bg-accent hover:text-foreground',
              'focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
            )}
          >
            线程
          </button>
        )}
      </div>
    </article>
  )
}
