import type { HTMLAttributes, ReactElement } from 'react'
import { cn } from './cn'

export const panelCls =
  'rounded-xl border border-border bg-card bg-linear-to-b from-highlight/[0.04] to-transparent'

export const badgeCls =
  'text-xs rounded-sm bg-accent px-1.5 py-0.5 tabular-nums text-muted-foreground'

export type PanelProps = HTMLAttributes<HTMLDivElement>

export function Panel({ className, ...props }: PanelProps): ReactElement {
  return <div className={cn(panelCls, className)} {...props} />
}
