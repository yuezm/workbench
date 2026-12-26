import type { ReactElement } from 'react'
import { CheckIcon } from 'lucide-react'
import type { WorkflowStage } from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'

export interface StageRailProps {
  stages: WorkflowStage[]
  currentStageId: string
}

/** 流程进度：走过的打勾、当前高亮、其余空心；已取消 / 已阻塞只在当前停在那里时才出现。 */
export function StageRail({ stages, currentStageId }: StageRailProps): ReactElement {
  const shown = stages.filter(
    (stage) =>
      (stage.builtin !== 'cancelled' && stage.builtin !== 'blocked') || stage.id === currentStageId,
  )
  const currentIndex = shown.findIndex((stage) => stage.id === currentStageId)

  return (
    <div className="rounded-xl border border-border/70 bg-muted/40 px-5 py-3">
      <ol aria-label="流程进度" className="flex w-full items-start">
        {shown.map((stage, index) => {
          const state =
            index < currentIndex ? 'past' : index === currentIndex ? 'current' : 'future'
          return (
            <li
              key={`${stage.id}-${index}`}
              aria-current={state === 'current' ? 'step' : undefined}
              className="relative flex min-w-0 flex-1 flex-col items-center gap-1.5"
            >
              {index > 0 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute top-2.5 right-1/2 h-px w-full transition-colors duration-300',
                    index <= currentIndex ? 'bg-primary/60' : 'bg-border',
                  )}
                />
              )}
              <span
                className={cn(
                  'relative z-10 flex items-center justify-center rounded-full transition-[color,background-color,box-shadow] duration-300',
                  state === 'current'
                    ? 'size-6 bg-primary text-primary-foreground ring-4 ring-primary/15'
                    : state === 'past'
                      ? 'size-5 bg-accent text-muted-foreground ring-1 ring-border'
                      : 'size-5 border border-border bg-card text-faint-foreground',
                )}
              >
                {state === 'past' ? (
                  <CheckIcon className="size-3" aria-hidden="true" />
                ) : (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 rounded-full',
                      state === 'current' ? 'bg-primary-foreground' : 'bg-muted-foreground/60',
                    )}
                  />
                )}
              </span>
              <span
                className={cn(
                  'max-w-full truncate text-xs transition-colors duration-200',
                  state === 'current'
                    ? 'font-medium text-foreground'
                    : state === 'past'
                      ? 'text-muted-foreground'
                      : 'text-faint-foreground',
                )}
              >
                {stage.name}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
