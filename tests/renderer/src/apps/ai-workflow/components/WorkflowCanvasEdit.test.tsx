import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowInput, WorkflowWithStages } from '@workbench/protocol/entities'
import { WorkflowCanvasPage } from '@workbench/client-app-ai-workflow/components/WorkflowCanvasPage'
import {
  editableWorkflow,
  seedCanvasViews,
  workflowOf,
  type StageSpec,
} from '../../../../../support/workflow-canvas-fixtures'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

let kernel: FakeKernel

function cardOf(name: string): HTMLElement {
  const cards = document.querySelectorAll<HTMLElement>(
    `[data-stage-card][data-stage-name="${name}"]`,
  )
  if (cards.length !== 1) throw new Error(`expected one card ${name}, got ${cards.length}`)
  return cards[0]
}

function edgeOf(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-edge-id="${id}"]`)
}

/** 打开右侧工作流设置（当前选中阶段时先点画布空白取消选中），再取名称/描述输入。 */
function workflowField(label: '工作流名称' | '工作流描述'): HTMLElement {
  if (screen.queryByLabelText(label) === null) {
    fireEvent.click(screen.getByRole('region', { name: '阶段画布' }))
  }
  return screen.getByLabelText(label)
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: combobox }))
  await user.click(await screen.findByRole('option', { name: option }))
}

interface CanvasRender {
  onBack: ReturnType<typeof vi.fn<() => void>>
  onCancel: ReturnType<typeof vi.fn<() => void>>
  onCreated: ReturnType<typeof vi.fn<(workflow: WorkflowWithStages) => void>>
  onDirtyChange: ReturnType<typeof vi.fn<(dirty: boolean) => void>>
}

function renderCanvas(
  workflow: WorkflowWithStages | null,
  overrides: Partial<CanvasRender & { workflowId: string | null }> = {},
): CanvasRender & ReturnType<typeof render> {
  const callbacks: CanvasRender = {
    onBack: vi.fn<() => void>(),
    onCancel: vi.fn<() => void>(),
    onCreated: vi.fn<(workflow: WorkflowWithStages) => void>(),
    onDirtyChange: vi.fn<(dirty: boolean) => void>(),
  }
  const props = { ...callbacks, ...overrides }
  const view = render(
    <WorkflowCanvasPage
      workflowId={
        overrides.workflowId !== undefined ? overrides.workflowId : (workflow?.id ?? null)
      }
      workflow={workflow}
      onBack={props.onBack}
      onCancel={props.onCancel}
      onCreated={props.onCreated}
      onDirtyChange={props.onDirtyChange}
    />,
  )
  return { ...props, ...view }
}

beforeEach(() => {
  kernel = installFakeKernel()
  seedCanvasViews(kernel)
})

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  stopFakeKernel()
})

describe('工作流画布：选中与属性面板', () => {
  it('点卡片或列表项同步高亮并切属性面板；点空白、按 Esc 取消选中回到工作流设置', async () => {
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())

    // 默认选中第一个自建阶段（写代码 = 下标 1 = 列表第 2 项）
    expect(cardOf('写代码')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: '阶段 写代码，智能体' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('写代码')
    expect(screen.queryByRole('region', { name: '工作流设置' })).not.toBeInTheDocument()

    // 点卡片：高亮与属性面板一起切到评审
    fireEvent.click(cardOf('评审'))
    expect(cardOf('评审')).toHaveAttribute('aria-current', 'true')
    expect(cardOf('写代码')).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('button', { name: '阶段 评审，智能体闸门' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('评审')

    // 点列表项：高亮与属性面板切到交付
    fireEvent.click(screen.getByRole('button', { name: '阶段 交付，交给用户' }))
    expect(cardOf('交付')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('阶段4名称')).toHaveValue('交付')

    // 内置阶段：名称只读、没有删除入口
    fireEvent.click(screen.getByRole('button', { name: '阶段 待办，不交接，内置' }))
    expect(screen.getByLabelText('阶段1名称')).toHaveValue('待办')
    expect(screen.getByLabelText('阶段1名称')).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()

    // 点画布空白：取消选中，属性面板换成工作流设置
    await user.click(screen.getByRole('region', { name: '阶段画布' }))
    expect(cardOf('待办')).not.toHaveAttribute('aria-current')
    expect(screen.queryByLabelText('阶段1名称')).not.toBeInTheDocument()
    const settings = screen.getByRole('region', { name: '工作流设置' })
    expect(within(settings).getByRole('heading', { name: '工作流设置' })).toBeInTheDocument()
    expect(within(settings).getByLabelText('工作流名称')).toHaveValue('研发交付')
    expect(within(settings).getByLabelText('工作流描述')).toHaveValue('日常交付')

    // 点卡片选中后按 Esc 同样回到工作流设置
    fireEvent.click(cardOf('写代码'))
    expect(screen.getByLabelText('阶段2名称')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByLabelText('阶段2名称')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: '工作流设置' })).toBeInTheDocument()

    // 非 Esc 键、已被 preventDefault 的 Esc 都不清选中
    fireEvent.click(cardOf('写代码'))
    expect(screen.getByLabelText('阶段2名称')).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('阶段2名称')).toBeInTheDocument()
    act(() => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      event.preventDefault()
      window.dispatchEvent(event)
    })
    expect(screen.getByLabelText('阶段2名称')).toBeInTheDocument()

    // 下拉浮层打开时 Esc 只关浮层，不清选中
    await user.click(screen.getByRole('combobox', { name: '阶段2类型' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByLabelText('阶段2名称')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    // 删除确认弹窗打开时 Esc 不清选中
    await user.click(screen.getByRole('button', { name: '删除' }))
    expect(screen.getByRole('dialog', { name: '删除阶段' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByLabelText('阶段2名称')).toBeInTheDocument()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }))
  })

  it('未选中时显示工作流设置：顶部标题只读跟随草稿，选中阶段切回阶段设置', async () => {
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())

    // 默认选中写代码：顶部显示工作流名称标题，但没有任何名称/描述输入
    const toolbar = screen.getByRole('toolbar', { name: '画布工具条' })
    expect(within(toolbar).getByRole('heading', { name: '研发交付' })).toBeInTheDocument()
    expect(within(toolbar).queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('写代码')

    // 取消选中后右侧出现工作流设置，可改名称与描述；顶部标题实时跟随
    await user.click(screen.getByRole('region', { name: '阶段画布' }))
    const settings = screen.getByRole('region', { name: '工作流设置' })
    const name = within(settings).getByLabelText('工作流名称')
    const description = within(settings).getByLabelText('工作流描述')
    expect(name).toHaveValue('研发交付')
    expect(description).toHaveValue('日常交付')
    await user.clear(name)
    await user.type(name, '新流程')
    expect(within(toolbar).getByRole('heading', { name: '新流程' })).toBeInTheDocument()
    await user.clear(description)
    await user.type(description, '新描述')
    expect(description).toHaveValue('新描述')

    // 选回阶段：右栏切回阶段设置，工作流设置暂时隐藏
    fireEvent.click(cardOf('评审'))
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('评审')
    expect(screen.queryByRole('region', { name: '工作流设置' })).not.toBeInTheDocument()

    // 选回后再取消：草稿里的名称与描述仍在
    await user.click(screen.getByRole('region', { name: '阶段画布' }))
    expect(workflowField('工作流名称')).toHaveValue('新流程')
    expect(workflowField('工作流描述')).toHaveValue('新描述')
  }, 30_000)
})

describe('工作流画布：增删、排序与出口编辑', () => {
  it('添加阶段：悬浮按钮插在选中阶段之后并选中；画布空白双击仍追加到自建阶段末尾；卡片/终端双击不添加', async () => {
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())
    const canvas = screen.getByRole('region', { name: '阶段画布' })
    const toolbar = screen.getByRole('toolbar', { name: '画布工具条' })
    const names = (): string[] =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).map(
        (card) => card.dataset.stageName ?? '',
      )

    // 画布内的悬浮「添加阶段」：工具条与左侧列表里不再有添加入口
    expect(within(toolbar).queryByRole('button', { name: '添加阶段' })).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: '阶段列表侧栏' })).not.toBeInTheDocument()
    const add = within(canvas).getByRole('button', { name: '添加阶段' })
    // 默认选中「写代码」（下标 1）：新阶段插在它后面（下标 2），并自动展开
    await user.click(add)
    expect(names()).toEqual([
      '待办',
      '写代码',
      '阶段4',
      '评审',
      '交付',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(screen.getByRole('button', { name: '阶段 阶段4，不交接' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('阶段4')
    expect(cardOf('阶段4')).toHaveAttribute('aria-current', 'true')

    // 再点一次：此时选中阶段4，新阶段插在它后面
    await user.click(within(canvas).getByRole('button', { name: '添加阶段' }))
    expect(names()).toEqual([
      '待办',
      '写代码',
      '阶段4',
      '阶段5',
      '评审',
      '交付',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(screen.getByRole('button', { name: '阶段 阶段5，不交接' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.getByLabelText('阶段4名称')).toHaveValue('阶段5')

    // 画布空白双击：不跟随选中位置，仍追加到自建阶段末尾并选中
    fireEvent.doubleClick(canvas)
    expect(names()).toEqual([
      '待办',
      '写代码',
      '阶段4',
      '阶段5',
      '评审',
      '交付',
      '阶段6',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(screen.getByRole('button', { name: '阶段 阶段6，不交接' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.getByLabelText('阶段7名称')).toHaveValue('阶段6')

    // 双击卡片或悬浮按钮都不额外添加
    fireEvent.doubleClick(cardOf('评审'))
    fireEvent.doubleClick(within(canvas).getByRole('button', { name: '添加阶段' }))
    expect(names()).toHaveLength(10)
  })

  it('选中待办时插到自建区块开头；选中尾部内置或未选中时插到自建区块末尾；出口下标随插入点顺延', async () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent', exits: { done: 'B' } },
      { name: 'B', entryMode: 'agent' },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedCanvasViews(kernel, [wf])
    const user = userEvent.setup()
    renderCanvas(wf)
    const canvas = screen.getByRole('region', { name: '阶段画布' })
    // 增删阶段会重挂载画布，每次重新取按钮，避免点到旧节点
    const add = () => within(canvas).getByRole('button', { name: '添加阶段' })
    const names = (): string[] =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).map(
        (card) => card.dataset.stageName ?? '',
      )

    // 选中待办：新阶段插在自建区块开头（待办之后、A 之前）；A 指向 B 的下标从 2 顺延到 3
    fireEvent.click(cardOf('待办'))
    await user.click(add())
    expect(names()).toEqual(['待办', '阶段3', 'A', 'B', '已阻塞', '已完成', '已取消'])
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-target', 'B')

    // 选中尾部内置「已阻塞」：无法插到它后面，落在自建区块末尾（已阻塞之前）
    fireEvent.click(cardOf('已阻塞'))
    await user.click(add())
    expect(names()).toEqual(['待办', '阶段3', 'A', 'B', '阶段4', '已阻塞', '已完成', '已取消'])

    // 未选中（Esc）：同样落在自建区块末尾
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('region', { name: '工作流设置' })).toBeInTheDocument()
    await user.click(add())
    expect(names()).toEqual([
      '待办',
      '阶段3',
      'A',
      'B',
      '阶段4',
      '阶段5',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(screen.getByLabelText('阶段6名称')).toHaveValue('阶段5')
  })

  it('删除自建阶段：确认提示会清掉指向它的出口；确认后删除、清空并重映射相关出口；内置无删除入口', async () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent', exits: { done: 'B' } },
      { name: 'B', entryMode: 'agent', exits: { done: 'C' } },
      { name: 'C', entryMode: 'agent', exits: { errored: 'A' } },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedCanvasViews(kernel, [wf])
    kernel.onDispatch((() => ({ facts: [], value: null })) as never)
    const user = userEvent.setup()
    const { onDirtyChange } = renderCanvas(wf)

    // 初始连线：A 完成 → B（实线），B 完成 → C（实线），C 出错 → A（虚线），连线都不叠文字
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-target', 'B')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-dashed', 'false')
    expect(edgeOf('s2:done')).toHaveAttribute('data-edge-target', 'C')
    expect(edgeOf('s3:errored')).toHaveAttribute('data-edge-target', 'A')
    expect(edgeOf('s3:errored')).toHaveAttribute('data-edge-dashed', 'true')
    expect(edgeOf('s3:errored')?.textContent).toBe('')

    // 选中 B：删除前先确认并说明会清掉指向它的出口；取消则保留
    fireEvent.click(screen.getByRole('button', { name: '阶段 B，智能体' }))
    await user.click(screen.getByRole('button', { name: '删除' }))
    const dialog = screen.getByRole('dialog', { name: '删除阶段' })
    expect(dialog).toHaveTextContent('删除阶段「B」会清掉指向它的出口，且不可撤销。')
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '阶段 B，智能体' })).toHaveTextContent('B')

    // 确认删除 B：A 的完成出口清空（不静默指到 C），C 的出错出口仍然指向 A 且下标前移
    await user.click(screen.getByRole('button', { name: '删除' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).map(
        (card) => card.dataset.stageName,
      ),
    ).toEqual(['待办', 'A', 'C', '已阻塞', '已完成', '已取消'])
    expect(edgeOf('s1:done')).toBeNull()
    expect(edgeOf('s2:done')).toBeNull()
    expect(edgeOf('s3:errored')).toHaveAttribute('data-edge-target', 'A')
    // 删除后选中项落在被删位置（现在那里是 C）
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('C')

    // A 的完成出口变成未指定：保存前拦住并定位到出口小节；重选 C 后可保存且下标是删除后的新下标
    fireEvent.click(screen.getByRole('button', { name: '阶段 A，智能体' }))
    expect(screen.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toHaveTextContent(
      '选择阶段',
    )
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('「A」的流转目标还没选，请选择目标阶段')).toBeInTheDocument()
    expect(screen.getByText('出口', { selector: '[data-stage-section="exit"]' })).toHaveFocus()
    expect(kernel.dispatched).toHaveLength(0)

    await choose(user, '阶段2完成时目标阶段', 'C')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    const command = kernel.dispatched[0] as { type: string; input: WorkflowInput }
    expect(command.type).toBe('workflow.update')
    const savedA = command.input.stages.find((stage) => stage.name === 'A')
    expect(savedA?.exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 2 }])
    const savedC = command.input.stages.find((stage) => stage.name === 'C')
    expect(savedC?.exits).toEqual([{ on: 'errored', do: 'goto', stageIndex: 1 }])
    expect(onDirtyChange).toHaveBeenCalledWith(true)

    // 内置阶段没有删除入口
    fireEvent.click(screen.getByRole('button', { name: '阶段 待办，不交接，内置' }))
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()
  }, 30_000)

  it('选中阶段后用卡片右侧操作条上移/下移（含键盘）调整顺序：顺序变化、出口重映射且选中跟随', async () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent', exits: { done: 'B' } },
      { name: 'B', entryMode: 'agent' },
      { name: 'C', entryMode: 'agent', exits: { done: 'A' } },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedCanvasViews(kernel, [wf])
    kernel.onDispatch((() => ({ facts: [], value: null })) as never)
    const user = userEvent.setup()
    renderCanvas(wf)

    const card = (name: string): HTMLElement =>
      screen.getByRole('button', { name: new RegExp(`^阶段 ${name}，`) })

    // 未选中阶段时属性面板显示工作流设置，且不再有「顺序」小节或排序按钮
    await user.click(screen.getByRole('region', { name: '阶段画布' }))
    expect(screen.getByRole('region', { name: '工作流设置' })).toBeInTheDocument()
    expect(screen.queryByText('顺序')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /^(阶段\d+|上移阶段|下移阶段)/ }),
    ).not.toBeInTheDocument()

    // 键盘在卡片上回车选中 A
    card('A').focus()
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('A')
    expect(screen.getByRole('button', { name: '上移阶段 A' })).toBeDisabled()
    expect(screen.queryByText('已在最前')).not.toBeInTheDocument()

    // 卡片右侧操作条「下移」键盘回车：A 挪到 B 后，选中跟随到下标 2
    const moveDown = screen.getByRole('button', { name: '下移阶段 A' })
    moveDown.focus()
    await user.keyboard('{Enter}')
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).map(
        (element) => element.dataset.stageName,
      ),
    ).toEqual(['待办', 'B', 'A', 'C', '已阻塞', '已完成', '已取消'])
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('A')
    expect(card('A')).toHaveAttribute('aria-current', 'true')
    // 出口按新下标重映射：A 完成目标原 B 现下标 1；C 完成目标原 A 现下标 2
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-target', 'B')
    expect(edgeOf('s3:done')).toHaveAttribute('data-edge-target', 'A')

    // 点「上移」回到原位，再点「下移」挪回去（同时覆盖按钮点击路径）
    await user.click(screen.getByRole('button', { name: '上移阶段 A' }))
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('A')
    await user.click(screen.getByRole('button', { name: '下移阶段 A' }))
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('A')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    const command = kernel.dispatched[0] as { input: WorkflowInput }
    const stages = command.input.stages
    expect(stages.map((stage) => stage.name)).toEqual([
      '待办',
      'B',
      'A',
      'C',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(stages[2].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 1 }])
    expect(stages[3].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 2 }])
  })

  it('选中卡片右侧操作条提供 + / 上移 / 下移 / 删除图标，未选中与内置阶段不显示；缩放条不触发添加', () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent' },
      { name: 'B', entryMode: 'agent' },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedCanvasViews(kernel, [wf])
    renderCanvas(wf)

    const stageOrder = (): Array<string | undefined> =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).map(
        (element) => element.dataset.stageName,
      )
    const fullOrder = ['待办', 'A', 'B', '已阻塞', '已完成', '已取消']

    // 默认选中第一个自建阶段 A：上移到头禁用、下移可用；未选中卡片不显示操作图标
    expect(screen.getByRole('button', { name: '上移阶段 A' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下移阶段 A' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: '下移阶段 B' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '删除阶段 待办' })).not.toBeInTheDocument()

    // 卡片右侧操作条「下移」调整顺序，选中跟随并触发重映射
    fireEvent.click(screen.getByRole('button', { name: '下移阶段 A' }))
    expect(stageOrder()).toEqual(['待办', 'B', 'A', '已阻塞', '已完成', '已取消'])
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('A')
    expect(screen.getByRole('button', { name: '下移阶段 A' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '上移阶段 A' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '上移阶段 A' }))
    expect(stageOrder()).toEqual(fullOrder)

    // 卡片右侧操作条「删除」进入二次确认，取消保留原阶段
    fireEvent.click(screen.getByRole('button', { name: '删除阶段 A' }))
    const dialog = screen.getByRole('dialog', { name: '删除阶段' })
    expect(dialog).toHaveTextContent('删除阶段「A」会清掉指向它的出口，且不可撤销。')
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(stageOrder()).toEqual(fullOrder)

    // 选中内置阶段不显示卡片操作图标
    fireEvent.click(screen.getByRole('button', { name: '阶段 待办，不交接，内置' }))
    expect(screen.queryByRole('button', { name: '上移阶段 待办' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '删除阶段 待办' })).not.toBeInTheDocument()

    // 右下缩放条可操作，点击与双击空白工具栏都不添加阶段
    const zoom = screen.getByRole('group', { name: '画布缩放' })
    fireEvent.click(within(zoom).getByRole('button', { name: '缩小' }))
    fireEvent.click(within(zoom).getByRole('button', { name: '放大' }))
    fireEvent.click(within(zoom).getByRole('button', { name: '适应画布' }))
    fireEvent.doubleClick(zoom)
    fireEvent.doubleClick(screen.getByRole('toolbar', { name: '画布操作' }))
    expect(stageOrder()).toEqual(fullOrder)
  })

  it('选中卡片右侧操作条「+」在当前阶段下方插入新阶段并选中，出口目标下标顺延', () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent', exits: { done: 'B' } },
      { name: 'B', entryMode: 'agent' },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedCanvasViews(kernel, [wf])
    renderCanvas(wf)
    const stageOrder = (): Array<string | undefined> =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).map(
        (element) => element.dataset.stageName,
      )

    // 默认选中第一个自建阶段 A：右侧操作条第 1 个图标在当前阶段下方插入
    fireEvent.click(screen.getByRole('button', { name: '在 A 下方插入阶段' }))
    expect(stageOrder()).toEqual(['待办', 'A', '阶段3', 'B', '已阻塞', '已完成', '已取消'])
    // 新阶段被选中并自动展开；操作条移到新阶段，A 不再显示操作条
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('阶段3')
    expect(screen.getByRole('button', { name: '在 阶段3 下方插入阶段' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '在 A 下方插入阶段' })).not.toBeInTheDocument()
    // A 的完成出口原指向 B（下标 2），插入后顺延到下标 3，仍指向 B
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-target', 'B')

    // 连续点新阶段自己的「+」：插在它下方，命名顺延为 阶段4
    fireEvent.click(screen.getByRole('button', { name: '在 阶段3 下方插入阶段' }))
    expect(stageOrder()).toEqual(['待办', 'A', '阶段3', '阶段4', 'B', '已阻塞', '已完成', '已取消'])
    expect(screen.getByLabelText('阶段4名称')).toHaveValue('阶段4')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-target', 'B')
    // 同一时刻只有选中自建阶段显示操作条（内置阶段与未选中卡片没有「+」）
    expect(screen.getAllByRole('button', { name: /^在 .* 下方插入阶段$/ })).toHaveLength(1)
  })

  it('出口编辑立即重画连线：正向实线、出错虚线，选回默认恢复默认出口，同阶段不同触发键互不影响', async () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent' },
      { name: 'B', entryMode: 'agent' },
      { name: 'C', entryMode: 'agent' },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedCanvasViews(kernel, [wf])
    const user = userEvent.setup()
    renderCanvas(wf)

    // 初始两条都是默认出口：完成去下一阶段（实线），出错去已阻塞（虚线），都不叠文字
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-target', 'B')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-kind', 'default-success')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-dashed', 'false')
    expect(edgeOf('s1:done')?.textContent).toBe('')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-target', '已阻塞')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-kind', 'default-failure')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-dashed', 'true')

    // 完成 → 进入指定阶段 → 选 C：立即出现显式实线，默认出口消失；出错仍保持默认虚线
    fireEvent.click(screen.getByRole('button', { name: '阶段 A，智能体' }))
    await choose(user, '阶段2完成时去向', '进入指定阶段')
    expect(edgeOf('s1:done')).toBeNull()
    expect(screen.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toHaveTextContent(
      '选择阶段',
    )
    await choose(user, '阶段2完成时目标阶段', 'C')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-target', 'C')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-kind', 'explicit')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-dashed', 'false')
    expect(edgeOf('s1:done')?.textContent).toBe('')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-target', '已阻塞')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-dashed', 'true')

    // 再给出错选 B：两条各自独立（出错仍画虚线）；把完成改回默认只影响完成那条
    await choose(user, '阶段2出错时去向', '进入指定阶段')
    await choose(user, '阶段2出错时目标阶段', 'B')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-target', 'B')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-kind', 'explicit')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-dashed', 'true')
    expect(edgeOf('s1:errored')?.textContent).toBe('')
    await choose(user, '阶段2完成时去向', '下一阶段')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-target', 'B')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-kind', 'default-success')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-dashed', 'false')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-target', 'B')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-kind', 'explicit')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-dashed', 'true')
    expect(screen.queryByRole('combobox', { name: '阶段2完成时目标阶段' })).not.toBeInTheDocument()
  })
})

describe('工作流画布：草稿、保存与校验', () => {
  it('取消丢弃草稿并通知外层；编辑与保存时草稿变化通知 dirty 状态', async () => {
    const user = userEvent.setup()
    const { onCancel, onDirtyChange, unmount } = renderCanvas(editableWorkflow())
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)

    await user.clear(workflowField('工作流名称'))
    await user.type(workflowField('工作流名称'), '改过的名字')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    expect(kernel.dispatched).toHaveLength(0)

    // 取消只是通知外层丢弃，不自行落库
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(kernel.dispatched).toHaveLength(0)
    unmount()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('新建保存：调用 workflow.create 提交去空白后的草稿，成功后交给 onCreated；返回值为空也恢复可保存', async () => {
    seedCanvasViews(kernel, [])
    let created: WorkflowWithStages | null = null
    const handler = vi.fn((command: { type: string; input: WorkflowInput }) => {
      if (command.type !== 'workflow.create') return { facts: [], value: null }
      created = {
        ...workflowOf(
          command.input.stages.map((stage) => ({
            name: stage.name,
            entryMode: stage.entryMode,
            builtin: stage.builtin ?? null,
            agentId: stage.agentId ?? null,
            judge: stage.judge ?? null,
            exits: Object.fromEntries(
              (stage.exits ?? []).flatMap((exit) =>
                exit.do === 'goto' && exit.stageIndex != null
                  ? [[exit.on, command.input.stages[exit.stageIndex]?.name ?? 'missing']]
                  : [],
              ),
            ) as StageSpec['exits'],
          })),
          command.input.name,
        ),
        id: 'w-new',
        description: command.input.description ?? '',
      }
      return { facts: [], value: created }
    })
    kernel.onDispatch(handler as never)
    const user = userEvent.setup()
    const { onCreated, onDirtyChange, unmount } = renderCanvas(null, { workflowId: null })

    await user.type(workflowField('工作流名称'), '  新流程  ')
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    await user.clear(screen.getByLabelText('阶段2名称'))
    await user.type(screen.getByLabelText('阶段2名称'), '  写代码  ')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
    expect(kernel.dispatched).toHaveLength(1)
    const command = kernel.dispatched[0] as { type: string; input: WorkflowInput }
    expect(command.type).toBe('workflow.create')
    expect(command.input.name).toBe('新流程')
    expect(command.input.stages.map((stage) => stage.name)).toEqual([
      '待办',
      '写代码',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(created).not.toBeNull()
    expect(onCreated).toHaveBeenCalledWith(created)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
    unmount()

    // 创建命令返回值是 null：不调 onCreated，但草稿已按提交内容归一（基线一致、不再脏）
    kernel.setView('workflows.all', undefined, [])
    kernel.onDispatch((() => ({ facts: [], value: null })) as never)
    const second = renderCanvas(null, { workflowId: null })
    await user.type(workflowField('工作流名称'), '第二条')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(2))
    expect(second.onCreated).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
    expect(workflowField('工作流名称')).toHaveValue('第二条')
  }, 30_000)

  it('既有工作流保存：保存前重查 workflows.all 并过滤掉草稿里已删阶段；成功后留在画布并采用返回值', async () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent', exits: { done: 'C' } },
      { name: 'B', entryMode: 'agent' },
      { name: 'C', entryMode: 'agent' },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedCanvasViews(kernel, [wf])
    let updateCommand: WorkflowInput | null = null
    kernel.onDispatch(((command: { type: string; id?: string; input: WorkflowInput }) => {
      if (command.type !== 'workflow.update') return { facts: [], value: null }
      updateCommand = command.input
      return { facts: [], value: null }
    }) as never)
    const user = userEvent.setup()
    const { unmount } = renderCanvas(wf)

    // 本地先改描述
    await user.clear(workflowField('工作流描述'))
    await user.type(workflowField('工作流描述'), '本地改动')

    // 别处并发把 B（s2）删掉了：视图重查能看到最新定义（其余阶段保留原 id）
    const latest: WorkflowWithStages = {
      ...wf,
      stages: wf.stages.filter((stage) => stage.name !== 'B'),
    }
    kernel.setView('workflows.all', undefined, [latest])
    const beforeQueries = kernel.queries.length
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updateCommand).not.toBeNull())

    // 确实绕过缓存重查了一次 workflows.all，并把已删的 B 过滤掉、目标下标按剩余阶段重映射
    const queries = kernel.queries.slice(beforeQueries)
    expect(queries).toContainEqual({ view: 'workflows.all', params: undefined })
    expect(kernel.dispatched).toHaveLength(1)
    const sent = updateCommand as unknown as WorkflowInput
    expect(sent.description).toBe('本地改动')
    expect(sent.stages.map((stage) => stage.name)).toEqual([
      '待办',
      'A',
      'C',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(sent.stages[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 2 }])

    // 返回值是 null：用过滤后的输入作为新基线，草稿保留且不再脏
    const alert = screen.queryByRole('alert')
    expect(alert).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
    expect(workflowField('工作流描述')).toHaveValue('本地改动')
    unmount()
  }, 30_000)

  it('既有工作流保存：返回实体时采用返回定义并夹住选中；查询失败时按原草稿提交', async () => {
    const wf = editableWorkflow()
    seedCanvasViews(kernel, [wf])
    const returned: WorkflowWithStages = {
      ...editableWorkflow(),
      name: '服务端归一名称',
      stages: editableWorkflow().stages.filter((stage) => stage.name !== '交付'),
    }
    let dispatchedInput: WorkflowInput | null = null
    kernel.onDispatch(((command: { type: string; input: WorkflowInput }) => {
      if (command.type !== 'workflow.update') return { facts: [], value: null }
      dispatchedInput = command.input
      return { facts: [], value: returned }
    }) as never)
    const user = userEvent.setup()
    const { unmount } = renderCanvas(wf)

    // 先选中最后的已取消（下标 5? editable 是 6），返回值只有 5 个阶段，选中应被夹到最后一个
    fireEvent.click(screen.getByRole('button', { name: '阶段 已取消，不交接，内置' }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(dispatchedInput).not.toBeNull())
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '服务端归一名称' })).toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: '阶段 已取消，不交接，内置' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.queryByLabelText('阶段7名称')).not.toBeInTheDocument()
    unmount()

    // 查询失败：不拦保存，按草稿原样提交
    kernel.setView('workflows.all', undefined, [wf])
    const second = renderCanvas(wf)
    await user.clear(workflowField('工作流描述'))
    await user.type(workflowField('工作流描述'), '查询挂了也要保存')
    kernel.failView('workflows.all', undefined, '查询挂了')
    dispatchedInput = null
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(dispatchedInput).not.toBeNull())
    const sent = dispatchedInput as unknown as WorkflowInput
    expect(sent.stages).toHaveLength(7)
    expect(sent.description).toBe('查询挂了也要保存')
    expect(second.onCreated).not.toHaveBeenCalled()
  }, 30_000)

  it('保存失败：错误显示在工具条下方、草稿保留、按钮恢复可点', async () => {
    const wf = editableWorkflow()
    seedCanvasViews(kernel, [wf])
    kernel.onDispatch((() => {
      throw new Error('磁盘写不进去')
    }) as never)
    const user = userEvent.setup()
    renderCanvas(wf)

    await user.clear(workflowField('工作流名称'))
    await user.type(workflowField('工作流名称'), '不许丢')
    await user.click(screen.getByRole('button', { name: '保存' }))

    const alert = await screen.findByText('保存失败：磁盘写不进去')
    expect(alert).toBeInTheDocument()
    const toolbar = screen.getByRole('toolbar', { name: '画布工具条' })
    expect(toolbar.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(workflowField('工作流名称')).toHaveValue('不许丢')
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
  })

  it('校验定位：空名称聚焦名称框；出口不能指向自己并切到出口小节；校验失败不提交', async () => {
    const user = userEvent.setup()
    const first = renderCanvas(null, { workflowId: null })
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('工作流名称必填')).toBeInTheDocument()
    await waitFor(() => expect(workflowField('工作流名称')).toHaveFocus())
    expect(kernel.dispatched).toHaveLength(0)
    first.unmount()

    seedCanvasViews(kernel)
    renderCanvas(editableWorkflow())
    fireEvent.click(screen.getByRole('button', { name: '阶段 写代码，智能体' }))
    await choose(user, '阶段2完成时去向', '进入指定阶段')
    await choose(user, '阶段2完成时目标阶段', '写代码')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('「写代码」的流转目标不能指向自己')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '阶段 写代码，智能体' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.getByText('出口', { selector: '[data-stage-section="exit"]' })).toHaveFocus()
    expect(kernel.dispatched).toHaveLength(0)
  }, 30_000)

  it('关闭/刷新标签页前：仅在有未保存改动时拦截 beforeunload', async () => {
    const user = userEvent.setup()
    const { unmount } = renderCanvas(editableWorkflow())

    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)

    await user.type(workflowField('工作流描述'), '改动')
    const dirtyEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirtyEvent)
    expect(dirtyEvent.defaultPrevented).toBe(true)

    unmount()
    const afterUnmount = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(afterUnmount)
    expect(afterUnmount.defaultPrevented).toBe(false)
  })
})

/** 在 jsdom 里模拟按住卡片拖两段再松手，验证卡片拖不动 */
function attemptDragCard(name: string, dx: number, dy: number): void {
  const node = cardOf(name).closest('.react-flow__node') as HTMLElement
  node.getBoundingClientRect = () => ({
    x: 100,
    y: 100,
    left: 100,
    top: 100,
    right: 324,
    bottom: 256,
    width: 224,
    height: 156,
    toJSON: () => ({}),
  })
  const send = (type: string, target: EventTarget, init: MouseEventInit): void => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
    Object.defineProperty(event, 'view', { value: window })
    act(() => {
      target.dispatchEvent(event)
    })
  }
  // 节点带 nopan：按住卡片不会冒泡成画布平移，也不触发节点拖动
  send('mousedown', node, { button: 0, buttons: 1, clientX: 150, clientY: 130 })
  send('mousemove', window, { button: 0, buttons: 1, clientX: 200, clientY: 170 })
  send('mousemove', window, { button: 0, buttons: 1, clientX: 200 + dx, clientY: 170 + dy })
  send('mouseup', window, { button: 0, buttons: 0, clientX: 200 + dx, clientY: 170 + dy })
}

function nodePosition(name: string): { x: number; y: number } {
  const node = cardOf(name).closest('.react-flow__node') as HTMLElement
  const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(node.style.transform)
  if (match === null) throw new Error(`unexpected transform: ${node.style.transform}`)
  return { x: Number(match[1]), y: Number(match[2]) }
}

describe('工作流画布：固定自动布局与禁止拖动', () => {
  it('主列自待办、自建阶段向下；底部并排已完成/已取消且整组居中；已阻塞在右侧与主流程垂直居中', () => {
    renderCanvas(editableWorkflow())
    // 主流程右缘：已取消右缘 136 + 224 = 360；右侧旁路再隔 96
    const exceptionX = 360 + 96
    expect(nodePosition('待办')).toEqual({ x: 0, y: 0 })
    expect(nodePosition('写代码')).toEqual({ x: 0, y: 160 })
    expect(nodePosition('评审')).toEqual({ x: 0, y: 320 })
    expect(nodePosition('交付')).toEqual({ x: 0, y: 480 })
    expect(nodePosition('已完成')).toEqual({ x: -136, y: 640 })
    expect(nodePosition('已取消')).toEqual({ x: 136, y: 640 })
    expect(nodePosition('已阻塞')).toEqual({ x: exceptionX, y: 320 })
    expect(document.querySelector('[data-terminal-node]')).toBeNull()
  })

  it('所有卡片都不可拖动：拖拽不改位置、不写存储、不标脏，旧手工坐标键被忽略', async () => {
    window.localStorage.setItem(
      'workbench.canvas-positions:w1',
      JSON.stringify({ s1: { x: 480, y: 96 }, 'builtin:done': { x: 10, y: 10 } }),
    )
    const { onDirtyChange, unmount } = renderCanvas(editableWorkflow())
    expect(document.querySelectorAll('.react-flow__node.draggable')).toHaveLength(0)
    expect(nodePosition('写代码')).toEqual({ x: 0, y: 160 })
    expect(nodePosition('评审')).toEqual({ x: 0, y: 320 })
    expect(nodePosition('已完成')).toEqual({ x: -136, y: 640 })
    expect(nodePosition('已阻塞')).toEqual({ x: 456, y: 320 })
    expect(nodePosition('已取消')).toEqual({ x: 136, y: 640 })
    const keysBefore = Object.keys(window.localStorage)

    attemptDragCard('写代码', 70, 50)
    attemptDragCard('待办', 70, 50)
    expect(nodePosition('写代码')).toEqual({ x: 0, y: 160 })
    expect(nodePosition('待办')).toEqual({ x: 0, y: 0 })
    expect(Object.keys(window.localStorage)).toEqual(keysBefore)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)

    // 新建草稿里新增阶段同样不可拖、不写存储
    unmount()
    window.localStorage.clear()
    const user = userEvent.setup()
    renderCanvas(null, { workflowId: null })
    await user.click(
      within(screen.getByRole('region', { name: '阶段画布' })).getByRole('button', {
        name: '添加阶段',
      }),
    )
    expect(nodePosition('阶段1')).toEqual({ x: 0, y: 160 })
    attemptDragCard('阶段1', 70, 50)
    expect(nodePosition('阶段1')).toEqual({ x: 0, y: 160 })
    expect(window.localStorage.length).toBe(0)
  })

  it('排序后仍按固定自动布局重排，不依赖手工坐标', async () => {
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())
    await user.click(screen.getByRole('button', { name: '下移阶段 写代码' }))
    expect(nodePosition('写代码')).toEqual({ x: 0, y: 320 })
    expect(nodePosition('评审')).toEqual({ x: 0, y: 160 })
    expect(nodePosition('已阻塞')).toEqual({ x: 456, y: 320 })
    expect(nodePosition('已完成')).toEqual({ x: -136, y: 640 })
    expect(nodePosition('已取消')).toEqual({ x: 136, y: 640 })
    expect(window.localStorage.length).toBe(0)
  })
})

describe('工作流画布：可访问名、选中态与 Esc', () => {
  it('卡片、出口手柄与排序按钮有可访问名；卡片可回车选中；Esc 被消费并取消选中', async () => {
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())

    // 卡片：角色为按钮，阶段名 + 类别，内置另带「内置」；选中态用 aria-current 可被读屏识别
    expect(cardOf('写代码')).toHaveAttribute('aria-label', '阶段 写代码，智能体')
    expect(cardOf('待办')).toHaveAttribute('aria-label', '阶段 待办，不交接，内置')
    expect(cardOf('写代码')).toHaveAttribute('aria-current', 'true')
    expect(cardOf('评审')).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('button', { name: '阶段 写代码，智能体' })).toBe(cardOf('写代码'))
    expect(screen.getByRole('button', { name: '阶段 待办，不交接，内置' })).toBe(cardOf('待办'))
    expect(screen.getByRole('button', { name: '阶段 评审，智能体闸门' })).toBe(cardOf('评审'))
    expect(screen.getByRole('button', { name: '阶段 交付，交给用户' })).toBe(cardOf('交付'))

    // 出口手柄按触发键命名；选中卡片右侧操作条的排序图标有可访问名
    expect(screen.getByLabelText('写代码 完成出口')).toBeInTheDocument()
    expect(screen.getByLabelText('写代码 出错出口')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '上移阶段 写代码' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下移阶段 写代码' })).toBeEnabled()

    // 键盘在卡片上回车选中另一阶段，再按 Esc：事件被消费（不会触发出栈离开），回到工作流设置
    const row3 = screen.getByRole('button', { name: '阶段 评审，智能体闸门' })
    row3.focus()
    await user.keyboard('{Enter}')
    expect(row3).toHaveAttribute('aria-current', 'true')
    expect(cardOf('评审')).toHaveAttribute('aria-current', 'true')
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      window.dispatchEvent(escape)
    })
    expect(escape.defaultPrevented).toBe(true)
    expect(screen.queryByLabelText('阶段3名称')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: '工作流设置' })).toBeInTheDocument()

    // Space 同样选中卡片；其它按键不改变选中
    const delivery = cardOf('交付')
    delivery.focus()
    await user.keyboard('a')
    expect(delivery).not.toHaveAttribute('aria-current')
    await user.keyboard(' ')
    expect(delivery).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('阶段4名称')).toHaveValue('交付')
  })

  it('只用键盘：画布添加阶段、属性面板删除并确认，Esc 只取消选中', async () => {
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())
    const canvas = screen.getByRole('region', { name: '阶段画布' })
    const add = within(canvas).getByRole('button', { name: '添加阶段' })
    add.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: '阶段 阶段4，不交接' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('阶段4')

    // 聚焦属性面板的删除按钮回车打开二次确认；再键盘确认删除
    const remove = screen.getByRole('button', { name: '删除' })
    remove.focus()
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog', { name: '删除阶段' })
    expect(dialog).toHaveTextContent('删除阶段「阶段4」会清掉指向它的出口，且不可撤销。')
    const confirm = within(dialog).getByRole('button', { name: '删除' })
    confirm.focus()
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // 被删的是刚加在「写代码」后面的阶段4，选中落到原位置的下一个阶段「评审」
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('评审')
    // 内置阶段没有删除入口
    const blocked = screen.getByRole('button', { name: '阶段 已阻塞，不交接，内置' })
    blocked.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('阶段5名称')).toHaveValue('已阻塞')
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('region', { name: '工作流设置' })).toBeInTheDocument()
  })

  it('只用键盘：卡片选中阶段、卡片右侧操作条上移 / 下移调顺序并配置各触发键出口', async () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent' },
      { name: 'B', entryMode: 'agent' },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedCanvasViews(kernel, [wf])
    const user = userEvent.setup()
    renderCanvas(wf)

    // 卡片聚焦回车选中 B
    const rowB = screen.getByRole('button', { name: '阶段 B，智能体' })
    rowB.focus()
    expect(rowB).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('B')

    // 卡片右侧操作条「上移」键盘回车：B 回到 A 前，选中跟随
    const moveUp = screen.getByRole('button', { name: '上移阶段 B' })
    moveUp.focus()
    expect(moveUp).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: '阶段 B，智能体' })).toHaveTextContent('B')
    expect(screen.getByRole('button', { name: '阶段 A，智能体' })).toHaveTextContent('A')
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('B')

    // 完成时去向：默认 → 进入指定阶段 → 选 A → 停在这里等人 → 回默认（不再有「结束」选项）
    const doneTo = screen.getByRole('combobox', { name: '阶段2完成时去向' })
    doneTo.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: '结束' })).not.toBeInTheDocument()
    await user.keyboard('{ArrowDown}{Enter}')
    expect(screen.getByRole('combobox', { name: '阶段2完成时去向' })).toHaveTextContent(
      '进入指定阶段',
    )
    const target = screen.getByRole('combobox', { name: '阶段2完成时目标阶段' })
    target.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('listbox')
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(screen.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toHaveTextContent('A')
    expect(edgeOf('s2:done')).toHaveAttribute('data-edge-target', 'A')
    expect(edgeOf('s2:done')).toHaveAttribute('data-edge-dashed', 'false')

    // 修改为「停在这里等人」→ 不画线只留等待标签
    const doneToAgain = screen.getByRole('combobox', { name: '阶段2完成时去向' })
    doneToAgain.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('listbox')
    await user.keyboard('{End}{Enter}')
    expect(edgeOf('s2:done')).toBeNull()
    expect(within(cardOf('B')).getByText('停在这里等人')).toBeInTheDocument()

    // 改回默认：恢复默认出口（正向实线、不叠文字）
    const doneToFourth = screen.getByRole('combobox', { name: '阶段2完成时去向' })
    doneToFourth.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('listbox')
    await user.keyboard('{Home}{Enter}')
    expect(edgeOf('s2:done')).toHaveAttribute('data-edge-target', 'A')
    expect(edgeOf('s2:done')).toHaveAttribute('data-edge-kind', 'default-success')
    expect(edgeOf('s2:done')).toHaveAttribute('data-edge-dashed', 'false')
    expect(edgeOf('s2:done')?.textContent).toBe('')
  })
})
