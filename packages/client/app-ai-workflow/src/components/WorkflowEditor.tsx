import { useState, type ReactElement } from 'react'
import {
  stageKindOf,
  type StageInput,
  type WorkflowInput,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import { Field } from '@workbench/client-ui-kit/field'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Input } from '@workbench/client-ui-primitives/input'
import { SortHandle } from '@workbench/client-ui-kit/sort-handle'
import { cn } from '@workbench/client-ui-kit/cn'
import { useRowDrag } from '@workbench/client-ui-kit/use-row-drag'
import { useKernelView } from '@workbench/client-shell/useKernelView'
import { STAGE_KIND_META } from '../model/stage-kinds'
import {
  addUserStage,
  draftToInput,
  firstUserStageIndex,
  moveStageToIndex,
  removeStageAt,
  toDraft,
  userStageRange,
  validateDraft,
  withBuiltinStages,
  type DraftErrors,
  type StageMove,
  type WorkflowDraft,
} from '../model/stage-draft'
import { StagePanel } from './StagePanel'
import { WorkflowIcon } from './icons'

export type { StageMove }
export { moveStageToIndex }

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

interface WorkflowEditorProps {
  workflow: WorkflowWithStages | null
  /** 预填草稿（从 SOP 模板新建时用）；给了就以它为准，忽略 `workflow` 的推导 */
  initial?: WorkflowInput | null
  onSave: (input: WorkflowInput) => Promise<void>
  onCancel: () => void
}

