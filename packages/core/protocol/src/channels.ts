/** 外部文本只能作平台/通知 API 参数，不得拼进命令行、脚本或 HTML/模板；通道不决定派给谁。 */
import type { Card } from './entities'
import type { NotifyTarget } from './ipc'

/** 与 `kernel/types` 的 `Id` 同形；protocol 不依赖 kernel。 */
type Id = string

/** 通道上下文形状变化时递增，外部通道按它判断兼容性。 */
export const CHANNEL_PORT_VERSION = 7

/** 重投预算耗尽后记录 `card.deliveryGivenUp`；内核算时刻、宿主排期，共用此常量。 */
export const DELIVERY_RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 1_800_000] as const

export const DELIVERY_MAX_ATTEMPTS = DELIVERY_RETRY_DELAYS_MS.length + 1

/** 停机卡按档位更新同一张卡以原地提醒；到顶后不再提醒，卡仍保持开启。 */
export const STALL_REMIND_DELAYS_MS = [15 * 60_000, 60 * 60_000, 4 * 60 * 60_000] as const

export function deliveryRetryDelayMs(attempt: number): number | null {
  if (attempt >= DELIVERY_MAX_ATTEMPTS) return null
  return DELIVERY_RETRY_DELAYS_MS[attempt - 1] ?? null
}

/** 只暴露出站请求；与 `src/sdk/types` 的 `NetCapability` 结构兼容。 */
export interface ChannelNet {
  fetch(
    url: string,
    options?: {
      method?: string
      headers?: Record<string, string>
      body?: string
      timeoutMs?: number
    },
  ): Promise<{ status: number; headers: Record<string, string>; body: string }>
}

/** 与 `src/sdk/types` 的 `Spawned.stdin` 结构兼容；protocol 不反向依赖 sdk。 */
export interface ChannelStdin {
  write(chunk: string): unknown
  end(chunk?: string): unknown
}

/** 子进程输出端（通道侧最小面）：只给 `data` 事件，切行由插件自己做。 */
export interface ChannelStdout {
  on(event: 'data', listener: (chunk: unknown) => void): unknown
}

/** 子进程句柄（与 `src/sdk/types` 的 `Spawned` 结构兼容）。 */
export interface ChannelSpawned {
  readonly pid: number | undefined
  readonly stdin: ChannelStdin | null
  readonly stdout: ChannelStdout | null
  readonly stderr: ChannelStdout | null
  onError(cb: (error: Error) => void): void
  onClose(cb: (code: number | null, signal: string | null) => void): void
  kill(signal?: string): void
}

/** `env` 省略时继承宿主环境，显式给出则整体替换；`envPatch` 在其上增删，可剔除别的 agent 身份变量。 */
export interface ChannelSpawnOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  /** 继承环境的增量修改：先删 `unset`，再覆盖 `set` */
  envPatch?: { unset?: readonly string[]; set?: Record<string, string> }
  /** Windows 的 `.cmd` / `.bat` 需要经 shell 启动 */
  shell?: boolean
}

/** 需要 manifest 声明 `capabilities: ['spawn']`。 */
export interface ChannelProcess {
  spawn(command: string, args: string[], options: ChannelSpawnOptions): ChannelSpawned
  resolve(command: string): { path: string | null; error: string | null }
  killTree(pid: number, signal?: string): boolean
}

/** 通道插件用到的能力子集（`src/sdk` 的 `Sdk` 结构上覆盖它）。 */
export interface ChannelSdk {
  /** 结构化日志（宿主加插件 id 前缀）；不记卡片全文。 */
  log(line: string): void
  /** 当前时刻（毫秒）。 */
  now(): number
  /** 需 manifest 声明 `notify`；`target` 省略则只弹不跳，`appId` 由装配根补。 */
  notify(title: string, body: string, target?: NotifyTarget): void
  /** manifest 默认值与用户设置合并后按通道注入。 */
  config<T = Record<string, unknown>>(): T
  /** 出站 HTTP：需 manifest 声明 `net`；宿主未注入时不可用。 */
  net?: ChannelNet
  /** 需声明 `spawn`，否则访问抛 `capability_not_declared`；卡片正文只作 argv 参数。 */
  process: ChannelProcess
}

