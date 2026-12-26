import { useEffect, useSyncExternalStore, type ReactElement } from 'react'
import { cn } from './cn'

/**
 * 轻提示（覆盖层组件，契约见 RULE-ui.md「覆盖层组件契约」）：动作做完后浮一句、约 2.4 秒自己消失，不看它也不耽误事。
 *
 * 为什么不复用 `FormError`：那是 `role="alert"` 的红色错误条。拿它报成功有三处不对——
 * 颜色说「出错了」、读屏以打断方式朗读一句「已保存 1 条连接」、而且只有点 × 才消失，
 * 于是一次已经做完的动作反倒要人再处理一次。成功 / 知会属于 M12 口径里的 `notice`：
 * 看一眼就过，不阻塞任何后续动作。错误仍然就地留在出错的地方（§11），不进这里。
 */

export type ToastTone = 'success' | 'info'

export interface ToastItem {
  id: number
  text: string
  tone: ToastTone
}

const TOAST_MS = 2400

let seq = 0
let items: readonly ToastItem[] = []
const listeners = new Set<() => void>()

const emit = (next: readonly ToastItem[]): void => {
  items = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 快照身份必须稳定（`useSyncExternalStore` 每帧比对引用），所以只换数组、不重算 */
const snapshot = (): readonly ToastItem[] => items

export function toast(text: string, tone: ToastTone = 'success'): number {
  seq += 1
  const id = seq
  const trimmed = text.trim()
  if (trimmed === '') return id
  emit([...items, { id, text: trimmed, tone }])
  return id
}

export function dismissToast(id: number): void {
  emit(items.filter((item) => item.id !== id))
}

/** 卸载时清空队列，避免模块级 store 把提示带到下一棵树或下个测试。 */
function clearToasts(): void {
  if (items.length > 0) emit([])
}

const iconProps = {
  width: 14,
  height: 14,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

const checkIcon = (
  <svg {...iconProps}>
    <path d="M20 6 9 17l-5-5" />
  </svg>
)

const infoIcon = (
  <svg {...iconProps}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5" />
    <path d="M12 8h.01" />
  </svg>
)

const TONE: Record<ToastTone, { icon: typeof checkIcon; cls: string }> = {
  success: { icon: checkIcon, cls: 'text-success' },
  info: { icon: infoIcon, cls: 'text-info' },
}

function ToastRow({ item }: { item: ToastItem }): ReactElement {
  // 计时放组件里而不是 `toast()` 里：卸载时随 cleanup 一起清掉，不留孤立的定时器
  useEffect(() => {
    const timer = setTimeout(() => {
      dismissToast(item.id)
    }, TOAST_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [item.id])

  const tone = TONE[item.tone]

  return (
    <div
      role="status"
      className="flex max-w-[min(28rem,calc(100vw-3rem))] animate-rise items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-lg"
    >
      <span className={cn('shrink-0 translate-y-px', tone.cls)}>{tone.icon}</span>
      <span className="min-w-0 break-words">{item.text}</span>
    </div>
  )
}

/** 容器常驻、仅增删条目，否则 aria-live 首次插入文本可能不被读屏播报。 */
export function ToastHost(): ReactElement {
  const current = useSyncExternalStore(subscribe, snapshot)
  useEffect(() => clearToasts, [])
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2"
    >
      {current.map((item) => (
        <ToastRow key={item.id} item={item} />
      ))}
    </div>
  )
}
