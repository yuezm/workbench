import { useState, type ReactElement } from 'react'
import { ChevronRightIcon, Trash2Icon } from 'lucide-react'
import type { WorkflowInput, WorkflowTier, WorkflowWithStages } from '@workbench/protocol/entities'
import type { StageMetric } from '@workbench/protocol/views'
import { Button } from '@workbench/client-ui-primitives/button'
import { ConfirmDialog } from '@workbench/client-ui-kit/confirm-dialog'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Menu } from '@workbench/client-ui-kit/menu'
import { SortHandle } from '@workbench/client-ui-kit/sort-handle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { cn } from '@workbench/client-ui-kit/cn'
import { useRowDrag } from '@workbench/client-ui-kit/use-row-drag'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelView, useKernelViewState } from '@workbench/client-shell/useKernelView'
import { useEntityOrder } from '../model/entity-order'
import { SOP_TEMPLATES, draftFromTemplate, type SopTemplate } from '../model/sop-templates'
import { dropVanishedStages } from '../model/stage-draft'
import { WorkflowEditor } from './WorkflowEditor'
import { EditIcon, WorkflowIcon } from './icons'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** 档位用完整名称：指标表是给人看的，「快 / 标 / 全」像内部代号 */
const TIER_LABEL: Record<WorkflowTier, string> = { quick: '快速', standard: '标准', full: '完整' }

function tierLine(stage: StageMetric): string {
  return stage.byTier
    .filter((entry) => entry.runs > 0)
    .map((entry) => `${TIER_LABEL[entry.tier]} ${entry.runs}`)
    .join(' · ')
}

