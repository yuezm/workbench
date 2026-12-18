/**
 * 飞书通道插件（`packages/plugins/channel-feishu/src/index.ts`）：只把**需要人拍板的事**推到飞书。
 *
 * 一句话：**需要你拍板的卡发到这里，点按钮就是答复；其余一律不打扰**。
 * 发送经本机 `lark-cli`，工作台不存 app 凭证、不开公网端口（长连接由 CLI 维护）。
 *
 * 打扰口径（与 `plugins/channels/desktop` 的那条同源）：只投 `kind === 'ask'`（缺列的老数据
 * 按「有没有选项」兜底）且仍 `open` 的卡——`notice`（只知会）一张都不发，终态只改「这条连接
 * 确实发过」的那条消息。工作台不做聊天，所以这里**没有入站**：不订阅 `im.message.receive_v1`、
 * 不 `submit`、不回帖进展，也没有「第一条私聊认人」这条零配置捷径——没有发送目标的连接只记
 * 一次日志、不投递。
 *
 * 卡片要带上下文（M54）：宿主随卡片给一份「项目 / 任务 / 会话 / 阶段 / 智能体」，渲染进卡片
 * 正文第一块（`render.ts` 的 `contextLines`）。没有它的卡在飞书里只有一句智能体写的标题——
 * 收到的人不知道该不该答、答的是哪件事。
 *
 * 多连接（M45）：一个工作台可以同时接**多个飞书应用 / 多套机器人**——每个连接一个
 * `lark-cli` profile、一份接收人与拍板人名单。于是「工作台助手」与别的 agent 的助手各走各的
 * 机器人：消息不混、事件长连接不抢（同一个飞书应用全局只允许一处 event bus）。连接配置为空时
 * 退化成原来的单连接行为（旧字段照旧生效）。
 *
 * 边界（SPEC-plugins-接口-channel与app.md「channel」）：
 * - 只读卡片、只回报 `delivered` / `answer`；不改卡片内容；
 * - 卡片正文 / 选项只作卡片 JSON 字段或 CLI 参数，整串作为参数 / stdin，不拼命令行；
 * - 任何一步失败只记日志（`sdk.log`，不记正文），不伪造送达、不影响其它通道与内核；
 * - **发群但没点名谁能拍板**的连接自己跳过（群里谁都能替你作答是不可接受的默认），不拖累
 *   同一通道的其它连接。
 *
 * 环境隔离（M45）：`lark-cli` 会按 `HERMES_HOME` / `OPENCLAW_HOME` 自动绑定到对方的工作区，
 * 通道因此显式剔除这些变量（`LARK_ENV_UNSET`）——不剔除就会和别的 agent 抢同一个应用。
 *
 * 稳定性：
 * - 同一个 `(cardId, version)` 每个连接只发一次（幂等键 + 进程内记录）；
 * - 后续版本与终态（answered / resolved）走 `im messages patch` 原地刷新：通道的 `ref` 是
 *   `{"<连接>": "<message_id>"}` 的 JSON，宿主原样存回（`Card.deliveryRefs`），重启后仍然
 *   知道每条连接该改哪条消息；
 * - 点击只回报答案，不自己决定卡片长什么样——渲染一律按宿主送回的卡片状态；
 * - 点击要配**这条连接当前版本**的消息：不是就算旧消息，只记日志；
 * - 监听进程退出后 30 s 重连（长连接断了不该让通道永久哑掉），dispose 后不再重连。
 */
import type { CardContext, ChannelContext, ChannelPlugin } from '@workbench/protocol/channels'
import type { Card } from '@workbench/protocol/entities'
import { readClick } from './click'
import { createLark, type Lark, type LarkTarget } from './lark'
import { renderCard } from './render'

export { feishuManifest } from './manifest'

/** 重连间隔 30s：同一应用只允许一条事件总线，太快会刷日志且抢不到占用。 */
export const WATCH_RESTART_MS = 30_000

/** 平台约束：`--idempotency-key` 最长 50 字符。 */
const IDEMPOTENCY_KEY_LIMIT = 50

const MAX_ANSWERERS = 50

export const MAX_CONNECTIONS = 8

/** 连接名进入 ref 聚合键，限制长度避免日志难读。 */
const CONNECTION_ID_LIMIT = 24

type StopTimer = ReturnType<typeof setTimeout>

