/** 侧栏折叠是渲染层偏好：只影响布局，存 localStorage，不进事实日志 */
export const SIDEBAR_COLLAPSED_KEY = 'workbench.sidebar-collapsed'

export function parseSidebarCollapsed(raw: string | null): boolean {
  return raw === '1'
}

export function readSidebarCollapsed(): boolean {
  try {
    return parseSidebarCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY))
  } catch {
    /* localStorage 不可用：保持展开 */
    return false
  }
}

export function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0')
  } catch {
    /* 存不下就只在本次会话里生效 */
  }
}
