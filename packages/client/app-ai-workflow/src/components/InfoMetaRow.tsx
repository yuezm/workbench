import type { ReactElement } from 'react'
import { CopyIcon } from 'lucide-react'
import { cn } from '@workbench/client-ui-kit/cn'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'

export interface InfoMetaRowProps {
  icon: ReactElement
  label: string
  value: string
  mono?: boolean
  /** 长 ID 只显示短前缀（前 8 位 + …）；Tooltip 与复制仍是完整值 */
  shorten?: boolean
  /** 给出则渲染复制按钮（复制完整 value），值即按钮的可访问名。 */
  copyLabel?: string
}

/** 完整 UUID 一行放不下；短 ID（测试/旧数据）原样展示 */
export function shortenId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}…` : value
}

export function InfoMetaRow({
  icon,
  label,
  value,
  mono = false,
  shorten = false,
  copyLabel,
}: InfoMetaRowProps): ReactElement {
  const copy = (): void => {
    void navigator.clipboard?.writeText(value)
  }
  const shown = shorten ? shortenId(value) : value

  return (
    <div className="flex items-center gap-2">
      <dt className="flex w-[4.5rem] shrink-0 items-center gap-1 text-xs whitespace-nowrap text-faint-foreground">
        {icon}
        {label}
      </dt>
      <dd className="flex min-w-0 flex-1 items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-xs text-muted-foreground',
                mono && 'font-mono',
              )}
            >
              {shown}
            </span>
          </TooltipTrigger>
          <TooltipContent>{value}</TooltipContent>
        </Tooltip>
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
