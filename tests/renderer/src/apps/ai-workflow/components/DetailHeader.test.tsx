import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DetailHeader } from '@workbench/client-app-ai-workflow/components/DetailHeader'

describe('DetailHeader', () => {
  it('详情顶部标题用详情标题档 text-base（16px）font-semibold，不用页面标题档 text-lg', () => {
    render(<DetailHeader title="验证首张卡" hint="验证流程 · 方案" onBack={vi.fn()} />)

    const heading = screen.getByRole('heading', { level: 2, name: '验证首张卡' })
    expect(heading).toHaveClass('text-base', 'font-semibold')
    expect(heading).not.toHaveClass('text-lg')
  })

  it('保留返回按钮（可访问名「返回」）与线索行', () => {
    render(<DetailHeader title="验证首张卡" hint="验证流程 · 方案" onBack={vi.fn()} />)

    expect(screen.getByRole('button', { name: '返回' })).toBeInTheDocument()
    expect(screen.getByText('验证流程 · 方案')).toBeInTheDocument()
  })
})
