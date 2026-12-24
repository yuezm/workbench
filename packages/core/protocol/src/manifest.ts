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
  name: string
  version: string
  description?: string
  capabilities: readonly Capability[]
  config?: readonly ConfigField[]
}
