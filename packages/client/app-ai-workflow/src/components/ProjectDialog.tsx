import { useState, type ReactElement } from 'react'
import type { Project, ProjectInput } from '@workbench/protocol/entities'
import { isValidBranchName } from '@workbench/protocol/branch'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { Field } from '@workbench/client-ui-kit/field'
import { FolderPickerDialog } from '@workbench/client-ui-kit/folder-picker'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Input } from '@workbench/client-ui-primitives/input'
import { Label } from '@workbench/client-ui-primitives/label'
import { Textarea } from '@workbench/client-ui-primitives/textarea'

export interface ProjectDialogProps {
  project?: Project
  onSave: (input: ProjectInput, id?: string) => Promise<void>
  onCancel: () => void
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

type ProjectField = 'name' | 'path' | 'mainBranch'

const FIELD_CONTROL: Record<ProjectField, string> = {
  name: '工作区名称',
  path: '文件夹路径',
  mainBranch: '主分支',
}

function focusControl(form: HTMLFormElement, label: string): void {
  form.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus()
}

function folderName(path: string): string {
  const segments = path.split(/[\\/]+/).filter((segment) => segment !== '')
  return segments[segments.length - 1] ?? path
}

export function ProjectDialog({ project, onSave, onCancel }: ProjectDialogProps): ReactElement {
  const editing = project !== undefined
  const [name, setName] = useState(project?.name ?? '')
  const [path, setPath] = useState(project?.path ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [mainBranch, setMainBranch] = useState(project?.mainBranch ?? '')
  const [busy, setBusy] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProjectField, string>>>({})
  const [pickerOpen, setPickerOpen] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const canSave = name.trim() !== '' && path.trim() !== ''

  const clearError = (field: ProjectField): void => {
    setFieldErrors((prev) => ({ ...prev, [field]: undefined }))
  }

  const validate = (): { field: ProjectField; message: string } | null => {
    if (name.trim() === '') return { field: 'name', message: '工作区名称必填' }
    if (path.trim() === '') return { field: 'path', message: '文件夹路径必填' }
    const branch = mainBranch.trim()
    if (branch !== '' && !isValidBranchName(branch)) {
      return { field: 'mainBranch', message: '主分支不是合法的 git 分支名' }
    }
    return null
  }

  const pickFolder = (picked: string): void => {
    setPath(picked)
    clearError('path')
    if (name.trim() === '') setName(folderName(picked))
    setPickerOpen(false)
  }

  const submit = async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
    ev.preventDefault()
    setSubmitError(null)
    const problem = validate()
    if (problem !== null) {
      setFieldErrors({ [problem.field]: problem.message })
      focusControl(ev.currentTarget, FIELD_CONTROL[problem.field])
      return
    }
    setFieldErrors({})

    setBusy(true)
    try {
      await onSave(
        {
          name: name.trim(),
          path: path.trim(),
          description: description.trim(),
          mainBranch: mainBranch.trim(),
        },
        project?.id,
      )
    } catch (e) {
      // 父级同时把文案挂到页面顶部错误条；这里就地再显示一次，弹窗不关
      setSubmitError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={() => {
          // Radix 受控弹窗无 Trigger：dismiss 只会发 false，故直接收口
          onCancel()
        }}
      >
        {/* 高度上限 + 内部滚动：长备注 / 窄窗口下不把弹窗顶出视口（RULE-ui.md「色彩与组件书写禁令」） */}
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑工作区' : '新建工作区'}</DialogTitle>
          </DialogHeader>
          <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
            <Field label="工作区名称" required error={fieldErrors.name ?? null}>
              <Input
                aria-label="工作区名称"
                placeholder="用来区分工作区的名字"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  clearError('name')
                }}
              />
            </Field>

            {/* 路径格不用 Field：整块列布局会让选择按钮掉到输入框下面且矮 4px */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="project-path" className="gap-1">
                文件夹路径
                <span aria-hidden="true" className="text-destructive">
                  *
                </span>
                <span className="sr-only">必填</span>
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="project-path"
                  aria-label="文件夹路径"
                  className="min-w-0 flex-1 font-mono text-sm"
                  placeholder="D:\\Codes\\workbench"
                  value={path}
                  onChange={(e) => {
                    setPath(e.target.value)
                    clearError('path')
                  }}
                />
                {/* 默认 `md`（h-9）与输入框同高；`shrink-0` 让它不被长路径挤窄 */}
                <Button
                  type="button"
                  variant="secondary"
                  className="shrink-0"
                  disabled={busy}
                  onClick={() => {
                    setPickerOpen(true)
                  }}
                >
                  选择文件夹
                </Button>
              </div>
              <span className="text-xs text-faint-foreground">从选择器挑，或粘贴绝对路径</span>
              {fieldErrors.path !== undefined && fieldErrors.path !== '' && (
                <span role="alert" className="text-xs text-destructive">
                  {fieldErrors.path}
                </span>
              )}
            </div>

            <Field
              label="主分支"
              hint="留空表示未设置；修改后从下一次运行开始生效"
              error={fieldErrors.mainBranch ?? null}
            >
              <Input
                aria-label="主分支"
                placeholder="main / release/v3.4.6"
                value={mainBranch}
                onChange={(e) => {
                  setMainBranch(e.target.value)
                  clearError('mainBranch')
                }}
              />
            </Field>

            <Field label="备注">
              <Textarea
                aria-label="工作区备注"
                className="max-h-48 min-h-20 resize-y"
                placeholder="这个工作区在做什么（可空）"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>

            <p className="text-xs text-faint-foreground">工作区文件夹 = 该工作区任务的运行目录。</p>

            <FormError message={submitError} onDismiss={() => setSubmitError(null)} />

            <div className="mt-2 flex flex-col items-end gap-1.5">
              {!canSave && (
                <p className="text-xs text-faint-foreground">名称与文件夹路径都必填。</p>
              )}
              <div className="flex items-center gap-2">
                <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
                  取消
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  size="sm"
                  disabled={busy || !canSave}
                  className="disabled:opacity-40"
                >
                  保存
                </Button>
              </div>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {/* 选择器是本弹窗的兄弟节点：Radix 的两个 Dialog 各自成 portal，先选目录再回来填名字 */}
      {pickerOpen && (
        <FolderPickerDialog
          start={path.trim() === '' ? undefined : path.trim()}
          list={(target) => window.workbench.listDirs(target)}
          onPick={pickFolder}
          onCancel={() => setPickerOpen(false)}
        />
      )}
    </>
  )
}
