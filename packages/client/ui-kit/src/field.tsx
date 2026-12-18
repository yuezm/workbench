import type { ReactElement, ReactNode } from 'react'
import { cn } from './cn'

const labelCls = 'text-xs font-medium text-muted-foreground'

export interface FieldProps {
  label: string
  /** 必填也需允许提交并展示校验错误，不用静默禁用按钮表达必填。 */
  required?: boolean
  hint?: ReactNode
  error?: string | null
  className?: string
  labelClassName?: string
  children: ReactNode
}

/** 错误用 label 内 span，保留点标签聚焦控件，又不塞入块级元素。 */
export function Field({
  label,
  required = false,
  hint,
  error,
  className,
  labelClassName,
  children,
}: FieldProps): ReactElement {
  const message = error ?? null
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className={cn('flex items-center gap-1', labelCls, labelClassName)}>
        {label}
        {required && (
          <span aria-hidden="true" className="text-destructive">
            *
          </span>
        )}
        {required && <span className="sr-only">必填</span>}
      </span>
      {children}
      {hint !== undefined && <span className="text-xs text-faint-foreground">{hint}</span>}
      {message !== null && message !== '' && (
        <span role="alert" className="text-xs text-destructive">
          {message}
        </span>
      )}
    </label>
  )
}
