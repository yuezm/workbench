import { useSyncExternalStore } from 'react'

/** 主题偏好只存 localStorage，不进事实日志；跟随系统时由 prefers-color-scheme 解析生效主题。 */

export type ThemePreference = 'light' | 'dark' | 'system'

export type ResolvedTheme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'workbench.theme'

const DARK_QUERY = '(prefers-color-scheme: dark)'

const PREFERENCES: readonly ThemePreference[] = ['light', 'dark', 'system']

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && PREFERENCES.includes(value as ThemePreference)
}

export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(DARK_QUERY).matches
}

export function resolveTheme(preference: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (preference === 'system') return prefersDark ? 'dark' : 'light'
  return preference
}

function readStoredPreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isThemePreference(raw) ? raw : 'system'
  } catch {
    /* localStorage 不可用：偏好只在内存里生效 */
    return 'system'
  }
}

function writeStoredPreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference)
  } catch {
    /* 存不下就在本次会话里生效 */
  }
}

export interface ThemeState {
  preference: ThemePreference
  resolved: ResolvedTheme
}

let preference: ThemePreference = readStoredPreference()
let resolved: ResolvedTheme = resolveTheme(preference, systemPrefersDark())
let snapshot: ThemeState = { preference, resolved }

const listeners = new Set<() => void>()

function applyThemeClass(next: ResolvedTheme): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.classList.toggle('dark', next === 'dark')
  root.classList.toggle('light', next === 'light')
}

function refresh(): void {
  resolved = resolveTheme(preference, systemPrefersDark())
  applyThemeClass(resolved)
  snapshot = { preference, resolved }
  for (const listener of listeners) listener()
}

let media: MediaQueryList | null = null
function ensureMediaListener(): void {
  if (media !== null) return
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
  media = window.matchMedia(DARK_QUERY)
  const onChange = (): void => {
    if (preference !== 'system') return
    refresh()
  }
  media.addEventListener('change', onChange)
}

/** 在首帧渲染前调用，避免界面先用错主题。 */
export function initTheme(): void {
  ensureMediaListener()
  applyThemeClass(resolved)
}

export function getThemePreference(): ThemePreference {
  return preference
}

export function getResolvedTheme(): ResolvedTheme {
  return resolved
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener)
  ensureMediaListener()
  return () => {
    listeners.delete(listener)
  }
}

/** useSyncExternalStore 要求快照引用稳定，故缓存模块级对象。 */
function getSnapshot(): ThemeState {
  return snapshot
}

export function setThemePreference(next: ThemePreference): void {
  preference = next
  writeStoredPreference(next)
  refresh()
}

export function useTheme(): ThemeState & { setPreference: (next: ThemePreference) => void } {
  const state = useSyncExternalStore(subscribeTheme, getSnapshot, getSnapshot)
  return { ...state, setPreference: setThemePreference }
}

export function resetThemeForTest(): void {
  preference = 'system'
  resolved = 'light'
  snapshot = { preference, resolved }
  listeners.clear()
  try {
    window.localStorage.removeItem(THEME_STORAGE_KEY)
  } catch {
    /* 清不掉就留着，不影响断言 */
  }
  applyThemeClass('light')
}
