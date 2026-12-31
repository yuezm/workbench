import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Command } from '@workbench/protocol/commands'
import type { Run, Task, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import type { CommandDispatchResult } from '@workbench/protocol/ipc'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { ReviewFinding, ReviewReport } from '@workbench/protocol/review'
import {
  rerunStageLabel,
  TaskDetailPage,
} from '@workbench/client-app-ai-workflow/components/TaskDetailPage'
import { installFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'
import { formatLocalDateTime } from '@workbench/client-ui-kit/time'

function stage(
  id: string,
  name: string,
  position: number,
  entryMode: WorkflowStage['entryMode'],
): WorkflowStage {
  return {
    id,
    workflowId: 'w1',
    name,
    position,
    entryMode,
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
  }
}

const workflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [
    { ...stage('s0', '待办', 0, 'none'), builtin: 'todo' },
    stage('s1', '执行', 1, 'agent'),
    { ...stage('s-done', '已完成', 2, 'none'), builtin: 'done' },
  ],
}

const task: Task = {
  id: 't1',
  title: '任务A',
  description: '把接口改完',
  workflowId: 'w1',
  projectId: 'p1',
  currentStageId: 's1',
  archivedAt: null,
  origin: 'rule',
  ruleId: 'r1',
  externalRef: null,
  labels: ['urgent'],
  threadId: null,
  parentTaskId: null,
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  createdAt: '2026-11-06T09:00:00.000Z',
  updatedAt: '2026-11-06T10:00:00.000Z',
}

const run: Run = {
  id: 'run1',
  taskId: 't1',
  stageId: 's1',
  agentId: 'a1',
  runtimeId: 'r1',
  status: 'succeeded',
  prompt: 'p',
  output: '改完了',
  error: null,
  errorCode: null,
  exitCode: 0,
  sessionId: null,
  usage: null,
  durationMs: null,
  access: 'edit',
  startedAt: 't',
  endedAt: 't',
  createdAt: '2026-11-06T09:10:00.000Z',
  cwd: 'D:/Codes/app',
  deliverables: null,
}

const comment: TaskComment = {
  id: 'c1',
  taskId: 't1',
  author: 'owner',
  text: '按钮颜色不对，改成粉色',
  createdAt: '2026-11-06T09:20:00.000Z',
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

function setup(
  detail: Task | null = task,
  runs: Run[] = [run],
  comments: TaskComment[] = [comment],
): {
  onBack: ReturnType<typeof vi.fn>
  onOpenThread: ReturnType<typeof vi.fn>
  onRemoved: ReturnType<typeof vi.fn>
} {
  const onBack = vi.fn()
  const onOpenThread = vi.fn()
  const onRemoved = vi.fn()
  kernel.setView('task.byId', { taskId: 't1' }, detail)
  kernel.setView('runs.byTask', { taskId: 't1' }, runs)
  kernel.setView('comments.byTask', { taskId: 't1' }, comments)
  render(
    <TaskDetailPage
      taskId="t1"
      workflows={[workflow]}
      onBack={onBack}
      onOpenThread={onOpenThread}
      onRemoved={onRemoved}
    />,
  )
  return { onBack, onOpenThread, onRemoved }
}

function dispatchWith(
  handler: <C extends Command>(
    command: C,
  ) => CommandDispatchResult<C> | Promise<CommandDispatchResult<C>>,
): void {
  kernel.onDispatch(handler)
}

describe('TaskDetailPage', () => {
  it('渲染任务标题、工作流/阶段线索、描述、元信息与标签', async () => {
    setup()

    expect(await screen.findByRole('heading', { name: '任务A' })).toBeInTheDocument()
    expect(screen.getByText('研发 · 执行')).toBeInTheDocument()
    expect(screen.getByText('把接口改完')).toBeInTheDocument()

    const rail = screen.getByRole('list', { name: '流程进度' })
    expect(rail).toHaveTextContent('待办')
    expect(rail).toHaveTextContent('执行')
    expect(rail).toHaveTextContent('已完成')

    const info = screen.getByRole('region', { name: '任务信息' })
    expect(info).toHaveTextContent('规则创建')
    expect(info).toHaveTextContent('未挂线程')
    // 任务 ID 是明文一行，不只是一个复制按钮
    expect(within(info).getByText('任务 ID')).toBeInTheDocument()
    expect(within(info).getByText('t1')).toBeInTheDocument()
    // 时间按本机时区渲染，具体时刻随机器时区变；ISO 原文不该再出现在界面上
    expect(info).toHaveTextContent(formatLocalDateTime('2026-11-06T09:00:00.000Z'))
    expect(info).not.toHaveTextContent('2026-11-06T09:00:00.000Z')
    expect(within(info).getByRole('button', { name: '复制任务 ID' })).toBeInTheDocument()
    // 未挂线程时线程行只显示「未挂线程」，不给无内容的复制按钮
    expect(within(info).queryByRole('button', { name: '复制线程 ID' })).toBeNull()
    // 短文本不再挂重复 Tooltip（只有可能截断的等宽长值才挂）
    expect(within(info).getByText('规则创建')).not.toHaveAttribute('data-state')

    const labels = screen.getByRole('list', { name: '标签' })
    expect(labels).toHaveTextContent('urgent')
  })

  it('右侧信息栏展示最近一轮的执行目录、分支与工作树', async () => {
    setup(
      task,
      [
        {
          ...run,
          cwd: 'D:/Codes/app',
          deliverables: {
            branch: 'feat/task-panel',
            base: 'main',
            worktree: 'D:/worktrees/task-panel',
            commits: ['a1b2c3d'],
            files: ['src/a.ts'],
            gates: [],
          },
        },
      ],
      [],
    )

    const info = await screen.findByRole('region', { name: '最近一次执行' })
    expect(within(info).getByText('D:/Codes/app')).toBeInTheDocument()
    expect(within(info).getByText('feat/task-panel')).toBeInTheDocument()
    expect(within(info).getByText('D:/worktrees/task-panel')).toBeInTheDocument()
    expect(within(info).getByText('1 个提交 · 1 个文件')).toBeInTheDocument()
    const aside = info.closest('aside')
    expect(aside).not.toBeNull()
    expect(
      within(aside as HTMLElement).getByRole('region', { name: '任务信息' }),
    ).toBeInTheDocument()
  })

  it('还没有执行记录时不渲染最近一次执行卡', async () => {
    setup({ ...task, currentStageId: 's0' }, [], [])

    expect(await screen.findByRole('heading', { name: '任务A' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '最近一次执行' })).toBeNull()
  })

  it('本任务的 open 卡：正文与选项在任务详情里，选中后提交才 dispatch card.answer', async () => {
    setup()
    kernel.setView('cards.open', undefined, [
      {
        id: 'card-1',
        runId: 'run1',
        taskId: 't1',
        conversationId: null,
        title: '包名怎么定',
        text: '事实：裸名已被他人发布过 0.2.0；选哪个？',
        kind: 'ask',
        options: ['裸名', '带前缀'],
        key: 'k',
        version: 1,
        status: 'open',
        delivery: 'delivered',
        deliveryRef: 'in-app',
        deliveryAttempts: 0,
        nextDeliveryAt: null,
        deliveryGivenUp: false,
        optionIndex: null,
        answeredBy: null,
        answeredAt: null,
        createdAt: 't',
        updatedAt: 't',
      },
    ])
    const user = userEvent.setup()

    const cards = await screen.findByRole('region', { name: '待处理卡' })
    expect(within(cards).getByText('包名怎么定')).toBeInTheDocument()
    expect(within(cards).getByText(/裸名已被他人发布过/)).toBeInTheDocument()

    await user.click(within(cards).getByRole('radio', { name: '带前缀' }))
    await user.click(within(cards).getByRole('button', { name: '提交所选' }))
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({
          type: 'card.answer',
          cardId: 'card-1',
          optionIndex: 1,
          via: 'ui',
        }),
      ),
    )
  })

  it('从通知进来：focusCardId 交给卡片区，那张卡被标成定位态', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [run])
    kernel.setView('comments.byTask', { taskId: 't1' }, [comment])
    kernel.setView('cards.open', undefined, [
      {
        id: 'card-1',
        runId: 'run1',
        taskId: 't1',
        conversationId: null,
        title: '包名怎么定',
        text: '选一个',
        kind: 'ask',
        options: ['裸名', '带前缀'],
        key: 'k',
        version: 1,
        status: 'open',
        delivery: 'delivered',
        deliveryRef: 'in-app',
        deliveryAttempts: 0,
        nextDeliveryAt: null,
        deliveryGivenUp: false,
        optionIndex: null,
        answeredBy: null,
        answeredAt: null,
        createdAt: 't',
        updatedAt: 't',
      },
    ])
    render(
      <TaskDetailPage
        taskId="t1"
        workflows={[workflow]}
        onBack={vi.fn()}
        onOpenThread={vi.fn()}
        focusCardId="card-1"
      />,
    )

    const anchor = await screen.findByText('包名怎么定')
    const cardNode = anchor.closest('[data-card-id]')
    expect(cardNode).toHaveAttribute('data-card-id', 'card-1')
    expect(cardNode).toHaveAttribute('data-focused', 'true')
  })

  it('别的任务的卡不进本任务详情', async () => {
    setup()
    kernel.setView('cards.open', undefined, [
      {
        id: 'card-2',
        runId: 'run-9',
        taskId: 't9',
        conversationId: null,
        title: '别人的问题',
        text: '',
        kind: 'ask',
        options: ['好'],
        key: null,
        version: 1,
        status: 'open',
        delivery: 'delivered',
        deliveryRef: 'in-app',
        deliveryAttempts: 0,
        nextDeliveryAt: null,
        deliveryGivenUp: false,
        optionIndex: null,
        answeredBy: null,
        answeredAt: null,
        createdAt: 't',
        updatedAt: 't',
      },
    ])

    expect(await screen.findByRole('heading', { name: '任务A' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '待处理卡' })).toBeNull()
    expect(screen.queryByText('别人的问题')).toBeNull()
  })

  it('上下文把运行与反馈按时间混排，计数随视图更新', async () => {
    setup()

    const context = await screen.findByRole('region', { name: '上下文' })
    expect(context).toHaveTextContent('运行 1')
    expect(context).toHaveTextContent('反馈 1')
    // 运行输出与评论都在同一条时间线上，且评论排在运行之后
    const items = within(context).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('成功')
    expect(items[0]).toHaveTextContent('改完了')
    expect(items[1]).toHaveTextContent('我')
    expect(items[1]).toHaveTextContent('按钮颜色不对，改成粉色')
  })

  it('活动流的运行卡片带上当前工作流的阶段名与「第 N 轮」', async () => {
    const secondRun: Run = {
      ...run,
      id: 'run2',
      stageId: 's0',
      createdAt: '2026-11-06T09:30:00.000Z',
      output: '第二轮产出',
    }
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [run, secondRun])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )

    const context = await screen.findByRole('region', { name: '上下文' })
    const items = within(context).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('执行')
    expect(items[0]).toHaveTextContent('第 1 轮')
    expect(items[1]).toHaveTextContent('待办')
    expect(items[1]).toHaveTextContent('第 2 轮')
  })

  it('工作流阶段表缺失时，活动流里的运行卡片显示「未知阶段」', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, { ...task, workflowId: 'gone' })
    kernel.setView('runs.byTask', { taskId: 't1' }, [run])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )

    const context = await screen.findByRole('region', { name: '上下文' })
    expect(within(context).getAllByRole('listitem')[0]).toHaveTextContent('未知阶段')
  })

  it('既没有运行也没有反馈时展示空态', async () => {
    setup(task, [], [])
    expect(await screen.findByText('还没有运行记录或反馈')).toBeInTheDocument()
  })

  it('运行记录读取失败展示错误', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.failView('runs.byTask', { taskId: 't1' }, 'rboom')
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    expect(await screen.findByText('rboom')).toBeInTheDocument()
  })

  it('反馈视图读取失败展示错误', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [run])
    kernel.failView('comments.byTask', { taskId: 't1' }, 'cboom')
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    expect(await screen.findByText('cboom')).toBeInTheDocument()
  })

  it('任务没有描述时给占位文案', async () => {
    setup({ ...task, description: '' })
    expect(await screen.findByText('没有描述')).toBeInTheDocument()
  })

  it('任务没有 threadId 时不提供打开线程入口', async () => {
    setup()
    await screen.findByRole('heading', { name: '任务A' })
    expect(screen.queryByRole('button', { name: '打开线程' })).not.toBeInTheDocument()
  })

  it('任务挂在线程上时提供入口，点击把 threadId 交给上层', async () => {
    const user = userEvent.setup()
    const { onOpenThread } = setup({ ...task, threadId: 'th1' })

    await screen.findByRole('heading', { name: '任务A' })
    expect(screen.getByRole('region', { name: '任务信息' })).toHaveTextContent('th1')
    const threadButton = screen.getByRole('button', { name: '打开线程' })
    // 与其他阶段动作统一成纯图标按钮：不直出文字，悬停给 Tooltip
    expect(threadButton).not.toHaveTextContent('线程')
    expect(threadButton.querySelector('svg')).not.toBeNull()
    await user.hover(threadButton)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('打开线程')
    await user.click(threadButton)
    expect(onOpenThread).toHaveBeenCalledWith('th1')
  })

  it('发送反馈：dispatch task.comment（勾选时带 rerun），成功后清空输入', async () => {
    dispatchWith(<C extends Command>(): CommandDispatchResult<C> => {
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    setup()

    const box = await screen.findByLabelText('反馈内容')
    await user.type(box, '  按钮改成粉色  ')
    await user.click(screen.getByRole('button', { name: '发送反馈' }))

    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({
          type: 'task.comment',
          taskId: 't1',
          text: '按钮改成粉色',
          rerun: true,
        }),
      ),
    )
    await waitFor(() => expect(screen.getByLabelText('反馈内容')).toHaveValue(''))
  })

  it('取消「接着做」后 rerun 为 false', async () => {
    const user = userEvent.setup()
    setup()

    await screen.findByRole('region', { name: '上下文' })
    await user.click(screen.getByRole('checkbox', { name: '同时让智能体接着做' }))
    await user.type(screen.getByLabelText('反馈内容'), '只记一下')
    await user.click(screen.getByRole('button', { name: '发送反馈' }))

    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'task.comment', text: '只记一下', rerun: false }),
      ),
    )
  })

  it('非 agent 阶段：勾选禁用，反馈只作上下文', async () => {
    const user = userEvent.setup()
    const noneTask: Task = { ...task, currentStageId: 's0' }
    setup(noneTask)

    const rerun = await screen.findByRole('checkbox', { name: '同时让智能体接着做' })
    expect(rerun).toBeDisabled()
    expect(rerun).not.toBeChecked()
    expect(screen.getByText(/当前阶段不交给智能体/)).toBeInTheDocument()

    await user.type(screen.getByLabelText('反馈内容'), '补个背景')
    await user.click(screen.getByRole('button', { name: '发送反馈' }))
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'task.comment', text: '补个背景', rerun: false }),
      ),
    )
  })

  it('「待办」阶段：任务说明可改描述，保存走 task.update（标题没有入口）', async () => {
    const user = userEvent.setup()
    setup({ ...task, currentStageId: 's0', description: '旧的描述' })

    const brief = await screen.findByRole('region', { name: '任务说明' })
    expect(brief).toHaveTextContent('旧的描述')
    await user.click(within(brief).getByRole('button', { name: '修改描述' }))
    const box = screen.getByLabelText('任务描述')
    await user.clear(box)
    await user.type(box, '补一句验收标准')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({
          type: 'task.update',
          id: 't1',
          patch: { description: '补一句验收标准' },
        }),
      ),
    )
    // 标题只作为页眉存在：全页没有承载标题的输入框
    expect(screen.queryByRole('textbox', { name: '任务标题' })).not.toBeInTheDocument()
  })

  it('离开「待办」以后任务说明只读：没有「修改描述」', async () => {
    setup()

    const brief = await screen.findByRole('region', { name: '任务说明' })
    expect(brief).toHaveTextContent('把接口改完')
    expect(within(brief).queryByRole('button', { name: '修改描述' })).not.toBeInTheDocument()
  })

  it('空反馈就地提示并聚焦输入，不发命令', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByRole('region', { name: '上下文' })

    // 按钮可点：点了必须有反馈，不能靠「灰着不响」表达空值
    const button = screen.getByRole('button', { name: '发送反馈' })
    expect(button).toBeEnabled()
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('写点内容再发送')
    expect(screen.getByLabelText('反馈内容')).toHaveFocus()

    // 纯空格同样按空处理，仍然不发命令
    await user.type(screen.getByLabelText('反馈内容'), '   ')
    await user.click(button)
    expect(screen.getByRole('alert')).toHaveTextContent('写点内容再发送')
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('发送失败展示错误并保留输入', async () => {
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'task.comment'
        ? Promise.reject(new Error('反馈写不进去'))
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    setup()

    await screen.findByRole('region', { name: '上下文' })
    await user.type(screen.getByLabelText('反馈内容'), '再试一次')
    await user.click(screen.getByRole('button', { name: '发送反馈' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('反馈写不进去')
    expect(screen.getByLabelText('反馈内容')).toHaveValue('再试一次')
  })

  it('发送失败为非 Error 时按字符串展示', async () => {
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'task.comment'
        ? Promise.reject('纯文本反馈失败')
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    setup()

    await screen.findByRole('region', { name: '上下文' })
    await user.type(screen.getByLabelText('反馈内容'), '再试一次')
    await user.click(screen.getByRole('button', { name: '发送反馈' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('纯文本反馈失败')
  })

  it('发送中禁用输入与按钮', async () => {
    dispatchWith(
      <C extends Command>(): Promise<CommandDispatchResult<C>> =>
        new Promise<CommandDispatchResult<C>>(() => {}),
    )
    const user = userEvent.setup()
    setup()

    await screen.findByRole('region', { name: '上下文' })
    await user.type(screen.getByLabelText('反馈内容'), '写很久')
    await user.click(screen.getByRole('button', { name: '发送反馈' }))

    await waitFor(() => expect(screen.getByRole('button', { name: '发送中…' })).toBeDisabled())
    expect(screen.getByLabelText('反馈内容')).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: '同时让智能体接着做' })).toBeDisabled()
  })

  it('审批卡视图读取失败：就地展示原因，任务正文照常渲染', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.failView('cards.open', undefined, 'cards-down')
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )

    // 卡片读不到时 run 可能停在 waiting：原因是必须看到的，不能只让卡片凭空消失
    expect(await screen.findByRole('alert')).toHaveTextContent('cards-down')
    expect(screen.getByRole('heading', { name: '任务A' })).toBeInTheDocument()
  })

  it('子任务视图读取失败：就地展示原因，不把失败当成「没有子任务」', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.failView('tasks.byParent', { taskId: 't1' }, 'kids-down')
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )

    expect(await screen.findByText('kids-down')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '子任务' })).toBeNull()
  })

  it('返回按钮调用 onBack', async () => {
    const user = userEvent.setup()
    const { onBack } = setup()

    await screen.findByRole('heading', { name: '任务A' })
    await user.click(screen.getByRole('button', { name: '返回' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('任务不存在时展示空态与页头线索，仍可返回', async () => {
    const user = userEvent.setup()
    const { onBack } = setup(null)
    expect(await screen.findByText('任务不存在')).toBeInTheDocument()
    // 页头线索不再停在「读取任务中」：查不到就是未找到
    expect(screen.getByText('未找到任务')).toBeInTheDocument()
    expect(screen.queryByText('读取任务中')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '返回' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '返回看板' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('任务视图未就绪时展示读取中，页头线索同步为读取任务中', async () => {
    kernel.setView('runs.byTask', { taskId: 't1' }, [run])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    expect(await screen.findByText('正在读取任务…')).toBeInTheDocument()
    expect(screen.getByText('读取任务中')).toBeInTheDocument()
  })

  it('任务视图读取失败展示错误，不渲染空态正文，页头线索为读取失败', async () => {
    kernel.failView('task.byId', { taskId: 't1' }, '任务读取失败')
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('任务读取失败')
    expect(screen.getByText('读取任务失败')).toBeInTheDocument()
    expect(screen.queryByText('任务不存在')).not.toBeInTheDocument()
  })

  it('工作流数据缺失时阶段与工作流退化为未知，且不提供接着做', async () => {
    const onBack = vi.fn()
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    render(<TaskDetailPage taskId="t1" workflows={[]} onBack={onBack} onOpenThread={vi.fn()} />)
    expect(await screen.findByText('未知工作流 · 未知阶段')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '同时让智能体接着做' })).toBeDisabled()
  })

  it('有子任务时渲染子任务区（进度 + 点进详情）', async () => {
    const withDone: WorkflowWithStages = {
      ...workflow,
      stages: [...workflow.stages, { ...stage('s-done', '已完成', 2, 'none'), builtin: 'done' }],
    }
    const childDone: Task = {
      ...task,
      id: 't2',
      title: '子任务A',
      parentTaskId: 't1',
      currentStageId: 's-done',
    }
    const childOpen: Task = {
      ...task,
      id: 't3',
      title: '子任务B',
      parentTaskId: 't1',
      currentStageId: 's0',
    }
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.setView('tasks.byParent', { taskId: 't1' }, [childDone, childOpen])
    const onOpenTask = vi.fn()
    const user = userEvent.setup()
    render(
      <TaskDetailPage
        taskId="t1"
        workflows={[withDone]}
        onBack={vi.fn()}
        onOpenThread={vi.fn()}
        onOpenTask={onOpenTask}
      />,
    )
    const section = await screen.findByRole('region', { name: '子任务' })
    expect(section).toHaveTextContent('1/2')
    await user.click(within(section).getByRole('button', { name: /子任务A/ }))
    expect(onOpenTask).toHaveBeenCalledWith('t2')
  })

  it('子任务停在「已完成」阶段（未归档）也算完成：进度与徽标按阶段类别（M53）', async () => {
    const withDone: WorkflowWithStages = {
      ...workflow,
      stages: [...workflow.stages, { ...stage('s-done', '已完成', 2, 'none'), builtin: 'done' }],
    }
    const childInDoneStage: Task = {
      ...task,
      id: 't2',
      title: '子任务A',
      parentTaskId: 't1',
      currentStageId: 's-done',
    }
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.setView('tasks.byParent', { taskId: 't1' }, [childInDoneStage])
    render(
      <TaskDetailPage taskId="t1" workflows={[withDone]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )

    const section = await screen.findByRole('region', { name: '子任务' })
    expect(section).toHaveTextContent('1/1')
    // 两处「已完成」：子任务的阶段名 + 阶段类别徽标（未归档也算完成）
    expect(within(section).getAllByText('已完成')).toHaveLength(2)
  })

  it('子任务的阶段不在工作流阶段表里时，阶段名退化为「未知阶段」', async () => {
    const staleChild: Task = {
      ...task,
      id: 't4',
      title: '子任务C',
      parentTaskId: 't1',
      // 阶段被删掉 / 子任务属于别的工作流的遗留数据：查不到阶段也不能抛错
      currentStageId: 'gone',
    }
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.setView('tasks.byParent', { taskId: 't1' }, [staleChild])
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )

    const section = await screen.findByRole('region', { name: '子任务' })
    expect(within(section).getByRole('button', { name: /子任务C/ })).toHaveTextContent('未知阶段')
    // 当前任务的阶段仍按工作流解析：退化只影响那一个子任务
    expect(screen.getByText('研发 · 执行')).toBeInTheDocument()
  })

  it('任务说明单独成卡：标题只有「任务说明」，不挂徽标（右栏）', async () => {
    setup()

    const brief = await screen.findByRole('region', { name: '任务说明' })
    expect(brief).toHaveTextContent('把接口改完')
    expect(within(brief).getByRole('heading', { name: '任务说明' })).toBeInTheDocument()
    expect(within(brief).queryByText('初始输入')).toBeNull()
  })

  it('任务说明空描述：卡片仍在，给占位文案', async () => {
    setup({ ...task, description: '' })

    const brief = await screen.findByRole('region', { name: '任务说明' })
    expect(within(brief).getByText('没有描述')).toBeInTheDocument()
  })

  it('闸门阶段：给「补一次回执」，点击 dispatch task.reask（同会话只补结论）', async () => {
    const user = userEvent.setup()
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [run])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    const gateWorkflow: WorkflowWithStages = {
      ...workflow,
      stages: [{ ...workflow.stages[1]!, judge: { maxFails: 2 } }],
    }
    render(
      <TaskDetailPage
        taskId="t1"
        workflows={[gateWorkflow]}
        onBack={vi.fn()}
        onOpenThread={vi.fn()}
        onRemoved={vi.fn()}
      />,
    )

    await screen.findByRole('heading', { name: '任务A' })
    const button = screen.getByRole('button', { name: '补一次回执' })
    expect(button).not.toHaveAttribute('title')
    await user.hover(button)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('补一次回执')
    await user.click(button)
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'task.reask', id: 't1' }),
      ),
    )
  })

  it('非闸门阶段不给「补一次回执」', async () => {
    setup(task, [run])
    await screen.findByRole('heading', { name: '任务A' })
    expect(screen.queryByRole('button', { name: '补一次回执' })).toBeNull()
  })

  it('失败后给出「重新执行」：点击 dispatch task.rerun（原地重排当前阶段）', async () => {
    const user = userEvent.setup()
    setup(task, [
      { ...run, status: 'failed', error: '执行器失联', errorCode: 'executor_lost', output: '' },
    ])

    await screen.findByRole('heading', { name: '任务A' })
    const retry = screen.getByRole('button', { name: '重新执行' })
    expect(retry).not.toHaveAttribute('title')
    await user.hover(retry)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('重新执行')

    await user.click(retry)
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'task.rerun', id: 't1' }),
      ),
    )
  })

  it('没有历史运行 / 正在执行 / 已完成：都不给「重新执行」', async () => {
    setup(task, [])
    await screen.findByRole('heading', { name: '任务A' })
    expect(screen.queryByRole('button', { name: '重新执行' })).toBeNull()
    cleanup()

    kernel.setView('tasks.executing', undefined, ['t1'])
    setup()
    await screen.findByRole('heading', { name: '任务A' })
    expect(screen.queryByRole('button', { name: '重新执行' })).toBeNull()
    cleanup()

    setup({ ...task, archivedAt: 'archived-at' })
    await screen.findByRole('heading', { name: '任务A' })
    expect(screen.queryByRole('button', { name: '重新执行' })).toBeNull()
  })

  it('重新执行失败：亮后端文案，页面不崩', async () => {
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'task.rerun'
        ? Promise.reject(new Error('当前阶段正在执行，先停止执行再重排'))
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    setup(task, [
      { ...run, status: 'failed', error: '执行器失联', errorCode: 'executor_lost', output: '' },
    ])

    await screen.findByRole('heading', { name: '任务A' })
    await user.click(screen.getByRole('button', { name: '重新执行' }))
    // 失败 run 的错误文案也占一个 alert，这里按文案找重排那条
    expect(await screen.findByText('当前阶段正在执行，先停止执行再重排')).toBeInTheDocument()
  })

  it('执行中：出现「停止执行」，点击 dispatch task.stop；「移到已完成」与「归档」都禁用', async () => {
    kernel.setView('tasks.executing', undefined, ['t1'])
    const user = userEvent.setup()
    setup()

    await screen.findByRole('heading', { name: '任务A' })
    const complete = screen.getByRole('button', { name: '移到已完成' })
    expect(complete).toBeDisabled()
    expect(complete).not.toHaveAttribute('title')
    expect(screen.getByRole('button', { name: '归档' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: '停止执行' }))
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'task.stop', id: 't1' }),
      ),
    )
  })

  it('不在执行中：没有「停止执行」，「移到已完成」dispatch task.move 到内置「已完成」（M53）', async () => {
    const user = userEvent.setup()
    setup()

    await screen.findByRole('heading', { name: '任务A' })
    expect(screen.queryByRole('button', { name: '停止执行' })).toBeNull()

    await user.click(screen.getByRole('button', { name: '移到已完成' }))
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'task.move', id: 't1', stageId: 's-done' }),
      ),
    )
  })

  it('「归档」dispatch task.archive，已归档时改为「取消归档」', async () => {
    const user = userEvent.setup()
    setup()

    await screen.findByRole('heading', { name: '任务A' })
    await user.click(screen.getByRole('button', { name: '归档' }))
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'task.archive', id: 't1', archived: true }),
      ),
    )
  })

  it('已归档的任务：只标「已归档」，不再给「移到已完成」（阶段已终态）', async () => {
    setup({ ...task, currentStageId: 's-done', archivedAt: 'archived-at' })

    await screen.findByRole('heading', { name: '任务A' })
    expect(screen.getAllByText('已完成').length).toBeGreaterThan(0)
    expect(screen.getByText('已归档')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '取消归档' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '移到已完成' })).toBeNull()
    expect(screen.queryByRole('button', { name: '停止执行' })).toBeNull()
  })

  it('停止执行失败：亮后端文案，页面不崩', async () => {
    kernel.setView('tasks.executing', undefined, ['t1'])
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'task.stop'
        ? Promise.reject(new Error('运行已结束，无法取消'))
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    setup()

    await screen.findByRole('heading', { name: '任务A' })
    await user.click(screen.getByRole('button', { name: '停止执行' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('运行已结束，无法取消')
  })

  it('结束动作失败：亮后端文案，页面不崩', async () => {
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'task.move'
        ? Promise.reject(new Error('执行中的阶段不能拖动'))
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    setup()

    await screen.findByRole('heading', { name: '任务A' })
    await user.click(screen.getByRole('button', { name: '移到已完成' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('执行中的阶段不能拖动')
  })

  it('删除任务：确认弹窗说明连带执行记录与线程，确认后 dispatch 并出栈', async () => {
    const user = userEvent.setup()
    const { onRemoved } = setup()
    await screen.findByRole('heading', { name: '任务A' })

    // 其他任务操作都在页头操作区，删除也放在同一处，不再留在页面底部
    expect(screen.queryByRole('group', { name: '页面动作' })).toBeNull()
    const headerDelete = within(screen.getByRole('banner')).getByRole('button', {
      name: '删除任务',
    })
    expect(headerDelete).toHaveAttribute('data-variant', 'ghost-destructive')

    await user.click(headerDelete)
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('任务「任务A」')
    expect(dialog).toHaveTextContent('执行记录')
    // 线程可能随最后一个任务一起消失：弹窗里先讲清楚
    expect(dialog).toHaveTextContent('线程也一并删除')

    await user.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'task.remove', id: 't1' }),
      ),
    )
    expect(onRemoved).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('删除任务：Esc 与「取消」都只关弹窗，不发命令、不出栈', async () => {
    const user = userEvent.setup()
    const { onRemoved } = setup()
    await screen.findByRole('heading', { name: '任务A' })

    await user.click(screen.getByRole('button', { name: '删除任务' }))
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '删除任务' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: '取消' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(kernel.dispatched).toEqual([])
    expect(onRemoved).not.toHaveBeenCalled()
  })

  it('删除失败：弹窗收起、原因贴在页面顶部，不出栈', async () => {
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'task.remove'
        ? Promise.reject(new Error('任务读取失败，先刷新'))
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    const { onRemoved } = setup()
    await screen.findByRole('heading', { name: '任务A' })

    await user.click(screen.getByRole('button', { name: '删除任务' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '删除' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('任务读取失败，先刷新')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onRemoved).not.toHaveBeenCalled()
  })

  it('删除中点不动：两个按钮都禁用并写「正在删除…」', async () => {
    dispatchWith(
      <C extends Command>(): Promise<CommandDispatchResult<C>> =>
        new Promise<CommandDispatchResult<C>>(() => {}),
    )
    const user = userEvent.setup()
    setup()
    await screen.findByRole('heading', { name: '任务A' })

    await user.click(screen.getByRole('button', { name: '删除任务' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '删除' }),
    )

    await waitFor(() => expect(screen.getByRole('button', { name: '正在删除…' })).toBeDisabled())
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    // 弹窗把页面内容从无障碍树里摘掉了：用 hidden 查询确认页头按钮也一起锁住
    expect(screen.getByRole('button', { name: '删除任务', hidden: true })).toBeDisabled()
  })

  it('没有 onRemoved 回调时：删除照常 dispatch，不抛错（页面可独立复用）', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    const user = userEvent.setup()
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    await screen.findByRole('heading', { name: '任务A' })

    await user.click(screen.getByRole('button', { name: '删除任务' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '删除' }),
    )

    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'task.remove', id: 't1' }),
      ),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
describe('TaskDetailPage 评审结论（M14）', () => {
  const reviewReport = {
    id: 'run-r:1',
    taskId: 't1',
    stageId: 's1',
    runId: 'run-r',
    threadId: null,
    rev: 1,
    verdict: 'fail' as const,
    checks: [{ cmd: 'pnpm check', exitCode: 1 }],
    findings: [
      {
        id: 'run-r:1#R1',
        key: 'R1',
        severity: 'blocker' as const,
        location: 'src/a.ts:64',
        claim: 'BOM 文件被判非法 JSON',
        evidence: null,
        requiredAction: '改成 utf-8-sig 后复跑',
        status: 'open' as const,
        note: null,
        addressedByRunId: null,
        updatedAt: '2026-11-10T00:00:00.000Z',
      },
    ],
    artifact: null,
    createdAt: '2026-11-10T00:00:00.000Z',
    updatedAt: '2026-11-10T00:00:00.000Z',
  }

  it('展示清单，点「写入工作区文档」发 review.export 并回显路径', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.setView('reviews.byTask', { taskId: 't1' }, [reviewReport])
    // 泛型 handler 的返回类型按 `C['type']` 收窄，这里按 fake kernel 的契约断言返回值
    kernel.onDispatch(
      () =>
        ({
          facts: [],
          value: { path: '/repo/docs/reviews/任务A-t1-r1.md' },
        }) as never,
    )
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    expect(within(await screen.findByLabelText('评审结论')).getByText('执行')).toBeTruthy()
    expect(within(screen.getByLabelText('评审结论')).getByText('第 1 版')).toBeTruthy()
    expect(within(screen.getByLabelText('评审结论')).getByText('未通过')).toBeTruthy()
    // 评审结论不再占左列顶部：排在执行记录与反馈之后
    const context = await screen.findByRole('region', { name: '上下文' })
    const review = screen.getByLabelText('评审结论')
    expect(context.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(await screen.findByRole('button', { name: '展开评审结论' }))
    expect(await screen.findByText('BOM 文件被判非法 JSON')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: '写入工作区文档' }))
    const exported = kernel.dispatched.find((command) => command.type === 'review.export')
    expect(exported).toMatchObject({ taskId: 't1', reportId: 'run-r:1' })
    expect(await screen.findByText(/已写入/)).toBeTruthy()
  })

  it('没有评审报告：面板给空态（不显示按钮）', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.setView('reviews.byTask', { taskId: 't1' }, [])
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    expect(await screen.findByText('暂无评审结论。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '写入工作区文档' })).toBeNull()
  })

  it('导出成功但结果里没有 path（脏结果兜底）：不显示 undefined，也不报错', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.setView('reviews.byTask', { taskId: 't1' }, [reviewReport])
    // 宿主只回 value 不回 path（旧版本 / 脏结果）：路径按空串处理
    kernel.onDispatch(() => ({ facts: [], value: {} }) as never)
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )

    await userEvent.click(await screen.findByRole('button', { name: '展开评审结论' }))
    expect(await screen.findByText('BOM 文件被判非法 JSON')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: '写入工作区文档' }))

    const line = await screen.findByText(/已写入/)
    expect(line.textContent?.trim()).toBe('已写入')
    expect(screen.queryByText(/undefined|null/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('补一次回执被拒：原因贴在页面错误条上，不静默', async () => {
    const user = userEvent.setup()
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [run])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    const gateWorkflow: WorkflowWithStages = {
      ...workflow,
      stages: [{ ...workflow.stages[1]!, judge: { maxFails: 2 } }],
    }
    render(
      <TaskDetailPage
        taskId="t1"
        workflows={[gateWorkflow]}
        onBack={vi.fn()}
        onOpenThread={vi.fn()}
        onRemoved={vi.fn()}
      />,
    )
    await screen.findByRole('heading', { name: '任务A' })
    dispatchWith(() => Promise.reject(new Error('闸门补回执额度已用尽')))
    await user.click(screen.getByRole('button', { name: '补一次回执' }))
    expect(await screen.findByText('闸门补回执额度已用尽')).toBeInTheDocument()
  })

  it('归档被内核拒绝：原因贴在页面错误条上', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findByRole('heading', { name: '任务A' })
    dispatchWith(() => Promise.reject(new Error('执行中不能归档')))
    await user.click(screen.getByRole('button', { name: '归档' }))
    expect(await screen.findByText('执行中不能归档')).toBeInTheDocument()
  })
})

describe('TaskDetailPage · 任务摘要与右栏', () => {
  const baseFinding: ReviewFinding = {
    id: 'f1',
    key: 'R1',
    severity: 'high',
    location: 'src/a.ts:1',
    claim: '有问题',
    evidence: null,
    requiredAction: '改掉',
    status: 'open',
    note: null,
    addressedByRunId: null,
    updatedAt: '2026-11-10T00:00:00.000Z',
  }
  const baseReport: ReviewReport = {
    id: 'rep-1',
    taskId: 't1',
    stageId: 's1',
    runId: 'run1',
    threadId: null,
    rev: 1,
    verdict: 'pass',
    checks: [],
    findings: [],
    artifact: null,
    createdAt: '2026-11-10T00:00:00.000Z',
    updatedAt: '2026-11-10T00:00:00.000Z',
  }
  const finding = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
    ...baseFinding,
    ...over,
  })
  const report = (over: Partial<ReviewReport> = {}): ReviewReport => ({ ...baseReport, ...over })

  it('首屏摘要给最近一轮状态/耗时、评审结论与待处理数', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [
      { ...run, durationMs: 500 },
      {
        ...run,
        id: 'run2',
        createdAt: '2026-11-06T09:30:00.000Z',
        status: 'failed',
        durationMs: 1500,
      },
    ])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.setView('reviews.byTask', { taskId: 't1' }, [
      report({ id: 'rep-1', rev: 1, verdict: 'pass' }),
      report({
        id: 'rep-2',
        rev: 2,
        verdict: 'fail',
        findings: [
          finding({ id: 'f1', severity: 'high', status: 'open' }),
          finding({ id: 'f2', key: 'R2', severity: 'low', status: 'open' }),
          finding({ id: 'f3', severity: 'blocker', status: 'addressed' }),
        ],
      }),
    ])
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    const summary = await screen.findByRole('region', { name: '任务摘要' })
    expect(summary).toHaveTextContent('最近一轮')
    expect(summary).toHaveTextContent('第 2 轮')
    expect(summary).toHaveTextContent('失败')
    expect(summary).toHaveTextContent('执行 1.5 秒')
    expect(summary).toHaveTextContent('评审结论')
    expect(summary).toHaveTextContent('未通过')
    // 只统计 open 的阻断项（high）：low 是建议，addressed 不算待处理
    expect(summary).toHaveTextContent('待处理 1')
  })

  it('闸门脚本退出码非 0：摘要、最近一次执行与执行记录都显示「未通过」并写明退回阶段', async () => {
    const gateWorkflow: WorkflowWithStages = {
      ...workflow,
      stages: [
        ...workflow.stages.slice(0, 2),
        {
          ...stage('s-check', '跑检查', 2, 'script'),
          judge: { maxFails: null },
        },
        stage('s-write', '写代码', 3, 'agent'),
        { ...workflow.stages[2], position: 4 },
      ],
    }
    kernel.setView('task.byId', { taskId: 't1' }, { ...task, currentStageId: 's-write' })
    kernel.setView('runs.byTask', { taskId: 't1' }, [
      {
        ...run,
        id: 'run-gate',
        stageId: 's-check',
        agentId: null,
        status: 'succeeded',
        exitCode: 1,
        output: '',
        checks: [{ cmd: '快速自测', exitCode: 1 }],
      },
    ])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    render(
      <TaskDetailPage
        taskId="t1"
        workflows={[gateWorkflow]}
        onBack={vi.fn()}
        onOpenThread={vi.fn()}
      />,
    )
    const summary = await screen.findByRole('region', { name: '任务摘要' })
    expect(summary).toHaveTextContent('未通过')
    expect(summary).not.toHaveTextContent('成功')
    const execution = await screen.findByRole('region', { name: '最近一次执行' })
    expect(execution).toHaveTextContent('未通过')
    expect(execution).not.toHaveTextContent('成功')
    const activity = screen.getByRole('list', { name: '上下文' })
    const card = within(activity).getAllByRole('listitem')[0]
    expect(card).toHaveTextContent('跑检查')
    expect(card).toHaveTextContent('未通过')
    expect(card).toHaveTextContent('已退回 写代码')
  })

  it('评审无判定 / 通过时摘要照常展示，不显示待处理与耗时', async () => {
    kernel.setView('task.byId', { taskId: 't1' }, task)
    kernel.setView('runs.byTask', { taskId: 't1' }, [{ ...run, durationMs: null }])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    kernel.setView('reviews.byTask', { taskId: 't1' }, [report({ verdict: null })])
    const first = render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    const summary = await screen.findByRole('region', { name: '任务摘要' })
    expect(summary).toHaveTextContent('无判定')
    expect(summary).not.toHaveTextContent('待处理')
    expect(summary).not.toHaveTextContent('执行 ')
    first.unmount()

    kernel.setView('reviews.byTask', { taskId: 't1' }, [report({ verdict: 'pass' })])
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    const passed = await screen.findByRole('region', { name: '任务摘要' })
    expect(passed).toHaveTextContent('通过')
    expect(passed).toHaveTextContent('成功')
    expect(passed).not.toHaveTextContent('待处理')
  })

  it('停在 user 阶段未结束时摘要给「等你处理」，执行中改为「正在执行」', async () => {
    const userWf: WorkflowWithStages = {
      ...workflow,
      stages: [...workflow.stages, stage('s-user', '审核', 3, 'user')],
    }
    kernel.setView('task.byId', { taskId: 't1' }, { ...task, currentStageId: 's-user' })
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    const first = render(
      <TaskDetailPage taskId="t1" workflows={[userWf]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    const summary = await screen.findByRole('region', { name: '任务摘要' })
    expect(summary).toHaveTextContent('等你处理')
    expect(summary).toHaveTextContent('还没有执行记录')
    first.unmount()

    kernel.setView('tasks.executing', undefined, ['t1'])
    render(
      <TaskDetailPage taskId="t1" workflows={[userWf]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    const running = await screen.findByRole('region', { name: '任务摘要' })
    await waitFor(() => expect(running).toHaveTextContent('正在执行'))
    expect(running).not.toHaveTextContent('等你处理')
  })

  it('长 ID 完整显示（等宽），悬停 Tooltip 给全串，复制写完整任务 ID', async () => {
    const longId = '12345678-aaaa-bbbb-cccc-1234567890ab'
    const longThread = 'abcdef12-aaaa-bbbb-cccc-1234567890ab'
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    kernel.setView('task.byId', { taskId: 't1' }, { ...task, id: longId, threadId: longThread })
    kernel.setView('runs.byTask', { taskId: 't1' }, [])
    kernel.setView('comments.byTask', { taskId: 't1' }, [])
    render(
      <TaskDetailPage taskId="t1" workflows={[workflow]} onBack={vi.fn()} onOpenThread={vi.fn()} />,
    )
    const info = await screen.findByRole('region', { name: '任务信息' })
    expect(within(info).getByText(longId)).toHaveClass('font-mono')
    expect(within(info).getByText(longThread)).toHaveClass('font-mono')
    expect(within(info).queryByText('12345678…')).toBeNull()
    expect(within(info).queryByText('abcdef12…')).toBeNull()
    await user.click(within(info).getByRole('button', { name: '复制任务 ID' }))
    await user.click(within(info).getByRole('button', { name: '复制线程 ID' }))
    expect(writeText.mock.calls).toEqual([[longId], [longThread]])
    await user.hover(within(info).getByText(longId))
    expect(await screen.findByRole('tooltip')).toHaveTextContent(longId)
  })

  it('窄视口单列顺序以 DOM 为准（审批卡 → 说明与信息 → 执行记录 → 评审），宽屏右栏吸附', async () => {
    setup()
    await screen.findByRole('heading', { name: '任务A' })
    const info = screen.getByRole('region', { name: '任务信息' })
    const aside = info.closest('aside') as HTMLElement
    expect(aside).not.toBeNull()
    expect(aside.className).toContain('xl:sticky')
    expect(aside.className).toContain('xl:row-span-3')
    const grid = aside.parentElement as HTMLElement
    expect(grid).toHaveClass('xl:grid-cols-[minmax(0,1fr)_20rem]')
    const children = Array.from(grid.children)
    const asideIndex = children.indexOf(aside)
    const reviewIndex = children.findIndex(
      (el) => el.querySelector('section[aria-label="评审结论"]') !== null,
    )
    expect(asideIndex).toBeGreaterThanOrEqual(0)
    expect(asideIndex).toBeLessThan(reviewIndex)
    // 右栏整块在审批卡之后、评审结论之前：窄屏先看要求与信息，再看过程
    expect(screen.getByRole('region', { name: '任务说明' })).toBeInTheDocument()
  })

  it('详情标题与左右栏各节标题统一 16px semibold', async () => {
    setup()
    const title = await screen.findByRole('heading', { name: '任务A' })
    expect(title).toHaveClass('text-base', 'font-semibold')
    for (const name of ['任务说明', '任务信息', '最近一次执行', '授权', '评审结论']) {
      expect(screen.getByRole('heading', { name })).toHaveClass('text-base', 'font-semibold')
    }
    expect(screen.getByRole('heading', { name: /执行记录/ })).toHaveClass(
      'text-base',
      'font-semibold',
    )
  })
})

describe('rerunStageLabel', () => {
  it('阶段名在就原样用；缺失（脏投影）时退化「当前阶段」', () => {
    expect(rerunStageLabel('执行')).toBe('执行')
    expect(rerunStageLabel(undefined)).toBe('当前阶段')
    expect(rerunStageLabel(null)).toBe('当前阶段')
  })
})

describe('TaskDetailPage · 流程轨道缺数据与复制 ID', () => {
  it('当前阶段查不到（脏投影）：不渲染流程轨道，详情照常', async () => {
    setup({ ...task, currentStageId: 's-missing' })
    expect(await screen.findByRole('heading', { name: '任务A' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: '流程进度' })).toBeNull()
  })

  it('currentStageId 为 null（脏投影）：不渲染流程轨道，详情照常', async () => {
    setup({ ...task, currentStageId: null })
    expect(await screen.findByRole('heading', { name: '任务A' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: '流程进度' })).toBeNull()
  })

  it('工作流查不到：不渲染流程轨道，详情照常', async () => {
    setup({ ...task, workflowId: 'w-missing' })
    expect(await screen.findByRole('heading', { name: '任务A' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: '流程进度' })).toBeNull()
  })

  it('点「复制任务 ID」把任务 id 写进剪贴板', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup()
    await screen.findByRole('heading', { name: '任务A' })
    await user.click(screen.getByRole('button', { name: '复制任务 ID' }))
    expect(writeText).toHaveBeenCalledWith('t1')
  })
})
