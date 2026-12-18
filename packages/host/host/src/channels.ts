/** 通道只收卡与交文本；派给谁、写事实与幂等键由宿主决定，单通道异常或超时不能拖住写路径。 */
import type { Card, Conversation } from '@workbench/protocol/entities'
import type { ThreadRow } from '@workbench/protocol/thread'
import type {
  CardContext,
  ChannelAnswerOutcome,
  ChannelContext,
  ChannelProgressHandler,
  ChannelSubmitHints,
  ChannelSubmitOutcome,
} from '@workbench/protocol/channels'
import type { Fact, Iso } from '@workbench/kernel/core/types'
import type { ChannelRegistryEntry } from '@workbench/plugins-registry'
import type { SdkHost } from '@workbench/capabilities/types'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'
import type { DispatchResult } from '@workbench/host-store/index'
import { createSdk } from '@workbench/capabilities'
import { cardContextOf } from './card-context'

export interface ChannelsStore {
  query<T extends ViewId>(view: T, params?: ViewParams<T>): ViewResult<T>
}

export interface ChannelsEffects {
  dispatch(input: unknown): DispatchResult
}

export interface ChannelsOptions {
  store: ChannelsStore
  effects: ChannelsEffects
  /** 内置通道清单，顺序即投递顺序。 */
  entries: readonly ChannelRegistryEntry[]
  sdkHost: SdkHost
  now?: () => Iso
  timeoutMs?: number
  configOf?: (entry: ChannelRegistryEntry) => Record<string, unknown>
  isEnabled?: (entry: ChannelRegistryEntry) => boolean
}

export interface Channels {
  startAll(): Promise<void>
  stopAll(): Promise<void>
  dispatch(facts: readonly Fact[]): void
  answer(cardId: string, optionIndex: number, ref?: string): Promise<ChannelAnswerOutcome>
  submit(
    channelKey: string,
    text: string,
    hints?: ChannelSubmitHints,
    agent?: string,
  ): Promise<ChannelSubmitOutcome>
}

/** 单通道单次投递的默认超时（D9：慢通道不拖住其它通道与写路径）。 */
const DEFAULT_CHANNEL_TIMEOUT_MS = 2_000

/** 投递全失败时写进 `card.delivery_failed` 的文案（不拼卡片正文）。 */
const DELIVERY_FAILED_ERROR = '所有通道投递失败或超时'

const CARD_FACT_TYPES: ReadonlySet<string> = new Set([
  'card.opened',
  'card.updated',
  'card.answered',
  'card.resolved',
])

interface ChannelRuntime {
  key: string
  abort: AbortController
  handlers: Set<(card: Card, ref: string | null, context: CardContext | null) => void>
  dispose: (() => void) | null
  started: boolean
  progress: Set<ChannelProgressHandler>
}

/** 与内核 titleFromContent 同量级，仅作会话列表里的标识。 */
const SUBMIT_TITLE_CHARS = 24

/** 无结构证据时的活跃窗：30 分钟内接着上一话题，更久视为新话题更安全。 */
export const TOPIC_WINDOW_MS = 30 * 60 * 1000

export interface TopicMatch {
  threadId: string
  conversationId: string
  title: string
}

/** 结构证据优先于活跃窗口；话题视图读不到时按无话题处理，不能因此丢消息。 */
export function matchTopic(
  store: ChannelsStore,
  source: string,
  prefix: string,
  hints: ChannelSubmitHints | undefined,
  nowMs: number,
  windowMs: number,
): TopicMatch | null {
  let threads: ThreadRow[]
  try {
    threads = store.query('threads.open')
  } catch {
    return null
  }
  const candidates = threads.filter(
    (thread) => thread.source === source && (thread.externalRef ?? '').startsWith(prefix),
  )
  if (candidates.length === 0) return null
  const structural = [hints?.threadRef, hints?.rootRef, hints?.replyTo]
    .map((ref) => (ref ?? '').trim())
    .filter((ref) => ref !== '')
  const byStructure = candidates.find((thread) =>
    structural.some((ref) => (thread.externalRef ?? '').endsWith(`:${ref}`)),
  )
  const fresh = candidates.find((thread) => nowMs - Date.parse(thread.lastActivityAt) <= windowMs)
  const hit = byStructure ?? fresh
  if (hit === undefined) return null
  let conversations: Conversation[]
  try {
    conversations = store.query('conversations.byThread', { threadId: hit.id })
  } catch {
    return null
  }
  const conversation = conversations[0]
  if (conversation === undefined) return null
  return { threadId: hit.id, conversationId: conversation.id, title: hit.title }
}