const noopDispose = (): void => undefined

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const textOf = (raw: Record<string, unknown>, key: string): string | null => {
  const value = raw[key]
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

export interface FeishuConfig {
  program: string
  /** 私聊接收人；缺省取 CLI 登录人。 */
  user: string | null
  chat: string | null
  /** 允许拍板的 open_id；空名单只认接收人。 */
  answerers: string[]
}

/** 非法配置按缺省处理；只有无法判定拍板人时才禁止投递。 */
export function readFeishuConfig(raw: Record<string, unknown>): FeishuConfig {
  const answerers = (textOf(raw, 'answerers') ?? '')
    .split(/[,，;；\s]+/)
    .map((item) => item.trim())
    .filter((item) => item !== '')
  return {
    program: textOf(raw, 'lark') ?? 'lark-cli',
    user: textOf(raw, 'user'),
    chat: textOf(raw, 'chat'),
    answerers: [...new Set(answerers)].slice(0, MAX_ANSWERERS),
  }
}

/** 一个 profile 对应一个飞书应用；id 进入 ref 聚合键，只允许短 slug。 */
export interface FeishuConnection {
  id: string
  label: string
  program: string
  profile: string | null
  user: string | null
  chat: string | null
  answerers: string[]
}

/** profile 要进 argv，不能以 `-` 开头，否则会被 CLI 当成另一个 flag。 */
const PROFILE_PATTERN = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,63}$/

export function connectionIdOf(raw: string): string {
  const slug = raw
    .trim()
    .toLocaleLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, CONNECTION_ID_LIMIT)
  return slug
}

export function programWithProfile(program: string, profile: string | null): string {
  if (profile === null) return program
  if (/(^|\s)--profile(\s|=)/u.test(program)) return program
  return `${program} --profile ${profile}`
}

function listOf(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : typeof value === 'string'
      ? value.split(/[,，;；\s]+/)
      : []
  const unique = [...new Set(items.map((item) => item.trim()).filter((item) => item !== ''))]
  return unique.slice(0, MAX_ANSWERERS)
}

function fieldOf(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

export function parseConnections(raw: string | null): Record<string, unknown>[] {
  if (raw === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.filter(
    (item): item is Record<string, unknown> =>
      item !== null && typeof item === 'object' && !Array.isArray(item),
  )
}

/** 非法 profile 整条丢弃以防 argv 注入；同名连接加后缀避免 ref 覆盖，坏配置不阻塞启动。 */
export function readFeishuConnections(raw: Record<string, unknown>): FeishuConnection[] {
  const base = textOf(raw, 'lark') ?? 'lark-cli'
  const items = parseConnections(textOf(raw, 'connections'))
  const used = new Set<string>()
  const connections: FeishuConnection[] = []

  const claim = (wanted: string, index: number): string => {
    const base0 = connectionIdOf(wanted)
    let id = base0 === '' ? `c${index + 1}` : base0
    let suffix = 2
    while (used.has(id)) {
      id = `${base0 === '' ? `c${index + 1}` : base0}-${suffix}`
      suffix += 1
    }
    used.add(id)
    return id
  }

  for (const [index, item] of items.entries()) {
    if (connections.length >= MAX_CONNECTIONS) break
    const profile = fieldOf(item, 'profile')
    if (profile !== null && !PROFILE_PATTERN.test(profile)) continue
    const label = fieldOf(item, 'label') ?? fieldOf(item, 'name') ?? profile ?? `连接 ${index + 1}`
    const id = claim(
      fieldOf(item, 'id') ??
        fieldOf(item, 'name') ??
        profile ??
        fieldOf(item, 'label') ??
        `c${index + 1}`,
      index,
    )
    connections.push({
      id,
      label,
      program: programWithProfile(base, profile),
      profile,
      user: fieldOf(item, 'user'),
      chat: fieldOf(item, 'chat'),
      answerers: listOf(item['answerers']),
    })
  }

  if (connections.length > 0) return connections

  // 旧平铺字段作为唯一连接兼容读取。
  return [
    {
      id: 'default',
      label: '默认连接',
      program: base,
      profile: null,
      user: textOf(raw, 'user'),
      chat: textOf(raw, 'chat'),
      answerers: listOf(raw['answerers']),
    },
  ]
}

const configOfConnection = (conn: FeishuConnection): FeishuConfig => ({
  program: conn.program,
  user: conn.user,
  chat: conn.chat,
  answerers: conn.answerers,
})

export function targetOf(config: FeishuConfig, owner: string | null): LarkTarget | null {
  if (config.chat !== null) return { kind: 'chat', id: config.chat }
  if (config.user !== null) return { kind: 'user', id: config.user }
  return owner === null ? null : { kind: 'user', id: owner }
}

/** 发群却没配名单时返回空集：不能让群里任何人替用户作答。 */
export function answerersOf(config: FeishuConfig, owner: string | null): string[] {
  if (config.answerers.length > 0) return config.answerers
  const single = config.chat === null ? (config.user ?? owner) : owner
  return single === null ? [] : [single]
}

export function idempotencyKeyOf(card: { id: string; version: number }): string {
  const raw = `wb-${card.id}-v${card.version}`
  return raw.length <= IDEMPOTENCY_KEY_LIMIT ? raw : raw.slice(0, IDEMPOTENCY_KEY_LIMIT)
}

/** 解析失败按未发送处理：不能把别人的 message_id 当自己的来更新。 */
export function parseConnectionRefs(raw: string | null): Record<string, string> {
  if (raw === null) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const refs: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'string' && value !== '') refs[key] = value
  }
  return refs
}

