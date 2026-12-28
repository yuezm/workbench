/**
 * 插件目录（内置注册表 + 用户目录）的合并与派生视图（M7）。
 *
 * 从装配根拆出来：这些判断只依赖「清单 + 设置行 + 密钥 + 来源运行状态」，与进程装配无关。
 * 拆开后装配根只做接线，判断本身可以逐分支单测（含重复 id、未授权、运行期报错这些
 * 靠真进程很难稳定构造的组合）。
 *
 * 口径（与 `docs/specs/SPEC-plugins-内置与扩展.md` 一致）：
 * - 插件 id 全局唯一：内置与用户插件同 `kind+id` 时**用户目录覆盖内置**（不是错误）；
 *   与其它 kind 已占用的 id 冲突则拒绝并给出 `duplicate_id`；
 * - 外部插件默认不启用：`enabled && 声明能力全部授权` 才算可用，否则视图给
 *   `disabled` / `unauthorized`；
 * - 内置插件恒可信（授权面由本仓库自己定）。
 */
import type { ExternalAdapterOptions } from '@workbench/host/plugins/adapters'
import {
  createExternalChannelPlugin,
  createExternalSourcePlugin,
} from '@workbench/host/plugins/adapters'
import type { ExternalPluginEntry, ExternalPluginRejection } from '@workbench/host/plugins/discover'
import { resolvePluginConfig } from '@workbench/host/plugins/settings'
import type { SourceStatus } from '@workbench/host/sources'
import type {
  ChannelRegistryEntry,
  SourceRegistryEntry as BuiltinSourceEntry,
} from '@workbench/plugins-registry'
import { channelById, sourceById } from '@workbench/plugins-registry'
import type { Capability, PluginKind, PluginManifest } from '@workbench/protocol/manifest'
import { PLUGIN_KINDS, resolvePluginCategory } from '@workbench/protocol/manifest'
import type { PluginSetting, PluginStatus, PluginView } from '@workbench/protocol/plugins'
import type { PluginCommandDeps } from '@workbench/host/commands'

export interface CatalogEntry {
  id: string
  kind: PluginKind
  builtin: boolean
  manifest: PluginManifest
  external: ExternalPluginEntry | null
}

export interface BuiltinCatalogEntry {
  key: string
  manifest: PluginManifest
}

export interface CatalogMerge {
  catalog: CatalogEntry[]
  rejections: ExternalPluginRejection[]
}

/** 先内置后用户目录；同 kind+id 原地替换内置行以稳定视图顺序，其它 id 冲突一律拒绝。 */
export function mergeCatalog(
  builtins: readonly BuiltinCatalogEntry[],
  discovered: {
    entries: readonly ExternalPluginEntry[]
    rejections: readonly ExternalPluginRejection[]
  },
): CatalogMerge {
  const rejections: ExternalPluginRejection[] = [...discovered.rejections]
  const catalog: CatalogEntry[] = []
  for (const builtin of builtins) {
    catalog.push({
      id: builtin.key,
      kind: builtin.manifest.kind,
      builtin: true,
      manifest: builtin.manifest,
      external: null,
    })
  }
  for (const external of discovered.entries) {
    const sameKind = catalog.findIndex(
      (candidate) => candidate.id === external.id && candidate.kind === external.kind,
    )
    const next: CatalogEntry = {
      id: external.id,
      kind: external.kind,
      builtin: false,
      manifest: external.manifest,
      external,
    }
    if (sameKind >= 0 && catalog[sameKind]?.builtin === true) {
      catalog[sameKind] = next
      continue
    }
    // 插件 id 全局唯一：与其它 kind 的内置/外部插件撞 id 时拒绝，不静默并存。
    if (catalog.some((candidate) => candidate.id === external.id)) {
      rejections.push({
        path: `${external.kind}/${external.id}`,
        kind: external.kind,
        id: external.id,
        reason: 'duplicate_id',
        detail: `插件 id 已被占用: ${external.id}`,
      })
      continue
    }
    catalog.push(next)
  }
  return { catalog, rejections }
}

