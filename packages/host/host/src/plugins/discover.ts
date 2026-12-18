/** 只做纯数据发现：非法 manifest 给出可展示的拒绝项，目录缺失是正常状态。 */
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { PluginKind, PluginManifest } from '@workbench/protocol/manifest'
import {
  EXTERNAL_PLUGIN_ENTRY,
  EXTERNAL_PLUGIN_KINDS,
  EXTERNAL_PLUGIN_MANIFEST,
  parseExternalManifest,
  type ExternalPluginKind,
  type ManifestRejectReason,
} from '@workbench/protocol/plugin-host'

export interface BuiltinPluginRef {
  kind: PluginKind
  id: string
}

export interface DiscoverExternalPluginsOptions {
  pluginsRoot: string
  builtins?: readonly BuiltinPluginRef[]
}

export interface ExternalPluginEntry {
  kind: ExternalPluginKind
  id: string
  manifest: PluginManifest
  dir: string
  entry: string
  /** true = 与内置同 kind+id（用户目录优先，由清单合并方决定是否替换内置行） */
  overridesBuiltin: boolean
}

/** `detail` 直接展示给用户，不得包含插件输出内容。 */
export interface ExternalPluginRejection {
  path: string
  kind: string | null
  id: string | null
  reason: ManifestRejectReason
  detail: string
}

export interface DiscoverExternalPluginsResult {
  entries: ExternalPluginEntry[]
  rejections: ExternalPluginRejection[]
  missingRoot: boolean
}

const isExternalKind = (value: string): value is ExternalPluginKind =>
  (EXTERNAL_PLUGIN_KINDS as readonly string[]).includes(value)

const byName = (a: string, b: string): number => a.localeCompare(b)

async function readDirs(dir: string): Promise<string[] | null> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort(byName)
  } catch {
    // 目录不存在或不可读：按「没有可装载项」降级（根目录的可读性由调用方判定）
    return null
  }
}

