import { useSyncExternalStore } from 'react'
import type { OpenTarget } from '@workbench/protocol/ipc'

/** 当前 app 与待打开落点同库：通知先于 app 挂载到达，且 shell 不得反向依赖 app。 */
export interface PendingOpenTarget extends OpenTarget {
  /** 每次 push 都递增，用于区分同内容的新点击及丢弃过期查询结果。 */
  seq: number
}

export type OpenTargetListener = (target: PendingOpenTarget | null) => void

let current: PendingOpenTarget | null = null
/** 当前 app；null 表示未选择，由外壳回落到首个 app。 */
let activeAppId: string | null = null
/** clear 不回收序号，避免新落点与旧序号撞车。 */
let seq = 0
const listeners = new Set<() => void>()
/** 落点消费方与快照订阅者分开，只有前者接收落点值。 */
const targetListeners = new Set<OpenTargetListener>()

function publish(): void {
  for (const listener of listeners) listener()
  for (const listener of targetListeners) listener(current)
}

export function pushOpenTarget(target: OpenTarget): void {
  seq += 1
  current = { ...target, seq }
  // 与落点同笔写入，避免切换 app 与消费落点互相覆盖。
  activeAppId = target.appId
  publish()
}

/** 落点一次性：不清空会在下次挂载或重连时被重放。 */
export function clearOpenTarget(): void {
  if (current === null) return
  current = null
  publish()
}

export function selectApp(id: string): void {
  if (activeAppId === id) return
  activeAppId = id
  publish()
}

/** 先重放未消费落点，补上 app 挂载前到达的通知，再收后续变化。 */
export function subscribeOpenTarget(listener: OpenTargetListener): () => void {
  targetListeners.add(listener)
  listener(current)
  return () => {
    targetListeners.delete(listener)
  }
}

export function useOpenTarget(): PendingOpenTarget | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function useActiveAppId(): string | null {
  return useSyncExternalStore(subscribe, getActiveAppId, getActiveAppId)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): PendingOpenTarget | null {
  return current
}

function getActiveAppId(): string | null {
  return activeAppId
}

export function resetOpenTargetForTest(): void {
  current = null
  activeAppId = null
  seq = 0
  listeners.clear()
  targetListeners.clear()
}
