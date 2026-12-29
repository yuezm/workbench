import { useEffect, useState, type ReactElement } from 'react'
import type { Runtime, RuntimeExecutorChoice, RuntimeInput } from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { Field } from '@workbench/client-ui-kit/field'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Input } from '@workbench/client-ui-primitives/input'
import { Label } from '@workbench/client-ui-primitives/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@workbench/client-ui-primitives/select'
import { Textarea } from '@workbench/client-ui-primitives/textarea'
import { getKernelStore } from '@workbench/client-kernel-store'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** 焦点定位：下拉没转发 ref，统一按 aria-label 从表单里取控件 */
function focusControl(form: HTMLFormElement, label: string): void {
  form.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus()
}

const ARGS_TEMPLATE_HINT = 'JSON 数组，占位符 {model}/{effort}/{cwd}/{context}/{prompt}'

export interface RuntimeDialogProps {
  runtime?: Runtime | null
  initial?: RuntimeInput | null
  /** 新建时固定执行器（Harness 子页），不可切换且按它自己的 manifest 默认值预填。 */
  lockedExecutorKey?: string
  onSubmit: (input: RuntimeInput) => Promise<void>
  onCancel: () => void
}

export function RuntimeDialog({
  runtime = null,
  initial = null,
  lockedExecutorKey,
  onSubmit,
  onCancel,
}: RuntimeDialogProps): ReactElement {
  const editing = runtime !== null
  const locked = lockedExecutorKey !== undefined && !editing

  const [name, setName] = useState(initial?.name ?? runtime?.name ?? '')
  const [executorKey, setExecutorKey] = useState(
    locked ? lockedExecutorKey : (initial?.executorKey ?? runtime?.executorKey ?? ''),
  )
  const [command, setCommand] = useState(initial?.command ?? runtime?.command ?? '')
  const [profile, setProfile] = useState(initial?.profile ?? runtime?.profile ?? '')
  const [argsTemplate, setArgsTemplate] = useState(
    initial?.argsTemplate ?? runtime?.argsTemplate ?? '',
  )
  const [enabled, setEnabled] = useState(runtime?.enabled ?? true)
  const [executors, setExecutors] = useState<RuntimeExecutorChoice[]>([])
  const [executorsLoading, setExecutorsLoading] = useState(true)
  const [executorsError, setExecutorsError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [commandError, setCommandError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // 从宿主视图取执行器清单，新建按 manifest 预填，编辑保留现值
  useEffect(() => {
    let alive = true
    void getKernelStore()
      .query('runtimes.executors')
      .then((list) => {
        if (!alive) return
        // 宿主视图正常返回数组；桩 / 读失败时按空清单处理（下拉禁用并提示）
        const choices = list ?? []
        setExecutors(choices)
        const target = locked ? choices.find((item) => item.key === lockedExecutorKey) : choices[0]
        if (locked) setExecutorKey(lockedExecutorKey)
        else if (target !== undefined) {
          setExecutorKey((prev) => (prev === '' ? target.key : prev))
        }
        if (editing || target === undefined) return
        setCommand((prev) => (prev.trim() === '' ? target.command : prev))
        setProfile((prev) => (prev.trim() === '' ? target.profile : prev))
      })
      .catch((e: unknown) => {
        if (alive) setExecutorsError(errMsg(e))
      })
      .finally(() => {
        if (alive) setExecutorsLoading(false)
      })
    return () => {
      alive = false
    }
  }, [editing, locked, lockedExecutorKey])

  const changeExecutor = (key: string): void => {
    setExecutorKey(key)
    if (editing) return
    const choice = executors.find((item) => item.key === key) as RuntimeExecutorChoice
    setCommand(choice.command)
    setProfile(choice.profile)
  }

  const shownExecutors =
    locked && !executors.some((item) => item.key === lockedExecutorKey)
      ? [
          {
            key: lockedExecutorKey,
            label: lockedExecutorKey,
            command: '',
            profile: '',
          },
          ...executors,
        ]
      : executors

  const submit = async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
    ev.preventDefault()
    setError(null)
    setNameError(null)
    setCommandError(null)

    if (name.trim() === '') {
      setNameError('名称必填')
      focusControl(ev.currentTarget, '运行时名称')
      return
    }

    // command 执行器没有默认命令：先拦住空命令，别让用户撞上探测失败
    if (command.trim() === '') {
      setCommandError('命令必填：填命令名或绝对路径（如 pnpm）')
      focusControl(ev.currentTarget, '运行时命令')
      return
    }

    setSaving(true)
    try {
      const input: RuntimeInput = {
        name: name.trim(),
        command: command.trim(),
        profile: profile.trim(),
        argsTemplate: argsTemplate.trim(),
        enabled,
      }
      // 清单加载失败时没有可选执行器：不写空串 key（IPC 会把空串当成未注册的 key 拒绝）
      const key = locked ? lockedExecutorKey : executorKey
      if (key !== '') input.executorKey = key
      await onSubmit(input)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={() => {
        // Radix 受控弹窗无 Trigger：dismiss 只会发 false，故直接收口
        onCancel()
      }}
    >
      {/* 高度上限 + 内部滚动：字段多的表单不把弹窗顶出视口（RULE-ui.md「色彩与组件书写禁令」） */}
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? '编辑运行时' : '新建运行时'}</DialogTitle>
        </DialogHeader>

        <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="名称" required error={nameError}>
              <Input
                aria-label="运行时名称"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setNameError(null)
                }}
              />
            </Field>
            <Field
              label="执行器"
              error={executorsError === null ? null : `执行器加载失败：${executorsError}`}
            >
              <Select
                value={executorKey}
                onValueChange={changeExecutor}
                disabled={locked || shownExecutors.length === 0}
              >
                <SelectTrigger aria-label="运行时执行器" className="w-full">
                  <SelectValue
                    placeholder={executorsLoading ? '正在读取执行器…' : '无可用执行器'}
                  />
                </SelectTrigger>
                <SelectContent>
                  {shownExecutors.map((item) => (
                    <SelectItem key={item.key} value={item.key}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="命令" required hint="命令名或绝对路径" error={commandError}>
              <Input
                aria-label="运行时命令"
                className="font-mono"
                value={command}
                onChange={(e) => {
                  setCommand(e.target.value)
                  setCommandError(null)
                }}
              />
            </Field>
            <Field label="profile">
              <Input
                aria-label="运行时 profile"
                className="font-mono"
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
              />
            </Field>
            <Field label="参数模板" className="col-span-2" hint={ARGS_TEMPLATE_HINT}>
              <Textarea
                aria-label="运行时参数模板"
                className="max-h-48 min-h-20 resize-y font-mono"
                placeholder='["--print","{prompt}"]'
                value={argsTemplate}
                onChange={(e) => setArgsTemplate(e.target.value)}
              />
            </Field>
          </div>

          <p className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-faint-foreground">
            一条连接可被多个智能体复用。
          </p>

          {editing && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-muted-foreground">启用</span>
              <Label className="flex items-center gap-2 text-sm font-normal text-muted-foreground">
                <input
                  type="checkbox"
                  aria-label="启用运行时"
                  className="size-4 accent-[var(--ring)]"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                <span>启用后派发</span>
              </Label>
            </div>
          )}

          <FormError message={error} onDismiss={() => setError(null)} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
              取消
            </Button>
            <Button type="submit" variant="default" size="sm" disabled={saving}>
              {editing ? '保存' : '添加'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
