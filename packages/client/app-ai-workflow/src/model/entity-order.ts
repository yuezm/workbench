import { useSyncExternalStore } from 'react'

/** 显示顺序是渲染层偏好：只影响展示，存 localStorage，不进事实日志 */

export type EntityOrderKind = 'agent' | 'workflow'

export const ENTITY_ORDER_STORAGE_KEYS: Record<EntityOrderKind, string> = {
  agent: 'workbench.agent-order',
  workflow: 'workbench.workflow-order',
}

const KINDS: readonly EntityOrderKind[] = ['agent', 'workflow']

export function parseEntityOrder(raw: string | null): string[] {
  if (raw === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const ids: string[] = []
  for (const item of parsed) {
    if (typeof item !== 'string' || item === '' || ids.includes(item)) continue
    ids.push(item)
  }
  return ids
}

export function sortByEntityOrder<T extends { id: string }>(
  items: readonly T[],
  order: readonly string[],
): T[] {
  if (order.length === 0) return [...items]
  const rank = new Map(order.map((id, index) => [id, index]))
  const fallback = order.length
  return [...items].sort(
    (left, right) => (rank.get(left.id) ?? fallback) - (rank.get(right.id) ?? fallback),
  )
}

/** 拖到目标下标；返回整份顺序以冲掉已删实体残留 id */
export function moveInEntityOrderTo(
  ids: readonly string[],
  id: string,
  targetId: string,
): string[] {
  const from = ids.indexOf(id)
  const to = ids.indexOf(targetId)
  if (from < 0 || to < 0 || from === to) return [...ids]
  const next = [...ids]
  next.splice(from, 1)
  next.splice(to, 0, id)
  return next
}

export function moveInEntityOrder(ids: readonly string[], id: string, delta: number): string[] {
  const from = ids.indexOf(id)
  const to = from < 0 ? from : from + delta
  if (from < 0 || to < 0 || to >= ids.length) return [...ids]
  const next = [...ids]
  next.splice(from, 1)
  next.splice(to, 0, id)
  return next
}

function readStoredOrder(kind: EntityOrderKind): string[] {
  try {
    return parseEntityOrder(window.localStorage.getItem(ENTITY_ORDER_STORAGE_KEYS[kind]))
  } catch {
    /* localStorage 不可用：顺序只在本次会话里生效 */
    return []
  }
}

let orders: Record<EntityOrderKind, string[]> = {
  agent: readStoredOrder('agent'),
  workflow: readStoredOrder('workflow'),
}

const listeners = new Set<() => void>()

export function getEntityOrder(kind: EntityOrderKind): string[] {
  return orders[kind]
}

/** 引用稳定直到换新顺序：供 useSyncExternalStore 比较，不随查询重建 */
function getOrdersSnapshot(): Record<EntityOrderKind, string[]> {
  return orders
}

export function subscribeEntityOrder(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 先改内存再落盘，存储失败仍生效；随后通知订阅者 */
export function setEntityOrder(kind: EntityOrderKind, ids: readonly string[]): void {
  orders = { ...orders, [kind]: [...ids] }
  try {
    window.localStorage.setItem(ENTITY_ORDER_STORAGE_KEYS[kind], JSON.stringify(orders[kind]))
  } catch {
    /* 存不下就在本次会话里生效 */
  }
  for (const listener of listeners) listener()
}

/** 拖动或键盘都基于当前可见顺序改序，一次操作把清单固化成新顺序 */
export function useEntityOrder<T extends { id: string }>(
  kind: EntityOrderKind,
  items: readonly T[],
): {
  items: T[]
  move: (id: string, delta: number) => void
  moveTo: (id: string, targetId: string) => void
} {
  const order = useSyncExternalStore(subscribeEntityOrder, getOrdersSnapshot, getOrdersSnapshot)[
    kind
  ]
  const ordered = sortByEntityOrder(items, order)
  const ids = ordered.map((item) => item.id)
  const move = (id: string, delta: number): void => {
    setEntityOrder(kind, moveInEntityOrder(ids, id, delta))
  }
  const moveTo = (id: string, targetId: string): void => {
    setEntityOrder(kind, moveInEntityOrderTo(ids, id, targetId))
  }
  return { items: ordered, move, moveTo }
}

export function resetEntityOrderForTest(): void {
  for (const kind of KINDS) {
    orders = { ...orders, [kind]: [] }
    try {
      window.localStorage.removeItem(ENTITY_ORDER_STORAGE_KEYS[kind])
    } catch {
      // 清不掉不影响断言
    }
  }
  listeners.clear()
}
