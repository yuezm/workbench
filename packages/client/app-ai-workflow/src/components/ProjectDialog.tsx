import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import type { Project, ProjectInput } from '@workbench/protocol/entities'
import { isValidBranchName } from '@workbench/protocol/branch'
import { getKernelStore } from '@workbench/client-kernel-store'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { cn } from '@workbench/client-ui-kit/cn'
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
  const [branchesState, setBranchesState] = useState<{
    path: string
    list: string[]
    error: string | null
  }>({ path: '', list: [], error: null })
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [filterText, setFilterText] = useState('')
  const [currentIndex, setCurrentIndex] = useState(0)
  const listId = useId()
  const branchBoxRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ProjectField, string>>>({})
  const [pickerOpen, setPickerOpen] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const trimmedPath = path.trim()

  // 本地分支跟着路径走；读取失败不阻塞手填分支
  useEffect(() => {
    if (trimmedPath === '') return
    let store: ReturnType<typeof getKernelStore>
    try {
      store = getKernelStore()
    } catch {
      return
    }
    let alive = true
    const apply = (next: { list: string[]; error: string | null }): void => {
      if (!alive) return
      setBranchesState({ path: trimmedPath, list: next.list, error: next.error })
    }
    // 防抖：手输路径时每个按键都会改 trimmedPath，不能每个按键都起一个 git 子进程
    const timer = setTimeout(() => {
      void store.query('git.branches', { path: trimmedPath }).then(
        (list) => apply({ list: list ?? [], error: null }),
        (e: unknown) => apply({ list: [], error: errMsg(e) }),
      )
    }, 300)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [trimmedPath])

  const branchesCurrent = branchesState.path === trimmedPath
  const branches = branchesCurrent ? branchesState.list : []
  const branchesLoading = trimmedPath !== '' && !branchesCurrent
  const branchesError = branchesCurrent ? branchesState.error : null

  const keyword = filterText.trim().toLowerCase()
  const filteredBranches = branches.filter((branch) => branch.toLowerCase().includes(keyword))
  const activeIndex = Math.min(currentIndex, filteredBranches.length - 1)
  const activeBranch = dropdownOpen ? filteredBranches[activeIndex] : undefined
  const activeOptionId = activeBranch === undefined ? undefined : `${listId}-option-${activeIndex}`

  let branchHint = '留空表示未设置；可从本地分支选择或直接输入，修改后从下一次运行开始生效'
  if (branchesLoading) branchHint = '正在读取本地分支…'
  else if (branchesError !== null) branchHint = `本地分支读取失败：${branchesError}（可直接输入）`

  const openDropdown = (fromLast: boolean): void => {
    // 展开显示全部本地分支（不被已选分支名过滤）；输入文字时才过滤
    const start = fromLast ? branches.length - 1 : 0
    setFilterText('')
    setCurrentIndex(start)
    setDropdownOpen(true)
  }

  const closeDropdown = (): void => {
    setDropdownOpen(false)
    setFilterText('')
  }

  const pickBranch = (branch: string): void => {
    setMainBranch(branch)
    clearError('mainBranch')
    closeDropdown()
  }

  const onBranchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!dropdownOpen) {
        openDropdown(event.key === 'ArrowUp')
      } else if (filteredBranches.length > 0) {
        const step = event.key === 'ArrowDown' ? 1 : -1
        setCurrentIndex((activeIndex + step + filteredBranches.length) % filteredBranches.length)
      }
      return
    }
    if (event.key === 'Enter' && dropdownOpen && activeBranch !== undefined) {
      event.preventDefault()
      pickBranch(activeBranch)
      return
    }
    if (event.key === 'Escape' && dropdownOpen) {
      event.preventDefault()
      event.stopPropagation()
      closeDropdown()
      return
    }
    if (event.key === 'Tab') closeDropdown()
  }

  useEffect(() => {
    if (!dropdownOpen) return
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (target !== null && branchBoxRef.current?.contains(target) === true) return
      setDropdownOpen(false)
      setFilterText('')
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [dropdownOpen])

  // 高亮分支滚进浮层可视区（jsdom 无 scrollIntoView，用 ?. 兼容）
  useEffect(() => {
    if (!dropdownOpen || activeBranch === undefined) return
    document
      .getElementById(`${listId}-option-${activeIndex}`)
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [activeBranch, activeIndex, dropdownOpen, listId])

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
        {/* Radix 在 document 捕获阶段监听 Esc，输入框内 stopPropagation 拦不住，需在 onEscapeKeyDown 里取消关闭 */}
        <DialogContent
          className="max-h-[85vh] overflow-y-auto"
          onEscapeKeyDown={(event) => {
            if (!dropdownOpen) return
            event.preventDefault()
            closeDropdown()
          }}
        >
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

            <Field label="主分支" hint={branchHint} error={fieldErrors.mainBranch ?? null}>
              <div ref={branchBoxRef} className="relative">
                <div className="flex items-center gap-1.5">
                  <Input
                    aria-label="主分支"
                    role="combobox"
                    aria-expanded={dropdownOpen}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={activeOptionId}
                    autoComplete="off"
                    className="min-w-0 flex-1 font-mono"
                    placeholder="main / master"
                    value={mainBranch}
                    onChange={(e) => {
                      setMainBranch(e.target.value)
                      setFilterText(e.target.value)
                      clearError('mainBranch')
                      setCurrentIndex(0)
                      setDropdownOpen(true)
                    }}
                    onKeyDown={onBranchKeyDown}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="选择本地分支"
                    aria-expanded={dropdownOpen}
                    aria-controls={listId}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      if (dropdownOpen) closeDropdown()
                      else openDropdown(false)
                    }}
                  >
                    <ChevronDownIcon />
                  </Button>
                </div>
                {dropdownOpen && (
                  <div
                    id={listId}
                    role="listbox"
                    aria-label="本地分支列表"
                    className="absolute z-50 mt-1 max-h-48 w-full overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
                  >
                    {filteredBranches.length === 0 ? (
                      <p className="px-2 py-2 text-xs text-muted-foreground">
                        没有匹配的本地分支，可直接输入
                      </p>
                    ) : (
                      filteredBranches.map((branch, index) => (
                        <button
                          key={branch}
                          id={`${listId}-option-${index}`}
                          type="button"
                          role="option"
                          tabIndex={-1}
                          aria-selected={index === activeIndex}
                          className={cn(
                            'flex w-full items-center rounded-md px-2 py-1.5 text-left font-mono text-sm outline-none',
                            index === activeIndex
                              ? 'bg-accent text-accent-foreground'
                              : 'text-foreground hover:bg-accent',
                          )}
                          onMouseDown={(e) => e.preventDefault()}
                          onMouseEnter={() => setCurrentIndex(index)}
                          onClick={() => pickBranch(branch)}
                        >
                          {branch}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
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
