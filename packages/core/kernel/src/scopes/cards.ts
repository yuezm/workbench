/** 卡片正文是智能体产出的数据，只搬运，不拼进可执行指令。 */
import { CARD_TIMEOUT_MS } from '@workbench/protocol/entities'
import type {
  Card,
  CardAnswerVia,
  CardResolveReason,
  OptionAction,
  RunRow,
  Task,
} from '@workbench/protocol/entities'
import { STALL_REMIND_DELAYS_MS } from '@workbench/protocol/channels'
import type { CardAnswerCommand } from '@workbench/protocol/commands'
import type { Receipt } from '@workbench/protocol/inputs'
import type { Actor, Decision, Environment, FactDraft, Id, Iso, View } from '../core/types'
import { hasOptionExit } from '../core/option-exit'
import { answerPrompt, expiredPrompt } from './prompt'
import { optionExitAnswer } from './card-exit'
import { plusMs } from './run'

const HOST: Actor = { kind: 'host', via: 'scheduler' }

const TIMER: Actor = { kind: 'host', via: 'timer' }

export { CARD_TIMEOUT_MS }

const expiredAt = (card: Card): Iso => plusMs(card.createdAt, CARD_TIMEOUT_MS)

const RESOLVE_ACTOR: Record<CardResolveReason, Actor> = {
  agent: HOST,
  manual: { kind: 'owner', via: 'ui' },
  cancelled: { kind: 'host', via: 'cancel' },
  expired: TIMER,
}

/** 创建时间升序，同毫秒按 id；与 cards.open / cards.byRun 的排序一致。 */
function compareCards(a: Card, b: Card): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
}

function cardsOfRun(view: View, runId: Id): Card[] {
  const cards: Card[] = []
  for (const card of view.cards.values()) {
    if (card.runId === runId) cards.push(card)
  }
  return cards.sort(compareCards)
}

function openCardsOfRun(view: View, runId: Id): Card[] {
  return cardsOfRun(view, runId).filter((card) => card.status === 'open')
}

/** 选项去向逐项比较（不依赖 JSON 序列化键顺序）；null 与缺失项都表示无去向。 */
function sameOptionActions(
  left: readonly (OptionAction | null)[] | undefined,
  right: readonly (OptionAction | null)[] | undefined,
): boolean {
  const a = left ?? []
  const b = right ?? []
  if (a.length !== b.length) return false
  return a.every((entry, index) => {
    const other = b[index] ?? null
    if (entry === null || other === null) return entry === null && other === null
    if (entry.do !== other.do) return false
    return entry.do !== 'goto' || other.do !== 'goto' || entry.stage === other.stage
  })
}

const isBlocking = (card: Card): boolean => card.kind === 'ask'

/** 回执产卡的固定事实顺序：ask → notices → resolves；只有 ask 的 id 进 cardIds。 */
export interface ReceiptCards {
  facts: FactDraft[]
  cardIds: Id[]
}

export function cardsFromReceipt(
  view: View,
  run: RunRow,
  receipt: Receipt,
  now: Iso,
  env: Environment,
): ReceiptCards {
  const facts: FactDraft[] = []
  const cardIds: Id[] = []
  // 工作集含本批新开卡以归并同 key；resolves 只认回执前已开的旧卡，不关本次新卡。
  const existingOpen = openCardsOfRun(view, run.id)
  const open = [...existingOpen]

  for (const ask of receipt.ask ?? []) {
    const key = ask.key ?? null
    const existing = key === null ? undefined : open.find((card) => card.key === key)
    if (existing) {
      // 未带去向（undefined）表示沿用原去向；显式给出（含空数组）才覆盖。
      const optionActions =
        ask.optionActions === undefined
          ? [...(existing.optionActions ?? [])]
          : [...ask.optionActions]
      const actionsChanged = !sameOptionActions(existing.optionActions, optionActions)
      const card: Card = {
        ...existing,
        title: ask.title,
        text: ask.text ?? '',
        options: [...ask.options],
        optionActions,
        version: existing.version + 1,
        delivery: 'pending',
        deliveryRef: null,
        deliveryAttempts: 0,
        nextDeliveryAt: null,
        deliveryGivenUp: false,
        updatedAt: now,
      }
      facts.push({
        type: 'card.updated',
        actor: HOST,
        at: now,
        payload: {
          card,
          changes: [
            'title',
            'text',
            'options',
            ...(actionsChanged ? ['optionActions'] : []),
            'version',
            'delivery',
          ],
        },
      })
      cardIds.push(card.id)
      open[open.indexOf(existing)] = card
      continue
    }
    const card: Card = {
      id: env.nextId('card'),
      runId: run.id,
      taskId: run.taskId,
      conversationId: run.conversationId,
      title: ask.title,
      text: ask.text ?? '',
      kind: 'ask',
      options: [...ask.options],
      optionActions: ask.optionActions ? [...ask.optionActions] : [],
      key,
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
      createdAt: now,
      updatedAt: now,
    }
    facts.push({ type: 'card.opened', actor: HOST, at: now, payload: { card } })
    cardIds.push(card.id)
    open.push(card)
  }

  for (const notice of receipt.notices ?? []) {
    const card: Card = {
      id: env.nextId('card'),
      runId: run.id,
      taskId: run.taskId,
      conversationId: run.conversationId,
      title: notice,
      text: '',
      kind: 'notice',
      options: [],
      optionActions: [],
      key: null,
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
      createdAt: now,
      updatedAt: now,
    }
    facts.push({ type: 'card.opened', actor: HOST, at: now, payload: { card } })
  }

  const resolved = new Set<Id>()
  for (const cardId of receipt.resolves ?? []) {
    if (resolved.has(cardId)) continue
    const card = existingOpen.find((entry) => entry.id === cardId)
    if (!card) continue
    resolved.add(cardId)
    facts.push(...resolveFacts(view, cardId, 'agent', now))
  }

  return { facts, cardIds }
}

