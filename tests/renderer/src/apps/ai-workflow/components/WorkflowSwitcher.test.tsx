import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { WorkflowWithStages } from '@workbench/protocol/entities'
import { WorkflowSwitcher } from '@workbench/client-app-ai-workflow/components/WorkflowSwitcher'

function wf(id: string, name: string): WorkflowWithStages {
  return { id, name, description: '', createdAt: 't', stages: [] }
}

describe('WorkflowSwitcher', () => {
  it('切换、新建、编辑', async () => {
    const onSelect = vi.fn()
    const onNew = vi.fn()
    const onEdit = vi.fn()
    const user = userEvent.setup()
    render(
      <WorkflowSwitcher
        workflows={[wf('w1', 'A'), wf('w2', 'B')]}
        activeId="w1"
        onSelect={onSelect}
        onNew={onNew}
        onEdit={onEdit}
      />,
    )
    await user.click(screen.getByRole('combobox', { name: '选择工作流' }))
    // 只有真实工作流可选，没有「未选择」这一项
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['A', 'B'])
    await user.click(screen.getByRole('option', { name: 'B' }))
    expect(onSelect).toHaveBeenCalledWith('w2')
    await user.click(screen.getByRole('button', { name: '新建工作流' }))
    expect(onNew).toHaveBeenCalled()
    const editBtn = screen.getByRole('button', { name: '编辑' })
    expect(editBtn).toBeEnabled()
    await user.click(editBtn)
    expect(onEdit).toHaveBeenCalled()
  })

  it('无激活工作流时编辑禁用', () => {
    render(
      <WorkflowSwitcher
        workflows={[]}
        activeId={undefined}
        onSelect={vi.fn()}
        onNew={vi.fn()}
        onEdit={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: '编辑' })).toBeDisabled()
  })

  it('工作流卡只留名称与阶段数，不再画阶段圆点时间线', () => {
    const withStages: WorkflowWithStages = {
      ...wf('w1', 'A'),
      stages: [
        {
          id: 's1',
          workflowId: 'w1',
          name: '待办',
          position: 0,
          entryMode: 'none',
          agentId: null,
          exits: {},
          judge: null,
          handoffs: [],
        },
        {
          id: 's2',
          workflowId: 'w1',
          name: '审核',
          position: 1,
          entryMode: 'user',
          agentId: null,
          exits: {},
          judge: null,
          handoffs: [],
        },
      ],
    }
    const { container } = render(
      <WorkflowSwitcher workflows={[withStages]} activeId="w1" onSelect={vi.fn()} />,
    )

    expect(container.querySelector('[title*="待办 → 审核"]')).toBeNull()
    const trigger = screen.getByRole('combobox', { name: '选择工作流' })
    expect(trigger).toHaveClass('w-full', 'rounded-xl', 'bg-card')
    expect(within(trigger).getByText('2 阶段')).toBeInTheDocument()
  })

  it('激活的工作流已不在清单里（别处删掉 / 还没读到）：下拉回落到「未选择」，编辑禁用', () => {
    render(
      <WorkflowSwitcher
        workflows={[wf('w1', 'A')]}
        activeId="gone"
        onSelect={vi.fn()}
        onEdit={vi.fn()}
      />,
    )

    const select = screen.getByRole('combobox', { name: '选择工作流' })
    expect(select).toHaveTextContent('未选择')
    expect(select).toHaveAttribute('data-placeholder')
    expect(screen.getByRole('button', { name: '编辑' })).toBeDisabled()
    // 阶段数徽标只在命中时才渲染
    expect(screen.queryByText(/阶段$/)).toBeNull()
  })
})
