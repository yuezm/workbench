/**
 * 插件能力面（M3）：**只定义类型**，实现由宿主注入（`src/host/sdk-host.ts` 提供原件、
 * `src/sdk/index.ts` 的 `createSdk` 按 manifest 做能力门控）。
 *
 * 依赖方向：`sdk → protocol`。插件只 import 本文件与 `protocol/**`，拿不到
 * `host/**` 与 node 内置能力；副作用一律经 `Sdk` 暴露的能力。
 *
 * M3 最小面：执行器只需要「跑一轮」所需的 log/now/paths/config/process，
 * 因此不提供 `fs.read/write`、`net`、`emit`（执行器只能经 `ExecutorIO` 回报）。
 * M4 增 `notify`（通知通道用）：要求 manifest 声明 `capabilities: ['notify']`；
 * fs/net 等仍随 M6/M7 的 source 插件另立任务。
 */
import type {
  DetectedRuntime,
  Runtime,
  RuntimeModelOption,
  RuntimeProbe,
} from '@workbench/protocol/entities'
import type { ExecutorIO, Receipt, Turn } from '@workbench/protocol/executor'
import type { RawEvent } from '@workbench/protocol/inputs'
import type { NotifyTarget } from '@workbench/protocol/ipc'

/** 子进程句柄（与 `host/process.ts` 的 `SpawnedProcess` 结构兼容） */
export interface Spawned {
  pid: number | undefined
  stdin: NodeJS.WritableStream | null
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  onError(cb: (error: Error) => void): void
  onClose(cb: (code: number | null, signal: string | null) => void): void
  kill(signal: NodeJS.Signals): void
}

/**
 * 子进程环境的**增量**修改（M45）：插件拿不到 `process.env`，又必须能剔除宿主环境里
 * 「别的工具留下的身份」——`lark-cli` 会按 `HERMES_HOME` / `OPENCLAW_HOME` 切到对方的
 * 工作区，通道若原样继承就会和别的 agent 抢同一个应用的事件长连接。
 *
 * 语义：先按 `unset` 删键，再按 `set` 覆盖；两者都省略等同于没传 `envPatch`。
 */
export interface EnvPatch {
  unset?: readonly string[]
  set?: Record<string, string>
}

export interface SpawnOptions {
  cwd?: string
  /**
   * 子进程环境。语义由 `envMode` 决定，**默认 `'replace'`（向后兼容）**：
   *
   * - 省略 `env` = 继承宿主进程环境；
   * - `env` + `'replace'` = 整体替换（不合并）；
   * - `env` + `'inherit'` = 宿主环境为底再叠加 `env`，必需键（`PATH` / `PATHEXT` /
   *   `SystemRoot` …）与路径归一由宿主兜底。
   *
   * 执行器要的是 `'inherit'`：它只往 `env` 里放自己的几个键（权限模式、会话根、
   * 智能体配置的变量），走 `'replace'` 会把宿主环境整块覆盖掉 —— Windows 上没有
   * `PATHEXT` 的 pwsh 连 `git` 都解析不出来，模型就会在任务里自己修环境。
   * 要在继承的基础上增删个别键，用 `envPatch`。
   */
  env?: NodeJS.ProcessEnv
  /** 环境语义（缺省 `'replace'`）；执行器一律 `'inherit'` */
  envMode?: 'replace' | 'inherit'
  /** 继承环境的增量修改（M45）：先删 `unset`，再覆盖 `set`；与 `env` 同时给时以 `env` 为底。 */
  envPatch?: EnvPatch
  /** Windows 的 .cmd/.bat 需要经 shell 启动 */
  shell?: boolean
}

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => Spawned

export interface ResolvedExecutable {
  /** 绝对路径；找不到为 null */
  path: string | null
  /** 解析失败原因；成功为 null */
  error: string | null
}

/** 进程能力（需要 manifest 声明 `spawn`） */
export interface ProcessCapability {
  /** 启动子进程（命令名由插件决定，宿主只负责执行；不做 shell 字符串拼接） */
  spawn(command: string, args: string[], options: SpawnOptions): Spawned
  /** 把命令解析成本机可执行文件（扫 PATH + 常见全局目录，`.cmd/.bat` 需要 shell） */
  resolve(command: string): ResolvedExecutable
  /** 终止整棵进程树（Windows `taskkill /T /F`，POSIX 进程组） */
  killTree(pid: number, signal?: NodeJS.Signals): boolean
  /** 默认扫描目录（PATH 分段 + 常见全局目录） */
  scanDirs(): string[]
  /** 在给定目录里找命令；Windows 试 `.exe/.cmd/.bat/.ps1`，POSIX 要求可执行位 */
  findInDirs(command: string, dirs: string[]): string | null
}

/**
 * 回执工具 server 的启动配置（M24）：宿主解析好，插件只负责塞进协议帧。
 *
 * 为什么由宿主给：定位脚本要读环境变量与文件系统（`plugins/**` 禁用 Node 内置），
 * 开关也在宿主侧——默认关，没配好就等于不存在，执行器自动退回纯文本通道。
 */
export interface SdkReceiptTool {
  command: string
  args: string[]
  env: Array<{ name: string; value: string }>
}

