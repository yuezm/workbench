import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { RuntimeProbe } from '@workbench/protocol/entities'
import { RuntimeStatusBadge } from '@workbench/client-app-ai-workflow/components/RuntimeStatusBadge'

function probe(over: Partial<RuntimeProbe> = {}): RuntimeProbe {
  return {
    state: 'ready',
    path: 'C:/tools/dsh.exe',
    cliVersion: '1.2.3',
    protocolVersion: 1,
    pluginVersion: null,
    error: null,
    output: '',
    elapsedMs: 12,
    checkedAt: 't',
    ...over,
  }
}

describe('RuntimeStatusBadge', () => {
  it('从未探测显示「未检测」', () => {
    render(<RuntimeStatusBadge probe={null} />)
    expect(screen.getByText('未检测')).toBeInTheDocument()
  })

  it('可用时显示状态与耗时，绿色', () => {
    render(<RuntimeStatusBadge probe={probe()} />)
    const badge = screen.getByText('可用 · 12 毫秒')
    expect(badge.className).toContain('text-success')
  })

  it('探测中优先于 lastProbe 展示', () => {
    render(<RuntimeStatusBadge probe={probe()} testing />)
    expect(screen.getByText('测试中…')).toBeInTheDocument()
    expect(screen.queryByText('可用 · 12 毫秒')).not.toBeInTheDocument()
  })

  it('不可用只做展示，悬停提示带失败原因', async () => {
    const user = userEvent.setup()
    render(<RuntimeStatusBadge probe={probe({ state: 'unavailable', error: '登录态失效' })} />)
    const badge = screen.getByText('不可用 · 12 毫秒')
    expect(badge).not.toHaveAttribute('title')
    expect(badge.className).toContain('text-destructive')
    await user.hover(badge)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('登录态失效')
  })

  it('不可用且缺原因时用兜底文案', async () => {
    const user = userEvent.setup()
    render(<RuntimeStatusBadge probe={probe({ state: 'unavailable', error: null })} />)
    const badge = screen.getByText('不可用 · 12 毫秒')
    expect(badge).not.toHaveAttribute('title')
    await user.hover(badge)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('探测失败')
  })

  it('任何状态都是只读标签，不渲染成按钮', () => {
    render(<RuntimeStatusBadge probe={probe({ state: 'unavailable', error: '失败' })} />)
    const badge = screen.getByText('不可用 · 12 毫秒')
    expect(badge.tagName).toBe('SPAN')
    expect(badge).toHaveAttribute('data-slot', 'badge')
    expect(badge).toHaveAttribute('data-tone', 'danger')
    expect(screen.queryByRole('button')).toBeNull()
  })
})
