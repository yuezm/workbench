import type { PluginKind } from '@workbench/protocol/manifest'
import type { PluginView } from '@workbench/protocol/plugins'
import {
  GENERAL_PLUGINS_NAV_ITEM,
  SETTINGS_NAV,
  type SettingsNavEntry,
  type SettingsNavItem,
  type SettingsSection,
} from './route'

export type SettingsPluginLike = Pick<PluginView, 'id' | 'name' | 'category' | 'kind'>

/** 连接分组的内置 GitHub 条目 id（非插件，无启停/授权/config）。 */
export const GITHUB_CONNECTION_ID = 'github'

/** 连接分组固定出现的内置条目；插件类连接条目追加在后。 */
export const BUILTIN_CONNECTION_ITEMS: readonly SettingsNavItem[] = [
  { id: GITHUB_CONNECTION_ID, label: 'GitHub' },
]

/** `kind=app` 插件本体不出现在设置里。 */
export function isSettingsPlugin(plugin: Pick<PluginView, 'kind'> | { kind: PluginKind }): boolean {
  return plugin.kind !== 'app'
}

export function connectionPluginsOf<T extends SettingsPluginLike>(plugins: readonly T[]): T[] {
  return plugins.filter((plugin) => isSettingsPlugin(plugin) && plugin.category === 'connections')
}

export function generalPluginsOf<T extends SettingsPluginLike>(plugins: readonly T[]): T[] {
  return plugins.filter((plugin) => isSettingsPlugin(plugin) && plugin.category === 'general')
}

export function notificationPluginsOf<T extends SettingsPluginLike>(plugins: readonly T[]): T[] {
  return plugins.filter((plugin) => isSettingsPlugin(plugin) && plugin.category === 'notifications')
}

export function harnessPluginsOf<T extends SettingsPluginLike>(plugins: readonly T[]): T[] {
  return plugins.filter((plugin) => isSettingsPlugin(plugin) && plugin.category === 'harness')
}

/**
 * 侧栏与命令面板用的导航目录：静态目录为骨架，连接子项为内置 GitHub 加插件分类，
 * Harness 子项来自插件分类，「通用 → 插件」仅在存在通用类非 app 插件时出现。
 */
export function settingsNavEntriesOf(
  plugins: readonly SettingsPluginLike[],
): readonly (SettingsNavEntry & { id: SettingsSection })[] {
  const hasGeneralPlugins = generalPluginsOf(plugins).length > 0
  const connectionItems: SettingsNavItem[] = [
    ...BUILTIN_CONNECTION_ITEMS,
    ...connectionPluginsOf(plugins).map((plugin) => ({
      id: plugin.id,
      label: plugin.name,
    })),
  ]
  const harnessItems: SettingsNavItem[] = harnessPluginsOf(plugins).map((plugin) => ({
    id: plugin.id,
    label: plugin.name,
  }))
  return SETTINGS_NAV.map((entry): SettingsNavEntry & { id: SettingsSection } => {
    if (entry.id === 'general') {
      return {
        kind: 'group',
        id: entry.id,
        label: entry.label,
        items: hasGeneralPlugins ? [GENERAL_PLUGINS_NAV_ITEM] : [],
      }
    }
    if (entry.id === 'connections') {
      return { kind: 'group', id: entry.id, label: entry.label, items: connectionItems }
    }
    if (entry.id === 'harness') {
      return { kind: 'group', id: entry.id, label: entry.label, items: harnessItems }
    }
    return { kind: 'leaf', id: entry.id, label: entry.label }
  })
}
