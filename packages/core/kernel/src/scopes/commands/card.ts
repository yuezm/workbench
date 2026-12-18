import type { Card } from '@workbench/protocol/entities'
import type { Input } from '@workbench/protocol/inputs'
import { deliveryRetryDelayMs } from '@workbench/protocol/channels'
import type { Decision, Environment, Id, Iso, View } from '../../core/types'
import type { FactDraft } from '../../core/types'
import { answerFacts, resolveFacts } from '../cards'
import { done, HOST_CHANNEL } from './common'

/** delivered 按版本记首次聚合 ref，重复回报零事实；一旦任何通道送达，failed 不再降级。 */
function deliveryFacts(
  view: View,
  input: { cardId: Id; version: number; channel: string },
  patch: { kind: 'delivered'; ref: string } | { kind: 'failed'; error: string },
  now: Iso,
): FactDraft[] {
  const card = view.cards.get(input.cardId)
  if (!card || card.version !== input.version) return []
  if (patch.kind === 'delivered') {
    const own = card.deliveryRefs?.[input.channel]
    if (
      own !== undefined &&
      own.version === input.version &&
      own.status === card.status &&
      own.ref === patch.ref
    ) {
      return []
    }
    const firstForVersion = card.delivery !== 'delivered'
    const next: Card = {
      ...card,
      delivery: 'delivered',
      deliveryRef: firstForVersion ? patch.ref : card.deliveryRef,
      deliveryRefs: {
        ...(card.deliveryRefs ?? {}),
        [input.channel]: {
          version: input.version,
          status: card.status,
          ref: patch.ref,
          at: now,
        },
      },
      deliveryAttempts: firstForVersion ? card.deliveryAttempts + 1 : card.deliveryAttempts,
      nextDeliveryAt: null,
      deliveryGivenUp: false,
      updatedAt: now,
    }
    return [
      {
        type: 'card.delivered',
        actor: HOST_CHANNEL,
        at: now,
        payload: { card: next, channel: input.channel, ref: patch.ref },
      },
    ]
  }
  // 已送达不再降级；已放弃的卡再失败也不烧预算，内核负责兜底。
  if (card.delivery === 'delivered' || card.deliveryGivenUp) return []
  const attempt = card.deliveryAttempts + 1
  const delay = deliveryRetryDelayMs(attempt)
  const next: Card = {
    ...card,
    delivery: 'failed',
    deliveryRef: null,
    deliveryAttempts: attempt,
    nextDeliveryAt: delay === null ? null : new Date(Date.parse(now) + delay).toISOString(),
    deliveryGivenUp: delay === null,
    updatedAt: now,
  }
  return [
    {
      type: 'card.delivery_failed',
      actor: HOST_CHANNEL,
      at: now,
      payload: { card: next, channel: input.channel, error: patch.error },
    },
  ]
}

export function answerCard(
  view: View,
  input: Extract<Input, { type: 'card.answer' }>,
  now: Iso,
  env: Environment,
): Decision {
  return answerFacts(view, input, now, env)
}

export function resolveCard(
  view: View,
  input: Extract<Input, { type: 'card.resolve' }>,
  now: Iso,
): Decision {
  return done(resolveFacts(view, input.cardId, 'manual', now))
}

export function deliveredCard(
  view: View,
  input: Extract<Input, { type: 'card.delivered' }>,
  now: Iso,
): Decision {
  return done(deliveryFacts(view, input, { kind: 'delivered', ref: input.ref }, now))
}

export function failedCardDelivery(
  view: View,
  input: Extract<Input, { type: 'card.delivery_failed' }>,
  now: Iso,
): Decision {
  // 未带通道表示本轮所有通道都没投出去，按聚合失败记账而非逐通道一份。
  return done(
    deliveryFacts(
      view,
      { ...input, channel: input.channel ?? 'all' },
      { kind: 'failed', error: input.error },
      now,
    ),
  )
}
