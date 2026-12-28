import { useCallback, useEffect, useState, type ReactElement } from 'react'
import { ChevronDownIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'
import type {
  DetectedRuntime,
  Runtime,
  RuntimeExecutorChoice,
  RuntimeInput,
  RuntimeStatus,
} from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { Badge } from '@workbench/client-ui-kit/badge'
import { ConfirmDialog } from '@workbench/client-ui-kit/confirm-dialog'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Panel, badgeCls } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { RuntimeDialog } from './RuntimeDialog'
import { RuntimeStatusBadge } from './RuntimeStatusBadge'
import { EditIcon, RuntimeIcon, TestIcon } from './icons'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

interface DialogState {
  runtime: Runtime | null
  initial: RuntimeInput | null
}

function newRuntimeInput(): RuntimeInput {
  return { name: '' }
}

function ListIcon({ className }: { className?: string }): ReactElement {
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
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
    </svg>
  )
}

function ScanIcon({ className }: { className?: string }): ReactElement {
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
      <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="M12 9v6M9 12h6" />
    </svg>
  )
}

export function RuntimeManager(): ReactElement {
  const runtimesState = useKernelViewState('runtimes.all')
  const statusesState = useKernelViewState('runtimes.statuses')
  const items = runtimesState.data ?? []
  const statuses: Record<string, RuntimeStatus> = Object.fromEntries(
    (statusesState.data ?? []).map((status) => [status.runtimeId, status]),
  )
  const [executors, setExecutors] = useState<RuntimeExecutorChoice[]>([])
  const [detected, setDetected] = useState<DetectedRuntime[]>([])
  const [detecting, setDetecting] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** 检测清单自己的错误：与清单/操作错误分开，避免并发加载互相覆盖 */
  const [detectError, setDetectError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [probingId, setProbingId] = useState<string | null>(null)
  const [expandedProbeId, setExpandedProbeId] = useState<string | null>(null)
  /** 正在删除的运行时 id：删除期间按钮禁用并说明原因，避免连点删两次 */
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [pendingRemove, setPendingRemove] = useState<Runtime | null>(null)

  const scan = useCallback(async (): Promise<void> => {
    try {
      const list = await getKernelStore().query('runtimes.detected')
      setDetected(list ?? [])
      setDetectError(null)
    } catch (e) {
      setDetectError(errMsg(e))
    } finally {
      setDetecting(false)
    }
  }, [])

  // effect 只负责触发：放下个宏任务请求，避免渲染阶段同步改状态
  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => {
      void getKernelStore()
        .query('runtimes.executors')
        .then((list) => {
          if (alive) setExecutors(list ?? [])
        })
        .catch((e: unknown) => {
          if (alive) setError(errMsg(e))
        })
      void scan()
    }, 0)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [scan])

  const rescan = (): void => {
    setDetecting(true)
    void scan()
  }

  const submit = async (input: RuntimeInput): Promise<void> => {
    const store = getKernelStore()
    if (dialog?.runtime) {
      await store.dispatch({
        type: 'runtime.update',
        commandId: '',
        id: dialog.runtime.id,
        patch: input,
      })
    } else {
      await store.dispatch({ type: 'runtime.create', commandId: '', input })
    }
    setDialog(null)
  }

  const remove = async (id: string): Promise<void> => {
    setDeletingId(id)
    setError(null)
    try {
      await getKernelStore().dispatch({ type: 'runtime.remove', commandId: '', id })
      setExpandedProbeId((prev) => (prev === id ? null : prev))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setDeletingId(null)
    }
  }

  /** 重新探测走宿主编排命令；列表靠 runtime.probed 失效自动重取 */
  const runProbe = async (id: string): Promise<void> => {
    setProbingId(id)
    try {
      await getKernelStore().dispatch({ type: 'runtime.probe', commandId: '', id })
      setError(null)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setProbingId(null)
    }
  }

  const executorLabel = (key: string): string =>
    executors.find((choice) => choice.key === key)?.label ?? key

  const prefill = (d: DetectedRuntime): void => {
    const taken = items.some((r) => r.name === d.label)
    setDialog({
      runtime: null,
      initial: {
        ...newRuntimeInput(),
        name: taken ? `${d.label} (${d.command})` : d.label,
        command: d.command,
        // 未注册 CLI 的 executorKey 是空串：空串会被宿主当成未注册的 key 拒绝，这里不写
        executorKey: d.executorKey || undefined,
      },
    })
  }

  const toggleProbeDetails = (id: string): void => {
    setExpandedProbeId((prev) => (prev === id ? null : id))
  }

  const pageError = error ?? runtimesState.error ?? statusesState.error
  /** 可接入（已有执行器插件）或已配置过的 CLI 放主列表；本机装了但当前版本接不上的单独列出并说明原因 */
  const isUsable = (d: DetectedRuntime): boolean =>
    d.supported || items.some((r) => r.command === d.command)
  const usable = detected.filter(isUsable)
  const unsupported = detected.filter((d) => !isUsable(d))

  return (
    <div className="flex flex-col gap-4">
      {/* 单层卡片：列表用内部分隔线分行，不再给每段套第二圈边框 */}
      <Panel className="flex animate-rise flex-col overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-3.5">
          <ScanIcon className="translate-y-px text-faint-foreground" />
          <h3 className="text-base font-semibold text-foreground">已安装的运行时</h3>
          <span className={cn(badgeCls, 'ml-auto')}>{detected.length}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={detecting}
            aria-label={detecting ? '扫描中…' : '重新扫描'}
            onClick={rescan}
          >
            <RefreshCwIcon
              className={cn('size-3.5', detecting && 'animate-spin')}
              aria-hidden="true"
            />
          </Button>
        </div>

        {detected.length === 0 ? (
          <p className="border-t border-border/70 px-5 py-6 text-center text-sm text-faint-foreground">
            {detecting ? '正在扫描…' : '未检测到 CLI'}
          </p>
        ) : (
          <>
            {usable.length === 0 ? (
              <p className="border-t border-border/70 px-5 py-6 text-center text-sm text-faint-foreground">
                暂无可添加的 CLI
              </p>
            ) : (
              <ul className="divide-y divide-border/70 border-t border-border/70">
                {usable.map((d) => {
                  const added = items.some((r) => r.command === d.command)
                  return (
                    <li key={d.command} className="flex items-center gap-3 px-5 py-3">
                      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                        <RuntimeIcon className="size-3.5" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium text-foreground">
                            {d.label}
                          </span>
                          {added && <Badge>已添加</Badge>}
                        </span>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="truncate font-mono text-sm text-faint-foreground">
                              {d.path}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{d.path}</TooltipContent>
                        </Tooltip>
                      </span>
                      {!added && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => prefill(d)}
                        >
                          添加
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
            {unsupported.length > 0 && (
              <div className="border-t border-border/70">
                <p className="px-5 pt-3 text-xs text-faint-foreground">
                  本机还装了以下 CLI，但当前没有对应的执行器插件，暂不能添加：
                </p>
                <ul className="divide-y divide-border/70">
                  {unsupported.map((d) => (
                    <li key={d.command} className="flex items-center gap-3 px-5 py-3">
                      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                        <RuntimeIcon className="size-3.5" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium text-muted-foreground">
                            {d.label}
                          </span>
                          <Badge>不支持</Badge>
                        </span>
                        <span className="truncate font-mono text-sm text-faint-foreground">
                          {d.path}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </Panel>

      {/* 写命令失败可关掉；读视图失败是持续状态，不给关闭入口 */}
      <FormError
        message={pageError}
        onDismiss={error === null ? undefined : () => setError(null)}
      />
      <FormError message={detectError} />

      <Panel className="flex animate-rise flex-col overflow-hidden [animation-delay:80ms]">
        <div className="flex items-center gap-2 px-5 py-3.5">
          <ListIcon className="translate-y-px text-faint-foreground" />
          <h3 className="text-base font-semibold text-foreground">已配置运行时</h3>
          <span className={cn(badgeCls)}>{items.length}</span>
          <Button
            type="button"
            variant="default"
            size="icon-sm"
            className="ml-auto"
            aria-label="新建运行时"
            onClick={() => setDialog({ runtime: null, initial: newRuntimeInput() })}
          >
            <PlusIcon className="size-4" aria-hidden="true" />
          </Button>
        </div>

        <ul className="divide-y divide-border/70 border-t border-border/70">
          {items.length === 0 && (
            <li className="grid place-items-center px-5 py-6 text-sm text-faint-foreground">
              暂无运行时
            </li>
          )}
          {items.map((r) => {
            const status = statuses[r.id]
            const running = status?.workload.running ?? 0
            const queued = status?.workload.queued ?? 0
            const probing = probingId === r.id
            const probe = r.lastProbe
            const showDetails = expandedProbeId === r.id && probe?.state === 'unavailable'
            return (
              <li key={r.id} className="flex items-start gap-3 px-5 py-3">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                  <RuntimeIcon className="size-3.5" />
                </span>

                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{r.name}</span>
                    {executorLabel(r.executorKey) !== r.name && (
                      <span className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-faint-foreground">
                        {executorLabel(r.executorKey)}
                      </span>
                    )}
                    <RuntimeStatusBadge probe={probe} testing={probing} />
                    {probe?.state === 'unavailable' && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`探测详情：${r.name}`}
                            aria-expanded={showDetails}
                            aria-controls={showDetails ? `runtime-probe-${r.id}` : undefined}
                            onClick={() => toggleProbeDetails(r.id)}
                          >
                            <ChevronDownIcon
                              className={cn(
                                'size-3 transition-transform',
                                showDetails && 'rotate-180',
                              )}
                              aria-hidden="true"
                            />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>探测详情</TooltipContent>
                      </Tooltip>
                    )}
                    {probe?.cliVersion && (
                      <span className="text-xs text-faint-foreground">CLI v{probe.cliVersion}</span>
                    )}
                    {!r.enabled && (
                      <span className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-faint-foreground">
                        已停用
                      </span>
                    )}
                  </div>

                  {/* 运行头只展示运行时真正配置的字段：profile 仅 dsh 有，不拼插件内部参数 */}
                  <span className="truncate font-mono text-sm text-muted-foreground">
                    {r.command}
                    {r.profile ? ` --profile ${r.profile}` : ''}
                  </span>

                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-faint-foreground">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="truncate font-mono">
                          {probe?.path ?? '未找到可执行文件'}
                        </span>
                      </TooltipTrigger>
                      {probe?.path && <TooltipContent>{probe.path}</TooltipContent>}
                    </Tooltip>
                    {/* 0 在跑不占一行字：没有排队/运行时，这行本来就够空 */}
                    {running > 0 && <span className="tabular-nums">运行中 {running}</span>}
                    {queued > 0 && <span className="text-warning tabular-nums">排队 {queued}</span>}
                  </span>

                  {showDetails && (
                    <div
                      id={`runtime-probe-${r.id}`}
                      className="flex flex-col gap-1 rounded-lg border border-destructive/20 bg-destructive/[0.06] px-2.5 py-2"
                    >
                      <p className="text-sm text-destructive">{probe?.error ?? '未知错误'}</p>
                      {probe?.output && (
                        <pre className="max-h-32 overflow-auto text-sm whitespace-pre-wrap text-faint-foreground">
                          {probe.output}
                        </pre>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`测试运行时 ${r.name}`}
                        disabled={probing}
                        onClick={() => void runProbe(r.id)}
                      >
                        <TestIcon className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>测试</TooltipContent>
                  </Tooltip>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`编辑运行时 ${r.name}`}
                    onClick={() => setDialog({ runtime: r, initial: null })}
                  >
                    <EditIcon className="size-3.5" />
                  </Button>
                  {/* 删除进行中给可见状态：按钮变灰本身不解释原因 */}
                  {deletingId === r.id && (
                    <span className="text-xs text-faint-foreground">删除中…</span>
                  )}
                  <Button
                    type="button"
                    variant="ghost-destructive"
                    size="icon-sm"
                    aria-label={`删除运行时 ${r.name}`}
                    disabled={deletingId === r.id}
                    onClick={() => setPendingRemove(r)}
                  >
                    <Trash2Icon className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      </Panel>

      {dialog !== null && (
        <RuntimeDialog
          runtime={dialog.runtime}
          initial={dialog.initial}
          onSubmit={submit}
          onCancel={() => setDialog(null)}
        />
      )}

      {pendingRemove !== null && (
        <ConfirmDialog
          title="删除运行时"
          description={`运行时「${pendingRemove.name}」删除后不可撤销。仍被智能体绑定时不会删除，并会提示原因。`}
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