/** 指标表头：术语带一句解释，手机/读屏也能通过聚焦打开 Tooltip */
function MetricHead({
  label,
  hint,
  className,
}: {
  label: string
  hint: string
  className: string
}): ReactElement {
  return (
    <th className={cn('py-1.5 font-normal whitespace-nowrap', className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="cursor-help underline decoration-dotted underline-offset-2">
            {label}
          </span>
        </TooltipTrigger>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
    </th>
  )
}

function StageChain({ workflow }: { workflow: WorkflowWithStages }): ReactElement {
  return (
    <div
      aria-label={`阶段链：${workflow.name}`}
      className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"
    >
      {workflow.stages.map((stage, index) => (
        <span key={`${stage.id}-${index}`} className="flex min-w-0 items-center gap-1">
          {index > 0 && (
            <ChevronRightIcon
              className="size-3 shrink-0 text-faint-foreground"
              aria-hidden="true"
            />
          )}
          <span className="inline-flex min-w-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
            {stage.name}
          </span>
        </span>
      ))}
    </div>
  )
}

export function WorkflowManager(): ReactElement {
  const { data, error: readError } = useKernelViewState('workflows.all')
  const { items: workflows, move, moveTo } = useEntityOrder('workflow', data ?? [])
  const drag = useRowDrag(moveTo)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editing, setEditing] = useState<WorkflowWithStages | null | undefined>(undefined)
  const [seed, setSeed] = useState<WorkflowInput | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [pendingRemove, setPendingRemove] = useState<WorkflowWithStages | null>(null)

  const activeId =
    selectedId !== null && workflows.some((w) => w.id === selectedId)
      ? selectedId
      : workflows[0]?.id
  const metrics = useKernelView(
    'workflow.stage-metrics',
    activeId === undefined ? null : { workflowId: activeId },
  )
  const measured = (metrics?.stages ?? []).filter(
    (stage) => stage.runs > 0 || stage.asks > 0 || stage.humanComments > 0,
  )

  const openEditor = (workflow: WorkflowWithStages | null): void => {
    setSaveError(null)
    setSeed(null)
    setEditing(workflow)
  }

  const openTemplate = (template: SopTemplate): void => {
    setSaveError(null)
    setSeed(draftFromTemplate(template))
    setEditing(null)
  }

  const remove = async (id: string): Promise<void> => {
    setActionError(null)
    try {
      await getKernelStore().dispatch({ type: 'workflow.remove', commandId: '', id })
      setEditing((prev) => (prev && prev.id === id ? undefined : prev))
    } catch (e) {
      setActionError(errMsg(e))
    }
  }

  const save = async (input: WorkflowInput): Promise<void> => {
    setSaveError(null)
    try {
      const store = getKernelStore()
      if (editing) {
        // 编辑期间别处可能改过阶段：保存前用一次性查询滤掉已不存在的阶段，避免内核整份拒收
        const latest = await store.query('workflows.all').catch(() => null)
        const live = latest?.find((item) => item.id === editing.id)
        const stages =
          live === undefined
            ? input.stages
            : dropVanishedStages(input.stages, new Set(live.stages.map((s) => s.id)))
        await store.dispatch({
          type: 'workflow.update',
          commandId: '',
          id: editing.id,
          input: { ...input, stages },
        })
      } else {
        const result = await store.dispatch({ type: 'workflow.create', commandId: '', input })
        // 保存后选中新建项：id 直接取命令返回的实体，不等视图刷新
        if (result.value !== null) setSelectedId(result.value.id)
      }
      setEditing(undefined)
    } catch (e) {
      setSaveError(errMsg(e))
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {/* 写命令失败可以关掉；读视图失败是持续状态，不给关闭入口 */}
      <FormError
        message={actionError ?? readError}
        onDismiss={actionError === null ? undefined : () => setActionError(null)}
      />

      <div className="flex items-center justify-end gap-3">
        <Menu
          label="新建工作流"
          variant="default"
          sections={[
            {
              items: [
                {
                  id: 'blank',
                  label: '从空白创建',
                  description: '内置四列，中间可加阶段',
                  ariaLabel: '从空白创建工作流',
                  onSelect: () => openEditor(null),
                },
              ],
            },
            {
              title: 'SOP 模板',
              items: SOP_TEMPLATES.map((template) => ({
                id: template.id,
                label: template.name,
                badge: `${template.stages.length} 阶段`,
                description: template.description,
                ariaLabel: `使用模板 ${template.name}`,
                onSelect: () => openTemplate(template),
              })),
            },
          ]}
        />
      </div>

      {workflows.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-8 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-accent text-muted-foreground">
            <WorkflowIcon className="size-5" />
          </span>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-foreground">还没有工作流</p>
            <p className="text-xs text-faint-foreground">
              工作流定义任务要经过哪些阶段；先建一个，才能新建任务和规则。
            </p>
          </div>
          <Button type="button" variant="default" size="sm" onClick={() => openEditor(null)}>
            创建第一个工作流
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {workflows.map((w, index) => {
            const active = w.id === activeId
            return (
              <li
                key={w.id}
                {...drag.rowProps(w.id)}
                className={cn(
                  'flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 transition-colors select-none',
                  // 拖拽中不叠 hover / 当前项底色：半透明的源行再变色就看不出被拖走的是哪一行
                  drag.draggingId === w.id
                    ? 'opacity-40'
                    : active
                      ? 'bg-primary/[0.06]'
                      : 'hover:bg-accent',
                  // 落点只换底色不加边框：拖动过程中行高不能变，否则整份清单会跳
                  drag.overId === w.id && 'bg-primary/[0.08]',
                )}
              >
                <SortHandle
                  label={`拖动排序：工作流 ${w.name}`}
                  onMoveUp={index > 0 ? () => move(w.id, -1) : undefined}
                  onMoveDown={index < workflows.length - 1 ? () => move(w.id, 1) : undefined}
                />
                <button
                  type="button"
                  aria-label={`选择工作流 ${w.name}`}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                  onClick={() => setSelectedId(w.id)}
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-faint-foreground">
                    <WorkflowIcon className="size-3.5" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                      {w.name}
                      {active && <span className="text-xs text-faint-foreground">当前</span>}
                    </span>
                    <span className="text-xs text-faint-foreground">{w.stages.length} 阶段</span>
                  </span>
                </button>
                <StageChain workflow={w} />
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="编辑"
                    onClick={() => openEditor(w)}
                  >
                    <EditIcon className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost-destructive"
                    size="icon-sm"
                    aria-label={`删除工作流 ${w.name}`}
                    onClick={() => setPendingRemove(w)}
                  >
                    <Trash2Icon className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {measured.length > 0 && (
        <section className="rounded-xl border border-border">
          <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-2">
            <h3 className="text-base font-semibold text-foreground">阶段指标</h3>
            <p className="text-xs text-faint-foreground">累计值</p>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-faint-foreground">
                <th className="px-4 py-1.5 font-normal whitespace-nowrap">阶段</th>
                <MetricHead
                  label="运行轮次"
                  hint="每个阶段跑过的轮次；小字是按档位（快速 / 标准 / 完整）拆分的数量"
                  className="px-2 text-right"
                />
                <MetricHead
                  label="验收结果"
                  hint="验收通过 / 未通过的轮次数量；没走过验收显示 —"
                  className="px-2 text-right"
                />
                <MetricHead
                  label="重试后放行"
                  hint="重试到上限后仍放行并留痕的次数"
                  className="px-2 text-right"
                />
                <MetricHead
                  label="向你提问"
                  hint="执行中向你提问的次数"
                  className="px-2 text-right"
                />
                <MetricHead
                  label="你的评审意见"
                  hint="你在评审里写下意见的条数"
                  className="px-4 text-right"
                />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {measured.map((stage) => (
                <tr key={stage.stageId} className="text-foreground">
                  <td className="px-4 py-1.5 whitespace-nowrap">{stage.stageName}</td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                    {stage.runs}
                    {/* 按档拆行：样本分布能看出档位过滤是否设错 */}
                    {tierLine(stage) !== '' && (
                      <span className="block font-normal whitespace-nowrap text-faint-foreground">
                        {tierLine(stage)}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                    {stage.verdicts.pass + stage.verdicts.fail === 0
                      ? '—'
                      : `通过 ${stage.verdicts.pass} · 未通过 ${stage.verdicts.fail}`}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{stage.degraded}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{stage.asks}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{stage.humanComments}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {editing !== undefined && (
        <Dialog
          open
          onOpenChange={() => {
            // Radix 受控弹窗无 Trigger：dismiss 只会发 false，故直接收口
            setEditing(undefined)
          }}
        >
          {/* 弹窗固定高度：标题与编辑器页脚固定，字段区自己滚动（与 AgentDialog 同构） */}
          <DialogContent className="flex max-h-[85vh] flex-col gap-4 overflow-hidden sm:max-w-3xl">
            {/* 标题由编辑器自己画（图标 + 「工作流定义」），这里只补一个无障碍名称 */}
            <DialogHeader>
              <DialogTitle className="sr-only">工作流定义</DialogTitle>
            </DialogHeader>
            <FormError message={saveError} className="mb-3" />
            <WorkflowEditor
              workflow={editing}
              initial={seed}
              onSave={save}
              onCancel={() => setEditing(undefined)}
            />
          </DialogContent>
        </Dialog>
      )}

      {pendingRemove !== null && (
        <ConfirmDialog
          title="删除工作流"
          description={`删除工作流「${pendingRemove.name}」会一并删除它的阶段、任务与执行记录（含落盘归档），且不可撤销。`}
          onCancel={() => setPendingRemove(null)}
          onConfirm={() => {
            setPendingRemove(null)
            void remove(pendingRemove.id)
          }}
        />
      )}
    </div>
  )
}
