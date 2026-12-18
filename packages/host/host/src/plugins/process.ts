/** 只负责子进程与帧；secret 只经管道 welcome 下发，协议身份不符立即终止且不重拉。 */
import type { Capability, PluginManifest } from '@workbench/protocol/manifest'
import {
  EXTERNAL_PLUGIN_ENTRY,
  PLUGIN_HOST_LIMITS,
  PLUGIN_HOST_PROTOCOL_VERSION,
  encodePluginFrame,
  parsePluginFrame,
  type HostToPluginFrame,
  type PluginToHostFrame,
} from '@workbench/protocol/plugin-host'
import type { Spawned, SpawnFn } from '@workbench/capabilities/types'
import { killProcessTree, tail } from '../process'
import { buildPluginEnv } from './env'

export const EXTERNAL_PLUGIN_PROCESS_STATUSES = [
  'idle',
  'starting',
  'ready',
  'error',
  'stopped',
] as const

export type ExternalPluginProcessStatus = (typeof EXTERNAL_PLUGIN_PROCESS_STATUSES)[number]

export interface ExternalPluginProcessOptions {
  manifest: PluginManifest
  dir: string
  execPath: string
  spawn: SpawnFn
  granted?: readonly Capability[]
  /** welcome 下发的 config 含已授权 secret，不得落日志。 */
  config?: Record<string, string | number | boolean>
  env?: NodeJS.ProcessEnv
  log?: (line: string) => void
  onFrame?: (frame: PluginToHostFrame) => void
  onStatusChange?: (status: ExternalPluginProcessStatus, error: string | null) => void
  helloTimeoutMs?: number
  restartDelayMs?: number
  restartMax?: number
  stopGraceMs?: number
  killTree?: (pid: number, signal?: NodeJS.Signals) => boolean
}

export interface ExternalPluginProcess {
  start(): Promise<void>
  stop(): Promise<void>
  dispose(): Promise<void>
  send(frame: HostToPluginFrame): boolean
  status(): ExternalPluginProcessStatus
  /** 最近错误，不含 secret 与插件输出正文。 */
  lastError(): string | null
}

const DEFAULT_STOP_GRACE_MS = 500

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const sameCapabilities = (left: readonly Capability[], right: readonly Capability[]): boolean =>
  left.length === right.length &&
  left.every((capability) => right.includes(capability)) &&
  right.every((capability) => left.includes(capability))

/** 单行超 maxBytes 即整行丢弃，避免无换行输出撑爆宿主内存。 */
function createCappedLineReader(
  onLine: (line: string) => void,
  maxBytes: number,
  onOverflow: () => void,
): { push(chunk: string): void; flush(): void } {
  let buffer = ''
  let skipping = false
  return {
    push(chunk: string): void {
      let remaining = chunk
      while (remaining.length > 0) {
        const newline = remaining.indexOf('\n')
        if (skipping) {
          if (newline < 0) return
          remaining = remaining.slice(newline + 1)
          skipping = false
          continue
        }
        if (newline < 0) {
          buffer += remaining
          if (buffer.length > maxBytes) {
            buffer = ''
            skipping = true
            onOverflow()
          }
          return
        }
        const segment = remaining.slice(0, newline)
        remaining = remaining.slice(newline + 1)
        if (buffer.length + segment.length > maxBytes) {
          buffer = ''
          onOverflow()
          continue
        }
        const line = (buffer + segment).replace(/\r$/, '')
        buffer = ''
        if (line.trim().length > 0) onLine(line)
      }
    },
    flush(): void {
      const rest = buffer.replace(/\r$/, '').trim()
      buffer = ''
      skipping = false
      if (rest.length > 0) onLine(rest)
    },
  }
}

