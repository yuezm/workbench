import type { ReactElement } from 'react'
import type { RuntimeProbe } from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'

const pillCls = 'rounded-sm px-2 py-0.5 text-xs tabular-nums'

export interface RuntimeStatusBadgeProps {
  probe: RuntimeProbe | null
  testing?: boolean
  expanded?: boolean
  onToggle?: () => void
}

export function RuntimeStatusBadge({
  probe,
  testing = false,
  expanded = false,
  onToggle,
}: RuntimeStatusBadgeProps): ReactElement {
  if (testing) {
    return <span className={cn(pillCls, 'bg-primary/15 text-brand')}>测试中…</span>
  }

  if (probe === null) {
    return <span className={cn(pillCls, 'bg-accent text-faint-foreground')}>未检测</span>
  }

  if (probe.state === 'ready') {
    return (
      <span className={cn(pillCls, 'bg-success/10 text-success')}>可用 · {probe.elapsedMs}ms</span>
    )
  }

  const failCls = cn(pillCls, 'bg-destructive/10 text-destructive')
  const text = `不可用 · ${probe.elapsedMs}ms`
  const title = probe.error ?? '探测失败'

  if (!onToggle) {
    return (
      <span className={failCls} title={title}>
        {text}
      </span>
    )
  }

  return (
    <button
      type="button"
      aria-expanded={expanded}
      title={title}
      className={cn(
        failCls,
        'cursor-pointer transition-colors duration-200 outline-none',
        'hover:bg-destructive/15 focus-visible:ring-2 focus-visible:ring-ring/60',
      )}
      onClick={onToggle}
    >
      {text}
    </button>
  )
}