export interface PluginRuntimeState {
  settingOf: (id: string) => PluginSetting | null
  /** 解密后的 secret 只供 welcome 组装，不回显。 */
  secretsOf: (id: string) => Record<string, string>
  /** 视图只回 secret 键名，不回值。 */
  secretKeysOf: (id: string) => string[]
}

export interface AdapterDeps {
  execPath: string
  spawn: ExternalAdapterOptions['spawn']
  log: (line: string) => void
}

export function declaredOf(entry: CatalogEntry): Capability[] {
  return [...entry.manifest.capabilities]
}

export function grantedOf(entry: CatalogEntry, runtime: PluginRuntimeState): Capability[] {
  return entry.builtin ? declaredOf(entry) : (runtime.settingOf(entry.id)?.granted ?? [])
}

export function authorizedOf(entry: CatalogEntry, runtime: PluginRuntimeState): boolean {
  return declaredOf(entry).every((capability) => grantedOf(entry, runtime).includes(capability))
}

/** 内置只受 enabled=false 影响；外部插件必须显式启用且已授权才可用。 */
export function enabledOf(entry: CatalogEntry, runtime: PluginRuntimeState): boolean {
  const setting = runtime.settingOf(entry.id)
  if (entry.builtin) return setting?.enabled !== false
  return setting?.enabled === true && authorizedOf(entry, runtime)
}

export function configOf(
  entry: CatalogEntry,
  runtime: PluginRuntimeState,
): Record<string, string | number | boolean> {
  return resolvePluginConfig(
    entry.manifest,
    runtime.settingOf(entry.id),
    runtime.secretsOf(entry.id),
    entry.builtin,
  )
}

export function adapterOptionsOf(
  entry: CatalogEntry,
  runtime: PluginRuntimeState,
  deps: AdapterDeps,
): ExternalAdapterOptions | null {
  if (entry.external === null) return null
  return {
    // 服务端进程就是 Node：子进程用同一个可执行文件运行 plugin.mjs。
    execPath: deps.execPath,
    spawn: deps.spawn,
    granted: grantedOf(entry, runtime),
    config: configOf(entry, runtime),
    log: (line) => deps.log(line),
  }
}

export function channelEntriesOf(
  catalog: readonly CatalogEntry[],
  runtime: PluginRuntimeState,
  deps: AdapterDeps,
): ChannelRegistryEntry[] {
  return catalog
    .filter((entry) => entry.kind === 'channel')
    .map((entry) => {
      const adapter = adapterOptionsOf(entry, runtime, deps)
      const external = entry.external
      if (external !== null && adapter !== null) {
        return {
          key: entry.id,
          label: entry.manifest.name,
          manifest: entry.manifest,
          plugin: createExternalChannelPlugin(external, adapter),
        }
      }
      return channelById(entry.id)
    })
}

export function sourceEntriesOf(
  catalog: readonly CatalogEntry[],
  runtime: PluginRuntimeState,
  deps: AdapterDeps,
): BuiltinSourceEntry[] {
  return catalog
    .filter((entry) => entry.kind === 'source')
    .map((entry) => {
      const adapter = adapterOptionsOf(entry, runtime, deps)
      const external = entry.external
      if (external !== null && adapter !== null) {
        return {
          key: entry.id,
          label: entry.manifest.name,
          manifest: entry.manifest,
          plugin: createExternalSourcePlugin(external, adapter),
        }
      }
      return sourceById(entry.id) as BuiltinSourceEntry
    })
}

/** 按 kind+key 查目录行；行不在给空对象，未安装插件拿不到配置。 */
export function hubConfigOf(
  catalog: readonly CatalogEntry[],
  runtime: PluginRuntimeState,
  kind: PluginKind,
): (entry: { key: string }) => Record<string, string | number | boolean> {
  return (entry) => {
    const found = catalog.find((item) => item.kind === kind && item.id === entry.key)
    return found === undefined ? {} : configOf(found, runtime)
  }
}

