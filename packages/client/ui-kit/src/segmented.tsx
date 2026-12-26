import type { ReactElement } from 'react'
import { cn } from './cn'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
}

export interface SegmentedProps<T extends string> {
  value: T
  onChange: (value: T) => void
  options: SegmentedOption<T>[]
  ariaLabel?: string
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: SegmentedProps<T>): ReactElement {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex items-center gap-0.5 rounded-lg border border-border bg-background/60 p-0.5"
    >
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={cn(
              'rounded-md px-3.5 py-1.5 text-sm font-medium whitespace-nowrap',
              'transition-[color,background-color,box-shadow] duration-200 outline-none',
              'focus-visible:ring-2 focus-visible:ring-ring/50',
              active
                ? 'bg-card text-foreground ring-1 ring-border'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