/** 投递回调：通道把「已送达」的事实回报给宿主（写 `card.delivered`，按通道各一条）。 */
export type ChannelDelivered = (cardId: Id, version: number, ref: string) => Promise<void>

/** `changed=false` 表示这张卡已被别处答复或关闭，通道可刷成终态。 */
export interface ChannelAnswerOutcome {
  changed: boolean
  /** 内核里这张卡当前的状态（`answered` / `resolved` 时 `changed` 为 false） */
  status: Card['status']
}

/** 经宿主发 `card.answer`（`via: 'channel'`）；`ref` 过期的点击只记日志、不计入。 */
export type ChannelAnswer = (
  cardId: Id,
  optionIndex: number,
  ref?: string,
  byRef?: string,
) => Promise<ChannelAnswerOutcome>

/** `receipt` 由宿主写、通道原样回帖；`accepted=false` 时也要回帖说明原因。 */
export interface ChannelSubmitOutcome {
  accepted: boolean
  /** 派活用的会话 id（accepted=false 时为 null） */
  conversationId: string | null
  /** 回帖给发端的一句话 */
  receipt: string
}

/** `ref` 是幂等键；其余字段只是话题证据，由宿主按结构证据优先判归属，通道不判话题。 */
export interface ChannelSubmitHints {
  /** 平台消息引用（幂等键；同一条消息重投必须同值） */
  ref?: string
  /** 多连接通道用它区分机器人；与 `chatId` 构成话题前缀，避免不同私聊串台。 */
  scope?: string | null
  /** 平台会话 id（`oc_…`）：没有结构证据时按「这个会话最近活跃的话题」收敛 */
  chatId?: string | null
  /** 回复链根消息（`root_id`）：用户在同一链条里回复时不变，最硬的结构证据 */
  rootRef?: string | null
  /** 话题线程 id（`thread_id`）：话题群 / 线程回复给的那条线程 */
  threadRef?: string | null
  /** 直接回复的那条消息（`reply_to`）：命中「机器人发过的某条消息」就认那个话题 */
  replyTo?: string | null
}

/** 通道不决定派给谁；`agent` 只给多连接通道指定单条连接的智能体，省略则用通道配置。 */
export type ChannelSubmit = (
  text: string,
  hints: ChannelSubmitHints,
  agent?: string,
) => Promise<ChannelSubmitOutcome>

/** 一轮结束后由通道回帖到原消息，通道不判断这轮是否成功。 */
export interface ChannelProgress {
  conversationId: string
  /** `reply` = 智能体的正常回复；`failed` = 这一轮失败的错误文案 */
  kind: 'reply' | 'failed'
  /** 正文（只作平台的文本参数，通道不改写、不拼进命令行） */
  text: string
}

export type ChannelProgressHandler = (progress: ChannelProgress) => void

/** 卡片的只读归属信息，由宿主算好下发；通道拿不到投影，字段不参与判定。 */
export interface CardContext {
  /** 项目名（null = 默认目录） */
  projectName: string | null
  /** 任务标题（聊天卡为 null） */
  taskTitle: string | null
  /** 会话标题（聊天卡用；阶段卡为 null） */
  conversationTitle: string | null
  stageName: string | null
  agentName: string | null
}

/** `onCard` 的 `ref` 供原地更新；投递状态只经事实回写，目标与话题归属由宿主决定。 */
export interface ChannelContext {
  sdk: ChannelSdk
  onCard(handler: (card: Card, ref: string | null, context: CardContext | null) => void): () => void
  delivered: ChannelDelivered
  answer: ChannelAnswer
  submit: ChannelSubmit
  onProgress(handler: ChannelProgressHandler): () => void
  signal: AbortSignal
}

/**
 * 通道插件（SPEC-plugins-接口-channel与app.md「channel」）：一个通道 = 一个目录 + registry 一行。
 * `start` 返回 dispose；dispose 必须可重复调用（宿主退出时 best-effort 等待）。
 */
export interface ChannelPlugin {
  start(ctx: ChannelContext): Promise<() => void>
}
