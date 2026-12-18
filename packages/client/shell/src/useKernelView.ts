import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'
import { getKernelStore, type KernelViewState } from '@workbench/client-kernel-store'

/** 引用保持稳定，避免 useSyncExternalStore 每次渲染拿到新对象。 */
const PENDING_STATE: KernelViewState<ViewId> = { data: undefined, error: null, loading: true }
const DISABLED_STATE: KernelViewState<ViewId> = { data: undefined, error: null, loading: false }

/** 用 JSON 键稳定参数引用，避免每次渲染都重新订阅。 */
function useStableParams<T extends ViewId>(
  params?: ViewParams<T> | null,
): {
  enabled: boolean
  stableParams: ViewParams<T> | undefined
} {
  const enabled = params !== null
  const key = params === undefined || params === null ? '' : JSON.stringify(params)
  const stableParams = useMemo<ViewParams<T> | undefined>(
    () => (key === '' ? undefined : (JSON.parse(key) as ViewParams<T>)),
    [key],
  )
  return { enabled, stableParams }
}

const NOOP_UNSUBSCRIBE = (): void => {}

/** params 为 null 时暂不订阅：返回 undefined 且不发查询；就绪前也返回 undefined。 */
export function useKernelView<T extends ViewId>(
  view: T,
  params?: ViewParams<T> | null,
): ViewResult<T> | undefined {
  const store = getKernelStore()
  const { enabled, stableParams } = useStableParams(params)
  const subscribe = useCallback(
    (onChange: () => void) =>
      enabled ? store.watch(view, stableParams, onChange) : NOOP_UNSUBSCRIBE,
    [store, view, stableParams, enabled],
  )
  const getSnapshot = useCallback(
    () => (enabled ? store.peek(view, stableParams) : undefined),
    [store, view, stableParams, enabled],
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** params 为 null 时返回空态（loading=false、无 error）；状态对象引用稳定。 */
export function useKernelViewState<T extends ViewId>(
  view: T,
  params?: ViewParams<T> | null,
): KernelViewState<T> {
  const store = getKernelStore()
  const { enabled, stableParams } = useStableParams(params)
  const subscribe = useCallback(
    (onChange: () => void) =>
      enabled ? store.watch(view, stableParams, onChange) : NOOP_UNSUBSCRIBE,
    [store, view, stableParams, enabled],
  )
  const getSnapshot = useCallback(
    () =>
      enabled
        ? (store.peekState(view, stableParams) ?? (PENDING_STATE as KernelViewState<T>))
        : (DISABLED_STATE as KernelViewState<T>),
    [store, view, stableParams, enabled],
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
