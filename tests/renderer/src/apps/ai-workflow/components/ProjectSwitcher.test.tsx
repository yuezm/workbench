import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Project } from '@workbench/protocol/entities'
import {
  DEFAULT_PROJECT_ID,
  ProjectSwitcher,
} from '@workbench/client-app-ai-workflow/components/ProjectSwitcher'

function project(id: string, name: string, path: string): Project {
  return { id, name, path, description: '', createdAt: 't', updatedAt: 't' }
}

const projects = [
  project('p1', '工作台', 'D:\\Codes\\workbench'),
  project('p2', '笔记', 'D:\\Notes\\long-folder-name-for-truncation'),
]

describe('ProjectSwitcher', () => {
  it('列出工作区：标题「工作区」+ 每个工作区只显示名称；点击回调 onSelect', async () => {
    const onSelect = vi.fn()
    const user = userEvent.setup()
    render(
      <ProjectSwitcher
        projects={projects}
        activeId="p1"
        onSelect={onSelect}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
      />,
    )

    expect(screen.getByRole('region', { name: '工作区列表' })).toBeInTheDocument()
    expect(screen.getByText('工作区')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '工作区：工作台' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '默认目录' })).toBeInTheDocument()
    // 只保留工作区名称，不展示文件夹路径
    expect(screen.getByText('工作台')).toBeInTheDocument()
    expect(screen.queryByText('D:\\Codes\\workbench')).not.toBeInTheDocument()
    expect(screen.queryByText('D:\\Notes\\long-folder-name-for-truncation')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '工作区：笔记' }))
    expect(onSelect).toHaveBeenCalledWith('p2')
  })

  it('「+ 添加」触发 onCreate', async () => {
    const onCreate = vi.fn()
    const user = userEvent.setup()
    render(
      <ProjectSwitcher
        projects={projects}
        activeId="p1"
        onSelect={vi.fn()}
        onCreate={onCreate}
        onEdit={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('button', { name: '添加工作区' }))
    expect(onCreate).toHaveBeenCalled()
  })

  it('选中项高亮，且只有选中项露出「编辑」按钮', async () => {
    const onEdit = vi.fn()
    const user = userEvent.setup()
    render(
      <ProjectSwitcher
        projects={projects}
        activeId="p2"
        onSelect={vi.fn()}
        onCreate={vi.fn()}
        onEdit={onEdit}
      />,
    )

    const active = screen.getByRole('button', { name: '工作区：笔记' })
    expect(active).toHaveAttribute('aria-current', 'page')
    expect(active.className).toContain('bg-accent')
    expect(screen.getByRole('button', { name: '工作区：工作台' })).not.toHaveAttribute(
      'aria-current',
    )

    // 编辑只挂在选中项上：非选中项不出现编辑入口
    expect(screen.queryByRole('button', { name: '编辑工作区 工作台' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '编辑工作区 笔记' }))
    expect(onEdit).toHaveBeenCalledWith(projects[1])
  })

  it('没有工作区时给空态与引导文案，默认目录行仍然可用', () => {
    render(
      <ProjectSwitcher
        projects={[]}
        activeId={undefined}
        onSelect={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
      />,
    )
    expect(screen.getByText('还没有工作区，可先落到默认目录')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '默认目录' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '添加工作区' })).toBeInTheDocument()
  })

  it('「默认目录」行常驻：只显示名称，可选中且没有编辑入口', async () => {
    const onSelect = vi.fn()
    const user = userEvent.setup()
    render(
      <ProjectSwitcher
        projects={projects}
        activeId={DEFAULT_PROJECT_ID}
        onSelect={onSelect}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
      />,
    )

    const row = screen.getByRole('button', { name: '默认目录' })
    expect(row).toHaveAttribute('aria-current', 'page')
    expect(row.className).toContain('bg-accent')
    expect(within(row).getByText('默认目录')).toBeInTheDocument()
    expect(within(row).getAllByText(/./)).toHaveLength(1)
    // 默认目录不对应工作区行：没有编辑入口
    expect(screen.queryByRole('button', { name: '编辑工作区 默认目录' })).not.toBeInTheDocument()

    await user.click(row)
    expect(onSelect).toHaveBeenCalledWith(DEFAULT_PROJECT_ID)
  })

  it('有工作区时默认目录行也在（不依赖未归属数量），未选中不高亮', () => {
    render(
      <ProjectSwitcher
        projects={projects}
        activeId="p1"
        onSelect={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: '默认目录' })).not.toHaveAttribute('aria-current')
    expect(screen.queryByText('还没有工作区，可先落到默认目录')).not.toBeInTheDocument()
    // 默认目录行只占一行，不带数量徽标（它不是伪工作区聚合）
    expect(screen.queryByText('没有项目的任务')).not.toBeInTheDocument()
  })

  it('有执行中任务的工作区名行首显示转圈，没有的不显示；读屏名称带「执行中」', () => {
    render(
      <ProjectSwitcher
        projects={projects}
        activeId="p1"
        onSelect={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        executingProjectIds={new Set(['p2'])}
        defaultExecuting={false}
      />,
    )

    const idle = screen.getByRole('button', { name: '工作区：工作台' })
    expect(idle.querySelector('[data-slot="executing-indicator"]')).toBeNull()
    expect(idle).not.toHaveAttribute('title')

    const busy = screen.getByRole('button', { name: '工作区：笔记，执行中' })
    const indicator = busy.querySelector('[data-slot="executing-indicator"]')
    expect(indicator).not.toBeNull()
    expect(indicator).toHaveAttribute('aria-hidden', 'true')
    expect(indicator).toHaveClass('animate-spin')
    expect(busy).toHaveAttribute('title', '执行中')
    // 只显示状态，不显示数量
    expect(busy).not.toHaveTextContent(/\d/)
  })

  it('默认目录行同样有前导槽：defaultExecuting 为 true 时转圈并更新读屏名称', () => {
    render(
      <ProjectSwitcher
        projects={projects}
        activeId="p1"
        onSelect={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        executingProjectIds={new Set()}
        defaultExecuting={true}
      />,
    )

    const row = screen.getByRole('button', { name: '默认目录，执行中' })
    expect(row.querySelector('[data-slot="executing-indicator"]')).toHaveClass('animate-spin')
    expect(row).toHaveAttribute('title', '执行中')
    expect(screen.getByRole('button', { name: '工作区：工作台' })).toBeInTheDocument()
  })

  it('文字与转圈同排：转圈在前、名称在后的单行结构', () => {
    render(
      <ProjectSwitcher
        projects={projects}
        activeId="p1"
        onSelect={vi.fn()}
        onCreate={vi.fn()}
        onEdit={vi.fn()}
        executingProjectIds={new Set(['p1'])}
        defaultExecuting={false}
      />,
    )

    const row = screen.getByRole('button', { name: '工作区：工作台，执行中' })
    const name = within(row).getByText('工作台')
    const content = name.parentElement
    expect(content).toHaveClass('items-center', 'gap-2')
    expect(content?.firstElementChild?.tagName.toLowerCase()).toBe('svg')
    expect(
      content?.lastElementChild?.querySelector('[data-slot="executing-indicator"]'),
    ).not.toBeNull()
    // 路径不再出现在行里
    expect(within(row).queryByText('D:\\Codes\\workbench')).not.toBeInTheDocument()
  })
})