export function createExternalPluginProcess(
  options: ExternalPluginProcessOptions,
): ExternalPluginProcess {
  const { manifest } = options
  const log = options.log ?? ((line: string): void => console.warn(line))
  const helloTimeoutMs = options.helloTimeoutMs ?? PLUGIN_HOST_LIMITS.helloTimeoutMs
  const restartDelayMs = options.restartDelayMs ?? PLUGIN_HOST_LIMITS.restartDelayMs
  const restartMax = options.restartMax ?? PLUGIN_HOST_LIMITS.restartMax
  const stopGraceMs = options.stopGraceMs ?? DEFAULT_STOP_GRACE_MS
  const killTree = options.killTree ?? ((pid, signal) => killProcessTree(pid, signal))
  const granted = [...(options.granted ?? manifest.capabilities)]
  const config = options.config ?? {}
  // 默认白名单构造；自定义 env 原样使用，不再补运行时开关。
  const env: NodeJS.ProcessEnv = { ...(options.env ?? buildPluginEnv()) }

  let status: ExternalPluginProcessStatus = 'idle'
  let lastError: string | null = null
  let child: Spawned | null = null
  /** 每次 spawn 自增；迟到的流/close 事件按代际丢弃。 */
  let generation = 0
  let restarts = 0
  let stopping = false
  let disposed = false
  let startPromise: Promise<void> | null = null
  let resolveStart: (() => void) | null = null
  let rejectStart: ((error: Error) => void) | null = null
  let helloTimer: ReturnType<typeof setTimeout> | null = null
  let restartTimer: ReturnType<typeof setTimeout> | null = null
  const closeWaiters: Array<() => void> = []

  const setStatus = (next: ExternalPluginProcessStatus, error: string | null): void => {
    status = next
    lastError = error
    try {
      options.onStatusChange?.(next, error)
    } catch (callbackError) {
      // 上层回调异常不能打断进程状态机
      log(`[plugin:${manifest.id}] 状态回调失败：${errMsg(callbackError)}`)
    }
  }

  const settleStart = (error: Error | null): void => {
    const resolve = resolveStart
    const reject = rejectStart
    resolveStart = null
    rejectStart = null
    startPromise = null
    if (error === null) resolve?.()
    else reject?.(error)
  }

  const clearHelloTimer = (): void => {
    if (helloTimer === null) return
    clearTimeout(helloTimer)
    helloTimer = null
  }

  const resolveCloseWaiters = (): void => {
    const waiters = closeWaiters.splice(0)
    for (const waiter of waiters) waiter()
  }

  const killRunning = (running: Spawned): void => {
    const pid = running.pid
    try {
      if (pid !== undefined && killTree(pid, 'SIGKILL')) return
      running.kill('SIGKILL')
    } catch (error) {
      // 进程可能已消失：终止失败不是状态机错误
      log(`[plugin:${manifest.id}] 终止子进程失败（已忽略）：${errMsg(error)}`)
    }
  }

  const writeFrame = (frame: HostToPluginFrame): boolean => {
    const running = child
    if (running === null || running.stdin === null) return false
    try {
      running.stdin.write(encodePluginFrame(frame))
      return true
    } catch (error) {
      log(`[plugin:${manifest.id}] 帧写入失败：${errMsg(error)}`)
      return false
    }
  }

  const afterFailure = (failedGeneration: number, reason: string): void => {
    if (failedGeneration !== generation) return
    generation += 1
    child = null
    clearHelloTimer()
    resolveCloseWaiters()
    // 停止流程的退出不重拉；dispose 必走 stop，所以只看 stopping。
    if (stopping) {
      setStatus('stopped', null)
      return
    }
    if (restarts < restartMax) {
      scheduleRestart(reason)
      return
    }
    const error = `插件连续失败 ${restartMax + 1} 次：${reason}`
    setStatus('error', error)
    settleStart(new Error(`plugin_start_failed: ${error}`))
  }

  /** 协议违规终止后不重拉，避免在错误授权面上反复启动。 */
  const fatalFailure = (reason: string, running: Spawned): void => {
    generation += 1
    child = null
    clearHelloTimer()
    killRunning(running)
    resolveCloseWaiters()
    log(`[plugin:${manifest.id}] ${reason}，已终止且不重拉`)
    setStatus('error', reason)
    settleStart(new Error(`plugin_start_failed: ${reason}`))
  }

  const scheduleRestart = (reason: string): void => {
    restarts += 1
    setStatus('starting', reason)
    log(
      `[plugin:${manifest.id}] ${reason}，${restartDelayMs} ms 后第 ${restarts}/${restartMax} 次重拉`,
    )
    restartTimer = setTimeout(() => {
      restartTimer = null
      spawnAttempt()
    }, restartDelayMs)
  }

  const handleLine = (lineGeneration: number, source: Spawned, line: string): void => {
    if (lineGeneration !== generation) return
    const frame = parsePluginFrame(line)
    if (frame === null) {
      // 帧内容可能含用户数据：只记长度，不落原文
      log(`[plugin:${manifest.id}] 丢弃非法帧（${line.length} 字节）`)
      return
    }
    if (frame.type === 'hello') {
      if (status === 'ready') {
        log(`[plugin:${manifest.id}] 忽略重复 hello`)
        return
      }
      const mismatch =
        frame.id !== manifest.id
          ? 'id'
          : frame.kind !== manifest.kind
            ? 'kind'
            : frame.version !== manifest.version
              ? 'version'
              : sameCapabilities(frame.capabilities, manifest.capabilities)
                ? null
                : 'capabilities'
      if (mismatch !== null) {
        fatalFailure(`hello 自报的 ${mismatch} 与 manifest 不一致`, source)
        return
      }
      clearHelloTimer()
      if (
        !writeFrame({
          v: PLUGIN_HOST_PROTOCOL_VERSION,
          type: 'welcome',
          pluginId: manifest.id,
          granted,
          config,
        })
      ) {
        fatalFailure('子进程 stdin 不可用，无法下发 welcome', source)
        return
      }
      setStatus('ready', null)
      settleStart(null)
      return
    }
    if (frame.type === 'log') {
      log(`[plugin:${manifest.id}] ${frame.line}`)
      return
    }
    try {
      options.onFrame?.(frame)
    } catch (error) {
      // 上层消费失败只记日志：不影响后续帧
      log(`[plugin:${manifest.id}] 帧处理失败（${frame.type}）：${errMsg(error)}`)
    }
  }

  const wire = (spawnGeneration: number, running: Spawned): void => {
    const stdout = running.stdout
    if (stdout !== null) {
      const reader = createCappedLineReader(
        (line) => handleLine(spawnGeneration, running, line),
        PLUGIN_HOST_LIMITS.frameBytes,
        () => log(`[plugin:${manifest.id}] 丢弃超过 ${PLUGIN_HOST_LIMITS.frameBytes} 字节的输出行`),
      )
      stdout.on('data', (chunk: Buffer | string) => reader.push(String(chunk)))
      stdout.on('end', () => reader.flush())
    }
    const stderr = running.stderr
    if (stderr !== null) {
      const reader = createCappedLineReader(
        (line) => log(`[plugin:${manifest.id}] stderr: ${tail(line, PLUGIN_HOST_LIMITS.logLine)}`),
        PLUGIN_HOST_LIMITS.logLine,
        () => log(`[plugin:${manifest.id}] 丢弃超长 stderr 行`),
      )
      stderr.on('data', (chunk: Buffer | string) => reader.push(String(chunk)))
      stderr.on('end', () => reader.flush())
    }
    running.onError((error) => {
      afterFailure(spawnGeneration, `子进程错误：${errMsg(error)}`)
    })
    running.onClose((code, signal) => {
      afterFailure(spawnGeneration, `子进程退出（code=${String(code)}，signal=${String(signal)}）`)
    })
  }

  const spawnAttempt = (): void => {
    const spawnGeneration = ++generation
    setStatus('starting', null)
    let running: Spawned
    try {
      running = options.spawn(options.execPath, [EXTERNAL_PLUGIN_ENTRY], {
        cwd: options.dir,
        env,
        shell: false,
      })
    } catch (error) {
      afterFailure(spawnGeneration, `启动失败：${errMsg(error)}`)
      return
    }
    child = running
    wire(spawnGeneration, running)
    helloTimer = setTimeout(() => {
      helloTimer = null
      // 只终止本次 spawn 的句柄，避免代际变化后误伤重拉的新子进程。
      killRunning(running)
      afterFailure(spawnGeneration, `hello 超时（${helloTimeoutMs} ms）`)
    }, helloTimeoutMs)
  }

  const waitForClose = (graceMs: number): Promise<void> =>
    new Promise((resolve) => {
      if (child === null) {
        resolve()
        return
      }
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(finish, graceMs)
      closeWaiters.push(finish)
    })

  const start = (): Promise<void> => {
    if (disposed) return Promise.reject(new Error('plugin_disposed: 外部插件已释放'))
    if (stopping) return Promise.reject(new Error('plugin_stopping: 外部插件正在停止'))
    if (status === 'ready') return Promise.resolve()
    if (startPromise !== null) return startPromise
    const promise = new Promise<void>((resolve, reject) => {
      resolveStart = resolve
      rejectStart = reject
    })
    startPromise = promise
    if (status !== 'starting') {
      restarts = 0
      spawnAttempt()
    }
    return promise
  }

  const stop = async (): Promise<void> => {
    if (stopping) return
    if (disposed && status === 'stopped') return
    stopping = true
    if (restartTimer !== null) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    clearHelloTimer()
    settleStart(new Error('plugin_stopped: 插件在启动完成前被停止'))
    const running = child
    if (running !== null) {
      try {
        running.stdin?.write(
          encodePluginFrame({ v: PLUGIN_HOST_PROTOCOL_VERSION, type: 'shutdown' }),
        )
      } catch (error) {
        log(`[plugin:${manifest.id}] shutdown 帧写入失败：${errMsg(error)}`)
      }
      await waitForClose(stopGraceMs)
      if (child !== null) {
        try {
          running.kill('SIGTERM')
        } catch (error) {
          log(`[plugin:${manifest.id}] SIGTERM 失败：${errMsg(error)}`)
        }
        await waitForClose(stopGraceMs)
      }
      if (child !== null) {
        killRunning(running)
        child = null
        generation += 1
      }
    }
    stopping = false
    if (status !== 'stopped') setStatus('stopped', null)
  }

  return {
    start,
    stop,
    dispose: async () => {
      if (disposed) return
      await stop()
      disposed = true
    },
    send: (frame) => {
      if (status !== 'ready') return false
      return writeFrame(frame)
    },
    status: () => status,
    lastError: () => lastError,
  }
}
