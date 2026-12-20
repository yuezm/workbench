import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Command } from '@workbench/protocol/commands'
import type { Task } from '@workbench/protocol/entities'
import type { CommandDispatchResult } from '@workbench/protocol/ipc'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { ThreadDetail } from '@workbench/protocol/views'
import { ThreadDetailPage } from '@workbench/client-app-ai-workflow/components/ThreadDetailPage'
import { installFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'
import { formatLocalDateTime } from '@workbench/client-ui-kit/time'

const parentTask: Task = {
  id: 'p1',
  title: '父任务',
  description: '',
  workflowId: 'w1',
  projectId: 'p1',
  currentStageId: 's0',
  archivedAt: null,
  origin: 'rule',
  ruleId: 'r1',
  externalRef: 'issue-1',
  labels: [],
  threadId: 'th1',
  parentTaskId: null,
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  createdAt: 't',
  updatedAt: 't',
}

const childTask: Task = {
  ...parentTask,
  id: 'c1',
  title: '子任务任务',
  parentTaskId: 'p1',
  archivedAt: null,
}

const doneTask: Task = {
  ...parentTask,
  id: 'p2',
  title: '已完成的根任务',
  parentTaskId: null,
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  archivedAt: 'archived-at',
}

const thread: ThreadRow = {
  id: 'th1',
  source: 'github',
  externalRef: 'issue-1',
  title: 'Issue 1',
  status: 'open',
  taskIds: ['p1', 'c1', 'p2'],
  rootTaskIds: ['p1', 'p2'],
  concurrency: 1,
  notesVersion: 1,
  notes: [{ id: 'n1', author: 'agent', text: '上一轮笔记', at: '2026-11-05T10:00:00.000Z' }],
  events: [],
  lastActivityAt: 't',
  createdAt: 't',
}

/** 未绑定的隐式线程：绑定表单可用 */
const implicitThread: ThreadRow = {
  ...thread,
  source: 'manual',
  externalRef: null,
  title: '隐式线程',
  notes: [],
  notesVersion: 0,
}

function detailOf(row: ThreadRow, tasks: Task[] = [parentTask, childTask, doneTask]): ThreadDetail {
  return { thread: row, tasks, sessions: {} }
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

function setup(
  detail: ThreadDetail | null,
  onRemoved?: () => void,
): {
  onBack: ReturnType<typeof vi.fn>
  onOpenTask: ReturnType<typeof vi.fn>
} {
  const onBack = vi.fn()
  const onOpenTask = vi.fn()
  kernel.setView('thread.byId', { threadId: 'th1' }, detail)
  render(
    <ThreadDetailPage
      threadId="th1"
      onBack={onBack}
      onOpenTask={onOpenTask}
      onRemoved={onRemoved}
    />,
  )
  return { onBack, onOpenTask }
}

function dispatchWith(
  handler: <C extends Command>(
    command: C,
  ) => CommandDispatchResult<C> | Promise<CommandDispatchResult<C>>,
): void {
  kernel.onDispatch(handler)
}

describe('ThreadDetailPage', () => {
  it('徽标按阶段类别：停在「已完成」列但未归档的任务也显示已完成（M53）', async () => {
    kernel.setView('workflows.all', undefined, [
      {
        id: 'w1',
        name: '需求交付',
        description: '',
        createdAt: 't',
        stages: [
          {
            id: 's-done',
            workflowId: 'w1',
            name: '已完成',
            position: 0,
            entryMode: 'none' as const,
            agentId: null,
            exits: {},
            judge: null,
            handoffs: [],
            builtin: 'done' as const,
          },
        ],
      },
    ])
    const finishedByStage: Task = {
      ...parentTask,
      id: 'p9',
      title: '停在做完列',
      currentStageId: 's-done',
    }
    setup(detailOf({ ...thread, taskIds: ['p9'], rootTaskIds: ['p9'] }, [finishedByStage]))

    const row = await screen.findByRole('button', { name: '打开任务：停在做完列' })
    expect(within(row).getByText('已完成')).toBeInTheDocument()
  })

  it('渲染线程信息、任务列表（根任务 + 子任务缩进与状态）与笔记', async () => {
    setup(detailOf(thread))

    expect(await screen.findByRole('heading', { name: '线程 · Issue 1' })).toBeInTheDocument()
    const info = screen.getByRole('region', { name: '线程信息' })
    expect(within(info).getByRole('heading', { name: '线程信息' })).toBeInTheDocument()
    expect(info).toHaveTextContent('github')
    expect(info).toHaveTextContent('issue-1')
    expect(info).toHaveTextContent('进行中')
    expect(info).toHaveTextContent('并发')
    expect(info).toHaveTextContent('th1')
    expect(within(info).getByRole('button', { name: '复制线程 ID' })).toBeInTheDocument()

    const list = screen.getByRole('region', { name: '任务列表' })
    expect(list).toHaveTextContent('父任务')
    expect(list).toHaveTextContent('子任务任务')
    expect(list).toHaveTextContent('已完成的根任务')
    expect(list).toHaveTextContent('已完成')
    // 层级走嵌套列表与左边线，所有行使用同一套按钮结构，不再靠行内 padding 硬缩进
    const rootRow = screen.getByRole('button', { name: '打开任务：父任务' })
    const childRow = screen.getByRole('button', { name: '打开任务：子任务任务' })
    expect(rootRow.closest('ul')).not.toHaveClass('ml-6')
    expect(childRow.closest('ul')).toHaveClass('ml-6', 'border-l')
    expect(childRow).not.toHaveAttribute('style')
    expect(childRow).not.toHaveAttribute('title')
    expect(within(childRow).getByText('子任务')).toBeInTheDocument()

    const notes = screen.getByRole('region', { name: '笔记' })
    expect(notes).toHaveTextContent('上一轮笔记')
    expect(notes).toHaveTextContent('智能体')
    // 笔记时刻按本机时区渲染（统一口径见 client-ui-kit/time），不再漏 ISO 原文
    expect(notes).toHaveTextContent(formatLocalDateTime('2026-11-05T10:00:00.000Z'))
    expect(notes).not.toHaveTextContent('2026-11-05T10:00:00.000Z')
  })

  it('线程详情与任务详情同版式：≥xl 两栏，线程信息在右栏', async () => {
    setup(detailOf(thread))

    const info = await screen.findByRole('region', { name: '线程信息' })
    const aside = info.closest('aside')
    expect(aside).not.toBeNull()
    expect(aside?.parentElement).toHaveClass('grid', 'xl:grid-cols-[minmax(0,1fr)_20rem]')
    expect(aside?.parentElement?.parentElement).toHaveClass('max-w-5xl')
    const main = screen.getByRole('region', { name: '任务列表' })
    expect(main.parentElement).toBe(aside?.previousElementSibling)
    expect(main.parentElement).toHaveClass('flex', 'min-w-0', 'flex-col', 'gap-5')
  })

  it('线程信息按本机时区展示创建时间', async () => {
    setup(detailOf({ ...thread, createdAt: '2026-11-05T10:00:00.000Z' }))

    const info = await screen.findByRole('region', { name: '线程信息' })
    expect(info).toHaveTextContent(formatLocalDateTime('2026-11-05T10:00:00.000Z'))
    expect(info).not.toHaveTextContent('2026-11-05T10:00:00.000Z')
  })

  it('点「复制线程 ID」把线程 id 写进剪贴板', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    setup(detailOf(thread))
    await screen.findByRole('region', { name: '线程信息' })
    await user.click(screen.getByRole('button', { name: '复制线程 ID' }))
    expect(writeText).toHaveBeenCalledWith('th1')
  })

  it('任务列表是详情入口：点任务把 taskId 交给上层', async () => {
    const user = userEvent.setup()
    const { onOpenTask } = setup(detailOf(thread))
    await screen.findByText('上一轮笔记')

    await user.click(screen.getByRole('button', { name: '打开任务：子任务任务' }))
    expect(onOpenTask).toHaveBeenCalledWith('c1')
  })

  it('派单产物不缩进，标题下标注「承接自」（M53：触发链不是父子树）', async () => {
    const source: Task = { ...parentTask, id: 'p1', title: '来源工单' }
    const handed: Task = {
      ...parentTask,
      id: 'h1',
      title: '派出去的工单',
      parentTaskId: null,
      handoffFromTaskId: 'p1',
      handoffFromStageId: 's0',
      handoffFromRunId: null,
    }
    setup(
      detailOf({ ...thread, taskIds: ['p1', 'h1'], rootTaskIds: ['p1', 'h1'] }, [source, handed]),
    )

    const row = await screen.findByRole('button', { name: '打开任务：派出去的工单' })
    // 平铺：没有子任务缩进，也没有「子任务」徽标
    expect(row.closest('ul')).not.toHaveClass('ml-6')
    expect(within(row).queryByText('子任务')).toBeNull()
    expect(within(row).getByText('承接自 来源工单')).toBeInTheDocument()
  })

  it('整行都可点：阶段徽标上也进任务详情', async () => {
    kernel.setView('workflows.all', undefined, [
      {
        id: 'w1',
        name: '需求交付',
        description: '',
        createdAt: 't',
        stages: [
          {
            id: 's0',
            workflowId: 'w1',
            name: '执行',
            position: 0,
            entryMode: 'agent' as const,
            agentId: 'ag-1',
            exits: {},
            judge: null,
            handoffs: [],
          },
        ],
      },
    ])
    const user = userEvent.setup()
    const { onOpenTask } = setup(detailOf(thread))
    const row = await screen.findByRole('button', { name: '打开任务：父任务' })

    await user.click(within(row).getByText('进行中'))
    expect(onOpenTask).toHaveBeenCalledWith('p1')
  })

  it('返回按钮调用 onBack', async () => {
    const user = userEvent.setup()
    const { onBack } = setup(detailOf(thread))
    await screen.findByText('上一轮笔记')

    await user.click(screen.getByRole('button', { name: '返回' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('线程内没有任务时展示空态', async () => {
    setup(detailOf({ ...thread, taskIds: [], rootTaskIds: [] }, []))
    expect(await screen.findByText('暂无任务')).toBeInTheDocument()
  })

  it('父任务不在任务列表里的悬挂子任务作为根展示', async () => {
    setup(detailOf({ ...thread, taskIds: ['c1'], rootTaskIds: [] }, [childTask]))
    const row = await screen.findByRole('button', { name: '打开任务：子任务任务' })
    expect(row.closest('ul')).not.toHaveClass('ml-6')
  })

  it('父子关系成环时取首个节点为根，不死循环也不丢任务', async () => {
    const loopA: Task = { ...parentTask, id: 'a1', title: '环A', parentTaskId: 'b1' }
    const loopB: Task = { ...parentTask, id: 'b1', title: '环B', parentTaskId: 'a1' }
    setup(detailOf({ ...thread, taskIds: ['a1', 'b1'], rootTaskIds: [] }, [loopA, loopB]))

    expect(await screen.findByText('环A')).toBeInTheDocument()
    expect(screen.getByText('环B')).toBeInTheDocument()
    const childRow = screen.getByRole('button', { name: '打开任务：环B' })
    expect(childRow.closest('ul')).toHaveClass('ml-6')
  })

  it('添加笔记：dispatch thread.note，成功后清空输入并随事实刷新列表', async () => {
    let current: ThreadRow = { ...thread, notes: [], notesVersion: 0 }
    dispatchWith(<C extends Command>(command: C): CommandDispatchResult<C> => {
      if (command.type === 'thread.note') {
        current = {
          ...current,
          notesVersion: current.notesVersion + 1,
          notes: [{ id: 'n2', author: 'owner', text: command.text, at: 't' }],
        }
        kernel.setView('thread.byId', { threadId: 'th1' }, detailOf(current))
      }
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    setup(detailOf(current))

    await screen.findByText('暂无笔记')
    await user.type(screen.getByLabelText('线程笔记'), '  新笔记  ')
    await user.click(screen.getByRole('button', { name: '添加笔记' }))

    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'thread.note', threadId: 'th1', text: '新笔记' }),
      ),
    )
    expect(await screen.findByText('新笔记')).toBeInTheDocument()
    expect(screen.getByLabelText('线程笔记')).toHaveValue('')
  })

  it('空笔记不发命令，错误就地展示', async () => {
    const user = userEvent.setup()
    setup(detailOf(thread))
    await screen.findByText('上一轮笔记')

    await user.click(screen.getByRole('button', { name: '添加笔记' }))
    const notes = screen.getByRole('region', { name: '笔记' })
    expect(within(notes).getByRole('alert')).toHaveTextContent('笔记不能为空')
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('笔记写入失败展示错误，输入保留可重试', async () => {
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'thread.note'
        ? Promise.reject(new Error('笔记写不进去'))
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    setup(detailOf(thread))
    await screen.findByText('上一轮笔记')

    await user.type(screen.getByLabelText('线程笔记'), '重试文本')
    await user.click(screen.getByRole('button', { name: '添加笔记' }))

    const notes = screen.getByRole('region', { name: '笔记' })
    expect(await within(notes).findByRole('alert')).toHaveTextContent('笔记写不进去')
    expect(screen.getByLabelText('线程笔记')).toHaveValue('重试文本')
  })

  it('写入进行中禁用全部动作（笔记 / 绑定 / 归档）', async () => {
    dispatchWith(
      <C extends Command>(): Promise<CommandDispatchResult<C>> =>
        new Promise<CommandDispatchResult<C>>(() => {}),
    )
    const user = userEvent.setup()
    setup(detailOf(implicitThread))
    await screen.findByRole('heading', { name: '线程 · 隐式线程' })

    await user.type(screen.getByLabelText('线程笔记'), '写很久')
    await user.click(screen.getByRole('button', { name: '添加笔记' }))

    await waitFor(() => expect(screen.getByRole('button', { name: '添加笔记' })).toBeDisabled())
    expect(screen.getByLabelText('线程笔记')).toBeDisabled()
    expect(screen.getByRole('button', { name: '绑定' })).toBeDisabled()
    expect(screen.getByLabelText('入口来源')).toBeDisabled()
    expect(screen.getByLabelText('外部入口键')).toBeDisabled()
    expect(screen.getByRole('button', { name: '归档' })).toBeDisabled()
  })

  it('写入进行中给出可见状态，不只是把按钮变灰', async () => {
    dispatchWith(
      <C extends Command>(): Promise<CommandDispatchResult<C>> =>
        new Promise<CommandDispatchResult<C>>(() => {}),
    )
    const user = userEvent.setup()
    setup(detailOf(implicitThread))
    await screen.findByRole('heading', { name: '线程 · 隐式线程' })

    await user.type(screen.getByLabelText('线程笔记'), '写很久')
    await user.click(screen.getByRole('button', { name: '添加笔记' }))

    expect(await screen.findByText('正在提交…')).toBeInTheDocument()
  })

  it('未绑定线程提供绑定表单，提交 dispatch thread.bind 后显示已绑定', async () => {
    dispatchWith(<C extends Command>(command: C): CommandDispatchResult<C> => {
      if (command.type === 'thread.bind') {
        kernel.setView(
          'thread.byId',
          { threadId: 'th1' },
          detailOf({ ...implicitThread, source: command.source, externalRef: command.externalRef }),
        )
      }
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    setup(detailOf(implicitThread))
    await screen.findByRole('heading', { name: '线程 · 隐式线程' })

    await user.type(screen.getByLabelText('入口来源'), 'github')
    await user.type(screen.getByLabelText('外部入口键'), 'issue-42')
    await user.click(screen.getByRole('button', { name: '绑定' }))

    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({
          type: 'thread.bind',
          threadId: 'th1',
          source: 'github',
          externalRef: 'issue-42',
        }),
      ),
    )
    expect(await screen.findByText(/已绑定/)).toBeInTheDocument()
    expect(screen.queryByLabelText('入口来源')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '绑定' })).not.toBeInTheDocument()
  })

  it('已绑定线程不渲染绑定表单，直接展示入口', async () => {
    setup(detailOf(thread))
    expect(await screen.findByText(/已绑定/)).toBeInTheDocument()
    expect(screen.queryByLabelText('入口来源')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '绑定' })).not.toBeInTheDocument()
  })

  it('绑定缺字段时就地提示，不发命令', async () => {
    const user = userEvent.setup()
    setup(detailOf(implicitThread))
    await screen.findByRole('heading', { name: '线程 · 隐式线程' })
    const bind = screen.getByRole('region', { name: '绑定入口' })

    await user.click(screen.getByRole('button', { name: '绑定' }))
    expect(await within(bind).findByRole('alert')).toHaveTextContent('入口来源必填')
    expect(kernel.dispatched).toHaveLength(0)

    await user.type(screen.getByLabelText('入口来源'), 'mail')
    await user.click(screen.getByRole('button', { name: '绑定' }))
    expect(await within(bind).findByRole('alert')).toHaveTextContent('入口键必填')
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('绑定失败展示后端文案（非 Error 拒绝也转成文案）', async () => {
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'thread.bind'
        ? Promise.reject('外部入口已被占用')
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    setup(detailOf(implicitThread))
    await screen.findByRole('heading', { name: '线程 · 隐式线程' })

    await user.type(screen.getByLabelText('入口来源'), 'github')
    await user.type(screen.getByLabelText('外部入口键'), 'issue-1')
    await user.click(screen.getByRole('button', { name: '绑定' }))

    const bind = screen.getByRole('region', { name: '绑定入口' })
    expect(await within(bind).findByRole('alert')).toHaveTextContent('外部入口已被占用')
  })

  it('归档线程：dispatch thread.close，归档后隐藏归档按钮并展示归档态', async () => {
    dispatchWith(<C extends Command>(command: C): CommandDispatchResult<C> => {
      if (command.type === 'thread.close') {
        kernel.setView(
          'thread.byId',
          { threadId: 'th1' },
          detailOf({ ...thread, status: 'closed' }),
        )
      }
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    setup(detailOf(thread))
    await screen.findByText('上一轮笔记')

    await user.click(screen.getByRole('button', { name: '归档' }))
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'thread.close', threadId: 'th1' }),
      ),
    )
    expect(await screen.findByText('已归档')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '归档' })).not.toBeInTheDocument()
    expect(screen.getByText('线程已归档。')).toBeInTheDocument()
  })

  it('已归档线程直接展示归档态且不提供归档按钮', async () => {
    setup(detailOf({ ...thread, status: 'closed' }))
    expect(await screen.findByText('已归档')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '归档' })).not.toBeInTheDocument()
  })

  it('归档失败就地展示后端文案，页面保持可操作', async () => {
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'thread.close'
        ? Promise.reject(new Error('线程不存在'))
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    setup(detailOf(thread))
    await screen.findByText('上一轮笔记')

    await user.click(screen.getByRole('button', { name: '归档' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('线程不存在')
    expect(screen.getByRole('button', { name: '归档' })).toBeEnabled()
  })

  it('线程不存在时展示空态', async () => {
    setup(null)
    expect(await screen.findByText(/线程不存在/)).toBeInTheDocument()
  })

  it('读取失败展示错误且不渲染空态正文', async () => {
    kernel.failView('thread.byId', { threadId: 'th1' }, '线程读取失败')
    render(<ThreadDetailPage threadId="th1" onBack={vi.fn()} onOpenTask={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('线程读取失败')
    expect(screen.queryByText(/正在读取线程/)).not.toBeInTheDocument()
    expect(screen.queryByText(/线程不存在/)).not.toBeInTheDocument()
  })

  it('删除线程：确认弹窗说明连带任务与执行记录，确认后 dispatch 并出栈', async () => {
    const onRemoved = vi.fn()
    const user = userEvent.setup()
    setup(detailOf(thread), onRemoved)
    await screen.findByText('上一轮笔记')

    // 位置与任务详情页一致：内容区底部的「页面动作」组只留右对齐按钮，不写提示文案；页头不留删除
    const bar = screen.getByRole('group', { name: '页面动作' })
    expect(bar).toHaveClass('justify-end')
    expect(bar).not.toHaveTextContent('删除不可撤销')
    expect(
      within(screen.getByRole('banner')).queryByRole('button', { name: '删除线程' }),
    ).toBeNull()

    await user.click(within(bar).getByRole('button', { name: '删除线程' }))
    const dialog = await screen.findByRole('dialog')
    // 弹窗里的数字与说明都来自线程行：3 个任务、执行记录一起删
    expect(dialog).toHaveTextContent('3 个任务')
    expect(dialog).toHaveTextContent('执行记录')
    expect(dialog).toHaveTextContent('跨流程的工单会一起删除')

    await user.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() =>
      expect(kernel.dispatched).toContainEqual(
        expect.objectContaining({ type: 'thread.remove', threadId: 'th1' }),
      ),
    )
    expect(onRemoved).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('删除线程：取消确认不发命令、不出栈（Esc 与「取消」都只关弹窗）', async () => {
    const onRemoved = vi.fn()
    const user = userEvent.setup()
    setup(detailOf(thread), onRemoved)
    await screen.findByText('上一轮笔记')

    await user.click(screen.getByRole('button', { name: '删除线程' }))
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '删除线程' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: '取消' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(kernel.dispatched).toEqual([])
    expect(onRemoved).not.toHaveBeenCalled()
  })

  it('删除失败：弹窗收起、原因贴在底部动作区，不出栈', async () => {
    const onRemoved = vi.fn()
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'thread.remove'
        ? Promise.reject(new Error('线程内还有执行中的任务，先停止执行再删除线程'))
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    setup(detailOf(thread), onRemoved)
    await screen.findByText('上一轮笔记')

    await user.click(screen.getByRole('button', { name: '删除线程' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '删除' }),
    )

    expect(
      await screen.findByText('线程内还有执行中的任务，先停止执行再删除线程'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onRemoved).not.toHaveBeenCalled()
  })
})

describe('ThreadDetailPage 跨流程话题（M50）', () => {
  const handoffTask: Task = {
    ...parentTask,
    id: 'h1',
    title: '父任务',
    workflowId: 'w2',
    origin: 'handoff',
    parentTaskId: 'p1',
    handoffFromTaskId: 'p1',
    handoffFromStageId: 's0',
  }

  const seedWorkflows = (): void => {
    kernel.setView('workflows.all', undefined, [
      { id: 'w1', name: '需求交付', description: '', createdAt: 't', stages: [] },
      { id: 'w2', name: '审查', description: '', createdAt: 't', stages: [] },
    ])
  }

  it('同一话题里有两张同标题卡：每行标出所属工作流', async () => {
    seedWorkflows()
    const row: ThreadRow = { ...thread, taskIds: ['p1', 'h1'], rootTaskIds: ['p1'] }
    setup(detailOf(row, [parentTask, handoffTask]))

    const list = await screen.findByRole('region', { name: '任务列表' })

    expect(list).toHaveTextContent('需求交付')
    expect(list).toHaveTextContent('审查')
    // 两张卡同标题，靠徽标区分
    expect(within(list).getAllByText('父任务')).toHaveLength(2)
  })

  it('只有一个流程的话题不挂工作流徽标（旧话题保持原样）', async () => {
    seedWorkflows()
    setup(detailOf(thread))

    const list = await screen.findByRole('region', { name: '任务列表' })

    expect(list).not.toHaveTextContent('需求交付')
    expect(list).not.toHaveTextContent('审查')
  })

  it('承接任务的来源工单不在本话题里：血缘退回来源 id 前 8 位', async () => {
    const orphan: Task = {
      ...parentTask,
      id: 'o1',
      title: '承接来的任务',
      handoffFromTaskId: 'zzz-not-here',
      handoffFromStageId: 's9',
      handoffFromRunId: 'r1',
      parentTaskId: null,
    }
    const row: ThreadRow = { ...thread, taskIds: ['p1', 'o1'], rootTaskIds: ['p1', 'o1'] }
    setup(detailOf(row, [parentTask, orphan]))

    const list = await screen.findByRole('region', { name: '任务列表' })
    expect(list).toHaveTextContent('承接自 zzz-not-')
  })
})
