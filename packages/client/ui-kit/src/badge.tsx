import type { HTMLAttributes, ReactElement } from 'react'
import { cn } from './cn'

export type BadgeTone = 'neutral' | 'info' | 'success' | 'danger'

const TONE_CLS: Record<BadgeTone, string> = {
  neutral: 'bg-accent text-muted-foreground',
  info: 'bg-primary/15 text-brand',
  success: 'bg-success/10 text-success',
  danger: 'bg-destructive/10 text-destructive',
}

export type BadgeProps = Omit<HTMLAttributes<HTMLSpanElement>, 'onClick'> & {
  tone?: BadgeTone
}

/** 只读标签：表达状态或计数，不响应点击（SPEC-ui-视觉与交互规范.md §12）。 */
export function Badge({ tone = 'neutral', className, ...props }: BadgeProps): ReactElement {
  return (
    <span
      data-slot="badge"
      data-tone={tone}
      className={cn(
        'inline-flex shrink-0 items-center rounded-sm px-1.5 py-0.5 text-xs whitespace-nowrap tabular-nums',
        TONE_CLS[tone],
        className,
      )}
      {...props}
    />
  )
}
