/** secret 值只进宿主私有表，不进事实日志或 `config`；形状上限由校验与内核共用。 */
import type { Capability, ConfigField, PluginCategory, PluginKind } from './manifest'

/** 插件设置字段上限（超限拒收，不截断）。 */
export const PLUGIN_SETTING_LIMITS = {
  settings: 64,
  /** 插件 id 长度（kebab-case slug） */
  id: 64,
  configEntries: 32,
  configKey: 64,
  configValue: 2_000,
} as const

export const PLUGIN_SETTINGS_ID = 'current'

/** 外部插件默认不启用，内置插件缺省启用；`granted` 不得超过 manifest，secret 不进 `config`。 */
export interface PluginSetting {
  /** kebab-case，全局唯一（与内置 / 用户目录里的 manifest.id 对应） */
  id: string
  kind: PluginKind
  enabled: boolean
  granted: Capability[]
  /** 只存标量（字符串 / 数字 / 布尔），结构由 manifest 的 ConfigField 描述 */
  config: Record<string, string | number | boolean>
}

/** 设置快照事实（`plugins.replaced`）携带的完整行；`project` 只做整行 upsert。 */
export interface PluginSettingsRow {
  id: typeof PLUGIN_SETTINGS_ID
  /** 每次整批替换递增；空快照也保留行。 */
  version: number
  replacedAt: string
  settings: PluginSetting[]
}

/** 无设置快照时返回版本 0 的空集。 */
export interface PluginSettingsView {
  version: number
  replacedAt: string | null
  settings: PluginSetting[]
}

/** `ready` 可用；`disabled` 用户关闭；`unauthorized` 未授权；`error` 启停失败；`manifest_error` 清单非法。 */
export const PLUGIN_STATUSES = [
  'ready',
  'disabled',
  'unauthorized',
  'error',
  'manifest_error',
] as const

export type PluginStatus = (typeof PLUGIN_STATUSES)[number]

/** 有意不返回 secret 值：`config` 只含非 secret 字段，`secretKeys` 只回键名。 */
export interface PluginView {
  id: string
  kind: PluginKind
  /** 解析后的分类（显式 category 优先，未声明按 kind 兜底），设置界面据此分组。 */
  category: PluginCategory
  name: string
  version: string
  description: string
  /** 内置（静态注册表）为 true；用户目录装载为 false */
  builtin: boolean
  enabled: boolean
  declared: Capability[]
  /** 已授权的能力（内置插件恒等于 declared） */
  granted: Capability[]
  configFields: ConfigField[]
  config: Record<string, string | number | boolean>
  secretKeys: string[]
  status: PluginStatus
  /** 仅 `error` / `manifest_error` 有值 */
  error: string | null
}

export interface PluginSetCommandPayload {
  pluginId: string
  enabled?: boolean
  granted?: Capability[]
  config?: Record<string, string | number | boolean>
  /** secret 字段：`null` 表示删除该键；只写宿主 secret 表，不进事实 */
  secrets?: Record<string, string | null>
}
