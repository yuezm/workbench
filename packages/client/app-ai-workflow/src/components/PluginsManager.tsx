import { useState, type ReactElement } from 'react'
import type { PluginView } from '@workbench/protocol/plugins'
import { Button } from '@workbench/client-ui-primitives/button'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { badgeCls, panelCls } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { EMPTY_PLUGINS, generalPluginsOf } from '../model/settings-nav'
import {
  PluginDialog,
  PluginIconTile,
  PluginMeta,
  PluginSwitch,
  usePluginToggle,
} from './PluginEditor'
import { EditIcon } from './icons'

function PluginSummaryRow({
  plugin,
  busy,
  onToggle,
  onEdit,
}: {
  plugin: PluginView
  busy: boolean
  onToggle: () => void
  onEdit: () => void
}): ReactElement {
  return (
    <li className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent">
      <PluginIconTile />

      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <PluginMeta plugin={plugin} />
        {plugin.description !== '' && (
          <span className="truncate text-xs text-faint-foreground">{plugin.description}</span>
        )}
      </span>

      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`编辑插件 ${plugin.name}`}
        onClick={onEdit}
      >
        <EditIcon className="size-3.5" />
      </Button>

      <PluginSwitch plugin={plugin} disabled={busy} onToggle={onToggle} />
    </li>
  )
}

/** 通用 → 插件清单：概览列表 + 编辑弹窗（启停、授权、config/secret）。 */
export function PluginsManager(): ReactElement {
  const pluginsState = useKernelViewState('plugins.all')
  const plugins = generalPluginsOf(pluginsState.data ?? EMPTY_PLUGINS)
  const error = pluginsState.error
  const loading = pluginsState.data === undefined && error === null
  /** 编辑弹窗当前插件 id；插件被移除时弹窗自动关闭 */
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { busyId, error: toggleError, clearError, toggle } = usePluginToggle()

  const selected = plugins.find((plugin) => plugin.id === selectedId) ?? null

  return (
    <div className="flex flex-col gap-3">
      <FormError message={error} />
      {/* 启停失败是写命令的结果：可关掉；读视图错误是持续状态，不给关闭入口 */}
      <FormError message={toggleError} onDismiss={clearError} />

      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(badgeCls)}>共 {plugins.length} 个</span>
      </div>

      {loading ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          正在读取插件清单…
        </p>
      ) : plugins.length === 0 ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          未发现插件
        </p>
      ) : (
        <ul className={cn(panelCls, 'divide-y divide-border overflow-hidden')}>
          {plugins.map((plugin) => (
            <PluginSummaryRow
              key={plugin.id}
              plugin={plugin}
              busy={busyId === plugin.id}
              onToggle={() => toggle(plugin)}
              onEdit={() => setSelectedId(plugin.id)}
            />
          ))}
        </ul>
      )}

      {selected !== null && (
        <PluginDialog key={selected.id} plugin={selected} onClose={() => setSelectedId(null)} />
      )}
    </div>
  )
}
