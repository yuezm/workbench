/** 仅经 sdk.net.fetch 单向投递；非 2xx/超时只记日志，不伪造送达；未配置 url 返回 no-op。 */
import type { ChannelContext, ChannelPlugin } from '@workbench/protocol/channels'
import type { Card } from '@workbench/protocol/entities'
import { webhookChannelManifest } from './manifest'

export { webhookChannelManifest } from './manifest'

export const WEBHOOK_CHANNEL_DEFAULTS = { timeoutMs: 5_000 } as const

const MAX_TIMEOUT_MS = 60_000

const MAX_URL_LENGTH = 2_000

/** 非 http(s) 协议交给 net.fetch 也会失败，在配置阶段拒绝。 */
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i

const noopDispose = (): void => undefined

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export interface WebhookChannelConfig {
  url: string
  secret: string | null
  timeoutMs: number
}

export type WebhookChannelConfigResult =
  { ok: true; config: WebhookChannelConfig; warnings: string[] } | { ok: false; reason: string }

/** 缺 url 或协议不符时返回失败；timeoutMs 非法只回落默认值，不阻断投递。 */
export function readWebhookChannelConfig(raw: Record<string, unknown>): WebhookChannelConfigResult {
  const urlValue = raw['url']
  if (typeof urlValue !== 'string' || urlValue.trim() === '') {
    return { ok: false, reason: '未配置 url' }
  }
  const url = urlValue.trim()
  if (url.length > MAX_URL_LENGTH || !HTTP_URL_PATTERN.test(url)) {
    return { ok: false, reason: `url 非法（${url.slice(0, 80)}，需 http(s) 地址且不超过 2000 字）` }
  }

  const secretValue = raw['secret']
  let secret: string | null = null
  if (secretValue !== undefined && secretValue !== null) {
    if (typeof secretValue !== 'string') {
      return { ok: false, reason: 'secret 必须是字符串' }
    }
    const trimmed = secretValue.trim()
    secret = trimmed === '' ? null : trimmed
  }

  const warnings: string[] = []
  let timeoutMs: number = WEBHOOK_CHANNEL_DEFAULTS.timeoutMs
  const timeoutValue = raw['timeoutMs']
  if (timeoutValue !== undefined && timeoutValue !== null) {
    if (
      typeof timeoutValue === 'number' &&
      Number.isInteger(timeoutValue) &&
      timeoutValue >= 1 &&
      timeoutValue <= MAX_TIMEOUT_MS
    ) {
      timeoutMs = timeoutValue
    } else {
      warnings.push(
        `timeoutMs 非法（${String(timeoutValue)}），按默认 ${WEBHOOK_CHANNEL_DEFAULTS.timeoutMs} 毫秒处理`,
      )
    }
  }

  return { ok: true, config: { url, secret, timeoutMs }, warnings }
}

export interface WebhookCardPayload {
  id: string
  title: string
  text: string
  options: readonly string[]
  key: string | null
  version: number
  taskId: string | null
  conversationId: string | null
}

export function cardPayload(card: Card): WebhookCardPayload {
  return {
    id: card.id,
    title: card.title,
    text: card.text,
    options: card.options,
    key: card.key,
    version: card.version,
    taskId: card.taskId,
    conversationId: card.conversationId,
  }
}

export const webhookChannel: ChannelPlugin = {
  async start(ctx: ChannelContext): Promise<() => void> {
    const raw = ctx.sdk.config<Record<string, unknown> | null>() ?? {}
    const parsed = readWebhookChannelConfig(raw)
    if (!parsed.ok) {
      ctx.sdk.log(`${parsed.reason}：webhook 通道不投递（未配置即不发送）`)
      return noopDispose
    }
    for (const warning of parsed.warnings) ctx.sdk.log(warning)
    const config = parsed.config

    const deliver = async (card: Card): Promise<void> => {
      if (ctx.sdk.net === undefined) {
        // 宿主未注入网络能力（测试/无头）按不可用跳过，不 ack 也不抛错。
        ctx.sdk.log(`webhook 通道：宿主未提供 net 能力，跳过卡片 ${card.id} v${card.version}`)
        return
      }
      const headers: Record<string, string> = { 'content-type': 'application/json' }
      if (config.secret !== null) headers['authorization'] = `Bearer ${config.secret}`
      try {
        const response = await ctx.sdk.net.fetch(config.url, {
          method: 'POST',
          headers,
          body: JSON.stringify(cardPayload(card)),
          timeoutMs: config.timeoutMs,
        })
        if (response.status >= 200 && response.status < 300) {
          await ctx.delivered(card.id, card.version, webhookChannelManifest.id)
          return
        }
        ctx.sdk.log(
          `webhook 通道投递失败（HTTP ${response.status}，卡片 ${card.id} v${card.version}）`,
        )
      } catch (error) {
        // 投递异常只记日志（不记正文），不拖累其它通道或内核。
        ctx.sdk.log(`webhook 通道投递异常（卡片 ${card.id} v${card.version}）：${errMsg(error)}`)
      }
    }

    const off = ctx.onCard((card) => {
      // 终态无内容可推，但仍 ack，让 hub 知道该通道已跟上。
      if (card.status !== 'open') {
        void ctx.delivered(card.id, card.version, webhookChannelManifest.id)
        return
      }
      void deliver(card)
    })

    let disposed = false
    const dispose = (): void => {
      if (disposed) return
      disposed = true
      off()
      ctx.signal.removeEventListener('abort', dispose)
    }
    ctx.signal.addEventListener('abort', dispose, { once: true })
    if (ctx.signal.aborted) dispose()
    return dispose
  },
}
