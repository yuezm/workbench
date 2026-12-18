/** SSE 单向推送供 EventSource 原生重连；只持有响应写端，不解析请求、不鉴权，单客户端写失败只摘除它，不影响他人。 */
import type { ServerEvent } from '@workbench/protocol/http'

/** 代理（Nginx 默认 60s）会掐长期无数据的连接，心跳 15s 留余量。 */
export const HEARTBEAT_MS = 15_000
export const RETRY_MS = 3_000

export interface StreamSink {
  write(chunk: string): unknown
  end(): void
  on(event: 'close', handler: () => void): void
}

export interface EventStream {
  attach(sink: StreamSink): () => void
  publish(event: ServerEvent): void
  readonly size: number
  close(): void
}

export interface EventStreamOptions {
  heartbeatMs?: number
  setInterval?: (callback: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
  /** unref 让心跳不单独把进程留在事件循环里。 */
  unref?: boolean
}

export function formatSse(event: ServerEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`
}

export function createEventStream(options: EventStreamOptions = {}): EventStream {
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS
  const schedule =
    options.setInterval ??
    ((callback: () => void, ms: number) => {
      const timer = setInterval(callback, ms)
      if (options.unref ?? true) timer.unref?.()
      return timer
    })
  const cancel =
    options.clearInterval ?? ((handle: unknown) => clearInterval(handle as NodeJS.Timeout))

  const sinks = new Set<StreamSink>()
  let heartbeat: unknown = null

  const stopHeartbeat = (): void => {
    if (heartbeat === null) return
    cancel(heartbeat)
    heartbeat = null
  }

  const drop = (sink: StreamSink): void => {
    sinks.delete(sink)
    if (sinks.size === 0) stopHeartbeat()
  }

  return {
    attach: (sink) => {
      sinks.add(sink)
      // 首帧声明重连间隔并立刻 flush 响应头，否则浏览器要等首个 data: 才认为连上。
      try {
        sink.write(`retry: ${RETRY_MS}\n\n`)
      } catch {
        drop(sink)
        return () => undefined
      }
      sink.on('close', () => drop(sink))
      if (heartbeat === null) {
        heartbeat = schedule(() => {
          for (const client of [...sinks]) {
            try {
              client.write(': ping\n\n')
            } catch {
              drop(client)
            }
          }
        }, heartbeatMs)
      }
      return () => drop(sink)
    },
    publish: (event) => {
      if (sinks.size === 0) return
      const payload = formatSse(event)
      for (const sink of [...sinks]) {
        try {
          sink.write(payload)
        } catch {
          drop(sink)
        }
      }
    },
    get size() {
      return sinks.size
    },
    close: () => {
      stopHeartbeat()
      for (const sink of [...sinks]) {
        try {
          sink.end()
        } catch {
          // 已经断开的连接：忽略。
        }
      }
      sinks.clear()
    },
  }
}
