import { useState, type ReactElement } from 'react'
import { PlusIcon, Trash2Icon } from 'lucide-react'
import type { Agent, AgentInput, Runtime } from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import { ConfirmDialog } from '@workbench/client-ui-kit/confirm-dialog'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Panel, badgeCls } from '@workbench/client-ui-kit/panel'
import { SortHandle } from '@workbench/client-ui-kit/sort-handle'
import { cn } from '@workbench/client-ui-kit/cn'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { useRowDrag } from '@workbench/client-ui-kit/use-row-drag'
import { useEntityOrder } from '../model/entity-order'
import { AgentIcon, EditIcon } from './icons'
import {
  AgentDialog,
  PERMISSION_LABEL,
  RUNTIME_HEALTH_LABEL,
  runtimeHealth,
  type RuntimeHealth,
} from './AgentDialog'

const HEALTH_DOT: Record<RuntimeHealth, string> = {
  ready: 'bg-success',
  unavailable: 'bg-destructive',
  unknown: 'bg-muted-foreground',
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

interface DialogState {
  agent: Agent | null
  initial: AgentInput
}

export function AgentManager(): ReactElement {
  const agentsState = useKernelViewState('agents.all')
  const runtimesState = useKernelViewState('runtimes.all')
  const { items: agents, move, moveTo } = useEntityOrder('agent', agentsState.data ?? [])
  const drag = useRowDrag(moveTo)
  const runtimes = runtimesState.data ?? []
  const [actionError, setActionError] = useState<string | null>(null)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [pendingRemove, setPendingRemove] = useState<Agent | null>(null)

  const readError = agentsState.error ?? runtimesState.error
  const error = actionError ?? readError

  const submit = async (input: AgentInput): Promise<void> => {
    const store = getKernelStore()
    if (dialog?.agent) {
      await store.dispatch({
        type: 'agent.update',
        commandId: '',
        id: dialog.agent.id,
        patch: input,
      })
    } else {
      await store.dispatch({ type: 'agent.create', commandId: '', input })
    }
    setDialog(null)
  }

  const remove = async (id: string): Promise<void> => {
    setRemovingId(id)
    setActionError(null)
    try {
      await getKernelStore().dispatch({ type: 'agent.remove', commandId: '', id })
    } catch (e) {
      setActionError(errMsg(e))
    } finally {
      setRemovingId(null)
    }
  }

  const runtimeOf = (id: string): Runtime | undefined => runtimes.find((r) => r.id === id)
  const runtimeName = (id: string): string => runtimeOf(id)?.name ?? id
  const permissionLabel = (agent: Agent): string => PERMISSION_LABEL[agent.permissionMode]
  const openCreate = (): void =>
    setDialog({
      agent: null,
      initial: {
        name: '',
        description: '',
        runtimeId: runtimes[0]?.id ?? '',
        systemPrompt: '',
      },
    })

  return (
    <div className="flex flex-col gap-4">
      {/* 写命令失败可关掉；读视图失败是持续状态，不给关闭入口 */}
      <FormError
        message={error}
        onDismiss={actionError === null ? undefined : () => setActionError(null)}
      />

      {/* 单层卡片：智能体行用内部分隔线，行本身不再套第二层描边 */}
      <Panel className="flex animate-rise flex-col overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-3.5">
          <AgentIcon className="size-3.5 translate-y-px text-faint-foreground" />
          <h3 className="text-base font-medium text-foreground">已配置智能体</h3>
          <span className={cn(badgeCls)}>{agents.length}</span>
          {/* 顺序是本地偏好（不进事实日志）：给一句话说明，否则空手去拖没人知道能拖 */}
          <Button
            type="button"
            variant="default"
            size="sm"
            className="ml-auto"
            onClick={openCreate}
          >
            <PlusIcon className="size-4" aria-hidden="true" />
            新建智能体
          </Button>
        </div>

        <ul className="flex flex-col divide-y divide-border/70 border-t border-border/70">
          {agents.length === 0 && (
            <li className="flex flex-col items-center gap-3 px-5 py-8 text-center">
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium text-foreground">还没有智能体</p>
                <p className="text-xs text-faint-foreground">
                  智能体是执行任务的角色，需要绑定一个运行时和模型。
                </p>
                {runtimes.length === 0 && (
                  <p className="text-xs text-warning">
                    还没有运行时，先到「设置 → 运行时」添加一个。
                  </p>
                )}
              </div>
              {runtimes.length > 0 && (
                <Button type="button" variant="default" size="sm" onClick={openCreate}>
                  创建第一个智能体
                </Button>
              )}
            </li>
          )}
          {agents.map((a, index) => {
            const runtime = runtimeOf(a.runtimeId)
            const health: RuntimeHealth = runtime ? runtimeHealth(runtime) : 'unknown'
            return (
              <li
                key={a.id}
                {...drag.rowProps(a.id)}
                className={cn(
                  // 拖拽中不显示 hover 底：半透明的源行再变色会看不出被拖走的是哪一行
                  'flex items-center gap-2 px-4 py-2.5 transition-colors select-none',
                  drag.draggingId === a.id ? 'opacity-40' : 'hover:bg-accent',
                  // 落点只换底色不加边框：拖动过程中行高不能变，否则整份清单会跳
                  drag.overId === a.id && 'bg-primary/[0.08]',
                )}
              >
                {/* 抓手是拖拽与键盘两用的入口：鼠标按住行任意位置也能拖 */}
                <SortHandle
                  label={`拖动排序：智能体 ${a.name}`}
                  onMoveUp={index > 0 ? () => move(a.id, -1) : undefined}
                  onMoveDown={index < agents.length - 1 ? () => move(a.id, 1) : undefined}
                />
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                  <AgentIcon className="size-3.5" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium text-foreground">{a.name}</span>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-faint-foreground">
                    <span
                      aria-hidden="true"
                      className={cn('size-1.5 shrink-0 rounded-full', HEALTH_DOT[health])}
                    />
                    <span className="truncate">
                      运行时：{runtimeName(a.runtimeId)} · {RUNTIME_HEALTH_LABEL[health]} · 模型{' '}
                      {a.model ?? '默认'} · 并发 {a.maxConcurrent} · {permissionLabel(a)}
                      {a.description ? ` · ${a.description}` : ''}
                    </span>
                  </span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`编辑智能体 ${a.name}`}
                  onClick={() =>
                    setDialog({
                      agent: a,
                      initial: {
                        name: a.name,
                        description: a.description,
                        runtimeId: a.runtimeId,
                        systemPrompt: a.systemPrompt,
                        model: a.model,
                        reasoningEffort: a.reasoningEffort,
                        maxConcurrent: a.maxConcurrent,
                        permissionMode: a.permissionMode,
                        workdir: a.workdir,
                        env: a.env,
                      },
                    })
                  }
                >
                  <EditIcon className="size-3.5" />
                </Button>
                {/* 删除进行中给可见状态：按钮变灰本身不解释原因 */}
                {removingId === a.id && (
                  <span className="text-xs text-faint-foreground">删除中…</span>
                )}
                <Button
                  type="button"
                  variant="ghost-destructive"
                  size="icon-sm"
                  aria-label={`删除智能体 ${a.name}`}
                  disabled={removingId === a.id}
                  onClick={() => setPendingRemove(a)}
                >
                  <Trash2Icon className="size-3.5" aria-hidden="true" />
                </Button>
              </li>
            )
          })}
        </ul>
      </Panel>

      {dialog !== null && (
        <AgentDialog
          runtimes={runtimes}
          initial={dialog.initial}
          mode={dialog.agent ? 'edit' : 'create'}
          onSubmit={submit}
          onCancel={() => setDialog(null)}
        />
      )}

      {pendingRemove !== null && (
        <ConfirmDialog
          title="删除智能体"
          description={`智能体「${pendingRemove.name}」删除后不可撤销。仍被工作流或对话引用时不会删除，并会提示原因。`}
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
