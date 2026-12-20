import type { ReactElement } from 'react'
import { cn } from '@workbench/client-ui-kit/cn'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'

export interface InfoMetaRowProps {
  icon: ReactElement
  label: string
  value: string
  mono?: boolean
}

export function InfoMetaRow({ icon, label, value, mono = false }: InfoMetaRowProps): ReactElement {
  return (
    <div className="flex items-center gap-2">
      <dt className="flex w-[3.75rem] shrink-0 items-center gap-1 text-xs text-faint-foreground">
        {icon}
        {label}
      </dt>
      <Tooltip>
        <TooltipTrigger asChild>
          <dd
            className={cn(
              'min-w-0 flex-1 truncate text-xs text-muted-foreground',
              mono && 'font-mono',
            )}
          >
            {value}
          </dd>
        </TooltipTrigger>
        <TooltipContent>{value}</TooltipContent>
      </Tooltip>
    </div>
  )
}
