import type { ReactElement } from 'react'
import { cn } from './cn'

const closeIcon = (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
)

export interface FormErrorProps {
  message: string | null | undefined
  /** 仅可清空的写命令错误给关闭按钮；读视图错误不应被关掉。 */
  onDismiss?: () => void
  className?: string
}

export function FormError({ message, onDismiss, className }: FormErrorProps): ReactElement | null {
  if (message === null || message === undefined || message === '') return null
  return (
    <p
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive',
        className,
      )}
    >
      <span className="min-w-0 flex-1 break-words">{message}</span>
      {onDismiss !== undefined && (
        <button
          type="button"
          aria-label="关闭错误提示"
          className="grid size-5 shrink-0 place-items-center rounded-sm text-destructive transition-colors duration-150 hover:bg-destructive/20"
          onClick={onDismiss}
        >
          {closeIcon}
        </button>
      )}
    </p>
  )
}
