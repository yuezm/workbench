import { useSyncExternalStore } from 'react'
import type { ServerInfo } from '@workbench/protocol/http'

/** 模块级缓存服务信息：main.tsx 启动只探一次，避免各组件重复请求和版本不一致。 */
let current: ServerInfo | null = null
const listeners = new Set<() => void>()

const emit = (): void => {
  for (const listener of listeners) listener()
}

export function setServerInfo(info: ServerInfo): void {
  current = info
  emit()
}

export function getServerInfo(): ServerInfo | null {
  return current
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const snapshot = (): ServerInfo | null => current

export function useServerInfo(): ServerInfo | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function resetServerInfoForTest(): void {
  current = null
  listeners.clear()
}
