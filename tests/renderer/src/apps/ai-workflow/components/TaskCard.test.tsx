import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Task, WorkflowStage } from '@workbench/protocol/entities'
import { TaskCard } from '@workbench/client-app-ai-workflow/components/TaskCard'

function stage(entryMode: WorkflowStage['entryMode']): WorkflowStage {
  return {
    id: 's',
    workflowId: 'w',
    name: '阶段',
    position: 0,
    entryMode,
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
  }
}
const task: Task = {
  id: 't1',
  title: '写代码',
  description: '细节',
  workflowId: 'w',
  projectId: 'p1',
  currentStageId: 's',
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
  createdAt: 'x',
  updatedAt: 'x',
}

describe('TaskCard', () => {
  it('渲染标题/描述；不交接阶段可拖拽并回调拖拽事件', () => {
    const onDragStart = vi.fn()
    const onDragEnd = vi.fn()
    render(
      <TaskCard
        task={task}
        stage={stage('none')}
        executing={false}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      />,
    )
    expect(screen.getByText('写代码')).toBeInTheDocument()
    expect(screen.getByText('细节')).toBeInTheDocument()

    const card = screen.getByLabelText('任务：写代码')
    expect(card).toHaveAttribute('draggable', 'true')
    expect(card.className).toContain('cursor-grab')
    fireEvent.dragStart(card)
    expect(onDragStart).toHaveBeenCalledWith(task)
    fireEvent.dragEnd(card)
    expect(onDragEnd).toHaveBeenCalled()
  })

  it('描述摘要是去 Markdown 标记后的纯文本预览', () => {
    render(
      <TaskCard
        task={{ ...task, description: '## 目标\n\n- **必须** 通过 [验收](https://example.com)' }}
        stage={stage('none')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByText('目标 必须 通过 验收')).toBeInTheDocument()
    expect(screen.queryByText(/## 目标/)).not.toBeInTheDocument()
  })

  it('描述为空或只有空白时不渲染摘要行', () => {
    const { rerender } = render(
      <TaskCard
        task={{ ...task, description: '' }}
        stage={stage('none')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.queryByText('细节')).not.toBeInTheDocument()
    rerender(
      <TaskCard
        task={{ ...task, description: '   \n ' }}
        stage={stage('none')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('任务：写代码').querySelector('p')).toBeNull()
  })

  it('V2 简约：非 user 阶段不再渲染逐卡提示文案，状态不套彩色胶囊', () => {
    render(
      <TaskCard
        task={task}
        stage={stage('none')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.queryByText('拖动推进')).not.toBeInTheDocument()
    expect(screen.queryByText('可拖走重试')).not.toBeInTheDocument()
    expect(screen.queryByText('等待执行脚本')).not.toBeInTheDocument()
    expect(screen.getByText('写代码')).toBeInTheDocument()
    expect(screen.getByLabelText('任务：写代码')).toHaveAttribute('draggable', 'true')
    expect(screen.queryByRole('button', { name: '通过' })).not.toBeInTheDocument()
  })

  it('拖拽中卡片半透明', () => {
    render(
      <TaskCard
        task={{ ...task, description: '' }}
        stage={stage('none')}
        executing={false}
        dragging
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('任务：写代码').className).toContain('opacity-40')
  })

  it('user 阶段提示等待你处理，不再有通过/打回按钮', () => {
    render(
      <TaskCard
        task={task}
        stage={stage('user')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByText('等你处理')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '通过' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '打回' })).not.toBeInTheDocument()
  })

  it('有活跃 run：显示执行中且不可拖拽', () => {
    render(
      <TaskCard
        task={task}
        stage={stage('agent')}
        executing
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByText('执行中…')).toBeInTheDocument()
    const card = screen.getByLabelText('任务：写代码')
    expect(card.querySelector('.animate-pulse')).not.toBeNull()
    expect(card).toHaveAttribute('draggable', 'false')
    expect(card.className).toContain('cursor-default')
  })

  it('agent 阶段失败后没有活跃 run：不显示执行中提示，卡片可拖', () => {
    render(
      <TaskCard
        task={task}
        stage={stage('agent')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.queryByText('执行中…')).not.toBeInTheDocument()
    expect(screen.getByLabelText('任务：写代码')).toHaveAttribute('draggable', 'true')
  })

  it('执行中优先于阶段进入方式（none/user 阶段有活跃 run 也不可拖）', () => {
    render(
      <TaskCard
        task={task}
        stage={stage('user')}
        executing
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByText('执行中…')).toBeInTheDocument()
    expect(screen.queryByText('等你处理')).not.toBeInTheDocument()
    expect(screen.getByLabelText('任务：写代码')).toHaveAttribute('draggable', 'false')
  })

  it('派生任务显示子任务徽标；父任务在看板里时带上父任务标题', () => {
    const { rerender } = render(
      <TaskCard
        task={{ ...task, parentTaskId: 't0' }}
        stage={stage('none')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByText('子任务')).toBeInTheDocument()

    rerender(
      <TaskCard
        task={{ ...task, parentTaskId: 't0' }}
        stage={stage('none')}
        executing={false}
        parentTitle="父任务"
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByText('子任务 · 父任务')).toBeInTheDocument()
    expect(screen.queryByText('子任务')).not.toBeInTheDocument()

    // 父任务标题为空串时退化为纯「子任务」徽标
    rerender(
      <TaskCard
        task={{ ...task, parentTaskId: 't0' }}
        stage={stage('none')}
        executing={false}
        parentTitle=""
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByText('子任务')).toBeInTheDocument()
  })

  it('无父任务时不显示子任务徽标', () => {
    render(
      <TaskCard
        task={task}
        stage={stage('none')}
        executing={false}
        parentTitle="忽略"
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.queryByText(/子任务/)).not.toBeInTheDocument()
  })

  it('单击卡片进入任务详情页；键盘 Enter / Space 同样生效', () => {
    const onOpenTask = vi.fn()
    render(
      <TaskCard
        task={task}
        stage={stage('none')}
        executing={false}
        onOpenTask={onOpenTask}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    const card = screen.getByLabelText('任务：写代码')
    expect(card).toHaveAttribute('role', 'button')

    fireEvent.click(card)
    expect(onOpenTask).toHaveBeenCalledTimes(1)
    expect(onOpenTask).toHaveBeenCalledWith(task)

    fireEvent.keyDown(card, { key: 'Enter' })
    fireEvent.keyDown(card, { key: ' ' })
    expect(onOpenTask).toHaveBeenCalledTimes(3)

    // 其它按键不触发跳转
    fireEvent.keyDown(card, { key: 'a' })
    expect(onOpenTask).toHaveBeenCalledTimes(3)

    // 子元素冒泡上来的按键不归整卡处理
    fireEvent.keyDown(screen.getByRole('heading', { name: '写代码' }), { key: 'Enter' })
    expect(onOpenTask).toHaveBeenCalledTimes(3)
  })

  it('任务挂在线程上时卡片也不渲染线程入口，点击仍进入任务详情', () => {
    const onOpenTask = vi.fn()
    render(
      <TaskCard
        task={{ ...task, threadId: 'th1' }}
        stage={stage('none')}
        executing={false}
        onOpenTask={onOpenTask}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: /打开线程/ })).not.toBeInTheDocument()
    expect(screen.queryByText('线程')).not.toBeInTheDocument()
    const card = screen.getByLabelText('任务：写代码')
    expect(card).toHaveAttribute('draggable', 'true')
    expect(card.querySelector('button')).toBeNull()
    expect(card).not.toHaveTextContent('线程')
    fireEvent.click(card)
    expect(onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }))
  })

  it('没有 onOpenTask 时点击卡片不报错', () => {
    render(
      <TaskCard
        task={task}
        stage={stage('none')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(() => fireEvent.click(screen.getByLabelText('任务：写代码'))).not.toThrow()
  })

  it('交接任务显示交接徽标并说明由其它工作流的阶段产出', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <TaskCard
        task={{ ...task, origin: 'handoff', handoffFromTaskId: 't0', handoffFromStageId: 's0' }}
        stage={stage('none')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    const badge = screen.getByText('交接')
    expect(badge).toHaveTextContent('交接')
    expect(badge).not.toHaveAttribute('title')
    await user.hover(badge)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('由其它工作流阶段自动创建')
    // 交接任务不再显示子任务徽标（parentTaskId 为 null）
    expect(screen.queryByText(/子任务/)).not.toBeInTheDocument()

    // origin 仍是 manual 但带了交接来源列：按交接展示（防御旧数据 / 导入）
    rerender(
      <TaskCard
        task={{ ...task, origin: 'manual', handoffFromTaskId: 't0', handoffFromStageId: 's0' }}
        stage={stage('none')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByText('交接')).toHaveTextContent('交接')

    // 普通任务没有徽标
    rerender(
      <TaskCard
        task={task}
        stage={stage('none')}
        executing={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.queryByText('交接')).not.toBeInTheDocument()
  })

  it('父任务显示子任务完成进度（M8）', () => {
    const { rerender } = render(
      <TaskCard
        task={task}
        stage={stage('agent')}
        executing={false}
        childProgress={{ done: 2, total: 3 }}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.getByText('子任务 2/3')).toBeInTheDocument()

    rerender(
      <TaskCard
        task={task}
        stage={stage('agent')}
        executing={false}
        childProgress={{ done: 0, total: 0 }}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
      />,
    )
    expect(screen.queryByText(/子任务 \d/)).not.toBeInTheDocument()
  })
})
