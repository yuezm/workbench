import type { ReactElement, ReactNode } from 'react'
import { ChevronLeftIcon } from 'lucide-react'
import { cn } from '@workbench/client-ui-kit/cn'

export interface DetailHeaderProps {
  title: string
  hint: string
  onBack: () => void
  actions?: ReactNode
}

export function DetailHeader({ title, hint, onBack, actions }: DetailHeaderProps): ReactElement {
  return (
    <header className="flex shrink-0 items-center gap-2.5 border-b border-border px-6 py-3">
      <button
        type="button"
        onClick={onBack}
        aria-label="返回"
        className={cn(
          'inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-muted-foreground',
          'transition-[color,background-color,border-color,transform] duration-150 hover:border-border hover:bg-accent hover:text-foreground active:scale-95',
          'focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
        )}
      >
        <ChevronLeftIcon className="size-4" aria-hidden="true" />
      </button>
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 className="truncate text-base font-semibold text-foreground">{title}</h2>
        <span className="truncate text-xs text-faint-foreground">{hint}</span>
      </div>
      {actions}
    </header>
  )
}
