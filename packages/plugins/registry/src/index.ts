/** 内置插件唯一静态注册点；executors/channels 数组顺序分别是 UI/detect 与投递顺序，宿主只经此文件取插件。 */
import type { PluginManifest } from '@workbench/protocol/manifest'
import type { ChannelPlugin } from '@workbench/protocol/channels'
import type { DetectedRuntime } from '@workbench/protocol/entities'
import type { ExecutorPlugin, SdkHost, SourcePlugin } from '@workbench/capabilities/types'
import { createSdk } from '@workbench/capabilities'
import { desktopChannel, desktopManifest } from '@workbench/channel-desktop'
import { feishuChannel, feishuManifest } from '@workbench/channel-feishu'
import { inAppChannel, inAppManifest } from '@workbench/channel-in-app'
import { webhookChannel, webhookChannelManifest } from '@workbench/channel-webhook'
import { claudePlugin } from '@workbench/executor-claude'
import { claudeManifest } from '@workbench/executor-claude/manifest'
import { commandPlugin } from '@workbench/executor-command'
import { commandManifest } from '@workbench/executor-command/manifest'
import { dshPlugin } from '@workbench/executor-dsh'
import { dshManifest } from '@workbench/executor-dsh/manifest'
import { hermesPlugin } from '@workbench/executor-hermes'
import { hermesManifest } from '@workbench/executor-hermes/manifest'
import { createRemoteExecutor } from '@workbench/executor-remote'
import { remoteManifest } from '@workbench/executor-remote/manifest'
import { webhookManifest, webhookSource } from '@workbench/source-webhook'
import { CLI_CANDIDATES } from '@workbench/plugins-kit/cli-catalog'

/** 与 host/executor-registry.ts 的 ExecutorPluginEntry 结构兼容。 */
export interface ExecutorRegistryEntry {
  /** key 等于 manifest.id 与运行时配置的 executorKey。 */
  key: string
  label: string
  manifest: PluginManifest
  plugin: ExecutorPlugin
}

export const executors: ReadonlyArray<ExecutorRegistryEntry> = [
  { key: dshManifest.id, label: dshManifest.name, manifest: dshManifest, plugin: dshPlugin },
  {
    key: claudeManifest.id,
    label: claudeManifest.name,
    manifest: claudeManifest,
    plugin: claudePlugin,
  },
  {
    key: hermesManifest.id,
    label: hermesManifest.name,
    manifest: hermesManifest,
    plugin: hermesPlugin,
  },
  {
    key: commandManifest.id,
    label: commandManifest.name,
    manifest: commandManifest,
    plugin: commandPlugin,
  },
  {
    key: remoteManifest.id,
    label: remoteManifest.name,
    manifest: remoteManifest,
    plugin: createRemoteExecutor(null),
  },
]

export function executorById(key: string): ExecutorRegistryEntry {
  const found = executors.find((entry) => entry.key === key)
  if (found === undefined) throw new Error(`执行器插件未注册: ${key}`)
  return found
}

/** 一条通道注册项（SPEC-plugins-接口-channel与app.md「channel」）：key = manifest.id，写进 `card.delivered.ref`。 */
export interface ChannelRegistryEntry {
  key: string
  label: string
  manifest: PluginManifest
  plugin: ChannelPlugin
}

/** 通道投递顺序：本地可见的在前，远端推送是补充；宿主只经本清单启停。 */
export const channels: ReadonlyArray<ChannelRegistryEntry> = [
  {
    key: inAppManifest.id,
    label: inAppManifest.name,
    manifest: inAppManifest,
    plugin: inAppChannel,
  },
  {
    key: desktopManifest.id,
    label: desktopManifest.name,
    manifest: desktopManifest,
    plugin: desktopChannel,
  },
  {
    key: webhookChannelManifest.id,
    label: webhookChannelManifest.name,
    manifest: webhookChannelManifest,
    plugin: webhookChannel,
  },
  {
    key: feishuManifest.id,
    label: feishuManifest.name,
    manifest: feishuManifest,
    plugin: feishuChannel,
  },
]