/** 停机卡的稳定键：同一任务同时只留一张（重复停机原地更新，不堆卡）。 */
export const STALL_CARD_KEY = 'stall'

/** 停机卡唯一的按钮：它是「收到，我接手」，不是业务选项。 */
export const STALL_CARD_ACK = '我去处理'

/** 复用 card.updated 递增版本让同卡原地重投，避免 IM 堆重复卡；协议层共用常量供 next-wake 读取。 */
export { STALL_REMIND_DELAYS_MS }

/** 档位取 version - 1（首版已投），无需另存提醒进度。 */
export function stallRemindAt(card: Card): Iso | null {
  if (card.kind !== 'stall' || card.status !== 'open') return null
  const delay = STALL_REMIND_DELAYS_MS[card.version - 1]
  return delay === undefined ? null : plusMs(card.updatedAt, delay)
}

export function stallReminderFacts(view: View, now: Iso): FactDraft<'card.updated'>[] {
  const facts: FactDraft<'card.updated'>[] = []
  for (const card of view.cards.values()) {
    const at = stallRemindAt(card)
    if (at === null || at > now) continue
    facts.push({
      type: 'card.updated',
      actor: TIMER,
      at: now,
      payload: {
        card: { ...card, version: card.version + 1, delivery: 'pending', updatedAt: now },
        changes: ['version', 'delivery'],
      },
    })
  }
  return facts
}

/** 停机卡可能无所属 run（park 时无等待轮次，null 避免外键冲突）；回答只确认接手，不续接 run。 */
export function stallCardFacts(
  view: View,
  input: { task: Task; runId: Id | null; title: string; text: string },
  now: Iso,
  env: Environment,
): FactDraft[] {
  const existing = [...view.cards.values()].find(
    (card) => card.taskId === input.task.id && card.kind === 'stall' && card.status === 'open',
  )
  if (existing !== undefined) {
    return [
      {
        type: 'card.updated',
        actor: HOST,
        at: now,
        payload: {
          card: {
            ...existing,
            title: input.title,
            text: input.text,
            version: existing.version + 1,
            delivery: 'pending',
            nextDeliveryAt: null,
            updatedAt: now,
          },
          changes: ['title', 'text', 'version', 'delivery'],
        },
      },
    ]
  }
  const card: Card = {
    id: env.nextId('card'),
    runId: input.runId,
    taskId: input.task.id,
    conversationId: null,
    title: input.title,
    text: input.text,
    kind: 'stall',
    options: [STALL_CARD_ACK],
    key: STALL_CARD_KEY,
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
    createdAt: now,
    updatedAt: now,
  }
  return [{ type: 'card.opened', actor: HOST, at: now, payload: { card } }]
}

/** 关闭一张 open 卡（`agent` 来自回执 / `manual` 来自命令 / `cancelled` 由 run 取消）；非 open 幂等零事实。 */ export function resolveFacts(
  view: View,
  cardId: Id,
  reason: CardResolveReason,
  now: Iso,
): FactDraft<'card.resolved'>[] {
  const card = view.cards.get(cardId)
  if (!card || card.status !== 'open') return []
  const resolved: Card = { ...card, status: 'resolved', updatedAt: now }
  return [
    {
      type: 'card.resolved',
      actor: RESOLVE_ACTOR[reason],
      at: now,
      payload: { card: resolved, reason },
    },
  ]
}

