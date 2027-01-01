import { realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import type { ServerConfig } from './config'
import { ConfigError, loadServerConfig, SERVER_ENV } from './config'
import {
  resolveWebUi,
  uiStartupSuffix,
  type WebUiMode,
  type WebUiResolution,
} from '@workbench/bundle-web'
import { createAuthenticator } from '@workbench/api-http/auth'
import { createWorkbench, type Workbench, type WorkbenchOptions } from '@workbench/bundle-base'
import { createEventStream } from '@workbench/api-http/event-stream'
import { listDirectories } from '@workbench/api-http/fs-browse'
import { startWebServer } from '@workbench/api-http/http'
import { createNotifier } from '@workbench/api-http/notify'
import { acquireInstanceLock } from './instance-lock'

export const STOP_DEADLINE_MS = 10_000

/** 超时不中止清理，只返回 false 交由入口退出，避免硬中断留下半截状态。 */
async function withinDeadline(work: Promise<void>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | null = null
  try {
    const deadline = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), ms)
      timer.unref()
    })
    return await Promise.race([work.then(() => true), deadline])
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

export interface StartedServer {
  port: number
  url: string
  stop(): Promise<void>
}

export interface StartServerOptions {
  config: ServerConfig
  /** 本次启动是否托管界面（`null` = 纯 API）；缺省用 config.webDir */
  webDir?: string | null
  log?: (line: string) => void
  assemble?: (options: WorkbenchOptions) => Promise<Workbench>
}

export function displayHost(host: string): string {
  // 通配监听地址不能直接当访问地址：本机子进程与浏览器都连回环。
  if (host === '0.0.0.0') return '127.0.0.1'
  if (host === '::') return '[::1]'
  return host.includes(':') ? `[${host}]` : host
}

export async function startWorkbenchServer(options: StartServerOptions): Promise<StartedServer> {
  const log =
    options.log ??
    ((line: string): void => {
      process.stderr.write(`${line}\n`)
    })
  const { config } = options
  const assemble = options.assemble ?? createWorkbench

  // 同数据目录只允许一个服务实例：锁必须在装配（启动对账）之前拿到。
  const lock = acquireInstanceLock(config.dataDir)
  const events = createEventStream()
  let workbench: Workbench
  let web: Awaited<ReturnType<typeof startWebServer>>
  try {
    workbench = await assemble({
      dataDir: config.dataDir,
      log,
      publish: (event) => events.publish(event),
      clients: () => events.size,
    })
    const notifier = createNotifier({ publish: (event) => events.publish(event), log })
    web = await startWebServer(
      {
        auth: createAuthenticator(config.token),
        router: workbench.router,
        lark: workbench.lark,
        notify: (payload) => notifier(payload.title, payload.body),
        events,
        listDirs: (target) => listDirectories(target),
        info: () => workbench.info(),
        connector: workbench.connector,
        webDir: options.webDir === undefined ? config.webDir : options.webDir,
        log,
      },
      { host: config.host, port: config.port },
    )
    // 端口确定后再把连接器地址交给调度器：阶段子进程拿到的一定是可连的本机地址。
    workbench.setConnectorUrl?.(`http://${displayHost(config.host)}:${web.port}`)
  } catch (error) {
    lock.release()
    throw error
  }

  let stopped = false
  return {
    port: web.port,
    url: `http://${displayHost(config.host)}:${web.port}`,
    stop: async () => {
      if (stopped) return
      stopped = true
      try {
        // `web.close()` 等待既有连接，而 SSE 永不结束，必须先关事件流才能让它收尾。
        const httpClosed = web.close()
        events.close()
        await httpClosed
        await workbench.shutdown()
      } finally {
        lock.release()
      }
    },
  }
}

function tokenSourceLabel(config: ServerConfig): string {
  if (config.token === null) return '未启用鉴权（仅回环监听）'
  const source: Record<'env' | 'file', string> = {
    env: SERVER_ENV.token,
    file: '数据目录里的口令文件',
  }
  return `已启用鉴权（口令来源：${config.tokenSource === 'env' ? source.env : source.file}）`
}

export interface RunEntryOptions {
  env?: NodeJS.ProcessEnv
  log?: (line: string) => void
  loadConfig?: typeof loadServerConfig
  start?: typeof startWorkbenchServer
  onSignal?: (signal: 'SIGINT' | 'SIGTERM', handler: () => void) => void
  exit?: (code: number) => void
  resolveUi?: (options: { webDir: string; ui: WebUiMode }) => WebUiResolution
  stopDeadlineMs?: number
}

export interface RunningEntry {
  stop(signal: string): Promise<void>
}

