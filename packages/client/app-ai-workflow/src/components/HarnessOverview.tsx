import { useEffect, useState, type ReactElement } from 'react'
import type { DetectedRuntime } from '@workbench/protocol/entities'
import type { PluginStatus } from '@workbench/protocol/plugins'
import { Badge, type BadgeTone } from '@workbench/client-ui-kit/badge'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Panel, badgeCls } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { harnessPluginsOf } from '../model/settings-nav'
import { RuntimeIcon } from './icons'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const STATUS_LABELS: Record<PluginStatus, string> = {
  ready: '可用',
  disabled: '已停用',
  unauthorized: '未授权',
  error: '异常',
  manifest_error: '清单不合法',
}

const STATUS_TONES: Record<PluginStatus, BadgeTone> = {
  ready: 'success',
  disabled: 'neutral',
  unauthorized: 'info',
  error: 'danger',
  manifest_error: 'danger',
}

interface HarnessOverviewProps {
  onOpenExecutor: (executorId: string) => void
}

/** Harness 总览：执行器插件卡片、未接入 CLI 提示与未注册执行器的历史运行时告警。 */
export function HarnessOverview({ onOpenExecutor }: HarnessOverviewProps): ReactElement {
  const pluginsState = useKernelViewState('plugins.all')
  const runtimesState = useKernelViewState('runtimes.all')
  const [detected, setDetected] = useState<DetectedRuntime[]>([])
  const [detectError, setDetectError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => {
      void getKernelStore()
        .query('runtimes.detected')
        .then((list) => {
          if (alive) setDetected(list ?? [])
        })
        .catch((e: unknown) => {
          if (alive) setDetectError(errMsg(e))
        })
    }, 0)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [])

  const plugins = pluginsState.data
  const loading = plugins === undefined && pluginsState.error === null
  const harnessPlugins = harnessPluginsOf(plugins ?? [])
  const runtimes = runtimesState.data ?? []
  const registeredKeys = new Set(
    harnessPlugins
      .filter((plugin) => plugin.status !== 'manifest_error')
      .map((plugin) => plugin.id),
  )
  const unmatchedRuntimes =
    plugins === undefined
      ? []
      : runtimes.filter((runtime) => !registeredKeys.has(runtime.executorKey))
  const unmatchedCli =
    plugins === undefined
      ? []
      : detected.filter(
          (item) =>
            !item.supported || item.executorKey === '' || !registeredKeys.has(item.executorKey),
        )

  return (
    <div className="flex flex-col gap-4">
      <FormError message={pluginsState.error} />
      <FormError message={runtimesState.error} />
      <FormError message={detectError} />

      {loading ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          正在读取插件清单…
        </p>
      ) : harnessPlugins.length === 0 ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          未发现执行器插件
        </p>
      ) : (
        <section className="flex flex-col gap-3" aria-label="执行器插件">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-foreground">执行器插件</h3>
            <span className={cn(badgeCls)}>{harnessPlugins.length}</span>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {harnessPlugins.map((plugin) => {
              const runtimeCount = runtimes.filter(
                (runtime) => runtime.executorKey === plugin.id,
              ).length
              return (
                <li key={plugin.id}>
                  <button
                    type="button"
                    className="flex w-full animate-rise flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3.5 text-left transition-colors duration-200 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60"
                    onClick={() => onOpenExecutor(plugin.id)}
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                        <RuntimeIcon className="size-3.5" />
                      </span>
                      <span className="truncate text-sm font-semibold text-foreground">
                        {plugin.name}
                      </span>
                      <Badge tone={STATUS_TONES[plugin.status]}>
                        {STATUS_LABELS[plugin.status]}
                      </Badge>
                      <span className="text-xs text-faint-foreground">v{plugin.version}</span>
                      <span className="ml-auto text-xs text-muted-foreground">
                        {runtimeCount} 个运行时
                      </span>
                    </span>
                    {plugin.description !== '' && (
                      <span className="text-xs text-muted-foreground">{plugin.description}</span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {unmatchedRuntimes.length > 0 && (
        <Panel
          role="region"
          aria-label="未注册执行器的运行时"
          className="flex animate-rise flex-col overflow-hidden border-warning/30"
        >
          <div className="flex items-center gap-2 px-5 py-3.5">
            <h3 className="text-base font-semibold text-warning">未注册执行器的运行时</h3>
            <span className={cn(badgeCls, 'ml-auto')}>{unmatchedRuntimes.length}</span>
          </div>
          <p className="border-t border-border/70 px-5 pt-3 text-xs text-muted-foreground">
            以下历史运行时绑定的执行器插件未注册，无法派发：
          </p>
          <ul className="divide-y divide-border/70 px-5 pb-2">
            {unmatchedRuntimes.map((runtime) => (
              <li key={runtime.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate text-foreground">{runtime.name}</span>
                <span className="font-mono text-xs text-warning">
                  {runtime.executorKey === '' ? '（空）' : runtime.executorKey}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {unmatchedCli.length > 0 && (
        <Panel
          role="region"
          aria-label="本机已安装但无对应执行器插件的 CLI"
          className="flex animate-rise flex-col overflow-hidden"
        >
          <div className="flex items-center gap-2 px-5 py-3.5">
            <h3 className="text-base font-semibold text-foreground">
              本机已安装但无对应执行器插件的 CLI
            </h3>
            <span className={cn(badgeCls, 'ml-auto')}>{unmatchedCli.length}</span>
          </div>
          <ul className="divide-y divide-border/70 border-t border-border/70">
            {unmatchedCli.map((item) => (
              <li key={item.command} className="flex items-center gap-3 px-5 py-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                  <RuntimeIcon className="size-3.5" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium text-muted-foreground">
                      {item.label}
                    </span>
                    <Badge>不支持</Badge>
                  </span>
                  <span className="truncate font-mono text-sm text-faint-foreground">
                    {item.path}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  )
}