/** 一句话回执的上限（码点）：平台侧对单条文本也有限制，宿主先截断，别让通道自己猜。 */
const RECEIPT_CHARS = 200

const pickAgent = (
  agents: readonly { id: string; name: string }[],
  wanted: string,
): { id: string; name: string } | null => {
  const target = wanted.trim().toLocaleLowerCase()
  if (target === '') return null
  return (
    agents.find((agent) => agent.id === wanted.trim()) ??
    agents.find((agent) => agent.name.trim().toLocaleLowerCase() === target) ??
    null
  )
}

export function submitTitleOf(text: string): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== '') ?? text
  const chars = [...firstLine.trim()]
  return chars.length <= SUBMIT_TITLE_CHARS
    ? chars.join('')
    : chars.slice(0, SUBMIT_TITLE_CHARS).join('')
}

const receiptOf = (text: string): string => {
  const chars = [...text]
  return chars.length <= RECEIPT_CHARS ? text : `${chars.slice(0, RECEIPT_CHARS).join('')}…`
}

const attemptKey = (
  channelKey: string,
  cardId: string,
  version: number,
  status: Card['status'],
): string => `${channelKey}|${cardId}:${version}:${status}`

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export function planFor(card: Card, channelKey: string): { send: boolean; ref: string | null } {
  const own = card.deliveryRefs?.[channelKey]
  const synced = own !== undefined && own.version === card.version && own.status === card.status
  if (card.status !== 'open') {
    return { send: own !== undefined && !synced, ref: own?.ref ?? null }
  }
  if (synced) return { send: false, ref: own.ref }
  if (own === undefined && card.deliveryGivenUp) return { send: false, ref: null }
  return { send: true, ref: own?.ref ?? null }
}

