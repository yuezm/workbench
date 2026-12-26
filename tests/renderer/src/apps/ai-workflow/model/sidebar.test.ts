import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  parseSidebarCollapsed,
  readSidebarCollapsed,
  SIDEBAR_COLLAPSED_KEY,
  writeSidebarCollapsed,
} from '@workbench/client-app-ai-workflow/model/sidebar'

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('sidebar 折叠偏好', () => {
  it('只把 "1" 当收起，其余文本与缺失都视为展开', () => {
    expect(parseSidebarCollapsed('1')).toBe(true)
    expect(parseSidebarCollapsed('0')).toBe(false)
    expect(parseSidebarCollapsed('')).toBe(false)
    expect(parseSidebarCollapsed(null)).toBe(false)
  })

  it('写入后能读回，展开写 "0" 覆盖收起', () => {
    expect(readSidebarCollapsed()).toBe(false)
    writeSidebarCollapsed(true)
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('1')
    expect(readSidebarCollapsed()).toBe(true)
    writeSidebarCollapsed(false)
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('0')
    expect(readSidebarCollapsed()).toBe(false)
  })

  it('localStorage 读失败回退展开，写失败不抛出', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage full')
    })
    expect(readSidebarCollapsed()).toBe(false)
    expect(() => writeSidebarCollapsed(true)).not.toThrow()
  })
})