/** 只给阶段 run 续接，聊天无人问话时不自言自语；同 run 多张超时卡一起关且只续接一次。 */
export function expiredCardFacts(
  view: View,
  now: Iso,
): FactDraft<'card.resolved' | 'run.queued'>[] {
  const facts: FactDraft<'card.resolved' | 'run.queued'>[] = []
  const byRun = new Map<Id, { run: RunRow; cards: Card[] }>()
  const blockedRuns = new Set<Id>()
  for (const card of view.cards.values()) {
    if (
      card.runId !== null &&
      card.status === 'open' &&
      card.kind === 'ask' &&
      hasOptionExit(card)
    ) {
      blockedRuns.add(card.runId)
    }
  }
  for (const card of view.cards.values()) {
    // 不挂 run 的卡（进入「会喊人」阶段开的停机卡）没有「等的哪一轮」，无从续接
    if (card.status !== 'open' || card.kind !== 'ask' || card.runId === null) continue
    if (hasOptionExit(card)) continue
    // 同 run 还有带去向的 open 卡：普通卡也不关闭、不续跑，避免绕过带去向卡
    if (blockedRuns.has(card.runId)) continue
    if (expiredAt(card) > now) continue
    const run = view.runs.get(card.runId)
    if (!run || run.status !== 'waiting' || run.purpose !== 'stage') continue
    const bucket = byRun.get(card.runId)
    if (bucket) bucket.cards.push(card)
    else byRun.set(card.runId, { run, cards: [card] })
  }
  for (const { run, cards } of byRun.values()) {
    const ordered = [...cards].sort(compareCards)
    for (const card of ordered) facts.push(...resolveFacts(view, card.id, 'expired', now))
    facts.push({
      type: 'run.queued',
      actor: TIMER,
      at: now,
      payload: { run: resumedRun(run, expiredPrompt(ordered), null) },
    })
  }
  return facts
}

export function resumedRun(run: RunRow, prompt: string, notBefore: Iso | null): RunRow {
  return {
    ...run,
    status: 'queued',
    turn: run.turn + 1,
    resumeSessionId: run.sessionId ?? run.resumeSessionId,
    notBefore,
    leaseId: null,
    leaseUntil: null,
    deadlineAt: null,
    cancelRequested: false,
    deliverables: null,
    prompt,
  }
}

