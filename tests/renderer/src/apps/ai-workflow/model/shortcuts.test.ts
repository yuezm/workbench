import { describe, expect, it } from 'vitest'
import {
  isEditableTarget,
  resolveGlobalShortcut,
  type ShortcutEvent,
} from '@workbench/client-app-ai-workflow/model/shortcuts'

const plain: ShortcutEvent = {
  key: '',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
}

const event = (patch: Partial<ShortcutEvent>): ShortcutEvent => ({ ...plain, ...patch })

describe('resolveGlobalShortcut', () => {
  it('Ctrl+K 与 Cmd+K 打开命令面板，不要求大小写', () => {
    expect(resolveGlobalShortcut(event({ key: 'k', ctrlKey: true }))).toBe('palette')
    expect(resolveGlobalShortcut(event({ key: 'K', metaKey: true }))).toBe('palette')
  })

  it('单独 K 或带 Alt 的 K 不触发命令面板', () => {
    expect(resolveGlobalShortcut(event({ key: 'k' }))).toBeNull()
    expect(resolveGlobalShortcut(event({ key: 'k', ctrlKey: true, altKey: true }))).toBeNull()
  })

  it('无修饰的 C（含大写与 CapsLock）新建任务', () => {
    expect(resolveGlobalShortcut(event({ key: 'c' }))).toBe('new-task')
    expect(resolveGlobalShortcut(event({ key: 'C' }))).toBe('new-task')
  })

  it('带 Ctrl / Cmd / Alt / Shift 或长按重复的 C 不触发，其他键返回 null', () => {
    expect(resolveGlobalShortcut(event({ key: 'c', ctrlKey: true }))).toBeNull()
    expect(resolveGlobalShortcut(event({ key: 'c', metaKey: true }))).toBeNull()
    expect(resolveGlobalShortcut(event({ key: 'c', altKey: true }))).toBeNull()
    expect(resolveGlobalShortcut(event({ key: 'c', shiftKey: true }))).toBeNull()
    expect(resolveGlobalShortcut(event({ key: 'c', repeat: true }))).toBeNull()
    expect(resolveGlobalShortcut(event({ key: 'a' }))).toBeNull()
  })
})

describe('isEditableTarget', () => {
  it('非 HTMLElement 或普通元素不算可编辑', () => {
    expect(isEditableTarget(null)).toBe(false)
    expect(isEditableTarget(document)).toBe(false)
    expect(isEditableTarget(document.createElement('div'))).toBe(false)
    expect(isEditableTarget(document.createElement('button'))).toBe(false)
  })

  it('输入控件与 contenteditable 区域算可编辑', () => {
    expect(isEditableTarget(document.createElement('input'))).toBe(true)
    expect(isEditableTarget(document.createElement('textarea'))).toBe(true)
    expect(isEditableTarget(document.createElement('select'))).toBe(true)
    const editable = document.createElement('div')
    Object.defineProperty(editable, 'isContentEditable', { value: true })
    expect(isEditableTarget(editable)).toBe(true)
  })
})
