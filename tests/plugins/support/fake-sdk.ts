/** 用最小假能力面隔离真进程、文件系统与网络，调用记录供断言。 */
import type {
  NetCapability,
  NotifyFn,
  ProcessCapability,
  ResolvedExecutable,
  Sdk,
  SpawnFn,
  SdkPaths,
} from '@workbench/capabilities/types'

export interface FakeSdkOverrides {
  spawn?: SpawnFn
  resolve?: (command: string) => ResolvedExecutable
  killTree?: (pid: number, signal?: NodeJS.Signals) => boolean
  scanDirs?: () => string[]
  findInDirs?: (command: string, dirs: string[]) => string | null
  now?: () => number
  sessionRoot?: string | null
  /** 主进程当前目录（执行目录兜底）；未注入时用 `process.cwd()` */
  cwd?: string
  receiptTool?: SdkPaths['receiptTool']
  log?: (line: string) => void
  config?: <T = Record<string, unknown>>() => T
  /** 系统通知；未注入时记进返回值的 `notifyCalls`（title/body 原样保存） */
  notify?: NotifyFn
  net?: NetCapability
}

/** 假能力面：比 `Sdk` 多一份缺省 notify 的调用记录。 */
export interface FakeSdk extends Sdk {
  /** 缺省 notify 收到的调用（顺序即调用顺序；文案只作参数） */
  notifyCalls: Array<{ title: string; body: string }>
}

/** 缺省解析：只认当前 node 可执行文件；其它命令模拟「PATH 里找不到」 */
const defaultResolve = (command: string): ResolvedExecutable =>
  command === process.execPath
    ? { path: command, error: null }
    : { path: null, error: `在 PATH 中找不到命令：${command}` }

/** 宿主没有网络原件时的错误（与 `sdk/index.ts` 的缺省兜底同一文案）。 */
const unavailableNet = (): never => {
  throw new Error('capability_unavailable: net')
}

export function fakeNet(overrides: Partial<NetCapability> = {}): NetCapability {
  return {
    fetch: overrides.fetch ?? (() => Promise.reject(new Error('capability_unavailable: net'))),
    listen: overrides.listen ?? (() => Promise.reject(new Error('capability_unavailable: net'))),
    verifyHmacSha256: overrides.verifyHmacSha256 ?? unavailableNet,
  }
}

export function fakeSdk(overrides: FakeSdkOverrides = {}): FakeSdk {
  const processCapability: ProcessCapability = {
    spawn:
      overrides.spawn ??
      (() => {
        throw new Error('fakeSdk：未注入 spawn')
      }),
    resolve: overrides.resolve ?? defaultResolve,
    killTree: overrides.killTree ?? (() => false),
    scanDirs: overrides.scanDirs ?? (() => []),
    findInDirs: overrides.findInDirs ?? (() => null),
  }
  const paths: SdkPaths = {
    sessionRoot: overrides.sessionRoot ?? null,
    cwd: overrides.cwd ?? process.cwd(),
    ...(overrides.receiptTool !== undefined ? { receiptTool: overrides.receiptTool } : {}),
  }
  const notifyCalls: FakeSdk['notifyCalls'] = []
  return {
    log: overrides.log ?? (() => undefined),
    now: overrides.now ?? (() => Date.now()),
    paths,
    config: overrides.config ?? (<T = Record<string, unknown>>() => ({}) as T),
    notify:
      overrides.notify ??
      ((title, body) => {
        notifyCalls.push({ title, body })
      }),
    notifyCalls,
    net: overrides.net ?? fakeNet(),
    process: processCapability,
  }
}