/** 按 kind+key 查目录行；行不在视为启用（内置默认启用，外部未安装也不会被 hub 启动）。 */
export function hubEnabledOf(
  catalog: readonly CatalogEntry[],
  runtime: PluginRuntimeState,
  kind: PluginKind,
): (entry: { key: string }) => boolean {
  return (entry) => {
    const found = catalog.find((item) => item.kind === kind && item.id === entry.key)
    return found === undefined ? true : enabledOf(found, runtime)
  }
}

export interface PluginViewsOptions {
  catalog: readonly CatalogEntry[]
  rejections: readonly ExternalPluginRejection[]
  runtime: PluginRuntimeState
  sourceStatuses: readonly SourceStatus[]
}

/** secret 只回键名；manifest_error 行来自用户目录扫描与被合并阶段拒绝的项。 */
export function pluginViewsOf(options: PluginViewsOptions): PluginView[] {
  const { catalog, rejections, runtime, sourceStatuses } = options
  const views: PluginView[] = catalog.map((entry) => {
    const setting = runtime.settingOf(entry.id)
    const declared = declaredOf(entry)
    const granted = grantedOf(entry, runtime)
    const enabled = enabledOf(entry, runtime)
    let status: PluginStatus = 'disabled'
    let error: string | null = null
    if (enabled) status = 'ready'
    else if (!entry.builtin && !authorizedOf(entry, runtime)) status = 'unauthorized'
    if (entry.kind === 'source' && enabled) {
      const runtimeStatus = sourceStatuses.find((item) => item.key === entry.id)
      if (runtimeStatus?.state === 'error') {
        status = 'error'
        error = runtimeStatus.error
      }
    }
    return {
      id: entry.id,
      kind: entry.kind,
      category: resolvePluginCategory(entry.kind, entry.manifest.category),
      name: entry.manifest.name,
      version: entry.manifest.version,
      description: entry.manifest.description ?? '',
      builtin: entry.builtin,
      enabled,
      declared,
      granted,
      configFields: [...(entry.manifest.config ?? [])],
      config: setting?.config ?? {},
      secretKeys: runtime.secretKeysOf(entry.id),
      status,
      error,
    }
  })
  for (const rejection of rejections) {
    const kind: PluginKind = (PLUGIN_KINDS as readonly string[]).includes(rejection.kind ?? '')
      ? (rejection.kind as PluginKind)
      : 'source'
    views.push({
      id: rejection.id ?? rejection.path,
      kind,
      category: resolvePluginCategory(kind),
      name: rejection.path || '插件目录',
      version: '',
      description: '',
      builtin: false,
      enabled: false,
      declared: [],
      granted: [],
      configFields: [],
      config: {},
      secretKeys: [],
      status: 'manifest_error',
      error: rejection.detail,
    })
  }
  return views
}

/** views 每次命令重取，避免视图与设置行不同步；writeSecrets 由装配根注入。 */
export function pluginCommandDepsOf(options: {
  catalog: readonly CatalogEntry[]
  views: () => PluginView[]
  writeSecrets: (id: string, patch: Record<string, string | null>) => void
}): PluginCommandDeps {
  const { catalog, views } = options
  return {
    entry: (id) => {
      const found = catalog.find((item) => item.id === id)
      return found === undefined ? null : { manifest: found.manifest, builtin: found.builtin }
    },
    view: (id) => views().find((item) => item.id === id) ?? null,
    writeSecrets: options.writeSecrets,
  }
}

export interface SecretStore {
  setSecret(pluginId: string, key: string, plain: string): void
  removeSecret(pluginId: string, key: string): void
}

/** null 删除，其余覆盖；失败只保留原因前缀，不带明文或密文；加密不可用时拒绝写入，绝不落明文。 */
export function secretWriterOf(
  store: SecretStore,
): (pluginId: string, patch: Record<string, string | null>) => void {
  return (pluginId, patch) => {
    try {
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) store.removeSecret(pluginId, key)
        else store.setSecret(pluginId, key, value)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`无法保存插件 secret：${message.split(':')[0]}`, { cause: error })
    }
  }
}