/** 宿主注入的路径（执行器用于跨轮续接的会话根等） */
export interface SdkPaths {
  /** 协议会话持久化目录；宿主未配置时为 null */
  sessionRoot: string | null
  /**
   * 默认工作目录（绝对路径）。`turn.cwd` 为空（项目与智能体都没配工作目录）时的执行目录兜底：
   * 宿主启动时解析 `WORKBENCH_WORKDIR` / `~/.workbench` 并确保目录存在；
   * dsh 协议要求 `execute.cwd` 必须是非空绝对路径，不能省略。
   */
  cwd?: string
  /**
   * 回执工具 server（M24）：`null` / 缺省 = 不注入，回执只走输出末尾的 ```json 围栏块。
   */
  receiptTool?: SdkReceiptTool | null
}

// ---------- 网络能力（M7） ----------

/** `net.fetch` 的可选参数：方法 / 头 / 正文 / 超时（毫秒，宿主有上限）。 */
export interface NetFetchOptions {
  method?: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
}

/** `net.fetch` 的响应：只回状态、头与正文文本（不暴露流与 socket）。 */
export interface NetResponse {
  status: number
  headers: Record<string, string>
  body: string
}

/** 回环 HTTP 请求（`net.listen` 收到的请求交给插件）。 */
export interface NetRequest {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}

/** 插件对回环请求的应答。 */
export interface NetReply {
  status: number
  body?: string
  headers?: Record<string, string>
}

/** `net.listen` 的句柄：`port` 是实际绑定端口（0 由系统分配时用它回读）。 */
export interface NetListener {
  port: number
  close(): Promise<void>
}

/**
 * 网络能力（需要 manifest 声明 `net`）。
 *
 * - `listen` **只允许绑定 `127.0.0.1`**（宿主强制，不接受插件指定地址）；
 * - `verifyHmacSha256` 把 HMAC 计算留在宿主：插件层被 ESLint 禁止 import `node:crypto`，
 *   验签原件放 `host/net.ts`，插件只做时间窗与请求形状判定；
 * - 所有方法都必须有超时 / 大小上限，失败以 reject 表达（不返回 undefined 混淆成功）。
 */
export interface NetCapability {
  fetch(url: string, options?: NetFetchOptions): Promise<NetResponse>
  listen(port: number, handler: (request: NetRequest) => Promise<NetReply>): Promise<NetListener>
  /** 常数时间比较由宿主实现；`secret` / `message` 只作参数，不落日志。 */
  verifyHmacSha256(secret: string, message: string, signatureHex: string): boolean
}

/** 插件能力面（宿主按 manifest 的 capabilities 门控后注入） */
export interface Sdk {
  /** 结构化日志（宿主加插件 id 前缀；不记 prompt 全文） */
  log(line: string): void
  /** 当前时刻（毫秒；ISO 由回执/事实载体决定） */
  now(): number
  paths: SdkPaths
  /** 插件自有配置（按 manifest 默认值 + 用户设置合并；secret 按授权注入） */
  config<T = Record<string, unknown>>(): T
  /** 进程能力：未声明 `spawn` 时访问即抛 `capability_not_declared` */
  process: ProcessCapability
  /** 网络能力（M7）：未声明 `net` 时访问即抛 `capability_not_declared` */
  net: NetCapability
  /**
   * 系统通知：未声明 `notify` 时访问即抛 `capability_not_declared`。
   * title/body 只作通知 API 参数（不拼命令行/HTML/脚本），也不落日志；
   * 不可用或构造失败时静默丢弃，不影响调用方继续投递/回答。
   * `target` 是点击通知后的落点（哪张卡 / 哪个任务 / 哪个会话）；省略 = 只弹不跳。
   */
  notify(title: string, body: string, target?: NotifyTarget): void
}

/**
 * 系统通知原件：装配根注入实现（服务器形态下走 SSE 推给页面），测试注入假实现。
 *
 * 落点透传而不是在这里解释：`sdk` 层不知道 app 身份（`NotifyTarget` 不含 `appId`），
 * 补 `appId` 只在装配根做一次，原件只管「弹出去 + 记下落点」。
 */
export type NotifyFn = (title: string, body: string, target?: NotifyTarget) => void

/**
 * `createSdk` 的宿主原件（`host/sdk-host.ts` 的唯一实现；测试注入假实现）。
 *
 * `notify` 可选：没有桌面通知的宿主（测试/无头）可以不提供，`createSdk` 对声明了
 * `notify` 的插件退化为静默丢弃——通知失败不是投递失败，更不影响内核。
 */
export interface SdkHost {
  log(line: string): void
  now(): number
  paths: SdkPaths
  config<T = Record<string, unknown>>(): T
  process: ProcessCapability
  /** 网络原件（M7）：装配根注入 `host/net.ts`；测试注入假 net，缺省视为不可用 */
  net?: NetCapability
  notify?: NotifyFn
}

/** 执行一轮时的上下文：运行时配置 + 能力面 */
export interface ExecutorContext {
  runtime: Runtime
  sdk: Sdk
}

/** `detect()` 的上下文：只需要能力面（不绑运行时） */
export interface DetectContext {
  sdk: Sdk
}

// ---------- source 插件（M7） ----------

/** source 端口版本：上下文形状变化时递增。 */
export const SOURCE_PORT_VERSION = 1

/**
 * 来源上下文（M7）：宿主启动 source 插件时注入。
 *
 * - `emit` 把外部事件送进唯一事件入口（宿主转 `event.received` 输入 → 内核产事实并匹配规则）；
 * - 插件只决定「事情是什么」，不决定交给谁 / 在哪跑（派活仍由规则与阶段决定）；
 * - `signal` 在宿主停用来源或退出时 abort，插件必须在 `start` 返回的 dispose 里释放资源。
 */
export interface SourceContext {
  sdk: Sdk
  /** 外部事件（source 必填；`source` 与 `type` 由插件决定，正文只作资料） */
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
