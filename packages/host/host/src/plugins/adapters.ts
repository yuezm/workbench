/** 只把子进程帧接到插件回调，不做业务判断；单帧失败只记日志，不能打断进程。 */
import type { Capability } from '@workbench/protocol/manifest'
import type { ChannelContext, ChannelPlugin } from '@workbench/protocol/channels'
import { PLUGIN_HOST_PROTOCOL_VERSION } from '@workbench/protocol/plugin-host'
import type { SourceContext, SourcePlugin, SpawnFn } from '@workbench/capabilities/types'
import type { ExternalPluginEntry } from './discover'
import { createExternalPluginProcess, type ExternalPluginProcessStatus } from './process'

export interface ExternalAdapterOptions {
  execPath: string
  spawn: SpawnFn
  granted: readonly Capability[]
  /** 含已授权 secret，只经 welcome 下发，不得落日志。 */
  config: Record<string, string | number | boolean>
  log?: (line: string) => void
  killTree?: (pid: number, signal?: NodeJS.Signals) => boolean
  helloTimeoutMs?: number
  restartDelayMs?: number
  restartMax?: number
  stopGraceMs?: number
  onStatus?: (status: ExternalPluginProcessStatus, error: string | null) => void
}

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const assertKind = (entry: ExternalPluginEntry, expected: ExternalPluginEntry['kind']): void => {
  if (entry.kind !== expected) {
    throw new Error(`adapter_kind_mismatch: ${entry.id} 是 ${entry.kind}，不能按 ${expected} 装载`)
  }
}

/** 单条事件失败只记日志；start 失败返回空 dispose，状态由 process 经 onStatus 上报。 */
export function createExternalSourcePlugin(
  entry: ExternalPluginEntry,
  options: ExternalAdapterOptions,
): SourcePlugin {
  assertKind(entry, 'source')
  const log = options.log ?? ((line: string): void => console.warn(line))

  return {
    async start(ctx: SourceContext): Promise<() => void> {
      if (ctx.signal.aborted) return () => undefined
      const process = createExternalPluginProcess({
        manifest: entry.manifest,
        dir: entry.dir,
        execPath: options.execPath,
        spawn: options.spawn,
        granted: options.granted,
        config: options.config,
        log: options.log,
        killTree: options.killTree,
        helloTimeoutMs: options.helloTimeoutMs,
        restartDelayMs: options.restartDelayMs,
        restartMax: options.restartMax,
        stopGraceMs: options.stopGraceMs,
        onStatusChange: options.onStatus,
        onFrame: (frame) => {
          if (frame.type !== 'event') {
            // source 不该产生 delivered/answer：不猜测语义，只记一条告警
            log(`[plugin:${entry.id}] 忽略 source 不支持的帧：${frame.type}`)
            return
          }
          try {
            ctx.emit(frame.event)
          } catch (error) {
            // 单条事件投递失败不能打断子进程：交给上层日志与下一次帧
            log(`[plugin:${entry.id}] 事件投递失败：${errMsg(error)}`)
          }
        },
      })
      const onAbort = (): void => {
        void process.stop()
      }
      ctx.signal.addEventListener('abort', onAbort, { once: true })
      try {
        await process.start()
      } catch (error) {
        ctx.signal.removeEventListener('abort', onAbort)
        log(`[plugin:${entry.id}] 启动失败：${errMsg(error)}`)
        return () => undefined
      }
      let disposed = false
      return async () => {
        if (disposed) return
        disposed = true
        ctx.signal.removeEventListener('abort', onAbort)
        await process.stop()
      }
    },
  }
}

/** delivered/answer 失败只记日志：内核拒绝或 hub 停止都不能影响子进程收下一张卡。 */
export function createExternalChannelPlugin(
  entry: ExternalPluginEntry,
  options: ExternalAdapterOptions,
): ChannelPlugin {
  assertKind(entry, 'channel')
  const log = options.log ?? ((line: string): void => console.warn(line))

  return {
    async start(ctx: ChannelContext): Promise<() => void> {
      if (ctx.signal.aborted) return () => undefined
      const process = createExternalPluginProcess({
        manifest: entry.manifest,
        dir: entry.dir,
        execPath: options.execPath,
        spawn: options.spawn,
        granted: options.granted,
        config: options.config,
        log: options.log,
        killTree: options.killTree,
        helloTimeoutMs: options.helloTimeoutMs,
        restartDelayMs: options.restartDelayMs,
        restartMax: options.restartMax,
        stopGraceMs: options.stopGraceMs,
        onStatusChange: options.onStatus,
        onFrame: (frame) => {
          if (frame.type === 'delivered') {
            void ctx.delivered(frame.cardId, frame.version, frame.ref).catch((error: unknown) => {
              log(`[plugin:${entry.id}] 投递回执失败：${errMsg(error)}`)
            })
            return
          }
          if (frame.type === 'answer') {
            void ctx
              .answer(frame.cardId, frame.optionIndex)
              .then((outcome) => {
                // 已答过或已关闭不是错误，只记可追溯日志。
                if (!outcome.changed) {
                  log(
                    `[plugin:${entry.id}] 卡片 ${frame.cardId} 已是 ${outcome.status}，答案未计入`,
                  )
                }
              })
              .catch((error: unknown) => {
                log(`[plugin:${entry.id}] 答案回传失败：${errMsg(error)}`)
              })
            return
          }
          // channel 不该产生 event：只记一条告警（事件入口唯一，不能从这里绕进去）
          log(`[plugin:${entry.id}] 忽略 channel 不支持的帧：${frame.type}`)
        },
      })
      const onAbort = (): void => {
        void process.stop()
      }
      ctx.signal.addEventListener('abort', onAbort, { once: true })
      try {
        await process.start()
      } catch (error) {
        ctx.signal.removeEventListener('abort', onAbort)
        log(`[plugin:${entry.id}] 启动失败：${errMsg(error)}`)
        return () => undefined
      }
      const unsubscribe = ctx.onCard((card, ref, context) => {
        if (
          !process.send({
            v: PLUGIN_HOST_PROTOCOL_VERSION,
            type: 'card',
            card,
            ref,
            context,
          })
        ) {
          log(`[plugin:${entry.id}] 卡片帧未送达（子进程未就绪）`)
        }
      })
      let disposed = false
      return async () => {
        if (disposed) return
        disposed = true
        unsubscribe()
        ctx.signal.removeEventListener('abort', onAbort)
        await process.stop()
      }
    },
  }
}