/** note 是人类自由文本，只进资料段，不充当指令，也不改流转或消耗闸门预算。 */
export function answerFacts(
  view: View,
  input: CardAnswerCommand,
  now: Iso,
  env: Environment,
): Decision {
  const card = view.cards.get(input.cardId)
  if (!card)
    return { facts: [], reject: { code: 'not_found', message: '卡片不存在: ' + input.cardId } }
  if (card.status !== 'open') {
    return {
      facts: [],
      reject: { code: 'conflict', message: '卡片已回答或已关闭: ' + card.id },
    }
  }
  if (
    !Number.isInteger(input.optionIndex) ||
    input.optionIndex < 0 ||
    input.optionIndex >= card.options.length
  ) {
    return {
      facts: [],
      reject: { code: 'invalid_input', message: '选项下标越界: ' + String(input.optionIndex) },
    }
  }
  if (card.kind === 'stall') {
    const via: CardAnswerVia = input.via ?? 'ui'
    const ref = input.byRef?.trim() ?? ''
    const answered: Card = {
      ...card,
      status: 'answered',
      optionIndex: input.optionIndex,
      answeredBy: via,
      answeredByRef: ref === '' ? null : ref,
      answeredAt: now,
      updatedAt: now,
    }
    const stallNote = input.note?.trim() ?? ''
    return {
      facts: [
        {
          type: 'card.answered',
          actor: { kind: 'owner', via },
          at: now,
          payload: {
            card: answered,
            by: via,
            ...(ref === '' ? {} : { byRef: ref }),
            ...(stallNote === '' ? {} : { note: stallNote }),
          },
        },
        {
          type: 'card.resolved',
          actor: RESOLVE_ACTOR.manual,
          at: now,
          payload: {
            card: { ...answered, status: 'resolved', updatedAt: now },
            reason: 'manual',
          },
        },
      ],
    }
  }
  // 无 run 的停机卡已在上支落地；其余 null 仍按无运行拒绝，不静默放行。
  const run = card.runId === null ? undefined : view.runs.get(card.runId)
  if (!run || run.status !== 'waiting') {
    return {
      facts: [],
      reject: { code: 'conflict', message: '运行不存在或不在等待状态: ' + String(card.runId) },
    }
  }

  const by: CardAnswerVia = input.via ?? 'ui'
  /** 通道回传的操作人标识；UI 回答留空。 */
  const byRef = input.byRef?.trim() ?? ''
  const answered: Card = {
    ...card,
    status: 'answered',
    optionIndex: input.optionIndex,
    answeredBy: by,
    answeredByRef: byRef === '' ? null : byRef,
    answeredAt: now,
    updatedAt: now,
  }
  const note = input.note?.trim() ?? ''
  const action = card.optionActions?.[input.optionIndex] ?? null
  if (action !== null) {
    return optionExitAnswer(view, answered, action, run, by, byRef, note, now, env)
  }

  const facts: FactDraft[] = [
    {
      type: 'card.answered',
      actor: { kind: 'owner', via: by },
      at: now,
      payload: {
        card: answered,
        by,
        ...(byRef === '' ? {} : { byRef }),
        ...(note === '' ? {} : { note }),
      },
    },
  ]

  const others = openCardsOfRun(view, run.id).some(
    (entry) => entry.id !== answered.id && isBlocking(entry),
  )
  if (others) return { facts }

  // 已知边界：同批多张卡各有附言时仅最后一张随续接入提示词；其余仍在 card.answered.note。
  const batch = cardsOfRun(view, run.id)
    .filter((entry) => entry.id !== answered.id && entry.optionIndex !== null)
    .concat(answered)
    .sort(compareCards)
  facts.push({
    type: 'run.queued',
    actor: HOST,
    at: now,
    payload: { run: resumedRun(run, answerPrompt(batch, note), null) },
  })
  return { facts }
}

/** 卡片仅在等人回答时有意义；终态/完成时统一以 cancelled 收起，避免审批和通知残留。 */
export function closeCardsOnFinish(view: View, decision: Decision, now: Iso): Decision {
  if (decision.facts.length === 0) return decision
  const finishedRuns = new Set<Id>()
  const finishedTasks = new Set<Id>()
  /** 本批已经答掉 / 关掉的卡不再补一条关闭；本批新开的卡仍要按「run 是否结束」处理 */
  const touched = new Set<Id>()

  for (const fact of decision.facts) {
    switch (fact.type) {
      case 'run.succeeded':
      case 'run.failed':
      case 'run.cancelled':
        finishedRuns.add((fact.payload as { run: RunRow }).run.id)
        break
      case 'task.finished':
        finishedTasks.add((fact.payload as { task: { id: Id } }).task.id)
        break
      case 'card.answered':
      case 'card.resolved':
        touched.add((fact.payload as { card: Card }).card.id)
        break
      default:
        break
    }
  }
  if (finishedRuns.size === 0 && finishedTasks.size === 0) return decision

  const closes = (card: Card): boolean =>
    (card.runId !== null && finishedRuns.has(card.runId)) ||
    (card.taskId !== null && finishedTasks.has(card.taskId))

  const candidates = new Map<Id, Card>()
  for (const card of view.cards.values()) {
    if (card.status === 'open' && closes(card)) candidates.set(card.id, card)
  }
  // 同批新开的卡（回执成功的同时给了 notices）也在这里收掉：它们不在视图里
  for (const fact of decision.facts) {
    if (fact.type !== 'card.opened') continue
    const card = (fact.payload as { card: Card }).card
    if (closes(card)) candidates.set(card.id, card)
  }

  const facts = [...decision.facts]
  for (const card of [...candidates.values()].sort(compareCards)) {
    if (touched.has(card.id)) continue
    // 停机卡与知会卡不随 run 结束收起：前者等人接手，后者由人在详情页手动关闭。
    if (card.kind === 'stall' || card.kind === 'notice') continue
    // 同批新开的卡不在视图里，不能走 resolveFacts（它按 id 回查视图），直接按行造事实
    const resolved: Card = { ...card, status: 'resolved', updatedAt: now }
    facts.push({
      type: 'card.resolved',
      actor: RESOLVE_ACTOR.cancelled,
      at: now,
      payload: { card: resolved, reason: 'cancelled' },
    })
  }
  return facts.length === decision.facts.length ? decision : { ...decision, facts }
}
