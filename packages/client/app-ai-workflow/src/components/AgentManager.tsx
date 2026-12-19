import { useState, type ReactElement } from 'react'
import { PlusIcon, Trash2Icon } from 'lucide-react'
import type { Agent, AgentInput, Runtime } from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Panel, badgeCls } from '@workbench/client-ui-kit/panel'
import { SortHandle } from '@workbench/client-ui-kit/sort-handle'
import { cn } from '@workbench/client-ui-kit/cn'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { useRowDrag } from '@workbench/client-ui-kit/use-row-drag'
import { useEntityOrder } from '../model/entity-order'
import { EditIcon } from './icons'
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

function RobotIcon({ className }: { className?: string }): ReactElement {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect x="4" y="8" width="16" height="12" rx="3" />
      <path d="M12 8V4.5" />
      <path d="M9 14h.01M15 14h.01" />
      <path d="M9.5 17.5h5" />
    </svg>
  )
}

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

  return (
    <div className="flex flex-col gap-4">
      {/* 写命令失败可关掉；读视图失败是持续状态，不给关闭入口 */}
      <FormError
        message={error}
        onDismiss={actionError === null ? undefined : () => setActionError(null)}
      />

      <Panel className="flex animate-rise flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <RobotIcon className="text-faint-foreground" />
          <h3 className="text-base font-medium text-foreground">已配置智能体</h3>
          <span className={cn(badgeCls)}>{agents.length}</span>
          {/* 顺序是本地偏好（不进事实日志）：给一句话说明，否则空手去拖没人知道能拖 */}
          <span className="text-xs text-faint-foreground">拖动行调整顺序</span>
          <Button
            type="button"
            variant="default"
            size="icon-sm"
            className="ml-auto"
            aria-label="新建智能体"
            title="新建智能体"
            onClick={() =>
              setDialog({
                agent: null,
                initial: {
                  name: '',
                  description: '',
                  runtimeId: runtimes[0]?.id ?? '',
                  systemPrompt: '',
                },
              })
            }
          >
            <PlusIcon className="size-4" aria-hidden="true" />
          </Button>
        </div>

        <ul className="flex flex-col gap-2">
          {agents.length === 0 && (
            <li className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
              暂无智能体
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
                  'flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 transition-colors select-none',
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
                  <RobotIcon />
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
                      {a.model ?? '默认'} · {permissionLabel(a)}
                      {a.description ? ` · ${a.description}` : ''}
                    </span>
                  </span>
                </span>
                <Button
                  type="button"
                  variant="quiet"
                  size="icon-sm"
                  aria-label={`编辑智能体 ${a.name}`}
                  title="编辑"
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
                        permissionMode: a.permissionMode,
                        workdir: a.workdir,
                        env: a.env,
                      },
                    })
                  }
                >
                  <EditIcon className="size-4" />
                </Button>
                {/* 删除进行中给可见状态：按钮变灰本身不解释原因 */}
                {removingId === a.id && (
                  <span className="text-xs text-faint-foreground">删除中…</span>
                )}
                <Button
                  type="button"
                  variant="quiet-destructive"
                  size="icon-sm"
                  aria-label={`删除智能体 ${a.name}`}
                  title="删除"
                  disabled={removingId === a.id}
                  onClick={() => void remove(a.id)}
                >
                  <Trash2Icon className="size-4" aria-hidden="true" />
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
    </div>
  )
}
