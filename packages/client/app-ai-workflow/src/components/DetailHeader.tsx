import type { ReactElement, ReactNode } from 'react'
import { cn } from '@workbench/client-ui-kit/cn'

export interface DetailHeaderProps {
  title: string
  hint: string
  onBack: () => void
  actions?: ReactNode
}

function BackIcon(): ReactElement {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 6l-6 6 6 6" />
    </svg>
  )
}

export function DetailHeader({ title, hint, onBack, actions }: DetailHeaderProps): ReactElement {
  return (
    <header className="flex shrink-0 items-center gap-3 border-b border-border px-6 py-3">
      <button
        type="button"
        onClick={onBack}
        className={cn(
          'flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-muted-foreground',
          'transition-colors duration-200 hover:bg-accent hover:text-foreground',
          'focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
        )}
      >
        <BackIcon />
        返回
      </button>
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 className="truncate text-base font-medium text-foreground">{title}</h2>
        <span className="truncate text-xs text-faint-foreground">{hint}</span>
      </div>
      {actions}
    </header>
  )
}
