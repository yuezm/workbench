import { useState, type FormEvent, type ReactElement } from 'react'
import type { Task } from '@workbench/protocol/entities'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'
import { Button } from '@workbench/client-ui-primitives/button'
import { Textarea } from '@workbench/client-ui-primitives/textarea'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { cn } from '@workbench/client-ui-kit/cn'
import { EditIcon } from './icons'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export interface TaskBriefProps {
  task: Task
  /** 保存描述入口仅待办阶段传入，避免改写已进提示词的历史输入 */
  onSave?: (description: string) => Promise<void>
}

function BriefText({ text }: { text: string }): ReactElement {
  return (
    <p
      className={cn(
        'text-sm break-words whitespace-pre-wrap',
        text === '' ? 'text-faint-foreground' : 'text-foreground',
      )}
    >
      {text === '' ? '没有描述' : text}
    </p>
  )
}

/** 就地编辑而非弹窗，便于对照上方审批上下文；保存失败保留输入 */
function EditableBrief({
  description,
  onSave,
}: {
  description: string
  onSave: (description: string) => Promise<void>
}): ReactElement {
  const [editing, setEditing] = useState(false)
  if (editing) {
    return <BriefEditor initial={description} onSave={onSave} onClose={() => setEditing(false)} />
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3">
      <BriefText text={description} />
      <div className="flex items-center justify-end">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="修改描述"
          onClick={() => setEditing(true)}
        >
          <EditIcon className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}

function BriefEditor({
  initial,
  onSave,
  onClose,
}: {
  initial: string
  onSave: (description: string) => Promise<void>
  onClose: () => void
}): ReactElement {
  const [value, setValue] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      // 首尾空白不进正文（与内核同一口径：去空白后没变化就不产事实）
      await onSave(value.trim())
      onClose()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      aria-label="修改任务描述"
      className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3"
      onSubmit={submit}
    >
      <Textarea
        aria-label="任务描述"
        className="max-h-48 min-h-24 resize-y"
        maxLength={COMMAND_LIMITS.description}
        placeholder="背景、验收标准"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <FormError message={error} />
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="quiet" size="sm" disabled={saving} onClick={onClose}>
          取消
        </Button>
        <Button
          type="submit"
          variant="default"
          size="sm"
          disabled={saving}
          className="disabled:opacity-40"
        >
          保存
        </Button>
      </div>
    </form>
  )
}

/** 任务说明独立成卡，先看要求再看过程；是否可改写由上层按阶段决定 */
export function TaskBrief({ task, onSave }: TaskBriefProps): ReactElement {
  return (
    <section aria-label="任务说明" className="flex flex-col gap-2">
      <h3 className="text-base font-medium text-foreground">任务说明</h3>
      {onSave === undefined ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3">
          <BriefText text={task.description} />
        </div>
      ) : (
        <EditableBrief description={task.description} onSave={onSave} />
      )}
    </section>
  )
}
