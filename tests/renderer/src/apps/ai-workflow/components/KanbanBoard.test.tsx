import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Task, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import { KanbanBoard } from '@workbench/client-app-ai-workflow/components/KanbanBoard'
import { installFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function stage(
  id: string,
  name: string,
  position: number,
  entryMode: WorkflowStage['entryMode'],
): WorkflowStage {
  return {
    id,
    workflowId: 'w',
    name,
    position,
    entryMode,
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
  }
}

const wf: WorkflowWithStages = {
  id: 'w',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [stage('s0', '待办', 0, 'none'), stage('s1', '审核', 1, 'user')],
}

/** agent 阶段的工作流：覆盖「执行中 / 上次执行未完成」两种卡片状态 */
const agentWf: WorkflowWithStages = {
  ...wf,
  stages: [stage('s0', '待办', 0, 'none'), stage('s1', '执行', 1, 'agent')],
}

const task: Task = {
  id: 't1',
  title: '卡片任务',
  description: '',
  workflowId: 'w',
  projectId: 'p1',
  currentStageId: 's1',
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
  createdAt: 't',
  updatedAt: 't',
}

const doneTask: Task = {
  ...task,
  id: 't0',
  title: '已完成的活',
  currentStageId: 's1',
  archivedAt: 'archived-at',
}

function setup(
  tasks: Task[] = [task],
  board: WorkflowWithStages = wf,
): {
  onMoveToStage: ReturnType<typeof vi.fn>
  onArchiveTask: ReturnType<typeof vi.fn>
  onNewTask: ReturnType<typeof vi.fn>
} {
  const onMoveToStage = vi.fn()
  const onArchiveTask = vi.fn()
  const onNewTask = vi.fn()
  render(
    <KanbanBoard
      workflow={board}
      tasks={tasks}
      onMoveToStage={onMoveToStage}
      onArchiveTask={onArchiveTask}
      onNewTask={onNewTask}
    />,
  )
  return { onMoveToStage, onArchiveTask, onNewTask }
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

describe('KanbanBoard', () => {
  it('按阶段分列、渲染卡片与已完成计数，支持新建', async () => {
    const onNewTask = vi.fn()
    const user = userEvent.setup()
    render(
      <KanbanBoard
        workflow={wf}
        tasks={[task, doneTask]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={onNewTask}
      />,
    )
    expect(screen.getByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.getByText('待办')).toBeInTheDocument()
    expect(screen.getByText('审核')).toBeInTheDocument()
    expect(screen.getByText('卡片任务')).toBeInTheDocument()
    expect(screen.queryByText('已完成的活')).not.toBeInTheDocument()

    expect(screen.getByRole('button', { name: '查看归档任务' })).toHaveTextContent('1')
    expect(screen.queryByText('执行中…')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '新建任务' }))
    expect(onNewTask).toHaveBeenCalled()
  })

  it('混入其它工作流的任务时不显示（tasks 是项目下全部任务）', () => {
    const foreign: Task = {
      ...task,
      id: 't9',
      title: '别家的任务',
      workflowId: 'w-other',
      currentStageId: 's1',
      archivedAt: 'archived-at',
    }
    render(
      <KanbanBoard
        workflow={wf}
        tasks={[task, foreign]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )
    expect(screen.getByText('卡片任务')).toBeInTheDocument()
    expect(screen.queryByText('别家的任务')).not.toBeInTheDocument()
    // 已完成数也只算本工作流的：别家那条 completed 不计入
    expect(screen.getByRole('button', { name: '查看归档任务' })).toBeDisabled()
  })

  it('拖到其它阶段列触发 moveToStage，拖拽中空列提示落点', () => {
    const { onMoveToStage, onArchiveTask } = setup()
    fireEvent.dragStart(screen.getByLabelText('任务：卡片任务'))
    expect(screen.getByText('拖到这里')).toBeInTheDocument()

    const target = screen.getByRole('group', { name: '阶段：待办' })
    fireEvent.dragOver(target)
    fireEvent.dragLeave(target)
    fireEvent.dragOver(target)
    fireEvent.drop(target)
    expect(onMoveToStage).toHaveBeenCalledWith('t1', 's0')
    // 拖拽结束后空列不再写「空」占位：列头计数 0 已经说明为空，页面不铺满「空」字
    expect(screen.queryByText('空')).not.toBeInTheDocument()
    expect(onArchiveTask).not.toHaveBeenCalled()
  })

  it('落回当前阶段不触发 moveToStage', () => {
    const { onMoveToStage } = setup()
    fireEvent.dragStart(screen.getByLabelText('任务：卡片任务'))
    fireEvent.drop(screen.getByRole('group', { name: '阶段：审核' }))
    expect(onMoveToStage).not.toHaveBeenCalled()
    expect(screen.queryByText('拖到这里')).not.toBeInTheDocument()
    expect(screen.queryByText('松手归档')).not.toBeInTheDocument()
  })

  it('拖到「归档」区触发 archiveTask', () => {
    const { onArchiveTask } = setup()
    const done = screen.getByRole('group', { name: '归档区' })
    fireEvent.dragStart(screen.getByLabelText('任务：卡片任务'))
    fireEvent.dragOver(done)
    fireEvent.dragLeave(done)
    fireEvent.dragOver(done)
    fireEvent.drop(done)
    expect(onArchiveTask).toHaveBeenCalledWith('t1')
  })

  it('没有拖拽来源时，悬停与落下都不触发任何回调', () => {
    const { onMoveToStage, onArchiveTask } = setup()
    const target = screen.getByRole('group', { name: '阶段：待办' })
    fireEvent.dragOver(target)
    fireEvent.drop(target)
    fireEvent.dragOver(screen.getByRole('group', { name: '归档区' }))
    fireEvent.drop(screen.getByRole('group', { name: '归档区' }))
    expect(onMoveToStage).not.toHaveBeenCalled()
    expect(onArchiveTask).not.toHaveBeenCalled()
  })

  it('tasks.executing 含该任务时卡片执行中且不可拖', async () => {
    kernel.setView('tasks.executing', undefined, [task.id])
    setup([task], agentWf)

    expect(await screen.findByText('执行中…')).toBeInTheDocument()
    const card = screen.getByLabelText('任务：卡片任务')
    expect(card).toHaveAttribute('draggable', 'false')
    expect(card.className).toContain('cursor-default')
    expect(screen.queryByText('可拖走重试')).not.toBeInTheDocument()
  })

  it('queued/waiting 也算执行中；失败/取消/成功都不锁卡片', async () => {
    const second: Task = { ...task, id: 't2', title: '待办任务', currentStageId: 's0' }
    // t1 在执行中集合里（queued/waiting 由内核归入同一集合），t2 不在
    kernel.setView('tasks.executing', undefined, ['t1'])
    setup([task, second], agentWf)

    expect(await screen.findByText('执行中…')).toBeInTheDocument()
    expect(screen.getByLabelText('任务：卡片任务')).toHaveAttribute('draggable', 'false')
    // t2 无活跃 run：可拖，且文案按进入方式提示
    expect(screen.getByLabelText('任务：待办任务')).toHaveAttribute('draggable', 'true')
    expect(screen.getByLabelText('任务：待办任务').className).toContain('cursor-grab')
  })

  it('agent 阶段失败后无活跃 run：卡片可拖，不显示执行中', async () => {
    kernel.setView('tasks.executing', undefined, [])
    setup([task], agentWf)

    expect(screen.queryByText('执行中…')).not.toBeInTheDocument()
    const card = screen.getByLabelText('任务：卡片任务')
    expect(card).toHaveAttribute('draggable', 'true')
    expect(card.className).toContain('cursor-grab')
  })

  it('执行中集合变化后卡片随之解锁，无需逐任务查询', async () => {
    kernel.setView('tasks.executing', undefined, ['t1'])
    setup([task], agentWf)
    expect(await screen.findByText('执行中…')).toBeInTheDocument()
    expect(kernel.store.peek('tasks.executing')).toEqual(['t1'])

    // 任务/运行事实到达 → tasks.executing 失效重取；看板不再自己拉 runs.listByTask
    kernel.setView('tasks.executing', undefined, [])
    kernel.pushFacts(['task.created'])
    await waitFor(() =>
      expect(screen.getByLabelText('任务：卡片任务')).toHaveAttribute('draggable', 'true'),
    )
    expect(screen.queryByText('执行中…')).not.toBeInTheDocument()
  })

  it('卸载后的事实批次不更新已卸载组件；重新挂载按新视图渲染', async () => {
    kernel.setView('tasks.executing', undefined, ['t1'])
    const first = render(
      <KanbanBoard
        workflow={agentWf}
        tasks={[task]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )
    expect(await screen.findByText('执行中…')).toBeInTheDocument()
    first.unmount()

    // 卸载后仍推送事实：不应抛错、不应更新已卸载组件
    kernel.pushFacts(['run.queued'])

    render(
      <KanbanBoard
        workflow={agentWf}
        tasks={[task]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )
    expect(await screen.findByText('执行中…')).toBeInTheDocument()
  })

  it('执行状态视图查询失败时不锁卡片（拖动由主进程兜底拒绝）', async () => {
    kernel.failView('tasks.executing', undefined, 'runs-down')
    setup([task], agentWf)

    await waitFor(() =>
      expect(screen.getByLabelText('任务：卡片任务')).toHaveAttribute('draggable', 'true'),
    )
  })

  it('执行中的任务不给落点：拖动途中进入执行中后阶段列与归档区都不高亮、不触发回调', async () => {
    kernel.setView('tasks.executing', undefined, [])
    const { onMoveToStage, onArchiveTask } = setup([task], agentWf)

    fireEvent.dragStart(screen.getByLabelText('任务：卡片任务'))
    expect(screen.getByText('拖到这里')).toBeInTheDocument()
    expect(screen.getByText('松手归档')).toBeInTheDocument()

    // 拖动途中任务进入执行中（run 开跑 / tasks.executing 刷新）
    kernel.setView('tasks.executing', undefined, ['t1'])
    await waitFor(() =>
      expect(screen.getByLabelText('任务：卡片任务')).toHaveAttribute('draggable', 'false'),
    )
    expect(screen.getByText('执行中的任务不能归档')).toBeInTheDocument()

    const stageCol = screen.getByRole('group', { name: '阶段：待办' })
    fireEvent.dragOver(stageCol)
    expect(stageCol.className).not.toContain('border-ring')
    fireEvent.drop(stageCol)
    expect(onMoveToStage).not.toHaveBeenCalled()

    // 再模拟一次拖动来源（draggable=false 只是浏览器侧不发起，落点侧仍必须兜住）
    fireEvent.dragStart(screen.getByLabelText('任务：卡片任务'))
    const done = screen.getByRole('group', { name: '归档区' })
    fireEvent.dragOver(done)
    expect(done.className).not.toContain('border-success')
    fireEvent.drop(done)
    expect(onArchiveTask).not.toHaveBeenCalled()
  })

  it('任务有 threadId 时看板卡片不渲染线程入口，点击仍进入任务详情', async () => {
    const onOpenTask = vi.fn()
    render(
      <KanbanBoard
        workflow={wf}
        tasks={[{ ...task, threadId: 'th1' }]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
        onOpenTask={onOpenTask}
      />,
    )
    const user = userEvent.setup()
    expect(screen.queryByRole('button', { name: /打开线程/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '任务：卡片任务' }))
    expect(onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }))
  })

  it('单击任务卡把任务交给上层进入详情页', async () => {
    const onOpenTask = vi.fn()
    render(
      <KanbanBoard
        workflow={wf}
        tasks={[task]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
        onOpenTask={onOpenTask}
      />,
    )
    const user = userEvent.setup()
    await user.click(screen.getByLabelText('任务：卡片任务'))
    expect(onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }))
  })

  it('派生任务按当前看板任务列表找到父任务标题', async () => {
    const parent: Task = { ...task, id: 'p1', title: '父任务', currentStageId: 's0' }
    const child: Task = { ...task, id: 'c1', title: '子任务卡', parentTaskId: 'p1' }
    render(
      <KanbanBoard
        workflow={wf}
        tasks={[parent, child]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )
    expect(await screen.findByText('子任务 · 父任务')).toBeInTheDocument()
    // 父任务自己不是派生任务
    expect(screen.getAllByText(/子任务 ·/)).toHaveLength(1)
  })

  it('归档区能翻出已完成任务：点行把任务交给上层进详情', async () => {
    const onOpenTask = vi.fn()
    const user = userEvent.setup()
    render(
      <KanbanBoard
        workflow={wf}
        tasks={[task, doneTask]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
        onOpenTask={onOpenTask}
      />,
    )
    await user.click(screen.getByRole('button', { name: '查看归档任务' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('已完成的活')

    await user.click(within(dialog).getByRole('button', { name: '打开归档任务：已完成的活' }))
    expect(onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't0' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('没有已完成任务时「查看归档」禁用并说明原因', async () => {
    const user = userEvent.setup()
    setup([task])
    const view = screen.getByRole('button', { name: '查看归档任务' })
    expect(view).toBeDisabled()
    expect(view).not.toHaveAttribute('title')
    const wrapper = view.parentElement
    expect(wrapper).toHaveAttribute('aria-label', '还没有归档任务')
    await user.hover(wrapper!)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('还没有归档任务')
  })

  it('父任务卡显示子任务完成进度（M8）', () => {
    const withDone: WorkflowWithStages = {
      ...wf,
      stages: [...wf.stages, { ...stage('s-done', '已完成', 2, 'none'), builtin: 'done' }],
    }
    const childOpen: Task = {
      ...task,
      id: 't2',
      title: '子任务一',
      parentTaskId: 't1',
      currentStageId: 's0',
    }
    const childDone: Task = {
      ...task,
      id: 't3',
      title: '子任务二',
      parentTaskId: 't1',
      currentStageId: 's-done',
    }
    render(
      <KanbanBoard
        workflow={withDone}
        tasks={[task, childOpen, childDone]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )
    expect(screen.getByText('子任务 1/2')).toBeInTheDocument()
  })

  it('子任务停在「已完成」阶段（未归档）也算完成（M53）', () => {
    const withDone: WorkflowWithStages = {
      ...wf,
      stages: [...wf.stages, { ...stage('s-done', '已完成', 2, 'none'), builtin: 'done' }],
    }
    const childInDoneStage: Task = {
      ...task,
      id: 't3',
      title: '子任务二',
      parentTaskId: 't1',
      currentStageId: 's-done',
    }
    render(
      <KanbanBoard
        workflow={withDone}
        tasks={[task, childInDoneStage]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )
    expect(screen.getByText('子任务 1/1')).toBeInTheDocument()
  })
})

describe('KanbanBoard 列内顺序', () => {
  /** 某一列里从上到下的卡片标题（卡片可访问名是「任务：<标题>」） */
  const cardTitles = (columnName: string): string[] =>
    within(screen.getByRole('group', { name: `阶段：${columnName}` }))
      .getAllByLabelText(/^任务：/)
      .map((card) => card.getAttribute('aria-label')?.replace('任务：', '') ?? '')

  it('最近活动的排最上面：后进入的卡片压过老卡', () => {
    const inTodo: Task = { ...task, currentStageId: 's0' }
    const older: Task = {
      ...inTodo,
      id: 't-old',
      title: '老卡',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    const newer: Task = {
      ...inTodo,
      id: 't-new',
      title: '新卡',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    }
    // 视图给的是创建升序（老卡在前），看板要翻过来
    setup([older, newer])
    expect(cardTitles('待办')).toEqual(['新卡', '老卡'])
  })

  it('排序键是最近活动而不是创建时间：刚推进到本列的老卡排最上、中间层按各自的活动时间', () => {
    const inTodo: Task = { ...task, currentStageId: 's0' }
    // 视图按创建升序给：老卡 → 中间卡 → 新卡
    const oldest: Task = {
      ...inTodo,
      id: 't-oldest',
      title: '刚推进的老卡',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-05T00:00:00.000Z',
    }
    const middle: Task = {
      ...inTodo,
      id: 't-middle',
      title: '没动过的中间卡',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    }
    const newest: Task = {
      ...inTodo,
      id: 't-newest',
      title: '后建的新卡',
      createdAt: '2026-01-03T00:00:00.000Z',
      updatedAt: '2026-01-03T00:00:00.000Z',
    }
    setup([oldest, middle, newest])
    // 按活动时间（不是创建时间）倒序：01-05 → 01-03 → 01-02
    expect(cardTitles('待办')).toEqual(['刚推进的老卡', '后建的新卡', '没动过的中间卡'])
  })
})

describe('KanbanBoard 列头文字', () => {
  const withBuiltins = (): WorkflowWithStages => ({
    ...wf,
    stages: [
      { ...stage('s0', '待办', 0, 'none'), builtin: 'todo' },
      { ...stage('s1', '审核', 1, 'user'), builtin: null },
      { ...stage('s2', '已阻塞', 2, 'none'), builtin: 'blocked' },
      { ...stage('s3', '已完成', 3, 'none'), builtin: 'done' },
      { ...stage('s4', '已取消', 4, 'none'), builtin: 'cancelled' },
      { ...stage('s5', '脚本', 5, 'script'), builtin: null },
    ],
  })

  it('列头只放阶段名与计数，不放阶段图标', () => {
    render(
      <KanbanBoard
        workflow={withBuiltins()}
        tasks={[]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )

    expect(screen.getByRole('group', { name: '阶段：待办' }).querySelector('svg')).toBeNull()
    expect(screen.getByRole('group', { name: '阶段：审核' }).querySelector('svg')).toBeNull()
    expect(screen.getByRole('group', { name: '阶段：已阻塞' }).querySelector('svg')).toBeNull()
    expect(screen.getByRole('group', { name: '阶段：已完成' }).querySelector('svg')).toBeNull()
    expect(screen.getByRole('group', { name: '阶段：已取消' }).querySelector('svg')).toBeNull()
    expect(screen.getByRole('group', { name: '阶段：脚本' }).querySelector('svg')).toBeNull()
  })

  it('列头只显示阶段名，不挂类别文案', () => {
    render(
      <KanbanBoard
        workflow={withBuiltins()}
        tasks={[]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )

    const todo = screen.getByRole('group', { name: '阶段：待办' })
    expect(within(todo).getByText('待办')).toBeInTheDocument()
    expect(within(todo).queryByText('未开始')).not.toBeInTheDocument()
    const blocked = screen.getByRole('group', { name: '阶段：已阻塞' })
    expect(within(blocked).queryByText('进行中')).not.toBeInTheDocument()
    const review = screen.getByRole('group', { name: '阶段：审核' })
    expect(within(review).queryByText('进行中')).not.toBeInTheDocument()
  })

  it('列区域已靠描边与底色隔离，列间不再画竖向分界线，靠 16px 间隙保持 272px 步长', () => {
    render(
      <KanbanBoard
        workflow={withBuiltins()}
        tasks={[]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )

    expect(screen.queryAllByRole('separator')).toHaveLength(0)
    const scroller = document.querySelector('[data-board-scroller]')
    expect(scroller).toHaveClass('gap-4')
    const columns = screen.getAllByRole('group', { name: /^阶段：/ })
    expect(columns).toHaveLength(6)
    for (const column of columns) {
      expect(column.parentElement).toBe(scroller)
      expect(column).toHaveClass('w-64')
    }
  })
})

describe('KanbanBoard 列内滚动', () => {
  it('列头留在滚动区外，卡片区独立纵向滚动并固定预留滚动条槽', () => {
    setup([task])
    const column = screen.getByRole('group', { name: '阶段：审核' })
    const header = column.firstElementChild
    const scrollArea = column.lastElementChild
    const card = screen.getByRole('button', { name: '任务：卡片任务' })
    expect(header).toHaveTextContent('审核')
    expect(header).not.toContainElement(card)
    expect(scrollArea).toContainElement(card)
    expect(scrollArea).toHaveClass('overflow-y-auto', '[scrollbar-gutter:stable]')
    expect(column.parentElement).toHaveClass('overflow-x-auto', 'overflow-y-hidden')
  })
})

describe('KanbanBoard 概况与空态', () => {
  const summaryWf: WorkflowWithStages = {
    ...wf,
    id: 'w-summary',
    stages: [
      { ...stage('s-todo', '待办', 0, 'none'), builtin: 'todo' },
      stage('s-user', '审核', 1, 'user'),
      { ...stage('s-blocked', '已阻塞', 2, 'none'), builtin: 'blocked' },
      stage('s-run', '执行', 3, 'agent'),
    ],
  }
  const summaryTask = (
    id: string,
    currentStageId: string | null,
    over: Partial<Task> = {},
  ): Task => ({
    ...task,
    id,
    title: `任务 ${id}`,
    workflowId: 'w-summary',
    currentStageId,
    ...over,
  })

  it('概况行汇总本工作流进行中卡片：等你处理 / 执行中 / 已阻塞 / 总数', async () => {
    kernel.setView('tasks.executing', undefined, ['t-exec'])
    render(
      <KanbanBoard
        workflow={summaryWf}
        tasks={[
          summaryTask('t-wait', 's-user'),
          // 同在执行中集合的任务即使停在 user 阶段也只算执行中，不重复算等你处理
          summaryTask('t-exec', 's-user'),
          summaryTask('t-block', 's-blocked'),
          summaryTask('t-null', null),
          summaryTask('t-archived', 's-todo', { archivedAt: 'a' }),
          { ...summaryTask('t-foreign', 's-user'), workflowId: 'w-other' },
        ]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )

    const summary = screen.getByRole('group', { name: '看板概况' })
    await waitFor(() => expect(summary).toHaveTextContent('执行中 1'))
    expect(summary).toHaveTextContent('共 4 张卡')
    expect(summary).toHaveTextContent('等你处理 1')
    expect(summary).toHaveTextContent('已阻塞 1')
  })

  it('空看板：列与列头计数照常渲染但不写「空」，上方给空态引导与创建入口', async () => {
    const onNewTask = vi.fn()
    const user = userEvent.setup()
    render(
      <KanbanBoard
        workflow={wf}
        tasks={[]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={onNewTask}
      />,
    )

    expect(screen.getByRole('group', { name: '阶段：待办' })).toHaveTextContent('0')
    expect(screen.getByRole('group', { name: '阶段：审核' })).toHaveTextContent('0')
    expect(screen.queryByText('空')).not.toBeInTheDocument()
    expect(screen.queryByText('拖到这里')).not.toBeInTheDocument()
    expect(screen.getByText(/还没有任务/)).toBeInTheDocument()
    // 头部「新建任务」仍是唯一主入口，空态按钮是可访问名不同的次入口
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '创建第一个任务' }))
    expect(onNewTask).toHaveBeenCalledTimes(1)
  })

  it('只有归档任务时空看板说明归档数，仍不写「空」', () => {
    render(
      <KanbanBoard
        workflow={wf}
        tasks={[doneTask]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
      />,
    )
    expect(screen.getByText(/没有进行中的任务（1 个已归档）/)).toBeInTheDocument()
    expect(screen.queryByText('空')).not.toBeInTheDocument()
  })

  it('空看板提示默认目录还有未归档任务，可一键切过去', async () => {
    const onOpenDefaultDir = vi.fn()
    const user = userEvent.setup()
    render(
      <KanbanBoard
        workflow={wf}
        tasks={[]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
        defaultDirTaskCount={2}
        onOpenDefaultDir={onOpenDefaultDir}
      />,
    )

    expect(screen.getByText('默认目录还有 2 个未归档任务。')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '查看默认目录' }))
    expect(onOpenDefaultDir).toHaveBeenCalledTimes(1)
  })

  it('没有切换回调或数量为 0 时不提示默认目录', () => {
    const first = render(
      <KanbanBoard
        workflow={wf}
        tasks={[]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
        defaultDirTaskCount={2}
      />,
    )
    expect(screen.queryByText(/默认目录还有/)).toBeNull()
    expect(screen.queryByRole('button', { name: '查看默认目录' })).toBeNull()
    first.unmount()

    render(
      <KanbanBoard
        workflow={wf}
        tasks={[]}
        onMoveToStage={vi.fn()}
        onArchiveTask={vi.fn()}
        onNewTask={vi.fn()}
        defaultDirTaskCount={0}
        onOpenDefaultDir={vi.fn()}
      />,
    )
    expect(screen.queryByText(/默认目录还有/)).toBeNull()
    expect(screen.queryByRole('button', { name: '查看默认目录' })).toBeNull()
  })
})

describe('KanbanBoard 横向溢出提示', () => {
  const fiveStages: WorkflowWithStages = {
    ...wf,
    id: 'w-wide',
    stages: Array.from({ length: 5 }, (_, index) =>
      stage(`s${index}`, `阶段${index}`, index, index === 1 ? 'user' : 'none'),
    ),
  }
  /** 每列固定 256 宽、列距 272，与真实布局一致 */
  const rect = (left: number, right: number): DOMRect =>
    ({
      left,
      right,
      top: 0,
      bottom: 0,
      width: right - left,
      height: 0,
      x: left,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect
  const columnOf = (id: string): Task => ({
    ...task,
    id,
    title: `任务 ${id}`,
    workflowId: 'w-wide',
  })

  it('首屏外有阶段时给概况方向按钮与边缘渐隐；滚动后左右提示随视口更新并可点击翻页', async () => {
    let viewport = { left: 100, right: 700 }
    let reduceMotion = false
    const originalMatchMedia = window.matchMedia
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({ matches: reduceMotion })),
    })
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.hasAttribute('data-board-scroller')) return rect(viewport.left, viewport.right)
        const stageId = this.getAttribute('data-stage-column')
        const index = stageId === null ? -1 : ['s0', 's1', 's2', 's3', 's4'].indexOf(stageId)
        if (index >= 0) return rect(100 + index * 272, 100 + index * 272 + 256)
        return rect(0, 0)
      })
    const onNewTask = vi.fn()
    const user = userEvent.setup()
    const t2 = { ...columnOf('t2'), currentStageId: 's2' }
    const t3 = { ...columnOf('t3'), currentStageId: 's3' }
    try {
      const { rerender } = render(
        <KanbanBoard
          workflow={fiveStages}
          tasks={[t2, t3]}
          onMoveToStage={vi.fn()}
          onArchiveTask={vi.fn()}
          onNewTask={onNewTask}
        />,
      )
      const scroller = document.querySelector('[data-board-scroller]') as HTMLElement
      const scrollBy = vi.fn()
      Object.defineProperty(scroller, 'scrollBy', { value: scrollBy, configurable: true })

      // 视口 [100,700]：第 4、5 列完全在右，其中第 4 列有 1 张卡
      const rightMove = await screen.findByRole('button', { name: '向右看 2 个阶段 · 1 张卡' })
      expect(screen.queryByRole('button', { name: /向左看/ })).toBeNull()
      expect(document.querySelector('.bg-linear-to-l')).not.toBeNull()
      expect(document.querySelector('.bg-linear-to-r')).toBeNull()
      // 滚回同一视口：溢出结果一致时复用上一帧（不触发无意义更新）
      fireEvent.scroll(scroller)
      await user.click(rightMove)
      expect(scrollBy).toHaveBeenCalledWith({ left: 272, behavior: 'smooth' })

      // 滚到中段 [400,900]：左侧第 1 列（无卡）与右侧第 4 列（1 张卡）都完全在屏外
      viewport = { left: 400, right: 900 }
      fireEvent.scroll(scroller)
      const leftMove = await screen.findByRole('button', { name: '向左看 1 个阶段' })
      expect(screen.getByRole('button', { name: '向右看 2 个阶段 · 1 张卡' })).toBeInTheDocument()
      expect(document.querySelector('.bg-linear-to-l')).not.toBeNull()
      expect(document.querySelector('.bg-linear-to-r')).not.toBeNull()
      reduceMotion = true
      await user.click(leftMove)
      expect(scrollBy).toHaveBeenCalledWith({ left: -272, behavior: 'auto' })

      // 滚到尾部 [1100,2000]：只剩左侧（3 个阶段，含 1 张卡）在屏外
      viewport = { left: 1100, right: 2000 }
      fireEvent.scroll(scroller)
      expect(
        await screen.findByRole('button', { name: '向左看 3 个阶段 · 1 张卡' }),
      ).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /向右看/ })).toBeNull()
      expect(document.querySelector('.bg-linear-to-r')).not.toBeNull()
      expect(document.querySelector('.bg-linear-to-l')).toBeNull()

      // 回到首屏但卡移走后：右侧屏外阶段没有卡，提示省略卡数
      viewport = { left: 100, right: 700 }
      rerender(
        <KanbanBoard
          workflow={fiveStages}
          tasks={[t2]}
          onMoveToStage={vi.fn()}
          onArchiveTask={vi.fn()}
          onNewTask={onNewTask}
        />,
      )
      expect(await screen.findByRole('button', { name: '向右看 2 个阶段' })).toBeInTheDocument()
    } finally {
      rectSpy.mockRestore()
      window.matchMedia = originalMatchMedia
    }
  })
})
