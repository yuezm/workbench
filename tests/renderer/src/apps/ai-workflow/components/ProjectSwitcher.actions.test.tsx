import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Project } from '@workbench/protocol/entities'
import { ProjectSwitcher } from '@workbench/client-app-ai-workflow/components/ProjectSwitcher'

const projects: Project[] = [
  {
    id: 'p1',
    name: '工作台',
    path: 'D:\\Codes\\workbench',
    description: '',
    createdAt: 't',
    updatedAt: 't',
  },
]

function setup(): { row: HTMLElement; actions: HTMLElement } {
  render(
    <ProjectSwitcher
      projects={projects}
      activeId="p1"
      onSelect={vi.fn()}
      onCreate={vi.fn()}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
    />,
  )
  const actions = screen.getByRole('button', { name: '编辑工作区 工作台' }).parentElement
  if (!(actions instanceof HTMLElement)) throw new Error('缺少操作浮层')
  return { row: screen.getByRole('button', { name: '工作区：工作台' }), actions }
}

describe('ProjectSwitcher 操作图标显隐', () => {
  it('鼠标悬停显示操作，移开后隐藏', async () => {
    const user = userEvent.setup()
    const { row, actions } = setup()

    expect(actions.style.opacity).toBe('0')
    await user.hover(row)
    expect(actions.style.opacity).toBe('')
    await user.unhover(row)
    expect(actions.style.opacity).toBe('0')
  })

  it('键盘聚焦行或行内按钮时显示操作，焦点移到行外后隐藏', async () => {
    const user = userEvent.setup()
    const { row, actions } = setup()

    await user.tab()
    await user.tab()
    expect(row).toHaveFocus()
    expect(actions.style.opacity).toBe('')

    const edit = screen.getByRole('button', { name: '编辑工作区 工作台' })
    await user.tab()
    expect(edit).toHaveFocus()
    expect(actions.style.opacity).toBe('')

    await user.tab()
    await user.tab()
    expect(screen.getByRole('button', { name: '默认目录' })).toHaveFocus()
    expect(actions.style.opacity).toBe('0')
  })

  it('键盘聚焦后按下指针：焦点留在行上也不残留操作，悬停仍可唤出', async () => {
    const user = userEvent.setup()
    const { row, actions } = setup()

    await user.tab()
    await user.tab()
    expect(row).toHaveFocus()
    expect(actions.style.opacity).toBe('')

    fireEvent.pointerDown(row)
    expect(actions.style.opacity).toBe('0')
    expect(actions.style.pointerEvents).toBe('none')

    await user.hover(row)
    expect(actions.style.opacity).toBe('')
    expect(actions.style.pointerEvents).toBe('')
    await user.unhover(row)
    expect(actions.style.opacity).toBe('0')
    expect(actions.style.pointerEvents).toBe('none')
  })

  it('未处于键盘聚焦态时按下指针不进入抑制态', () => {
    const { row, actions } = setup()

    fireEvent.pointerDown(row)
    expect(actions.style.opacity).toBe('0')
    expect(actions.style.pointerEvents).toBe('')
  })

  it('聚焦不满足 focus-visible 时不显示操作', () => {
    const { row, actions } = setup()

    const matches = vi.spyOn(row, 'matches').mockReturnValue(false)
    act(() => row.focus())
    matches.mockRestore()
    expect(actions.style.opacity).toBe('0')
  })
})
