import { useState, type ReactElement } from 'react'
import type { PluginView } from '@workbench/protocol/plugins'
import { Button } from '@workbench/client-ui-primitives/button'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { notificationPluginsOf } from '../model/settings-nav'
import { EditIcon, NotificationIcon } from './icons'
import { PluginDialog, PluginMeta, PluginSwitch } from './PluginEditor'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const EMPTY_PLUGINS: PluginView[] = []

/**
 * 通知设置：单页卡片列出归类为通知的通道插件（桌面通知、应用内）。
 * 不设子页，也不放事件级偏好或软件更新等占位开关。
 */
export function NotificationsSettings(): ReactElement {
  const pluginsState = useKernelViewState('plugins.all')
  const plugins = notificationPluginsOf(pluginsState.data ?? EMPTY_PLUGINS)
  const error = pluginsState.error
  const loading = pluginsState.data === undefined && error === null
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [toggleError, setToggleError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const selected = plugins.find((plugin) => plugin.id === selectedId) ?? null

  const toggle = (plugin: PluginView): void => {
    setBusyId(plugin.id)
    setToggleError(null)
    void (async () => {
      try {
        await getKernelStore().dispatch({
          type: 'plugin.set',
          commandId: '',
          pluginId: plugin.id,
          enabled: !plugin.enabled,
        })
      } catch (e) {
        setToggleError(errMsg(e))
      } finally {
        setBusyId(null)
      }
    })()
  }

  return (
    <div className="flex flex-col gap-3">
      <FormError message={error} />
      {/* 启停失败是写命令的结果：可关掉；读视图错误是持续状态，不给关闭入口 */}
      <FormError message={toggleError} onDismiss={() => setToggleError(null)} />

      {loading ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          正在读取插件清单…
        </p>
      ) : plugins.length === 0 ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          未发现通知通道
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {plugins.map((plugin) => (
            <li
              key={plugin.id}
              className="flex animate-rise flex-col gap-3 rounded-xl border border-border bg-card p-4"
            >
              <div className="flex items-start gap-3">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                  <NotificationIcon className="size-3.5" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <PluginMeta plugin={plugin} />
                  {plugin.description !== '' && (
                    <p className="text-xs text-muted-foreground">{plugin.description}</p>
                  )}
                </div>
                <PluginSwitch
                  plugin={plugin}
                  disabled={busyId === plugin.id}
                  onToggle={() => toggle(plugin)}
                />
              </div>
              <div className="flex items-center justify-end border-t border-border/70 pt-3">
                <Button
                  type="button"
                  variant="quiet"
                  size="sm"
                  aria-label={`配置与授权：${plugin.name}`}
                  onClick={() => setSelectedId(plugin.id)}
                >
                  <EditIcon className="size-3.5" />
                  配置与授权
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {selected !== null && (
        <PluginDialog key={selected.id} plugin={selected} onClose={() => setSelectedId(null)} />
      )}
    </div>
  )
}
