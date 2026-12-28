import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppearanceSettings } from '@workbench/client-app-ai-workflow/components/AppearanceSettings'
import {
  THEME_STORAGE_KEY,
  getThemePreference,
  resetThemeForTest,
} from '@workbench/client-ui-kit/theme'

interface MediaStub {
  matches: boolean
  listeners: Set<(event: MediaQueryListEvent) => void>
}

const mediaStub: MediaStub = { matches: false, listeners: new Set() }

function fireSystemChange(): void {
  for (const listener of [...mediaStub.listeners]) {
    listener({ matches: mediaStub.matches } as MediaQueryListEvent)
  }
}

window.matchMedia = ((): MediaQueryList => {
  return {
    get matches() {
      return mediaStub.matches
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      mediaStub.listeners.add(listener)
    },
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      mediaStub.listeners.delete(listener)
    },
    dispatchEvent: () => true,
    addListener: (listener: (event: MediaQueryListEvent) => void) => {
      mediaStub.listeners.add(listener)
    },
    removeListener: (listener: (event: MediaQueryListEvent) => void) => {
      mediaStub.listeners.delete(listener)
    },
  } as unknown as MediaQueryList
}) as unknown as typeof window.matchMedia

beforeEach(() => {
  mediaStub.matches = false
  window.localStorage.clear()
  resetThemeForTest()
})

afterEach(() => {
  resetThemeForTest()
})

describe('AppearanceSettings', () => {
  it('列出三档主题并标记当前偏好', () => {
    render(<AppearanceSettings />)
    expect(screen.getByRole('group', { name: '主题' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '亮色' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: '暗色' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: '跟随系统' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('选择暗色与亮色立即生效并写入本地存储', async () => {
    const user = userEvent.setup()
    render(<AppearanceSettings />)

    await user.click(screen.getByRole('button', { name: '暗色' }))
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(screen.getByRole('button', { name: '暗色' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '跟随系统' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )

    await user.click(screen.getByRole('button', { name: '亮色' }))
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(screen.getByRole('button', { name: '亮色' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('跟随系统时随系统明暗实时切换，不覆盖用户偏好', async () => {
    const user = userEvent.setup()
    render(<AppearanceSettings />)

    await user.click(screen.getByRole('button', { name: '暗色' }))
    await user.click(screen.getByRole('button', { name: '跟随系统' }))
    expect(getThemePreference()).toBe('system')
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('system')
    expect(document.documentElement.classList.contains('light')).toBe(true)

    mediaStub.matches = true
    act(() => fireSystemChange())
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(getThemePreference()).toBe('system')
    expect(screen.getByRole('button', { name: '跟随系统' })).toHaveAttribute('aria-pressed', 'true')

    mediaStub.matches = false
    act(() => fireSystemChange())
    expect(document.documentElement.classList.contains('light')).toBe(true)
  })
})