export function channelById(key: string): ChannelRegistryEntry {
  const found = channels.find((entry) => entry.key === key)
  if (found === undefined) throw new Error(`通道插件未注册: ${key}`)
  return found
}

/** 一条来源注册项（SPEC-plugins-接口-source与executor.md「source」）：key = manifest.id。 */
export interface SourceRegistryEntry {
  key: string
  label: string
  manifest: PluginManifest
  plugin: SourcePlugin
}

/** 来源启动顺序，宿主只经本清单启停。 */
export const sources: ReadonlyArray<SourceRegistryEntry> = [
  {
    key: webhookManifest.id,
    label: webhookManifest.name,
    manifest: webhookManifest,
    plugin: webhookSource,
  },
]

export function sourceById(key: string): SourceRegistryEntry {
  const found = sources.find((entry) => entry.key === key)
  if (found === undefined) throw new Error(`来源插件未注册: ${key}`)
  return found
}

/** 单插件 detect 超时：单个失败或卡住不拖垮整体。 */
const DETECT_TIMEOUT_MS = 2_000

export interface DetectOptions {
  timeoutMs?: number
}

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** 给 promise 加超时；未胜出的 task 后续拒绝由 race 内部处理器消化，不产生未处理拒绝。 */
export function withTimeout<T>(task: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expires = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`检测超时（>${timeoutMs}ms）`)), timeoutMs)
  })
  return Promise.race([task, expires]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

/** 串行探测，单插件超时/抛错只跳过该插件；同命令先到先得；未注册 CLI 以 supported:false 补齐并保持稳定顺序，只读不写库。 */
export async function detectAll(
  sdkHost: SdkHost,
  options: DetectOptions = {},
): Promise<DetectedRuntime[]> {
  return await detectAllWith(executors, sdkHost, options)
}

/** 可注入注册表的汇总入口：测试用它验证顺序、去重与失败隔离，不污染内置清单。 */
export async function detectAllWith(
  entries: readonly ExecutorRegistryEntry[],
  sdkHost: SdkHost,
  options: DetectOptions = {},
): Promise<DetectedRuntime[]> {
  if (entries.length === 0) return []

  const timeoutMs = options.timeoutMs ?? DETECT_TIMEOUT_MS
  const claimed = new Set<string>()
  const collected: DetectedRuntime[] = []

  for (const entry of entries) {
    const detect = entry.plugin.detect
    if (detect === undefined) continue
    try {
      const sdk = createSdk(sdkHost, entry.manifest)
      const hits = await withTimeout(Promise.resolve(detect({ sdk })), timeoutMs)
      for (const hit of hits) {
        const command = hit.command.trim()
        if (command.length === 0) continue
        if (claimed.has(command)) {
          sdkHost.log(
            `[detect] 执行器 ${entry.key} 重复声明命令「${command}」，按注册表顺序先到先得，已跳过`,
          )
          continue
        }
        claimed.add(command)
        collected.push({ ...hit, command, executorKey: entry.key, supported: true })
      }
    } catch (error) {
      sdkHost.log(`[detect] 执行器插件 ${entry.key} 检测失败，已跳过：${errMsg(error)}`)
    }
  }

  // 未注册插件的 CLI 仍扫描，让用户看到本机已装但暂不可接入的命令。
  const dirs = sdkHost.process.scanDirs()
  for (const candidate of CLI_CANDIDATES) {
    if (claimed.has(candidate.command)) continue
    const path = sdkHost.process.findInDirs(candidate.command, dirs)
    if (path === null) continue
    collected.push({
      command: candidate.command,
      label: candidate.label,
      path,
      executorKey: '',
      supported: false,
    })
  }

  // 候选清单顺序稳定；不在清单里的插件命中排最后并保持相对顺序。
  const order = new Map(CLI_CANDIDATES.map((candidate, index) => [candidate.command, index]))
  const tail = CLI_CANDIDATES.length
  return collected.sort(
    (left, right) => (order.get(left.command) ?? tail) - (order.get(right.command) ?? tail),
  )
}
