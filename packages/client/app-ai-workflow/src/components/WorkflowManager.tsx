import { useState, type ReactElement } from 'react'
import { ChevronRightIcon, Trash2Icon } from 'lucide-react'
import type { WorkflowWithStages } from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import { ConfirmDialog } from '@workbench/client-ui-kit/confirm-dialog'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Menu } from '@workbench/client-ui-kit/menu'
import { SortHandle } from '@workbench/client-ui-kit/sort-handle'
import { cn } from '@workbench/client-ui-kit/cn'
import { useRowDrag } from '@workbench/client-ui-kit/use-row-drag'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { useEntityOrder } from '../model/entity-order'
import { SOP_TEMPLATES } from '../model/sop-templates'
import { EditIcon, WorkflowIcon } from './icons'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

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

export interface WorkflowManagerProps {
  /** 进入已有工作流的画布编辑页 */
  onOpenWorkflow: (workflowId: string) => void
  /** 进入新建草稿页；不带模板 id 即空白新建 */
  onCreateWorkflow: (templateId?: string) => void
}

export function WorkflowManager({
  onOpenWorkflow,
  onCreateWorkflow,
}: WorkflowManagerProps): ReactElement {
  const { data, error: readError } = useKernelViewState('workflows.all')
  const { items: workflows, move, moveTo } = useEntityOrder('workflow', data ?? [])
  const drag = useRowDrag(moveTo)
  const [actionError, setActionError] = useState<string | null>(null)
  const [pendingRemove, setPendingRemove] = useState<WorkflowWithStages | null>(null)

  const remove = async (id: string): Promise<void> => {
    setActionError(null)
    try {
      await getKernelStore().dispatch({ type: 'workflow.remove', commandId: '', id })
    } catch (e) {
      setActionError(errMsg(e))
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
                  label: '从空白新建',
                  description: '内置四列，中间可加阶段',
                  ariaLabel: '从空白新建工作流',
                  onSelect: () => onCreateWorkflow(),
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
                onSelect: () => onCreateWorkflow(template.id),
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
          <Button type="button" variant="default" size="sm" onClick={() => onCreateWorkflow()}>
            新建第一个工作流
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {workflows.map((w, index) => (
            <li
              key={w.id}
              {...drag.rowProps(w.id)}
              className={cn(
                'flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 transition-colors select-none',
                // 拖拽中不叠 hover 底色：半透明的源行再变色就看不出被拖走的是哪一行
                drag.draggingId === w.id ? 'opacity-40' : 'hover:bg-accent',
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
                aria-label={`编辑工作流 ${w.name}`}
                className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                onClick={() => onOpenWorkflow(w.id)}
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-faint-foreground">
                  <WorkflowIcon className="size-3.5" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                    {w.name}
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
                  onClick={() => onOpenWorkflow(w.id)}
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
          ))}
        </ul>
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
