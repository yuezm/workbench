/** 插件能力面类型：副作用一律经 Sdk 暴露的能力，实现由宿主按 manifest 注入。 */
import type {
  DetectedRuntime,
  Runtime,
  RuntimeModelOption,
  RuntimeProbe,
} from '@workbench/protocol/entities'
import type { ExecutorIO, Receipt, Turn } from '@workbench/protocol/executor'
import type { RawEvent } from '@workbench/protocol/inputs'
import type { NotifyTarget } from '@workbench/protocol/ipc'

/** 与 host/process.ts 的 SpawnedProcess 结构兼容。 */
export interface Spawned {
  pid: number | undefined
  stdin: NodeJS.WritableStream | null
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  onError(cb: (error: Error) => void): void
  onClose(cb: (code: number | null, signal: string | null) => void): void
  kill(signal: NodeJS.Signals): void
}

/** 子进程环境增量：先 unset 再 set；用于剔除别的工具留下的身份变量，避免和别的 agent 抢事件长连接。 */
export interface EnvPatch {
  unset?: readonly string[]
  set?: Record<string, string>
}

export interface SpawnOptions {
  cwd?: string
  /** env 默认整体替换以向后兼容；执行器必须用 envMode:'inherit'，否则会丢 PATHEXT 等宿主环境导致工具无法解析。 */
  env?: NodeJS.ProcessEnv
  envMode?: 'replace' | 'inherit'
  envPatch?: EnvPatch
  shell?: boolean
}

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => Spawned

export interface ResolvedExecutable {
  path: string | null
  error: string | null
}

export interface ProcessCapability {
  spawn(command: string, args: string[], options: SpawnOptions): Spawned
  resolve(command: string): ResolvedExecutable
  killTree(pid: number, signal?: NodeJS.Signals): boolean
  scanDirs(): string[]
  findInDirs(command: string, dirs: string[]): string | null
}

/** 由宿主解析回执工具启动配置：定位脚本要读环境与文件系统，且默认关闭；缺失时自动退回文本通道。 */
export interface SdkReceiptTool {
  command: string
  args: string[]
  env: Array<{ name: string; value: string }>
}

export interface SdkPaths {
  sessionRoot: string | null
  /** turn.cwd 为空时的执行目录兜底，须为非空绝对路径（dsh 的 execute.cwd 不能省略）。 */
  cwd?: string
  receiptTool?: SdkReceiptTool | null
}

export interface NetFetchOptions {
  method?: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
}

export interface NetResponse {
  status: number
  headers: Record<string, string>
  body: string
}

export interface NetRequest {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}

export interface NetReply {
  status: number
  body?: string
  headers?: Record<string, string>
}

/** port 是实际绑定端口：传入 0 时由系统分配，需回读。 */
export interface NetListener {
  port: number
  close(): Promise<void>
}

/** listen 只允许绑 127.0.0.1；HMAC 计算留在宿主；所有方法受超时/大小上限约束，失败以 reject 表达。 */
export interface NetCapability {
  fetch(url: string, options?: NetFetchOptions): Promise<NetResponse>
  listen(port: number, handler: (request: NetRequest) => Promise<NetReply>): Promise<NetListener>
  /** 常数时间比较由宿主实现；secret 与 message 只作参数，不落日志。 */
  verifyHmacSha256(secret: string, message: string, signatureHex: string): boolean
}

export interface Sdk {
  /** 由宿主加插件前缀；不记录 prompt 全文。 */
  log(line: string): void
  now(): number
  paths: SdkPaths
  /** 配置为 manifest 默认值与用户设置合并；secret 按授权注入。 */
  config<T = Record<string, unknown>>(): T
  process: ProcessCapability
  net: NetCapability
  /** target 是点击后的落点，省略则只弹不跳；title/body 只作通知参数，不拼命令/HTML/脚本也不落日志。 */
  notify(title: string, body: string, target?: NotifyTarget): void
}

/** 落点原样透传；sdk 不知道 app 身份，appId 只在装配根补一次。 */
export type NotifyFn = (title: string, body: string, target?: NotifyTarget) => void

/** 宿主原件；notify 可选，缺失时声明 notify 的插件也静默丢弃，通知失败不算投递失败。 */
export interface SdkHost {
  log(line: string): void
  now(): number
  paths: SdkPaths
  config<T = Record<string, unknown>>(): T
  process: ProcessCapability
  net?: NetCapability
  notify?: NotifyFn
}

export interface ExecutorContext {
  runtime: Runtime
  sdk: Sdk
}

export interface DetectContext {
  sdk: Sdk
}

/** source 端口版本：上下文形状变化时递增。 */
export const SOURCE_PORT_VERSION = 1

/** emit 是唯一事件入口，插件只决定发生了什么，不决定派给谁；signal abort 时必须在 dispose 中释放资源。 */
export interface SourceContext {
  sdk: Sdk
  emit(event: RawEvent): void
  signal: AbortSignal
}

/** 来源插件（SPEC-plugins-接口-source与executor.md「source」）：一个有副作用的插件只暴露 `start`。 */
export interface SourcePlugin {
  start(ctx: SourceContext): Promise<() => void>
}

/**
 * 执行器插件（SPEC-plugins-接口-source与executor.md「executor」）。
 *
 * - `run` 必选：宿主领取后调用一轮，返回回执；插件不领活、不写库、不决定派给谁。
 * - `probe` / `models`：运行时配置与表单用，不参与调度。
 * - `detect`：只读扫描本机候选，**零副作用**；`executorKey` 由注册表填，插件不自报。
 */
export interface ExecutorPlugin {
  probe?(ctx: ExecutorContext): Promise<RuntimeProbe>
  models?(ctx: ExecutorContext): Promise<RuntimeModelOption[]>
  detect?(ctx: DetectContext): DetectedRuntime[] | Promise<DetectedRuntime[]>
  run(ctx: ExecutorContext, turn: Turn, io: ExecutorIO): Promise<Receipt>
}
