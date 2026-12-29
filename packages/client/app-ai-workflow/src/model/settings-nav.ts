import type { PluginKind } from '@workbench/protocol/manifest'
import type { PluginView } from '@workbench/protocol/plugins'
import {
  GENERAL_PLUGINS_NAV_ITEM,
  SETTINGS_NAV,
  type SettingsNavEntry,
  type SettingsSection,
} from './route'

export type SettingsPluginLike = Pick<PluginView, 'id' | 'name' | 'category' | 'kind'>

/** 插件视图未加载时的稳定空清单，避免各处各建空数组 */
export const EMPTY_PLUGINS: readonly PluginView[] = []

/** 连接分组的内置 GitHub 条目 id（非插件，无启停/授权/config）。 */
export const GITHUB_CONNECTION_ID = 'github'

/** `kind=app` 插件本体不出现在设置里。 */
export function isSettingsPlugin(plugin: Pick<PluginView, 'kind'> | { kind: PluginKind }): boolean {
  return plugin.kind !== 'app'
}

/** 非 Harness 分类：显式 `category` 只归类非执行器插件，执行器插件归 Harness。 */
function categoryPluginsOf<T extends SettingsPluginLike>(
  plugins: readonly T[],
  category: SettingsPluginLike['category'],
): T[] {
  return plugins.filter(
    (plugin) =>
      isSettingsPlugin(plugin) && plugin.kind !== 'executor' && plugin.category === category,
  )
}

export function connectionPluginsOf<T extends SettingsPluginLike>(plugins: readonly T[]): T[] {
  return categoryPluginsOf(plugins, 'connections')
}

export function generalPluginsOf<T extends SettingsPluginLike>(plugins: readonly T[]): T[] {
  return categoryPluginsOf(plugins, 'general')
}

export function notificationPluginsOf<T extends SettingsPluginLike>(plugins: readonly T[]): T[] {
  return categoryPluginsOf(plugins, 'notifications')
}

/** Harness 以执行器插件（`kind=executor`）为单位；非执行器插件声明 `category=harness` 不算执行器。 */
export function harnessPluginsOf<T extends SettingsPluginLike>(plugins: readonly T[]): T[] {
  return plugins.filter((plugin) => isSettingsPlugin(plugin) && plugin.kind === 'executor')
}

/** 连接子项 id 是否已注册：内置 GitHub 或连接类非 app 插件。 */
export function isConnectionItem(plugins: readonly SettingsPluginLike[], id: string): boolean {
  return (
    id === GITHUB_CONNECTION_ID || connectionPluginsOf(plugins).some((plugin) => plugin.id === id)
  )
}

/**
 * 侧栏与命令面板用的导航目录：只列顶层栏目；「通用 → 插件」仅在存在通用类非 app 插件时出现。
 * 连接与 Harness 的子页从各自总览卡片进入，不再在侧栏列出子项。
 */
export function settingsNavEntriesOf(
  plugins: readonly SettingsPluginLike[],
): readonly (SettingsNavEntry & { id: SettingsSection })[] {
  const hasGeneralPlugins = generalPluginsOf(plugins).length > 0
  return SETTINGS_NAV.map((entry): SettingsNavEntry & { id: SettingsSection } => {
    if (entry.id === 'general') {
      return {
        kind: 'group',
        id: entry.id,
        label: entry.label,
        items: hasGeneralPlugins ? [GENERAL_PLUGINS_NAV_ITEM] : [],
      }
    }
    if (entry.id === 'connections' || entry.id === 'harness') {
      return { kind: 'group', id: entry.id, label: entry.label }
    }
    return { kind: 'leaf', id: entry.id, label: entry.label }
  })
}
