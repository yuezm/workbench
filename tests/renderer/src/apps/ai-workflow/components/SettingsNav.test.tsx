import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SettingsNav } from '@workbench/client-app-ai-workflow/components/SettingsNav'

describe('SettingsNav', () => {
  it('列出八个栏目并隐藏规则，标记当前项，点击回调', async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(<SettingsNav value="runtimes" onChange={onChange} />)

    expect(screen.getByRole('navigation', { name: '设置栏目' })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(8)
    expect(screen.getByRole('button', { name: '运行时' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '智能体' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('button', { name: '服务' })).not.toHaveAttribute('aria-current')
    expect(screen.queryByRole('button', { name: '规则' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '智能体' }))
    expect(onChange).toHaveBeenCalledWith('agents')
    await user.click(screen.getByRole('button', { name: '工作流' }))
    expect(onChange).toHaveBeenCalledWith('workflows')
    await user.click(screen.getByRole('button', { name: '定时任务' }))
    expect(onChange).toHaveBeenCalledWith('schedules')
    await user.click(screen.getByRole('button', { name: '用量' }))
    expect(onChange).toHaveBeenCalledWith('usage')
    await user.click(screen.getByRole('button', { name: '插件' }))
    expect(onChange).toHaveBeenCalledWith('plugins')
    await user.click(screen.getByRole('button', { name: '依赖' }))
    expect(onChange).toHaveBeenCalledWith('dependencies')
    await user.click(screen.getByRole('button', { name: '服务' }))
    expect(onChange).toHaveBeenCalledWith('service')
  })

  it('服务栏选中时标记当前项', () => {
    render(<SettingsNav value="service" onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: '服务' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '依赖' })).not.toHaveAttribute('aria-current')
  })

  it('定时任务栏选中时标记当前项', () => {
    render(<SettingsNav value="schedules" onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: '定时任务' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})
