import { useEffect, useRef, useState, type ReactElement } from 'react'
import { CheckIcon, CircleAlertIcon, CopyIcon } from 'lucide-react'
import { cn } from '@workbench/client-ui-kit/cn'
import { toast } from '@workbench/client-ui-kit/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'

type CopyState = 'idle' | 'copied' | 'failed'

/** 图标回弹时长：够看清，又不让按钮长时间停在「已复制」上 */
const COPY_FEEDBACK_MS = 1600

export interface InfoMetaRowProps {
  icon: ReactElement
  label: string
  value: string
  mono?: boolean
  /** 给出则渲染复制按钮（复制完整 value），值即按钮的可访问名；以「复制…」命名，成功轻提示改为「已复制…」。 */
  copyLabel?: string
}

export function InfoMetaRow({
  icon,
  label,
  value,
  mono = false,
  copyLabel,
}: InfoMetaRowProps): ReactElement {
  const [copyState, setCopyState] = useState<CopyState>('idle')
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(resetTimer.current), [])

  const flashCopyState = (next: Exclude<CopyState, 'idle'>): void => {
    clearTimeout(resetTimer.current)
    setCopyState(next)
    resetTimer.current = setTimeout(() => {
      setCopyState('idle')
    }, COPY_FEEDBACK_MS)
  }

  const copy = async (label: string): Promise<void> => {
    try {
      const clipboard = navigator.clipboard
      if (clipboard === undefined) throw new Error('clipboard unavailable')
      await clipboard.writeText(value)
      flashCopyState('copied')
      toast(label.replace(/^复制/, '已复制'))
    } catch {
      flashCopyState('failed')
      toast('复制失败，请手动复制', 'info')
    }
  }

  const StateIcon =
    copyState === 'copied' ? CheckIcon : copyState === 'failed' ? CircleAlertIcon : CopyIcon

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
            onClick={() => {
              void copy(copyLabel)
            }}
            className={cn(
              'inline-flex size-5 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none',
              copyState === 'idle' && 'text-faint-foreground hover:bg-accent hover:text-foreground',
              copyState === 'copied' && 'text-success hover:bg-accent',
              copyState === 'failed' && 'text-destructive hover:bg-accent',
            )}
          >
            <StateIcon className="size-3" aria-hidden="true" />
          </button>
        )}
      </dd>
    </div>
  )
}