export function WorkflowEditor({
  workflow,
  initial,
  onSave,
  onCancel,
}: WorkflowEditorProps): ReactElement {
  const [draft, setDraft] = useState<WorkflowDraft>(() => {
    const seed = initial ?? toDraft(workflow)
    return { ...seed, stages: withBuiltinStages(seed.stages) }
  })
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<DraftErrors>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [selected, setSelected] = useState(() => firstUserStageIndex(draft.stages))
  const agents = useKernelView('agents.all') ?? []
  // 阶段脚本的连接候选：只列已启用的命令执行器（内核不校验 executorKey，界面替人挡一层）
  const runtimes = useKernelView('runtimes.all') ?? []
  const commandRuntimes = runtimes.filter(
    (runtime) => runtime.enabled && runtime.executorKey === 'command',
  )
  const workflows = useKernelView('workflows.all') ?? []
  const handoffWorkflows = workflows.filter((item) => item.id !== workflow?.id)

  const patchStage = (i: number, patch: Partial<StageInput>): void =>
    setDraft((d) => ({ ...d, stages: d.stages.map((s, k) => (k === i ? { ...s, ...patch } : s)) }))

  const addStage = (): void => {
    const inserted = addUserStage(draft.stages)
    setDraft((d) => ({ ...d, stages: inserted.stages }))
    setSelected(inserted.index)
  }

  const removeSelected = (): void => {
    const i = Math.min(selected, draft.stages.length - 1)
    const next = removeStageAt(draft.stages, selected, i)
    setDraft((d) => ({ ...d, stages: next.stages }))
    setSelected(next.selected)
  }

  const applyStageMove = (i: number, j: number): void => {
    const next = moveStageToIndex(draft.stages, selected, i, j)
    setDraft((d) => ({ ...d, stages: next.stages }))
    setSelected(next.selected)
  }

  /** 落点只是行下标：解析交给纯函数，新建阶段无 id 用位置键兜底 */
  const stageKeys = draft.stages.map((s, i) => s.id ?? `new-${i}`)
  const drag = useRowDrag((fromKey, toKey) => {
    applyStageMove(stageKeys.indexOf(fromKey), stageKeys.indexOf(toKey))
  })

  const moveStage = (i: number, dir: -1 | 1): void => {
    applyStageMove(i, i + dir)
  }

  /** 保存为整份阶段定义：保留既有 id 和 builtin 键，由内核识别内置阶段 */
  const save = async (ev: React.FormEvent): Promise<void> => {
    ev.preventDefault()
    setSubmitError(null)
    const input = draftToInput(draft)
    const next = validateDraft(input, commandRuntimes)
    setErrors(next)
    if (Object.keys(next).length > 0) {
      // 出错的阶段要顺手展开，不然提示藏在看不见的右侧面板里
      if (next.stageIndex !== undefined) setSelected(next.stageIndex)
      return
    }

    setSaving(true)
    try {
      await onSave(input)
    } catch (e) {
      setSubmitError(`保存失败：${errMsg(e)}`)
    } finally {
      setSaving(false)
    }
  }

  const clearError = (key: keyof DraftErrors): void =>
    setErrors((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })

  const index = Math.min(selected, draft.stages.length - 1)
  const stage = draft.stages[index]
  const range = userStageRange(draft.stages)
  const stageErrors = errors.stageIndex === index ? errors : null

  return (
    <form className="flex min-h-0 flex-1 flex-col gap-5" onSubmit={save}>
      {/* 字段区自己滚动：标题、校验错误与底部保存/取消始终留在视口里 */}
      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-1">
        <div className="flex items-center gap-2">
          <WorkflowIcon className="size-3.5 translate-y-px text-brand" />
          <div className="flex flex-col">
            <h3 className="text-base font-semibold text-foreground">工作流定义</h3>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <Field label="名称" className="w-56" required error={errors.name}>
            <Input
              aria-label="工作流名称"
              value={draft.name}
              onChange={(e) => {
                clearError('name')
                setDraft((d) => ({ ...d, name: e.target.value }))
              }}
            />
          </Field>
          <Field label="描述" className="min-w-0 flex-1">
            <Input
              aria-label="工作流描述"
              value={draft.description ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
            />
          </Field>
        </div>

        <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-xs font-medium text-faint-foreground">阶段</span>
            <ul className="flex flex-col gap-1" aria-label="阶段列表">
              {draft.stages.map((s, i) => {
                const isActive = i === index
                /** 内置阶段不给排序入口：位置由系统按类别排定，拖动也接不了落点 */
                const movable = s.builtin == null
                const key = stageKeys[i]
                return (
                  <li
                    key={key}
                    {...(movable ? drag.rowProps(key) : {})}
                    className={cn(
                      'group flex items-center gap-1 rounded-lg transition-colors duration-150',
                      drag.draggingId === key ? 'opacity-40' : undefined,
                      // 落点只换底色不加边框：拖动过程中行高不能变，否则整份列表会跳
                      drag.overId === key && 'bg-primary/[0.08]',
                    )}
                  >
                    <button
                      type="button"
                      aria-label={`阶段${i + 1}`}
                      aria-current={isActive ? 'true' : undefined}
                      className={cn(
                        'flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors duration-150 outline-none',
                        'focus-visible:ring-2 focus-visible:ring-ring/60',
                        isActive
                          ? 'bg-primary/15 text-foreground'
                          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                      onClick={() => setSelected(i)}
                    >
                      <span
                        className={cn(
                          'grid size-5 shrink-0 place-items-center rounded-md text-xs font-medium',
                          isActive ? 'bg-primary/25 text-brand' : 'bg-accent text-faint-foreground',
                        )}
                      >
                        {i + 1}
                      </span>
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          STAGE_KIND_META[stageKindOf(s)].dot,
                        )}
                        aria-hidden="true"
                      />
                      <span className="truncate">{s.name || `阶段${i + 1}`}</span>
                    </button>

                    {/* 抓手支持鼠标拖行与聚焦后按 ↑ / ↓；内置阶段无抓手 */}
                    {movable && (
                      <SortHandle
                        label={`拖动排序：阶段${i + 1}`}
                        onMoveUp={i > range.start ? () => moveStage(i, -1) : undefined}
                        onMoveDown={i < range.end - 1 ? () => moveStage(i, 1) : undefined}
                        className={cn(
                          'transition-opacity duration-150',
                          'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
                          isActive && 'opacity-100',
                        )}
                      />
                    )}
                  </li>
                )
              })}
            </ul>
            <Button type="button" variant="secondary" size="sm" onClick={addStage}>
              添加阶段
            </Button>
          </div>

          <StagePanel
            stage={stage}
            index={index}
            options={{ stages: draft.stages, agents, commandRuntimes, handoffWorkflows, workflows }}
            nameError={stageErrors?.stageName}
            onPatch={(patch) => {
              if ('name' in patch) clearError('stageName')
              patchStage(index, patch)
            }}
            onDelete={removeSelected}
          />
        </div>
      </div>

      {/* 悬空目标属于某个阶段：错误条跟着它所在的面板走，而不是只剩页脚一句 */}
      {stageErrors?.form !== undefined && <FormError message={stageErrors.form} />}
      {errors.form !== undefined && stageErrors?.form === undefined && (
        <FormError message={errors.form} />
      )}
      <FormError message={submitError} />

      <div className="flex shrink-0 items-center gap-2 border-t border-border pt-4">
        <Button type="submit" variant="default" size="sm" disabled={saving} className="ml-auto">
          {saving ? '保存中…' : '保存'}
        </Button>
        <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
          取消
        </Button>
      </div>
    </form>
  )
}