export function createChannels(options: ChannelsOptions): Channels {
  const { store, effects, entries, sdkHost } = options
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHANNEL_TIMEOUT_MS

  const runtimes = new Map<string, ChannelRuntime>()
  const attempts = new Map<string, (ref: string) => void>()
  const deliveredKeys = new Set<string>()
  /** 最近投给通道的卡片快照，晚到 ack 靠它判断当前状态。 */
  const lastCards = new Map<string, Card>()
  const inFlight = new Set<string>()
  /** 已排期的重投定时器；stopAll 必须清掉，避免退出后继续投递。 */
  const retryTimers = new Set<ReturnType<typeof setTimeout>>()
  let started = false
  let stopping = false
  const submitted = new Map<string, string>()
  /** 会话忙时暂存的待发消息，本轮终态后按序补发。 */
  const pending = new Map<string, string[]>()
  let submitSeq = 0

  const log = (line: string): void => {
    try {
      sdkHost.log(`[channels] ${line}`)
    } catch {
      // 日志失败不影响投递
    }
  }

  /** 统一经 effects.dispatch 写事实；重投时刻只读内核回执，不在 hub 另算。 */
  const write = (input: Record<string, unknown>): Fact[] => {
    try {
      return effects.dispatch(input).facts
    } catch (error) {
      log(`投递回写失败（${String(input['type'])}）：${errMsg(error)}`)
      return []
    }
  }

  const markDelivered = (card: Card, channelKey: string, ref: string): Fact[] => {
    const key = attemptKey(channelKey, card.id, card.version, card.status)
    if (deliveredKeys.has(key)) return []
    deliveredKeys.add(key)
    return write({
      type: 'card.delivered',
      cardId: card.id,
      version: card.version,
      channel: channelKey,
      ref,
    })
  }

  const markFailed = (card: Card, channelKey: string): Fact[] =>
    write({
      type: 'card.delivery_failed',
      cardId: card.id,
      version: card.version,
      channel: channelKey,
      error: DELIVERY_FAILED_ERROR,
    })

  const nowMs = (): number => (options.now === undefined ? Date.now() : Date.parse(options.now()))

  const arm = (card: Card, atIso: string | null): void => {
    if (atIso === null) return
    const delay = Math.max(0, Date.parse(atIso) - nowMs())
    const timer = setTimeout(() => {
      retryTimers.delete(timer)
      void deliver(card)
    }, delay)
    retryTimers.add(timer)
  }

  const armFromFacts = (card: Card, facts: readonly Fact[]): void => {
    const failed = facts.find((fact) => fact.type === 'card.delivery_failed')
    if (failed === undefined) return
    const next = (failed.payload as { card?: Card }).card ?? card
    arm(next, next.nextDeliveryAt)
  }

  /** 命中等待者就唤醒；超时后晚到的 ack 按最近的卡片补记。 */
  const reportDelivered = (
    channelKey: string,
    cardId: string,
    version: number,
    ref: string,
  ): void => {
    const known = lastCards.get(cardId)
    const status: Card['status'] =
      known !== undefined && known.version === version ? known.status : 'open'
    const waiter = attempts.get(attemptKey(channelKey, cardId, version, status))
    if (waiter !== undefined) {
      waiter(ref)
      return
    }
    if (known === undefined || known.version !== version) return
    markDelivered(known, channelKey, ref)
  }

  /** 调用通道 onCard 并等 ack；超时、无订阅者或抛错返回 null，不在这里写事实。 */
  const attempt = (
    runtime: ChannelRuntime,
    card: Card,
    ref: string | null,
    context: CardContext | null,
  ): Promise<string | null> => {
    if (runtime.handlers.size === 0) return Promise.resolve(null)
    const key = attemptKey(runtime.key, card.id, card.version, card.status)
    return new Promise<string | null>((resolve) => {
      let settled = false
      const finish = (ack: string | null): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        attempts.delete(key)
        resolve(ack)
      }
      const timer = setTimeout(() => finish(null), timeoutMs)
      attempts.set(key, (ack) => finish(ack))
      try {
        for (const handler of runtime.handlers) handler(card, ref, context)
      } catch (error) {
        log(`通道 ${runtime.key} 分发失败：${errMsg(error)}`)
        finish(null)
      }
    })
  }

  /** 必须投遍所有已启动通道（各自独立），全部失败才写 delivery_failed 并按内核时刻重投。 */
  const deliver = async (card: Card): Promise<void> => {
    // 状态也计入在途键：终态轮不能被进行中的 open 轮挡掉。
    const key = attemptKey('*', card.id, card.version, card.status)
    if (inFlight.has(key)) return
    if (![...runtimes.values()].some((runtime) => runtime.started)) return
    const plans: { entry: ChannelRegistryEntry; runtime: ChannelRuntime; ref: string | null }[] = []
    for (const entry of entries) {
      const runtime = runtimes.get(entry.key)
      if (runtime === undefined || !runtime.started) continue
      if (deliveredKeys.has(attemptKey(entry.key, card.id, card.version, card.status))) continue
      const plan = planFor(card, entry.key)
      if (!plan.send) continue
      plans.push({ entry, runtime, ref: plan.ref })
    }
    if (plans.length === 0) return
    inFlight.add(key)
    lastCards.set(card.id, card)
    const context = cardContextOf(store, card)
    let delivered = false
    let failedChannel: string | null = null
    try {
      for (const plan of plans) {
        const ack = await attempt(plan.runtime, card, plan.ref, context)
        if (ack === null) {
          failedChannel = plan.entry.key
          log(`通道 ${plan.entry.key} 未确认（卡片 ${card.id} v${card.version} ${card.status}）`)
          continue
        }
        markDelivered(card, plan.entry.key, ack)
        delivered = true
        log(`通道 ${plan.entry.key} 已送达（卡片 ${card.id} v${card.version} ${card.status}）`)
      }
    } finally {
      inFlight.delete(key)
    }
    // 只有 open 卡在全通道失败后推进重投；终态回写失败不排期。
    if (!delivered && failedChannel !== null && card.status === 'open') {
      armFromFacts(card, markFailed(card, failedChannel))
    }
  }

  const deliverFactCards = (facts: readonly Fact[]): void => {
    const seen = new Set<string>()
    for (const fact of facts) {
      if (!CARD_FACT_TYPES.has(fact.type)) continue
      const card = (fact.payload as { card?: Card }).card
      if (card === undefined) continue
      const key = attemptKey('*', card.id, card.version, card.status)
      if (seen.has(key)) continue
      seen.add(key)
      void deliver(card)
    }
  }

  /** 启动只补投 open 卡与待重投失败项；answered/resolved 旧消息不回溯，旧点击由内核拒绝。 */
  const backfill = (): void => {
    let cards: Card[]
    try {
      cards = store.query('cards.open')
    } catch (error) {
      log(`补投查询失败：${errMsg(error)}`)
      return
    }
    const now = nowMs()
    for (const card of cards) {
      if (
        card.delivery === 'failed' &&
        card.nextDeliveryAt !== null &&
        Date.parse(card.nextDeliveryAt) > now
      ) {
        arm(card, card.nextDeliveryAt)
        continue
      }
      void deliver(card)
    }
  }

  /** 只认聊天终态补写的 assistant 消息；人发的 message.appended 不算进展。 */
  const progressOf = (
    fact: Fact,
  ): { conversationId: string; kind: 'reply' | 'failed'; text: string } | null => {
    if (fact.type !== 'message.appended') return null
    const payload = fact.payload as {
      conversationId?: unknown
      role?: unknown
      content?: unknown
      error?: unknown
    }
    if (payload.role !== 'assistant') return null
    const conversationId = typeof payload.conversationId === 'string' ? payload.conversationId : ''
    if (conversationId === '') return null
    const failed = typeof payload.error === 'string' && payload.error.trim() !== ''
    const body =
      failed === true
        ? (payload.error as string)
        : typeof payload.content === 'string'
          ? payload.content
          : ''
    const text = body.trim()
    if (text === '') return null
    return { conversationId, kind: failed ? 'failed' : 'reply', text }
  }

  /** 只回给提交该会话的通道；处理失败只记日志，不影响其它通道或写路径。 */
  const deliverProgress = (facts: readonly Fact[]): void => {
    for (const fact of facts) {
      const progress = progressOf(fact)
      if (progress === null) continue
      // 终态后继续发排队消息，成功失败都放行：失败原因已单独回帖。
      flushPending(progress.conversationId)
      const owner = submitted.get(progress.conversationId)
      if (owner === undefined) continue
      const runtime = runtimes.get(owner)
      if (runtime === undefined || !runtime.started) continue
      for (const handler of [...runtime.progress]) {
        try {
          handler(progress)
        } catch (error) {
          log(`通道 ${owner} 的进展回调失败：${errMsg(error)}`)
        }
      }
    }
  }

  const conversationBusy = (conversationId: string): boolean => {
    try {
      return store.query('runs.active-by-conversation', { conversationId }).length > 0
    } catch (error) {
      // 读不到就当作不忙：让内核拒绝并回一句，胜过静默把队列排死。
      log(`读会话活跃轮失败（${conversationId}）：${errMsg(error)}`)
      return false
    }
  }

  const flushPending = (conversationId: string): void => {
    const queue = pending.get(conversationId)
    if (queue === undefined || queue.length === 0) return
    const [next, ...rest] = queue
    if (rest.length === 0) pending.delete(conversationId)
    else pending.set(conversationId, rest)
    write({
      type: 'chat.send',
      commandId: `channel:pending:${conversationId}:${++submitSeq}`,
      conversationId,
      content: next,
    })
  }

  const startAll = async (): Promise<void> => {
    if (started || stopping) return
    started = true
    for (const entry of entries) {
      if (options.isEnabled !== undefined && !options.isEnabled(entry)) continue
      const runtime: ChannelRuntime = {
        key: entry.key,
        abort: new AbortController(),
        handlers: new Set(),
        dispose: null,
        started: false,
        progress: new Set(),
      }
      runtimes.set(entry.key, runtime)
      const channelHost: SdkHost = {
        ...sdkHost,
        config: <T = Record<string, unknown>>() => (options.configOf?.(entry) ?? {}) as T,
      }
      const context: ChannelContext = {
        sdk: createSdk(channelHost, entry.manifest),
        onCard: (handler) => {
          runtime.handlers.add(handler)
          return () => {
            runtime.handlers.delete(handler)
          }
        },
        delivered: (cardId, version, ref) =>
          Promise.resolve(reportDelivered(entry.key, cardId, version, ref)),
        answer: (cardId, optionIndex, ref, byRef) =>
          answer(entry.key, cardId, optionIndex, ref, byRef),
        submit: (text, hints, agent) => submit(entry.key, text, hints, agent),
        onProgress: (handler) => {
          runtime.progress.add(handler)
          return () => {
            runtime.progress.delete(handler)
          }
        },
        signal: runtime.abort.signal,
      }
      try {
        runtime.dispose = await entry.plugin.start(context)
        runtime.started = true
      } catch (error) {
        // 单个通道启动失败只跳过它：其余通道照常投递
        log(`通道 ${entry.key} 启动失败，已跳过：${errMsg(error)}`)
        runtime.abort.abort()
        runtimes.delete(entry.key)
      }
    }
    backfill()
  }

  const stopAll = async (): Promise<void> => {
    if (!started && runtimes.size === 0) return
    stopping = true
    started = false
    const runtimesToStop = [...runtimes.values()]
    runtimes.clear()
    attempts.clear()
    inFlight.clear()
    deliveredKeys.clear()
    lastCards.clear()
    submitted.clear()
    pending.clear()
    for (const timer of retryTimers) clearTimeout(timer)
    retryTimers.clear()
    for (const runtime of runtimesToStop) {
      try {
        runtime.abort.abort()
      } catch {
        // abort 失败不阻塞退出
      }
    }
    for (const runtime of runtimesToStop) {
      if (runtime.dispose === null) continue
      try {
        await runtime.dispose()
      } catch (error) {
        log(`通道 ${runtime.key} dispose 失败（已忽略）：${errMsg(error)}`)
      }
    }
    stopping = false
  }

  const answer = async (
    channelKey: string | null,
    cardId: string,
    optionIndex: number,
    ref?: string,
    byRef?: string,
  ): Promise<ChannelAnswerOutcome> => {
    const card = store.query('cards.open').find((item) => item.id === cardId)
    // 已不在 open：不抛错，告知通道已 settled。
    if (card === undefined) return { changed: false, status: 'resolved' }
    const own = channelKey === null ? undefined : card.deliveryRefs?.[channelKey]
    // 旧消息引用对不上当前卡片：答案必须配当前这一版问题，旧点击不计入。
    if (channelKey !== null && ref !== undefined && own !== undefined && own.ref !== ref) {
      log(`通道 ${channelKey} 的点击来自旧消息（卡片 ${cardId}），不计入`)
      return { changed: false, status: card.status }
    }
    try {
      // 命令幂等键带版本：同一张卡的重复回答在内核里是 conflict，不会覆盖既有回答
      effects.dispatch({
        type: 'card.answer',
        commandId: `card:${cardId}:${card.version}`,
        cardId,
        optionIndex,
        via: 'channel',
        ...(byRef === undefined || byRef.trim() === '' ? {} : { byRef }),
      })
    } catch (error) {
      // 内核拒绝（run 已不在等待 / 下标非法）：卡片状态以内核为准，通道只记日志
      log(`通道 ${channelKey ?? 'unknown'} 的回答未被接受（卡片 ${cardId}）：${errMsg(error)}`)
      return { changed: false, status: card.status }
    }
    return { changed: true, status: 'answered' }
  }

  /** 派给谁不能由平台适配层决定：命令、幂等键与标题都由 hub 定，失败统一回人话。 */
  const submit = async (
    channelKey: string,
    text: string,
    hints?: ChannelSubmitHints,
    agentOverride?: string,
  ): Promise<ChannelSubmitOutcome> => {
    const content = text.trim()
    if (content === '') {
      return { accepted: false, conversationId: null, receipt: receiptOf('空消息，没有派出去。') }
    }
    const entry = entries.find((item) => item.key === channelKey)
    const raw = entry === undefined ? {} : (options.configOf?.(entry) ?? {})
    const byConnection = agentOverride === undefined ? '' : agentOverride.trim()
    const byConfig = typeof raw['agent'] === 'string' ? raw['agent'].trim() : ''
    const wanted = byConnection !== '' ? byConnection : byConfig
    if (wanted === '') {
      return {
        accepted: false,
        conversationId: null,
        receipt: receiptOf(`通道「${channelKey}」没配默认智能体，这句话没派出去。`),
      }
    }
    let agents: readonly { id: string; name: string }[]
    try {
      agents = store.query('agents.all')
    } catch (error) {
      log(`入站派活读智能体列表失败：${errMsg(error)}`)
      return {
        accepted: false,
        conversationId: null,
        receipt: receiptOf('读不到智能体列表，这句话没派出去。'),
      }
    }
    const agent = pickAgent(agents, wanted)
    if (agent === null) {
      return {
        accepted: false,
        conversationId: null,
        receipt: receiptOf(`找不到智能体「${wanted}」，这句话没派出去。`),
      }
    }
    // 幂等键：同一个平台消息重复投递（长连接重连/重放）不会派两次活
    const ref = hints?.ref?.trim() ?? ''
    const key = `channel:${channelKey}:${ref !== '' ? ref : `n${++submitSeq}`}`
    // 话题归属：没有会话 id 就没有证据，按老行为建新会话。
    const scope = hints?.scope?.trim() || channelKey
    const chatId = hints?.chatId?.trim() ?? ''
    const topicPrefix = chatId === '' ? '' : `${scope}:${chatId}:`
    const match =
      topicPrefix === ''
        ? null
        : matchTopic(store, channelKey, topicPrefix, hints, nowMs(), TOPIC_WINDOW_MS)
    if (match !== null && conversationBusy(match.conversationId)) {
      // 忙时不丢话：排在这个话题后面，等这一轮落终态再发（见 `flushPending`）
      const queue = pending.get(match.conversationId) ?? []
      queue.push(content)
      pending.set(match.conversationId, queue)
      submitted.set(match.conversationId, channelKey)
      return {
        accepted: true,
        conversationId: match.conversationId,
        receipt: receiptOf(`排在当前这轮后面（「${match.title}」），这一轮说完我接着处理。`),
      }
    }
    if (match !== null) {
      try {
        // 拒绝会抛错并回一句；接受时可能零事实，不能按事实条数判断成功。
        effects.dispatch({
          type: 'chat.send',
          commandId: `${key}:send`,
          conversationId: match.conversationId,
          content,
        })
      } catch (error) {
        log(`通道 ${channelKey} 的消息没接上话题 ${match.threadId}：${errMsg(error)}`)
        return {
          accepted: false,
          conversationId: null,
          receipt: receiptOf(`没接上「${match.title}」：${errMsg(error)}`),
        }
      }
      submitted.set(match.conversationId, channelKey)
      return {
        accepted: true,
        conversationId: match.conversationId,
        receipt: receiptOf(`已接在「${match.title}」这个话题里，这一轮说完我回在这里。`),
      }
    }
    let threadId: string | null = null
    if (topicPrefix !== '') {
      const opened = write({
        type: 'thread.open',
        commandId: `${key}:topic`,
        source: channelKey,
        externalRef: `${topicPrefix}${ref !== '' ? ref : `n${++submitSeq}`}`,
        title: submitTitleOf(content),
      })
      const fact = opened.find((item) => item.type === 'thread.opened')
      threadId =
        fact === undefined
          ? null
          : ((fact.payload as { thread?: { id?: string } }).thread?.id ?? null)
    }
    let conversationId: string
    try {
      const created = effects.dispatch({
        type: 'chat.create',
        commandId: `${key}:create`,
        agentId: agent.id,
        title: submitTitleOf(content),
        ...(threadId === null ? {} : { threadId }),
      })
      const fact = created.facts.find((item) => item.type === 'conversation.created')
      const conversation =
        fact === undefined
          ? null
          : ((fact.payload as { conversation?: { id?: string } }).conversation ?? null)
      const id = conversation?.id ?? ''
      if (id === '') throw new Error('会话没建成')
      conversationId = id
      effects.dispatch({
        type: 'chat.send',
        commandId: `${key}:send`,
        conversationId,
        content,
      })
    } catch (error) {
      log(`通道 ${channelKey} 的入站文本没派出去：${errMsg(error)}`)
      return {
        accepted: false,
        conversationId: null,
        receipt: receiptOf(`没派出去：${errMsg(error)}`),
      }
    }
    submitted.set(conversationId, channelKey)
    log(`通道 ${channelKey} 的入站文本已派给 ${agent.id}（会话 ${conversationId}）`)
    return {
      accepted: true,
      conversationId,
      receipt: receiptOf(`已交给「${agent.name}」，这一轮说完我回在这里。`),
    }
  }

  return {
    startAll,
    stopAll,
    dispatch: (facts) => {
      if (!started) return
      deliverFactCards(facts)
      deliverProgress(facts)
    },
    answer: (cardId, optionIndex, ref) => answer(null, cardId, optionIndex, ref),
    submit: (channelKey, text, hints, agent) => submit(channelKey, text, hints, agent),
  }
}
