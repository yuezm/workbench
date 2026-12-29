/**
 * 插件 manifest（本包 `src/manifest.ts` 再导出，SPEC-plugins-模型与注册.md「Manifest」）。
 *
 * 类型定义在 `packages/core/protocol/src/manifest.ts`（契约层）：`@workbench/capabilities` 需要引用它，
 * 而依赖方向只允许 `sdk → protocol`。本文件只做再导出，保持「插件目录内固定文件名」。
 */
export type {
  Capability,
  ConfigField,
  PluginCategory,
  PluginKind,
  PluginManifest,
} from '@workbench/protocol/manifest'
export { CAPABILITIES, PLUGIN_CATEGORIES, PLUGIN_KINDS } from '@workbench/protocol/manifest'
