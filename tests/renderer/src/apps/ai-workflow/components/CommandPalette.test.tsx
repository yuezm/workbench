import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CommandPalette } from '@workbench/client-app-ai-workflow/components/CommandPalette'
import type { PaletteCommand } from '@workbench/client-app-ai-workflow/model/palette'

function makeCommands(calls: string[]): PaletteCommand[] {
  return [
    {
      id: 'new-task',
      group: '操作',
      label: '新建任务',
      description: '在当前工作区创建任务',
      shortcut: 'C',
      run: () => calls.push('new-task'),
    },
    {
      id: 'board',
      group: '导航',
      label: '打开看板',
      description: '回到当前工作流看板',
      run: () => calls.push('board'),
    },
    {
      id: 'rules',
      group: '导航',
      label: '设置：规则',
      description: '打开设置栏目',
      run: () => calls.push('rules'),
    },
    { id: 'task-a', group: '任务', label: '打开任务：任务A', run: () => calls.push('task-a') },
  ]
}

describe('CommandPalette', () => {
  it('按组列出命令，默认选中第一项，点击先关闭再执行', async () => {
    const calls: string[] = []
    const onClose = vi.fn(() => calls.push('close'))
    const user = userEvent.setup()
    render(<CommandPalette commands={makeCommands(calls)} onClose={onClose} />)

    const dialog = await screen.findByRole('dialog', { name: '命令面板' })
    const input = within(dialog).getByRole('combobox', { name: '搜索命令' })
    const list = within(dialog).getByRole('listbox', { name: '命令结果' })
    const options = within(list).getAllByRole('option')
    expect(options).toHaveLength(4)
    expect(options[0]).toHaveTextContent('新建任务')
    expect(options[0]).toHaveTextContent('在当前工作区创建任务')
    expect(options[0]).toHaveTextContent('C')
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    expect(options[1]).toHaveAttribute('aria-selected', 'false')
    expect(input).toHaveAttribute('aria-activedescendant', options[0].id)
    expect(options[3]).not.toHaveTextContent('C')

    const nav = within(list).getByRole('group', { name: '导航' })
    expect(within(nav).getAllByRole('option')).toHaveLength(2)
    expect(within(dialog).getByText('↑↓ 选择')).toBeInTheDocument()
    expect(within(dialog).getByText('Esc 关闭')).toBeInTheDocument()

    await user.click(options[2])
    expect(calls).toEqual(['close', 'rules'])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('↑↓ 环绕选择、鼠标悬停同步选中、Enter 执行当前项', async () => {
    const calls: string[] = []
    const onClose = vi.fn(() => calls.push('close'))
    const user = userEvent.setup()
    render(<CommandPalette commands={makeCommands(calls)} onClose={onClose} />)

    const dialog = await screen.findByRole('dialog', { name: '命令面板' })
    const input = within(dialog).getByRole('combobox', { name: '搜索命令' })
    const list = within(dialog).getByRole('listbox', { name: '命令结果' })
    const options = (): HTMLElement[] => within(list).getAllByRole('option')
    await user.click(input)

    await user.keyboard('{ArrowDown}')
    expect(options()[1]).toHaveAttribute('aria-selected', 'true')
    expect(input).toHaveAttribute('aria-activedescendant', options()[1].id)
    await user.keyboard('{ArrowUp}')
    expect(options()[0]).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowUp}')
    expect(options()[3]).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowDown}')
    expect(options()[0]).toHaveAttribute('aria-selected', 'true')

    fireEvent.mouseEnter(options()[2])
    expect(options()[2]).toHaveAttribute('aria-selected', 'true')
    expect(options()[0]).toHaveAttribute('aria-selected', 'false')

    await user.keyboard('{Enter}')
    expect(calls).toEqual(['close', 'rules'])
  })

  it('输入过滤命令且换关键词后选中回到第一项；无匹配显示空态并忽略方向键与回车', async () => {
    const calls: string[] = []
    const onClose = vi.fn(() => calls.push('close'))
    const user = userEvent.setup()
    render(<CommandPalette commands={makeCommands(calls)} onClose={onClose} />)

    const dialog = await screen.findByRole('dialog', { name: '命令面板' })
    const input = within(dialog).getByRole('combobox', { name: '搜索命令' })
    const list = within(dialog).getByRole('listbox', { name: '命令结果' })
    await user.click(input)
    await user.keyboard('{ArrowDown}')
    await user.type(input, '规则')
    const filtered = within(list).getAllByRole('option')
    expect(filtered).toHaveLength(1)
    expect(filtered[0]).toHaveTextContent('设置：规则')
    expect(filtered[0]).toHaveAttribute('aria-selected', 'true')
    expect(input).toHaveAttribute('aria-activedescendant', filtered[0].id)

    await user.clear(input)
    expect(within(list).getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true')

    await user.type(input, 'zzz')
    expect(within(list).queryAllByRole('option')).toHaveLength(0)
    expect(within(dialog).getByText('没有匹配的命令')).toBeInTheDocument()
    expect(input).not.toHaveAttribute('aria-activedescendant')
    await user.keyboard('{ArrowDown}{ArrowUp}{Enter}')
    expect(calls).toEqual([])
    expect(onClose).not.toHaveBeenCalled()

    await user.clear(input)
    expect(within(list).getAllByRole('option')).toHaveLength(4)
  })

  it('Esc 关闭面板', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<CommandPalette commands={makeCommands([])} onClose={onClose} />)
    const dialog = await screen.findByRole('dialog', { name: '命令面板' })
    await user.click(within(dialog).getByRole('combobox', { name: '搜索命令' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })
})
