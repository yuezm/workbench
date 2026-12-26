/** 全局快捷键解析与输入目标判断：纯函数，供页面键盘监听复用 */
export type GlobalShortcut = 'palette' | 'new-task'

export interface ShortcutEvent {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  repeat: boolean
}

export function resolveGlobalShortcut(event: ShortcutEvent): GlobalShortcut | null {
  const key = event.key.toLowerCase()
  if (key === 'k' && (event.ctrlKey || event.metaKey) && !event.altKey) return 'palette'
  if (
    key === 'c' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.repeat
  ) {
    return 'new-task'
  }
  return null
}

/** 输入控件或可编辑区里的按键留给输入本身，不抢快捷键 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}
