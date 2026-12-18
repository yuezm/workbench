import type { HTMLAttributes, ReactElement } from 'react'
import { cn } from './cn'

export const panelCls =
  'rounded-xl border border-border bg-card shadow-[0_1px_0_rgb(255_255_255/5%)_inset,0_18px_40px_-28px_rgb(0_0_0/80%)]'

export const badgeCls =
  'text-xs rounded-sm bg-accent px-1.5 py-0.5 tabular-nums text-muted-foreground'

export type PanelProps = HTMLAttributes<HTMLDivElement>

export function Panel({ className, ...props }: PanelProps): ReactElement {
  return <div className={cn(panelCls, className)} {...props} />
}