/**
 * 进程入口的全部行为：读配置 → 启动 → 打印地址 → 挂信号。
 *
 * 启动日志里那一行 `workbench listening on <url>` 是给 e2e 与运维脚本解析的固定格式，
 * 改动前先看 `tests/e2e/helpers/launch.ts` 与 README。
 */
export async function runServerEntry(options: RunEntryOptions = {}): Promise<RunningEntry> {
  const log =
    options.log ??
    ((line: string): void => {
      process.stderr.write(`${line}\n`)
    })
  const loadConfig = options.loadConfig ?? loadServerConfig
  const start = options.start ?? startWorkbenchServer
  const onSignal =
    options.onSignal ??
    ((signal, handler): void => {
      process.on(signal, handler)
    })
  const exit =
    options.exit ??
    ((code: number): void => {
      process.exit(code)
    })
  const resolveUi = options.resolveUi ?? resolveWebUi
  const stopDeadlineMs = options.stopDeadlineMs ?? STOP_DEADLINE_MS

  const config = loadConfig(options.env === undefined ? undefined : { env: options.env })
  const ui = resolveUi({ webDir: config.webDir, ui: config.ui })

  const server = await start({ config, log, webDir: ui.dir })
  log(`[workbench] 数据目录：${config.dataDir}`)
  log(`[workbench] 界面：${ui.dir === null ? `纯 API 模式（${ui.reason}）` : ui.dir}`)
  log(`[workbench] ${tokenSourceLabel(config)}`)
  log(`workbench listening on ${server.url}${uiStartupSuffix(ui)}`)

  let stopping = false
  const stop = async (signal: string): Promise<void> => {
    if (stopping) return
    stopping = true
    log(`[workbench] 收到 ${signal}，开始退出`)
    const finished = await withinDeadline(server.stop(), stopDeadlineMs).catch((error: unknown) => {
      log(`[workbench] 退出清理失败：${error instanceof Error ? error.message : String(error)}`)
      return true
    })
    if (!finished) log(`[workbench] 清理超过 ${stopDeadlineMs}ms，放弃剩余动作直接退出`)
    log('[workbench] 已退出')
    // 显式退出防止插件残留句柄拖住进程，确保收到 SIGTERM 后一定退出。
    exit(0)
  }

  onSignal('SIGINT', () => {
    void stop('SIGINT')
  })
  onSignal('SIGTERM', () => {
    void stop('SIGTERM')
  })

  return { stop }
}

export function reportStartupError(
  error: unknown,
  log: (line: string) => void = (line) => {
    process.stderr.write(`${line}\n`)
  },
): void {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof ConfigError) {
    log(`[workbench] 配置错误：${message}`)
  } else {
    log(`[workbench] 启动失败：${message}`)
    if (error instanceof Error && error.stack !== undefined) log(error.stack)
  }
  process.exitCode = 1
}

/** 两侧须按 Node 实际装载文件归一：目录入口、软链接与 Windows 大小写会让字符串比较误判。 */
export interface DirectRunRefs {
  entry: string
  argv: string | undefined
}

const DIRECTORY_ENTRY_FILE = 'index.js'

export interface DirectRunDeps {
  isDirectory?: (target: string) => boolean
  realpath?: (target: string) => string | null
}

const isDirectoryOnDisk = (target: string): boolean => {
  try {
    return statSync(target).isDirectory()
  } catch {
    return false
  }
}

const realpathOnDisk = (target: string): string | null => {
  try {
    return realpathSync.native(target)
  } catch {
    return null
  }
}

function mainFileOf(
  target: string,
  isDirectory: (target: string) => boolean,
  realpath: (target: string) => string | null,
): string {
  const absolute = path.resolve(target)
  const file = isDirectory(absolute) ? path.join(absolute, DIRECTORY_ENTRY_FILE) : absolute
  // 查不到真路径（未构建 / 不存在的文件）就退回解析后的字符串：两侧同时退回时仍是同一判据
  return realpath(file) ?? file
}

export function isDirectRun(refs: DirectRunRefs, deps: DirectRunDeps = {}): boolean {
  if (refs.argv === undefined) return false
  const isDirectory = deps.isDirectory ?? isDirectoryOnDisk
  const realpath = deps.realpath ?? realpathOnDisk
  return (
    mainFileOf(refs.argv, isDirectory, realpath) === mainFileOf(refs.entry, isDirectory, realpath)
  )
}

export function startIfDirect(
  refs: DirectRunRefs,
  start: () => Promise<unknown> = runServerEntry,
  onError: (error: unknown) => void = reportStartupError,
): void {
  if (!isDirectRun(refs)) return
  void start().catch(onError)
}