interface ConnectionRuntime {
  conn: FeishuConnection
  lark: Lark
  /** 没有落点时仍启用连接，只不投递并把提示日志记一次。 */
  target: LarkTarget | null
  allowed: Set<string>
  sent: Map<string, { version: number; ref: string }>
  stream: { stop: (() => void) | null; timer: StopTimer | null }
  warnedNoTarget: boolean
}

/** 缺 kind 的旧数据按有无选项兜底，避免把信息卡当提问发出。 */
const needsAnswer = (card: { kind?: string; options: string[] }): boolean =>
  card.kind === 'ask' ||
  card.kind === 'stall' ||
  (card.kind === undefined && card.options.length > 0)

/** 无需落消息仍要 ack 送达，空引用保持与其他连接相同的形状。 */
const NO_MESSAGE_REFS = '{}'

interface SentMark {
  version: number
  ref: string
}

export const feishuChannel: ChannelPlugin = {
  async start(ctx: ChannelContext): Promise<() => void> {
    const raw = ctx.sdk.config<Record<string, unknown>>() ?? {}
    const connections = readFeishuConnections(raw)
    const owners: ConnectionRuntime[] = []

    for (const conn of connections) {
      const lark = createLark({
        sdk: ctx.sdk,
        program: conn.program,
        log: (line) => {
          ctx.sdk.log(`[${conn.id}] ${line}`)
        },
      })
      const config = configOfConnection(conn)
      // 未配私聊接收人时取 CLI 登录人；取不到只留空落点，连接照常启动。
      let owner = config.user
      if (config.chat === null && owner === null) owner = await lark.owner().catch(() => null)
      const target = targetOf(config, owner)
      const allowed = answerersOf(config, owner)
      // 只有发群却没点名拍板人才禁用连接；没有落点只是不发送，连接保留。
      if (target !== null && allowed.length === 0) {
        ctx.sdk.log(`飞书连接「${conn.label}」发群但没配拍板人，跳过这条连接`)
        continue
      }
      owners.push({
        conn,
        lark,
        target,
        allowed: new Set(allowed),
        sent: new Map<string, SentMark>(),
        stream: { stop: null, timer: null },
        warnedNoTarget: false,
      })
    }

    if (owners.length === 0) {
      ctx.sdk.log('飞书通道没有可用的连接，不投递')
      return noopDispose
    }

    const remember = (runtime: ConnectionRuntime, card: Card, messageId: string): void => {
      runtime.sent.set(card.id, { version: card.version, ref: messageId })
    }

    /** 终态更新失败不再新发（那张卡已不等人）；失败返回 null，由调用方记日志且不伪造送达。 */
    const deliverOne = async (
      runtime: ConnectionRuntime,
      card: Card,
      json: string,
      known: string | null,
    ): Promise<string | null> => {
      const { conn } = runtime
      if (runtime.target === null) {
        if (!runtime.warnedNoTarget) {
          runtime.warnedNoTarget = true
          ctx.sdk.log(
            `飞书连接「${conn.id}」还没有发送目标：先在设置里填接收人或群，否则拍板卡发不出去`,
          )
        }
        return null
      }
      const target = runtime.target
      if (known !== null) {
        try {
          await runtime.lark.patch(known, json)
          remember(runtime, card, known)
          return known
        } catch (error) {
          if (card.status !== 'open') {
            ctx.sdk.log(
              `飞书卡片终态更新失败（连接 ${conn.id}，卡片 ${card.id} v${card.version} ${card.status}）：${errMsg(error)}`,
            )
            return known
          }
          // 卡片超过 14 天或机器人不是发送者时平台拒绝更新；仍需展示的新版本改为新发。
          ctx.sdk.log(
            `飞书卡片更新失败（连接 ${conn.id}，卡片 ${card.id} v${card.version}），改为新发：${errMsg(error)}`,
          )
        }
      }
      const messageId = await runtime.lark.send(target, json, idempotencyKeyOf(card))
      remember(runtime, card, messageId)
      return messageId
    }

    /** 逐连接聚合成功引用：一条失败不抹掉另一条已发消息，全部失败才不 ack。 */
    const deliver = async (
      card: Card,
      ref: string | null,
      context: CardContext | null,
    ): Promise<void> => {
      const json = JSON.stringify(renderCard(card, context))
      const previous = parseConnectionRefs(ref)
      const next: Record<string, string> = {}
      let delivered = false
      let claimed = false
      for (const runtime of owners) {
        const { conn } = runtime
        const known = previous[conn.id] ?? runtime.sent.get(card.id)?.ref ?? null
        // 终态只更新实际发过的消息，不给没发过的连接凭空造卡。
        if (card.status !== 'open' && known === null) continue
        claimed = true
        try {
          const messageId = await deliverOne(runtime, card, json, known)
          if (messageId !== null) {
            next[conn.id] = messageId
            delivered = true
          }
        } catch (error) {
          ctx.sdk.log(
            `飞书投递失败（连接 ${conn.id}，卡片 ${card.id} v${card.version}）：${errMsg(error)}`,
          )
          if (known !== null) next[conn.id] = known
        }
      }
      if (!delivered) {
        // 没有需要动的连接仍 ack；实际发送失败则不 ack，让宿主重投。
        if (!claimed) await ctx.delivered(card.id, card.version, NO_MESSAGE_REFS)
        return
      }
      try {
        await ctx.delivered(card.id, card.version, JSON.stringify(next))
      } catch (error) {
        ctx.sdk.log(`飞书投递回报失败（卡片 ${card.id} v${card.version}）：${errMsg(error)}`)
      }
    }

    /** 旧消息上的点击不计入：答案必须配当前版本；渲染只跟宿主返回的卡片状态。 */
    const answer = async (
      runtime: ConnectionRuntime,
      event: Record<string, unknown>,
    ): Promise<void> => {
      const clicked = readClick(event)
      if (clicked === null) return
      const { conn } = runtime
      if (!runtime.allowed.has(clicked.operator)) {
        ctx.sdk.log(`飞书点击被忽略（连接 ${conn.id}，卡片 ${clicked.cardId}）：操作人不在名单`)
        return
      }
      const own = runtime.sent.get(clicked.cardId)
      if (own === undefined || clicked.messageId === undefined || own.ref !== clicked.messageId) {
        ctx.sdk.log(
          `飞书点击被忽略（连接 ${conn.id}，卡片 ${clicked.cardId}）：不是当前版本的那条消息`,
        )
        return
      }
      try {
        const outcome = await ctx.answer(
          clicked.cardId,
          clicked.choice,
          undefined,
          clicked.operator,
        )
        ctx.sdk.log(
          outcome.changed
            ? `飞书点击已计入（连接 ${conn.id}，卡片 ${clicked.cardId}，${clicked.operator}）`
            : `飞书点击未计入（连接 ${conn.id}，卡片 ${clicked.cardId} 已是 ${outcome.status}）`,
        )
      } catch (error) {
        ctx.sdk.log(`飞书点击未计入（连接 ${conn.id}，卡片 ${clicked.cardId}）：${errMsg(error)}`)
      }
    }

    let disposed = false

    /** 长连接退出后延迟重启；是否停用由监听器的 stopped 守卫统一决定，这里不重复判断。 */
    const restartLater = (runtime: ConnectionRuntime, reason: string): void => {
      if (disposed) return
      const stream = runtime.stream
      if (stream.timer !== null) return
      ctx.sdk.log(
        `飞书连接 ${runtime.conn.id} 的点击监听中断（${reason}）；${Math.round(WATCH_RESTART_MS / 1000)} 秒后重连`,
      )
      stream.timer = setTimeout(() => {
        stream.timer = null
        startStream(runtime)
      }, WATCH_RESTART_MS)
    }

    const startStream = (runtime: ConnectionRuntime): void => {
      runtime.stream.stop = runtime.lark.watchClicks(
        (event) => {
          void answer(runtime, event)
        },
        (reason) => {
          restartLater(runtime, reason)
        },
      )
    }

    /** 只推需要拍板的卡；其余卡在工作台可见，仍照样 ack 送达。 */
    const off = ctx.onCard((card, ref, context) => {
      if (!needsAnswer(card)) {
        void ctx.delivered(card.id, card.version, NO_MESSAGE_REFS)
        return
      }
      void deliver(card, ref, context)
    })

    for (const runtime of owners) startStream(runtime)

    const dispose = (): void => {
      if (disposed) return
      disposed = true
      off()
      for (const runtime of owners) {
        const stream = runtime.stream
        if (stream.timer !== null) clearTimeout(stream.timer)
        stream.timer = null
        stream.stop?.()
        stream.stop = null
        runtime.sent.clear()
      }
      ctx.signal.removeEventListener('abort', dispose)
    }
    ctx.signal.addEventListener('abort', dispose, { once: true })
    if (ctx.signal.aborted) dispose()
    return dispose
  },
}
