/** 把宿主副作用原件按缺省值组装给插件；插件不能直接 import，本层自身不读业务数据或主动起进程。 */
import type {
  NetCapability,
  NotifyFn,
  SdkHost,
  SdkPaths,
  SdkReceiptTool,
  SpawnFn,
} from '@workbench/capabilities/types'
import { defaultScanDirs, findInDirs, resolveExecutable } from './executable'
import { defaultSpawn, killProcessTree } from './process'
import { verifyEnv } from './shell-env'

export interface SdkHostOptions {
  sessionRoot?: string | null
  cwd?: string
  now?: () => number
  log?: (line: string) => void
  spawn?: SpawnFn
  config?: <T = Record<string, unknown>>() => T
  notify?: NotifyFn
  net?: NetCapability
  receiptTool?: SdkReceiptTool | null
}

const defaultLog = (line: string): void => {
  console.warn(line)
}

const defaultConfig = <T = Record<string, unknown>>(): T => ({}) as T

/** 缺省通知静默丢弃，文案与落点不写日志、不入库。 */
const defaultNotify: NotifyFn = (): void => undefined

export function createSdkHost(options: SdkHostOptions = {}): SdkHost {
  const spawn: SpawnFn = options.spawn ?? defaultSpawn
  const log = options.log ?? defaultLog
  const paths: SdkPaths = {
    sessionRoot: options.sessionRoot ?? null,
    cwd: options.cwd ?? process.cwd(),
    receiptTool: options.receiptTool ?? null,
  }

  // 启动自检：缺键会让子进程像业务失败一样坏掉，提前报警但只报不拦。
  const report = verifyEnv(process.env)
  if (!report.ok) {
    log(`[env] 宿主环境异常：缺少 ${report.missing.join('、')}`)
  }

  return {
    log,
    now: options.now ?? Date.now,
    paths,
    config: options.config ?? defaultConfig,
    notify: options.notify ?? defaultNotify,
    // 未注入 net 时保持 undefined：createSdk 对声明 net 的插件返回 capability_unavailable。
    ...(options.net === undefined ? {} : { net: options.net }),
    process: {
      spawn,
      resolve: (command) => resolveExecutable(command),
      killTree: (pid, signal) => killProcessTree(pid, signal),
      scanDirs: () => defaultScanDirs(),
      findInDirs: (command, dirs) => findInDirs(command, dirs),
    },
  }
}
