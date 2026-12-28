import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Task } from '@workbench/protocol/entities'
import { TaskBrief } from '@workbench/client-app-ai-workflow/components/TaskBrief'

const task = (over: Partial<Task> = {}): Task => ({
  id: 't1',
  title: '把按钮改成绿色',
  description: '旧描述',
  workflowId: 'w1',
  projectId: null,
  currentStageId: 's0',
  archivedAt: null,
  origin: 'manual',
  ruleId: null,
  externalRef: null,
  labels: [],
  threadId: null,
  parentTaskId: null,
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  createdAt: '2026-11-06T09:00:00.000Z',
  updatedAt: '2026-11-06T10:00:00.000Z',
  ...over,
})

/** 只靠 onSave 有无决定能否编辑；阶段判定只在详情页与内核，组件不重复。 */
describe('TaskBrief', () => {
  it('不给保存回调就是只读：正文照原样，空描述写「没有描述」，没有改的口子', () => {
    render(<TaskBrief task={task({ description: '' })} />)
    expect(screen.getByText('没有描述')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '修改描述' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('任务描述')).not.toBeInTheDocument()
  })

  it('「修改描述」是纯图标按钮：ghost / icon-sm、带图标，没有可见文字', () => {
    render(<TaskBrief task={task()} onSave={vi.fn()} />)

    const edit = screen.getByRole('button', { name: '修改描述' })
    expect(edit).toHaveAttribute('data-variant', 'ghost')
    expect(edit).toHaveAttribute('data-size', 'icon-sm')
    expect(edit).toHaveTextContent('')
    expect(edit.querySelector('svg')).not.toBeNull()
  })

  it('任务说明按 Markdown 渲染（字段组的 ## 段头是标题，不是原样符号）', () => {
    render(
      <TaskBrief
        task={task({ description: '## 目标\n\n- **必须** 通过验收\n- 保持 `API` 不变' })}
        onSave={undefined}
      />,
    )
    expect(screen.getByRole('heading', { level: 2, name: '目标' })).toBeInTheDocument()
    expect(screen.queryByText(/## 目标/)).not.toBeInTheDocument()
    expect(screen.getByText('必须').tagName).toBe('STRONG')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('API').tagName).toBe('CODE')
  })

  it('卡片标题高于说明内 Markdown 段头（卡片标题 16px，内层 h2 14px 更高字重区分）', () => {
    render(
      <TaskBrief
        task={task({ description: '## 目标\n\n正文\n\n### 细节\n\n更多正文' })}
        onSave={undefined}
      />,
    )
    const cardTitle = screen.getByRole('heading', { level: 3, name: '任务说明' })
    const innerH2 = screen.getByRole('heading', { level: 2, name: '目标' })
    expect(cardTitle).toHaveClass('text-base', 'font-semibold')
    expect(cardTitle).not.toHaveClass('text-sm')
    // Markdown 内 h1/h2 为 text-sm font-semibold，低于卡片标题一档
    expect(innerH2).toHaveClass('text-sm', 'font-semibold')
    expect(innerH2).not.toHaveClass('text-base')
  })

  it('只读正文同样不把普通文本当空描述：多行普通内容照常渲染', () => {
    render(<TaskBrief task={task({ description: '第一行\n第二行' })} />)
    expect(screen.getByText(/第一行\s+第二行/)).toBeInTheDocument()
    expect(screen.queryByText('没有描述')).not.toBeInTheDocument()
  })

  it('点「修改描述」就地换成编辑器，保存时把去空白的正文交给上层并收起', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(() => Promise.resolve())
    render(<TaskBrief task={task()} onSave={onSave} />)

    await user.click(screen.getByRole('button', { name: '修改描述' }))
    const box = screen.getByLabelText('任务描述')
    // 从当前描述起稿，不是空文本框
    expect(box).toHaveValue('旧描述')
    await user.clear(box)
    await user.type(box, '  改成蓝色  ')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(onSave).toHaveBeenCalledWith('改成蓝色')
    await waitFor(() => expect(screen.queryByLabelText('任务描述')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: '修改描述' })).toBeInTheDocument()
  })

  it('取消：丢掉改动回到只读，不调保存', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(() => Promise.resolve())
    render(<TaskBrief task={task()} onSave={onSave} />)

    await user.click(screen.getByRole('button', { name: '修改描述' }))
    await user.clear(screen.getByLabelText('任务描述'))
    await user.type(screen.getByLabelText('任务描述'), '写了一半')
    await user.click(screen.getByRole('button', { name: '取消' }))

    expect(onSave).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('任务描述')).not.toBeInTheDocument()
    expect(screen.getByText('旧描述')).toBeInTheDocument()
  })

  it('保存失败：原因是 Error 时展示 message，编辑器不收起（输入不丢）', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(() => Promise.reject(new Error('只有停在「待办」的任务可以修改描述')))
    render(<TaskBrief task={task()} onSave={onSave} />)

    await user.click(screen.getByRole('button', { name: '修改描述' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('只有停在「待办」的任务可以修改描述')
    expect(screen.getByLabelText('任务描述')).toHaveValue('旧描述')
  })

  it('保存失败：非 Error 的拒因按字符串展示', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(() => Promise.reject('网络断了'))
    render(<TaskBrief task={task()} onSave={onSave} />)

    await user.click(screen.getByRole('button', { name: '修改描述' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('网络断了')
  })
})
