import { useCallback, useEffect, useState } from 'react'
import type { SystemDependency, SystemDependencyId } from '@workbench/protocol/system-deps'
import { getKernelStore } from '@workbench/client-kernel-store'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export interface SystemDependenciesState {
  items: SystemDependency[] | null
  checking: boolean
  error: string | null
  clearError: () => void
  rescan: () => void
}

/** 现场探测系统依赖（不落库），调用方按 id 过滤自己负责的项。 */
export function useSystemDependencies(ids: readonly SystemDependencyId[]): SystemDependenciesState {
  const [items, setItems] = useState<SystemDependency[] | null>(null)
  const [checking, setChecking] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const idsKey = ids.join(',')

  const check = useCallback(async (): Promise<void> => {
    try {
      const list = await getKernelStore().query('system.dependencies')
      const wanted = new Set<SystemDependencyId>(idsKey.split(',') as SystemDependencyId[])
      setItems(list.filter((item) => wanted.has(item.id)))
      setError(null)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setChecking(false)
    }
  }, [idsKey])

  // 探测会起子进程：放下个宏任务再发；卸载时清掉还没触发的定时器
  useEffect(() => {
    const timer = setTimeout(() => {
      void check()
    }, 0)
    return () => clearTimeout(timer)
  }, [check])

  const rescan = useCallback((): void => {
    setChecking(true)
    void check()
  }, [check])

  const clearError = useCallback((): void => setError(null), [])

  return { items, checking, error, clearError, rescan }
}
