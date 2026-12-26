import type { ReactElement } from 'react'
import { CopyIcon } from 'lucide-react'
import { cn } from '@workbench/client-ui-kit/cn'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'

export interface InfoMetaRowProps {
  icon: ReactElement
  label: string
  value: string
  mono?: boolean
  /** 给出则渲染复制按钮（复制完整 value），值即按钮的可访问名。 */
  copyLabel?: string
}

export function InfoMetaRow({
  icon,
  label,
  value,
  mono = false,
  copyLabel,
}: InfoMetaRowProps): ReactElement {
  const copy = (): void => {
    void navigator.clipboard?.writeText(value)
  }

  const valueCls = cn('min-w-0 flex-1 truncate text-xs text-muted-foreground', mono && 'font-mono')
  const valueNode = <span className={valueCls}>{value}</span>

  return (
    <div className="flex items-center gap-2">
      <dt className="flex w-[4.5rem] shrink-0 items-center gap-1 text-xs whitespace-nowrap text-faint-foreground [&>svg]:translate-y-px">
        {icon}
        {label}
      </dt>
      <dd className="flex min-w-0 flex-1 items-center gap-1">
        {mono ? (
          <Tooltip>
            <TooltipTrigger asChild>{valueNode}</TooltipTrigger>
            <TooltipContent>{value}</TooltipContent>
          </Tooltip>
        ) : (
          valueNode
        )}
        {copyLabel !== undefined && (
          <button
            type="button"
            aria-label={copyLabel}
            onClick={copy}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-faint-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
          >
            <CopyIcon className="size-3" aria-hidden="true" />
          </button>
        )}
      </dd>
    </div>
  )
}
