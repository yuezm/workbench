import { useRef, useState, type FormEvent, type ReactElement } from 'react'
import { TASK_COMMENT_LIMITS } from '@workbench/protocol/task-comment'
import { Button } from '@workbench/client-ui-primitives/button'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Textarea } from '@workbench/client-ui-primitives/textarea'
import { cn } from '@workbench/client-ui-kit/cn'

const textareaCls = 'min-h-20 resize-y'

export interface TaskCommentFormProps {
  value: string
  onChange: (value: string) => void
  rerun: boolean
  onRerunChange: (value: boolean) => void
  /** 当前阶段是否交给智能体：不是的话勾选框禁用，反馈只作上下文 */
  canRerun: boolean
  busy: boolean
  error: string | null
  onSubmit: (event: FormEvent) => void
}

export function TaskCommentForm({
  value,
  onChange,
  rerun,
  onRerunChange,
  canRerun,
  busy,
  error,
  onSubmit,
}: TaskCommentFormProps): ReactElement {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [emptyError, setEmptyError] = useState(false)

  const submit = (event: FormEvent): void => {
    if (value.trim() === '') {
      event.preventDefault()
      setEmptyError(true)
      textareaRef.current?.focus()
      return
    }
    setEmptyError(false)
    onSubmit(event)
  }

  return (
    <form
      aria-label="添加反馈"
      className="flex flex-col gap-2 rounded-xl border border-border bg-card bg-linear-to-b from-highlight/[0.03] to-transparent p-3 transition-colors duration-200 focus-within:border-primary/50"
      onSubmit={submit}
    >
      <Textarea
        ref={textareaRef}
        aria-label="反馈内容"
        className={textareaCls}
        maxLength={TASK_COMMENT_LIMITS.text}
        placeholder="补充背景、指出问题、给验收意见…"
        value={value}
        disabled={busy}
        onChange={(e) => {
          onChange(e.target.value)
          setEmptyError(false)
        }}
      />

      <FormError message={emptyError ? '写点内容再发送。' : null} />
      <FormError message={error} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label
          className={cn(
            'flex items-center gap-2 text-sm',
            canRerun ? 'text-muted-foreground' : 'text-faint-foreground',
          )}
        >
          <input
            type="checkbox"
            aria-label="同时让智能体接着做"
            className="size-3.5 accent-primary"
            checked={rerun && canRerun}
            disabled={!canRerun || busy}
            onChange={(e) => onRerunChange(e.target.checked)}
          />
          同时让智能体接着做
        </label>
        <Button type="submit" variant="default" size="sm" disabled={busy}>
          {busy ? '发送中…' : '发送反馈'}
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">
        {canRerun
          ? '勾选后若没有运行中的轮次，会立刻再跑一轮。'
          : '当前阶段不交给智能体：反馈只记上下文。'}
      </p>
    </form>
  )
}
