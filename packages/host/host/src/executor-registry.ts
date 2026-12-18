/**
 * 执行器注册表装配（M3）：把插件清单 + 宿主能力面接成调度器要的 `SchedulerExecutors`。
 *
 * 依赖方向：`host → sdk + protocol + plugins/registry`（见 docs/specs/ARCHITECTURE-边界与验收.md「边界守则（可检查）」）。
 * 本文件不 import 任何具体插件：装配根（`src/main`）把 `src/plugins/registry.ts` 的
 * `executors` 清单传进来，测试可传假插件——「新增协议只写插件 + registry 一行」的
 * 验收（`tests/plugins/acceptance.test.ts`）就走这条路径。
 */
import { createSdk } from '@workbench/capabilities'
import type { ExecutorPlugin, Sdk, SdkHost } from '@workbench/capabilities/types'
import type { PluginManifest } from '@workbench/protocol/manifest'
import type { ExecutorPort } from '@workbench/protocol/executor'
import type { Runtime } from '@workbench/protocol/entities'
import { createExecutorPort, type ExecutorPortOptions } from './executor'
import type { SchedulerExecutors } from './scheduler'

export interface ExecutorPluginEntry {
  /** 必须同时等于 manifest.id 与运行时配置的 executorKey。 */
  key: string
  label: string
  manifest: PluginManifest
  plugin: ExecutorPlugin
}

/** 未知 key 返回 null，由调度器落 runtime_missing，不能把配置错误变成启动失败。 */
export function createExecutorRegistry(
  entries: readonly ExecutorPluginEntry[],
  sdkHost: SdkHost,
  options: ExecutorPortOptions = {},
): SchedulerExecutors {
  const byKey = new Map<string, ExecutorPluginEntry>()
  for (const entry of entries) byKey.set(entry.key, entry)
  const sdks = new Map<string, Sdk>()
  const sdkFor = (entry: ExecutorPluginEntry): Sdk => {
    const cached = sdks.get(entry.key)
    if (cached !== undefined) return cached
    const sdk = createSdk(sdkHost, entry.manifest)
    sdks.set(entry.key, sdk)
    return sdk
  }

  return {
    forRuntime(runtime: Runtime): ExecutorPort | null {
      const entry = byKey.get(runtime.executorKey)
      if (entry === undefined) return null
      return createExecutorPort(entry.plugin, { runtime, sdk: sdkFor(entry) }, options)
    },
  }
}
