/** 用可控通道上下文隔离 hub 与存储，只记录插件依赖的契约回调。 */
import type {
  CardContext,
  ChannelAnswerOutcome,
  ChannelContext,
  ChannelProgress,
  ChannelProgressHandler,
  ChannelSubmitHints,
  ChannelSubmitOutcome,
} from '@workbench/protocol/channels'
import type { Card } from '@workbench/protocol/entities'
import { fakeSdk, type FakeSdk } from '../support/fake-sdk'

/** 合法卡片夹具（open / pending，字段齐全） */
export const cardOf = (over: Partial<Card> = {}): Card => ({
  id: 'card-1',
  runId: 'run-1',
  taskId: 'task-1',
  conversationId: null,
  title: '选一个',
  text: '用哪个方案？',
  kind: 'ask',
  options: ['A', 'B'],
  key: 'plan',
  version: 1,
  status: 'open',
  delivery: 'pending',
  deliveryRef: null,
  deliveryRefs: {},
  deliveryAttempts: 0,
  nextDeliveryAt: null,
  deliveryGivenUp: false,
  optionIndex: null,
  answeredBy: null,
  answeredByRef: null,
  answeredAt: null,
  createdAt: '2026-11-05T00:00:00.000Z',
  updatedAt: '2026-11-05T00:00:00.000Z',
  ...over,
})

export interface AnswerCall {
  cardId: string
  optionIndex: number
  ref?: string
  byRef?: string
}

export interface ChannelHarness {
  ctx: ChannelContext
  sdk: FakeSdk
  controller: AbortController
  handlers: Array<(card: Card, ref: string | null, context: CardContext | null) => void>
  /** 通道回报的 delivered 参数 */
  delivered: DeliveredCall[]
  /** 通道回报的 answer 参数（`answer` 抛错时仍记录，再抛错） */
  answers: AnswerCall[]
  submits: Array<{ text: string; hints: ChannelSubmitHints; agent?: string }>
  progressHandlers: ChannelProgressHandler[]
  /** 模拟 hub 把一张卡片分发给所有订阅者（与 hub 的同步调用口径一致） */
  deliver(card: Card, ref?: string | null, context?: CardContext | null): void
  progress(p: ChannelProgress): void
}

export interface ChannelHarnessOptions {
  sdk?: FakeSdk
  /** 自定义 answer 行为：用于「内核拒绝 / 已经 settled」这类路径（缺省总是成功） */
  answer?: (call: AnswerCall) => Promise<ChannelAnswerOutcome>
  /** 自定义 submit 行为：入站派活的结果（缺省 accepted=true，会话 `conversation-1`） */
  submit?: (
    text: string,
    hints: ChannelSubmitHints,
    agent?: string,
  ) => Promise<ChannelSubmitOutcome>
  /** 自定义 delivered 行为：用于「回报送达失败」这类路径（缺省总是成功） */
  delivered?: (call: DeliveredCall) => Promise<void>
}

/** 通道回报送达的参数 */
export interface DeliveredCall {
  cardId: string
  version: number
  ref: string
}

export function channelHarness(options: ChannelHarnessOptions = {}): ChannelHarness {
  const sdk = options.sdk ?? fakeSdk()
  const controller = new AbortController()
  const handlers: ChannelHarness['handlers'] = []
  const delivered: ChannelHarness['delivered'] = []
  const answers: ChannelHarness['answers'] = []
  const submits: ChannelHarness['submits'] = []
  const progressHandlers: ChannelProgressHandler[] = []

  const ctx: ChannelContext = {
    sdk,
    onCard: (handler) => {
      handlers.push(handler)
      return () => {
        const index = handlers.indexOf(handler)
        if (index >= 0) handlers.splice(index, 1)
      }
    },
    delivered: (cardId, version, ref) => {
      const call: DeliveredCall = { cardId, version, ref }
      delivered.push(call)
      return options.delivered === undefined ? Promise.resolve() : options.delivered(call)
    },
    answer: (cardId, optionIndex, ref, byRef) => {
      const call: AnswerCall = {
        cardId,
        optionIndex,
        ...(ref === undefined ? {} : { ref }),
        ...(byRef === undefined ? {} : { byRef }),
      }
      answers.push(call)
      return options.answer === undefined
        ? Promise.resolve({ changed: true, status: 'answered' })
        : options.answer(call)
    },
    submit: (text, hints, agent) => {
      submits.push({
        text,
        hints,
        ...(agent === undefined ? {} : { agent }),
      })
      if (options.submit !== undefined) return options.submit(text, hints, agent)
      return Promise.resolve({
        accepted: true,
        conversationId: 'conversation-1',
        receipt: '已收到',
      })
    },
    onProgress: (handler) => {
      progressHandlers.push(handler)
      return () => {
        const index = progressHandlers.indexOf(handler)
        if (index >= 0) progressHandlers.splice(index, 1)
      }
    },
    signal: controller.signal,
  }

  return {
    ctx,
    sdk,
    controller,
    handlers,
    delivered,
    answers,
    submits,
    progressHandlers,
    deliver: (card, ref = null, context = null) => {
      // 复制一份：处理器可能在分发过程中退订（与 hub 递归分发时的表现一致）
      for (const handler of [...handlers]) handler(card, ref, context)
    },
    progress: (p) => {
      for (const handler of [...progressHandlers]) handler(p)
    },
  }
}