async function entryExists(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

async function readManifest(
  manifestPath: string,
  dirName: string,
  kindDir: string,
): Promise<
  | { ok: true; manifest: PluginManifest }
  | { ok: false; rejection: Omit<ExternalPluginRejection, 'path'> }
> {
  let text: string
  try {
    text = await readFile(manifestPath, 'utf8')
  } catch {
    return {
      ok: false,
      rejection: {
        kind: kindDir,
        id: dirName,
        reason: 'manifest_invalid',
        detail: `缺少 ${EXTERNAL_PLUGIN_MANIFEST}`,
      },
    }
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    return {
      ok: false,
      rejection: {
        kind: kindDir,
        id: dirName,
        reason: 'manifest_invalid',
        detail: `${EXTERNAL_PLUGIN_MANIFEST} 不是合法 JSON：${String(error)}`,
      },
    }
  }
  const parsed = parseExternalManifest(value)
  if (!parsed.ok) {
    return {
      ok: false,
      rejection: { kind: kindDir, id: dirName, reason: parsed.reason, detail: parsed.detail },
    }
  }
  if (parsed.manifest.id !== dirName) {
    return {
      ok: false,
      rejection: {
        kind: kindDir,
        id: dirName,
        reason: 'manifest_invalid',
        detail: `目录名与 manifest.id 不一致（目录 ${dirName}，manifest ${parsed.manifest.id}）`,
      },
    }
  }
  if (parsed.manifest.kind !== kindDir) {
    return {
      ok: false,
      rejection: {
        kind: kindDir,
        id: dirName,
        reason: 'manifest_invalid',
        detail: `目录类别与 manifest.kind 不一致（目录 ${kindDir}，manifest ${parsed.manifest.kind}）`,
      },
    }
  }
  return { ok: true, manifest: parsed.manifest }
}

/** 按 kind 目录与插件目录名排序，保证视图与测试输出稳定。 */
export async function discoverExternalPlugins(
  options: DiscoverExternalPluginsOptions,
): Promise<DiscoverExternalPluginsResult> {
  const { pluginsRoot } = options
  const builtins = options.builtins ?? []

  // 根目录不存在：首次启动的正常状态；存在但不是目录也按缺失处理
  const rootStat = await stat(pluginsRoot).catch(() => null)
  if (rootStat === null || !rootStat.isDirectory()) {
    return { entries: [], rejections: [], missingRoot: true }
  }

  let kindDirs: string[]
  try {
    const entries = await readdir(pluginsRoot, { withFileTypes: true })
    kindDirs = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort(byName)
  } catch (error) {
    // 根目录存在但不可读不能当成「没装插件」，要给出可展示的拒绝原因。
    return {
      entries: [],
      rejections: [
        {
          path: '',
          kind: null,
          id: null,
          reason: 'manifest_invalid',
          detail: `插件目录不可读：${String(error)}`,
        },
      ],
      missingRoot: false,
    }
  }

  const entries: ExternalPluginEntry[] = []
  const rejections: ExternalPluginRejection[] = []
  const acceptedIds = new Map<string, ExternalPluginKind>()
  const builtinKindById = new Map<string, PluginKind>()
  for (const builtin of builtins) builtinKindById.set(builtin.id, builtin.kind)
  const builtinKeys = new Set(builtins.map((builtin) => `${builtin.kind}:${builtin.id}`))

  for (const kindDir of kindDirs) {
    const kindPath = path.join(pluginsRoot, kindDir)
    const pluginDirs = await readDirs(kindPath)
    if (pluginDirs === null) {
      rejections.push({
        path: kindDir,
        kind: isExternalKind(kindDir) ? kindDir : null,
        id: null,
        reason: 'manifest_invalid',
        detail: `插件类别目录不可读：${kindDir}`,
      })
      continue
    }
    for (const dirName of pluginDirs) {
      const relativePath = `${kindDir}/${dirName}`
      const dir = path.join(kindPath, dirName)

      // 非 M7 开放的类别：不读 manifest，直接给出不支持原因（避免执行未知形状的文件）
      if (!isExternalKind(kindDir)) {
        rejections.push({
          path: relativePath,
          kind: kindDir,
          id: dirName,
          reason: 'kind_unsupported',
          detail: `M7 不开放外部 ${kindDir} 插件`,
        })
        continue
      }

      const manifestPath = path.join(dir, EXTERNAL_PLUGIN_MANIFEST)
      const parsed = await readManifest(manifestPath, dirName, kindDir)
      if (!parsed.ok) {
        rejections.push({ path: relativePath, ...parsed.rejection })
        continue
      }
      const { manifest } = parsed
      const entryPath = path.join(dir, EXTERNAL_PLUGIN_ENTRY)
      if (!(await entryExists(entryPath))) {
        rejections.push({
          path: relativePath,
          kind: kindDir,
          id: manifest.id,
          reason: 'entry_missing',
          detail: `缺少入口文件 ${EXTERNAL_PLUGIN_ENTRY}`,
        })
        continue
      }

      // 插件 id 全局唯一：跨 kind 或与内置/其他用户插件冲突一律拒绝，避免二义。
      const acceptedKind = acceptedIds.get(manifest.id)
      if (acceptedKind !== undefined) {
        rejections.push({
          path: relativePath,
          kind: kindDir,
          id: manifest.id,
          reason: 'duplicate_id',
          detail: `插件 id 与已装载的 ${acceptedKind} 插件重复：${manifest.id}`,
        })
        continue
      }
      const builtinKind = builtinKindById.get(manifest.id)
      if (builtinKind !== undefined && builtinKind !== manifest.kind) {
        rejections.push({
          path: relativePath,
          kind: kindDir,
          id: manifest.id,
          reason: 'duplicate_id',
          detail: `插件 id 与内置 ${builtinKind} 插件重复：${manifest.id}`,
        })
        continue
      }

      acceptedIds.set(manifest.id, manifest.kind as ExternalPluginKind)
      entries.push({
        kind: manifest.kind as ExternalPluginKind,
        id: manifest.id,
        manifest,
        dir,
        entry: entryPath,
        overridesBuiltin: builtinKeys.has(`${manifest.kind}:${manifest.id}`),
      })
    }
  }

  return { entries, rejections, missingRoot: false }
}
