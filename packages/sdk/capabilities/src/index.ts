/** 能力按 manifest 在访问时门控；无 notify 原件时静默丢弃，避免通知失败拖住投递；log 由宿主加插件前缀。 */
import type { Capability, PluginManifest } from '@workbench/protocol/manifest'
import type { Sdk, SdkHost } from './types'

/** 未声明能力的错误码形式固定，插件与测试都按这个字符串识别。 */
function requireCapability(manifest: PluginManifest, capability: Capability): void {
  if (!manifest.capabilities.includes(capability)) {
    throw new Error(`capability_not_declared: ${capability}`)
  }
}

/** 无通知原件的静默兜底；通知文案不落日志。 */
const silentNotify = (): void => undefined

/** 无网络原件时仅在实际调用才失败：声明能力不等于宿主支持。 */
const unavailableNet = (): never => {
  throw new Error('capability_unavailable: net')
}

export function createSdk(host: SdkHost, manifest: PluginManifest): Sdk {
  return {
    log: (line) => host.log(`[plugin:${manifest.id}] ${line}`),
    now: () => host.now(),
    paths: host.paths,
    config: <T = Record<string, unknown>>() => host.config<T>(),
    get process() {
      requireCapability(manifest, 'spawn')
      return host.process
    },
    get net() {
      requireCapability(manifest, 'net')
      return (
        host.net ??
        ({
          fetch: unavailableNet,
          listen: unavailableNet,
          verifyHmacSha256: unavailableNet,
        } as never)
      )
    },
    get notify() {
      requireCapability(manifest, 'notify')
      // 原样返回宿主函数以保持同一性；sdk 不认识 app 身份，也不改写落点。
      return host.notify ?? silentNotify
    },
  }
}
