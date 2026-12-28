import type { ComponentType, ReactElement } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import type { PluginView } from '@workbench/protocol/plugins'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Panel } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { GITHUB_CONNECTION_ID, connectionPluginsOf } from '../model/settings-nav'
import { FeishuConnections } from './FeishuConnections'
import { GitHubConnectionCard, GitHubConnectionDetail } from './GitHubConnection'
import { KIND_LABELS, PluginEditor, STATUS_LABELS, STATUS_TONES } from './PluginEditor'
import { PluginIcon } from './icons'
import { useSystemDependencies } from './useSystemDependencies'

const EMPTY_PLUGINS: PluginView[] = []

const GITHUB_DEPENDENCY_IDS = ['gh'] as const

/** 专属连接面板按插件 id 注册；没有专属面板的连接插件走通用 config 表单。 */
const DEDICATED_PANELS: Readonly<Record<string, ComponentType<{ plugin: PluginView }>>> = {
  feishu: FeishuConnections,
}

function ConnectionCard({
  plugin,
  onOpen,
}: {
  plugin: PluginView
  onOpen: () => void
}): ReactElement {
  return (
    <button
      type="button"
      aria-label={`打开连接 ${plugin.name}`}
      className={cn(
        'flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-left transition-colors duration-200 outline-none',
        'hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60',
      )}
      onClick={onOpen}
    >
      <span
        aria-hidden="true"
        className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-muted-foreground"
      >
        <PluginIcon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-foreground">{plugin.name}</span>
          <span className={cn('rounded-sm px-1.5 py-0.5 text-xs', STATUS_TONES[plugin.status])}>
            {STATUS_LABELS[plugin.status]}
          </span>
          {plugin.builtin && (
            <span className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-faint-foreground">
              内置
            </span>
          )}
        </span>
        {plugin.description !== '' && (
          <span className="text-xs text-faint-foreground">{plugin.description}</span>
        )}
        <span className="text-xs text-faint-foreground">
          {KIND_LABELS[plugin.kind]} · v{plugin.version}
        </span>
      </span>
      <ChevronRightIcon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 translate-y-px text-faint-foreground"
      />
    </button>
  )
}

/** 连接总览：列出内置 GitHub 与连接类插件卡片（含状态摘要），点击进入子页。 */
export function ConnectionsSettings({
  onOpen,
}: {
  onOpen: (connectionId: string) => void
}): ReactElement {
  const pluginsState = useKernelViewState('plugins.all')
  const plugins = connectionPluginsOf(pluginsState.data ?? EMPTY_PLUGINS)
  const error = pluginsState.error
  const loading = pluginsState.data === undefined && error === null
  const deps = useSystemDependencies(GITHUB_DEPENDENCY_IDS)
  const gh = deps.items?.find((item) => item.id === 'gh') ?? null

  return (
    <div className="flex flex-col gap-3">
      <FormError message={error} />
      <FormError message={deps.error} onDismiss={deps.clearError} />

      <div className="grid gap-3 sm:grid-cols-2">
        <GitHubConnectionCard
          item={gh}
          checking={deps.checking}
          error={deps.error}
          onOpen={() => onOpen(GITHUB_CONNECTION_ID)}
        />
        {plugins.map((plugin) => (
          <ConnectionCard key={plugin.id} plugin={plugin} onOpen={() => onOpen(plugin.id)} />
        ))}
      </div>

      {loading ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          正在读取插件清单…
        </p>
      ) : error === null && plugins.length === 0 ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          未发现其他连接插件
        </p>
      ) : null}
    </div>
  )
}

/** 连接子页：内置 GitHub 只读检测；插件子页含启停/授权/通用配置表单与专属面板。 */
export function ConnectionDetail({ pluginId }: { pluginId: string }): ReactElement {
  if (pluginId === GITHUB_CONNECTION_ID) return <GitHubConnectionDetail />
  return <PluginConnectionDetail pluginId={pluginId} />
}

function PluginConnectionDetail({ pluginId }: { pluginId: string }): ReactElement {
  const pluginsState = useKernelViewState('plugins.all')
  const error = pluginsState.error
  const loading = pluginsState.data === undefined && error === null
  const plugins = connectionPluginsOf(pluginsState.data ?? EMPTY_PLUGINS)
  const plugin = plugins.find((item) => item.id === pluginId)

  if (loading) {
    return (
      <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
        正在读取插件清单…
      </p>
    )
  }
  if (error !== null) return <FormError message={error} />
  if (plugin === undefined) {
    return (
      <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
        未找到连接插件
      </p>
    )
  }

  const Dedicated = DEDICATED_PANELS[plugin.id]
  return (
    <div className="flex flex-col gap-4">
      <header>
        <h2 className="text-lg font-semibold text-foreground">{plugin.name}</h2>
      </header>
      <Panel className="flex animate-rise flex-col gap-4 p-5">
        <PluginEditor key={plugin.id} plugin={plugin} layout="page" />
      </Panel>
      {Dedicated !== undefined && <Dedicated plugin={plugin} />}
    </div>
  )
}
