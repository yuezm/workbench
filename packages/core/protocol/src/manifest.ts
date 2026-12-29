/**
 * 插件 manifest 契约（M3）：纯类型 + 枚举常量，不做 IO、不 import 任何实现。
 *
 * 契约见 SPEC-plugins-模型与注册.md「Manifest」；**定义**放契约层，
 * 因为 `@workbench/capabilities`（插件能力面）需要引用 manifest 的类型，而依赖方向只允许
 * `sdk → protocol`。`packages/plugins/registry/src/manifest.ts` 只是再导出。
 */

/** 四类插件（交付流水线不是第五类，是「规则 + 智能体 + 项目配置」的组合） */
export const PLUGIN_KINDS = ['source', 'executor', 'channel', 'app'] as const

export type PluginKind = (typeof PLUGIN_KINDS)[number]

/** 插件分类（设置界面按用途分组）；未声明时按 kind 兜底。 */
export const PLUGIN_CATEGORIES = [
  'general',
  'appearance',
  'notifications',
  'connections',
  'harness',
] as const

export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number]

/** 未声明 `category` 时的 kind 兜底归类。 */
export const PLUGIN_KIND_CATEGORIES: Readonly<Record<PluginKind, PluginCategory>> = {
  channel: 'connections',
  executor: 'harness',
  source: 'connections',
  app: 'general',
}

/** 生效分类：manifest 显式 `category` 优先，未声明按 kind 兜底；枚举外值由 manifest 校验拒绝。 */
export function resolvePluginCategory(kind: PluginKind, category?: PluginCategory): PluginCategory {
  return category ?? PLUGIN_KIND_CATEGORIES[kind]
}

/** 内置插件按声明静态检查，外部插件按声明逐次授权。 */
export const CAPABILITIES = ['net', 'fs.read', 'fs.write', 'spawn', 'notify'] as const

export type Capability = (typeof CAPABILITIES)[number]

/** 动态来源只声明去哪取数据，避免把会变化的候选写死在 manifest 里。 */
export const CONFIG_OPTION_SOURCES = ['agents'] as const

export type ConfigOptionSource = (typeof CONFIG_OPTION_SOURCES)[number]

/** `advanced` 只影响设置页摆放；`options` 与 `optionsFrom` 互斥。 */
export type ConfigField =
  | {
      key: string
      label: string
      type: 'text' | 'secret' | 'select'
      required?: boolean
      advanced?: boolean
      options?: readonly string[]
      optionsFrom?: ConfigOptionSource
      default?: string
      help?: string
    }
  | {
      key: string
      label: string
      type: 'number' | 'boolean'
      required?: boolean
      advanced?: boolean
      default?: number | boolean
      help?: string
    }

export interface PluginManifest {
  /** kebab-case 全局唯一；执行器 id 同时是运行时配置的 `executorKey`。 */
  id: string
  kind: PluginKind
  /** 设置分组；缺省按 kind 兜底（channel/source → connections、executor → harness、app → general）。 */
  category?: PluginCategory
  name: string
  version: string
  description?: string
  capabilities: readonly Capability[]
  config?: readonly ConfigField[]
}
