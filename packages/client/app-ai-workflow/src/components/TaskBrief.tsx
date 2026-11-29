import { useState, type FormEvent, type ReactElement } from 'react'
import type { Task } from '@workbench/protocol/entities'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'
import { Button } from '@workbench/client-ui-primitives/button'
import { Textarea } from '@workbench/client-ui-primitives/textarea'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { badgeCls } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export interface TaskBriefProps {
  task: Task
  /**
   * 保存描述（`task.update`）：**给了才渲染「修改描述」入口**。
   *
   * 只有停在「待办」的任务会给（`TaskDetailPage` 按阶段语义判）：描述一旦进过提示词与运行
   * 记录，再改就是事后改写当年的输入，所以其它阶段一律只读。标题任何阶段都没有入口——
   * 它是任务的身份，改标题等于换一件事。
   */
  onSave?: (description: string) => Promise<void>
}

/** 描述正文：空值用弱化色写「没有描述」（空卡片容易被当成渲染失败）。 */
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

/**
 * 可改描述的任务说明：只读态给一句正文 + 「修改描述」，点开就地换成多行输入。
 *
 * 就地改而不是弹窗：描述往往要对着上面的审批 / 上下文补，弹窗会把那些内容盖住。
 * 取消 / 保存成功都回到只读；保存失败把文案留在编辑器里，输入不丢。
 */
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
        <Button type="button" variant="quiet" size="sm" onClick={() => setEditing(true)}>
          修改描述
        </Button>
      </div>
    </div>
  )
}

/** 描述编辑器：值只在这里（挂载即从当前描述起稿），保存成功后由父级收起。 */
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

/**
 * 任务说明（初始输入）：创建任务时给智能体的那段文字，单独成卡放在审批/通知之后、上下文之前。
 *
 * 为什么从「任务信息」里拿出来：它是这一页唯一一段长文本，和字段表挤在一起既没有边界也
 * 不好读；放在活动流前面，读起来就是「先看要求，再看过程」。只展示 `task.description`，
 * 不推导任何规则；后补的上下文仍在「上下文」里的反馈记录。
 *
 * 改写入口（M56）只在「待办」阶段存在：`onSave` 由详情页按阶段给，不给就是只读。
 */
export function TaskBrief({ task, onSave }: TaskBriefProps): ReactElement {
  return (
    <section aria-label="任务说明" className="flex flex-col gap-2">
      <h3 className="flex items-center gap-2 text-base font-medium text-foreground">
        任务说明
        <span className={badgeCls}>初始输入</span>
      </h3>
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
