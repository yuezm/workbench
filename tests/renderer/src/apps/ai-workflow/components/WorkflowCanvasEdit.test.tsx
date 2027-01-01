import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Agent,
  Runtime,
  StageExitGuard,
  StageExits,
  StageInput,
  WorkflowInput,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { WorkflowCanvasPage } from '@workbench/client-app-ai-workflow/components/WorkflowCanvasPage'
import { canvasPositionsStorageKey } from '@workbench/client-app-ai-workflow/model/canvas-positions'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

let kernel: FakeKernel

const coder: Agent = {
  id: 'ag1',
  name: 'coder',
  description: '',
  runtimeId: 'r1',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: 't',
}
const reviewer: Agent = { ...coder, id: 'ag2', name: 'reviewer' }

const commandRuntime: Runtime = {
  id: 'rt1',
  name: '本机命令',
  executorKey: 'command',
  command: 'pnpm',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: 't',
  lastProbe: null,
}

interface StageSpec {
  name: string
  entryMode: WorkflowStage['entryMode']
  builtin?: WorkflowStage['builtin']
  agentId?: string | null
  judge?: StageInput['judge']
  exits?: Partial<Record<StageExitGuard, string | 'await' | 'close'>>
  script?: WorkflowStage['script']
  acceptance?: readonly string[]
  instructions?: string
}

/** 按名字描述流转目标，内部换成视图里的阶段 id（界面再按 id 还原成下标）。 */
function workflowOf(specs: StageSpec[], name = '研发交付'): WorkflowWithStages {
  const ids = specs.map((_, index) => `s${index}`)
  const idByName = new Map(specs.map((spec, index) => [spec.name, ids[index]]))
  return {
    id: 'w1',
    name,
    description: '日常交付',
    createdAt: 't',
    stages: specs.map((spec, index) => {
      const exits: StageExits = {}
      for (const [guard, target] of Object.entries(spec.exits ?? {})) {
        if (target === undefined) continue
        exits[guard as StageExitGuard] =
          target === 'await' || target === 'close'
            ? { do: target }
            : { do: 'goto', stageId: idByName.get(target) ?? 'missing' }
      }
      return {
        id: ids[index],
        workflowId: 'w1',
        name: spec.name,
        position: index,
        entryMode: spec.entryMode,
        builtin: spec.builtin ?? null,
        agentId:
          spec.agentId === undefined ? (spec.entryMode === 'agent' ? 'ag1' : null) : spec.agentId,
        exits,
        judge: spec.judge == null ? null : { maxFails: spec.judge.maxFails ?? null },
        handoffs: [],
        instructions: spec.instructions ?? '',
        acceptance: [...(spec.acceptance ?? [])],
        script: spec.script ?? null,
      }
    }),
  }
}

function editableWorkflow(): WorkflowWithStages {
  return workflowOf([
    { name: '待办', entryMode: 'none', builtin: 'todo' },
    { name: '写代码', entryMode: 'agent', agentId: 'ag1' },
    { name: '评审', entryMode: 'agent', agentId: 'ag2', judge: { maxFails: 2 } },
    { name: '交付', entryMode: 'user' },
    { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
    { name: '已完成', entryMode: 'none', builtin: 'done' },
    { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
  ])
}

function seedViews(workflows: WorkflowWithStages[] = [editableWorkflow()]): void {
  kernel.setView('agents.all', undefined, [coder, reviewer])
  kernel.setView('runtimes.all', undefined, [commandRuntime])
  kernel.setView('workflows.all', undefined, workflows)
}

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
  seedViews()
})

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  stopFakeKernel()
})

describe('工作流画布：选中、属性面板与阶段指标', () => {
  it('点卡片或列表项同步高亮并切属性面板；点空白、按 Esc 取消选中回到指标', async () => {
    kernel.setView(
      'workflow.stage-metrics',
      { workflowId: 'w1' },
      {
        workflowId: 'w1',
        stages: [
          {
            stageId: 's1',
            stageName: '写代码',
            runs: 2,
            verdicts: { pass: 0, fail: 0 },
            degraded: 0,
            asks: 0,
            humanComments: 0,
            byTier: [
              { tier: 'quick', runs: 2, verdicts: { pass: 0, fail: 0 }, asks: 0 },
              { tier: 'standard', runs: 0, verdicts: { pass: 0, fail: 0 }, asks: 0 },
              { tier: 'full', runs: 0, verdicts: { pass: 0, fail: 0 }, asks: 0 },
            ],
          },
        ],
      },
    )
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())

    // 默认选中第一个自建阶段（写代码 = 下标 1 = 列表第 2 项）
    expect(cardOf('写代码')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: '阶段2' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('写代码')
    expect(screen.queryByRole('region', { name: '阶段指标' })).not.toBeInTheDocument()

    // 点卡片：高亮与属性面板一起切到评审
    fireEvent.click(cardOf('评审'))
    expect(cardOf('评审')).toHaveAttribute('aria-current', 'true')
    expect(cardOf('写代码')).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('button', { name: '阶段3' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('评审')

    // 点列表项：高亮与属性面板切到交付
    await user.click(screen.getByRole('button', { name: '阶段4' }))
    expect(cardOf('交付')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('阶段4名称')).toHaveValue('交付')

    // 内置阶段：名称只读、没有删除入口
    await user.click(screen.getByRole('button', { name: '阶段1' }))
    expect(screen.getByLabelText('阶段1名称')).toHaveValue('待办')
    expect(screen.getByLabelText('阶段1名称')).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()

    // 点画布空白：取消选中，属性面板换成阶段指标
    await user.click(screen.getByRole('region', { name: '阶段画布' }))
    expect(cardOf('待办')).not.toHaveAttribute('aria-current')
    expect(screen.queryByLabelText('阶段1名称')).not.toBeInTheDocument()
    const metrics = screen.getByRole('region', { name: '阶段指标' })
    expect(within(metrics).getByRole('heading', { name: '阶段指标' })).toBeInTheDocument()
    expect(within(metrics).getByText('写代码')).toBeInTheDocument()

    // 点卡片选中后按 Esc 同样回到指标
    fireEvent.click(cardOf('写代码'))
    expect(screen.getByLabelText('阶段2名称')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByLabelText('阶段2名称')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: '阶段指标' })).toBeInTheDocument()

    // 点终端节点不清选中；非 Esc 键、已被 preventDefault 的 Esc 也不清
    fireEvent.click(cardOf('写代码'))
    fireEvent.click(document.querySelector('[data-terminal-node]') as HTMLElement)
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

  it('未选中时显示指标：过滤全 0 阶段、按档位拆分、列与 Tooltip 沿用口径；无数据给空态', async () => {
    seedViews()
    kernel.setView(
      'workflow.stage-metrics',
      { workflowId: 'w1' },
      {
        workflowId: 'w1',
        stages: [
          {
            stageId: 's1',
            stageName: '写代码',
            runs: 4,
            verdicts: { pass: 3, fail: 1 },
            degraded: 1,
            asks: 2,
            humanComments: 3,
            byTier: [
              { tier: 'quick', runs: 3, verdicts: { pass: 2, fail: 1 }, asks: 2 },
              { tier: 'standard', runs: 1, verdicts: { pass: 1, fail: 0 }, asks: 0 },
              { tier: 'full', runs: 0, verdicts: { pass: 0, fail: 0 }, asks: 0 },
            ],
          },
          {
            stageId: 's2',
            stageName: '评审',
            runs: 0,
            verdicts: { pass: 0, fail: 0 },
            degraded: 0,
            asks: 0,
            humanComments: 0,
            byTier: [
              { tier: 'quick', runs: 0, verdicts: { pass: 0, fail: 0 }, asks: 0 },
              { tier: 'standard', runs: 0, verdicts: { pass: 0, fail: 0 }, asks: 0 },
              { tier: 'full', runs: 0, verdicts: { pass: 0, fail: 0 }, asks: 0 },
            ],
          },
          {
            stageId: 's3',
            stageName: '交付',
            runs: 2,
            verdicts: { pass: 0, fail: 0 },
            degraded: 0,
            asks: 0,
            humanComments: 0,
            byTier: [
              { tier: 'quick', runs: 0, verdicts: { pass: 0, fail: 0 }, asks: 0 },
              { tier: 'standard', runs: 0, verdicts: { pass: 0, fail: 0 }, asks: 0 },
              { tier: 'full', runs: 0, verdicts: { pass: 0, fail: 0 }, asks: 0 },
            ],
          },
        ],
      },
    )
    const user = userEvent.setup()
    const main = renderCanvas(editableWorkflow())
    await user.click(screen.getByRole('region', { name: '阶段画布' }))

    const metrics = screen.getByRole('region', { name: '阶段指标' })
    const table = within(metrics).getByRole('table')
    // 全 0 的「评审」不占一行
    expect(within(table).queryByText('评审')).not.toBeInTheDocument()
    const rows = within(table).getAllByRole('row')
    expect(within(rows[0]).getByText('运行轮次')).toBeInTheDocument()
    expect(within(rows[0]).getByText('验收结果')).toBeInTheDocument()
    expect(within(rows[0]).getByText('重试后放行')).toBeInTheDocument()
    expect(within(rows[0]).getByText('向你提问')).toBeInTheDocument()
    expect(within(rows[0]).getByText('你的评审意见')).toBeInTheDocument()
    await user.hover(within(rows[0]).getByText('重试后放行'))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('重试到上限后仍放行并留痕的次数')
    expect(Array.from(rows[1].querySelectorAll('td')).map((cell) => cell.textContent)).toEqual([
      '写代码',
      '4快速 3 · 标准 1',
      '通过 3 · 未通过 1',
      '1',
      '2',
      '3',
    ])
    expect(Array.from(rows[2].querySelectorAll('td')).map((cell) => cell.textContent)).toEqual([
      '交付',
      '2',
      '—',
      '0',
      '0',
      '0',
    ])

    // 没有数据的新建草稿（workflowId 为空）：指标区给空态，不发查询参数
    main.unmount()
    const first = renderCanvas(null, { workflowId: null })
    await user.click(screen.getByRole('region', { name: '阶段画布' }))
    expect(
      within(screen.getByRole('region', { name: '阶段指标' })).getByText('还没有阶段指标'),
    ).toBeInTheDocument()
    first.unmount()

    // 有指标视图但全被过滤掉：同样给空态
    kernel.setView('workflow.stage-metrics', { workflowId: 'w1' }, { workflowId: 'w1', stages: [] })
    renderCanvas(editableWorkflow())
    await user.click(screen.getByRole('region', { name: '阶段画布' }))
    expect(
      within(screen.getByRole('region', { name: '阶段指标' })).getByText('还没有阶段指标'),
    ).toBeInTheDocument()
  }, 30_000)
})

describe('工作流画布：增删、排序与出口编辑', () => {
  it('添加阶段：工具条、列表按钮与画布空白双击都插到自建阶段末尾并选中；卡片/终端双击不添加', async () => {
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())
    const sidebar = screen.getByRole('complementary', { name: '阶段列表侧栏' })
    const toolbar = screen.getByRole('toolbar', { name: '画布工具条' })
    const names = (): string[] =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).map(
        (card) => card.dataset.stageName ?? '',
      )

    // 工具条「添加阶段」：插在自建阶段末尾（交付之后、已阻塞之前），名称按自建阶段数 +1
    await user.click(within(toolbar).getByRole('button', { name: '添加阶段' }))
    expect(names()).toEqual([
      '待办',
      '写代码',
      '评审',
      '交付',
      '阶段4',
      '已完成',
      '已取消',
      '已阻塞',
    ])
    expect(screen.getByRole('button', { name: '阶段5' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('阶段5名称')).toHaveValue('阶段4')
    expect(cardOf('阶段4')).toHaveAttribute('aria-current', 'true')

    // 列表里的「添加阶段」
    await user.click(within(sidebar).getByRole('button', { name: '添加阶段' }))
    expect(screen.getByRole('button', { name: '阶段6' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('阶段6名称')).toHaveValue('阶段5')

    // 画布空白双击：新增并选中
    fireEvent.doubleClick(screen.getByRole('region', { name: '阶段画布' }))
    expect(screen.getByRole('button', { name: '阶段7' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('阶段7名称')).toHaveValue('阶段6')
    expect(names()).toHaveLength(10)

    // 双击卡片或终端不添加
    fireEvent.doubleClick(cardOf('评审'))
    fireEvent.doubleClick(document.querySelector('[data-terminal-node]') as HTMLElement)
    expect(names()).toHaveLength(10)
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
    seedViews([wf])
    kernel.onDispatch((() => ({ facts: [], value: null })) as never)
    const user = userEvent.setup()
    const { onDirtyChange } = renderCanvas(wf)

    // 初始连线：A 完成 → B，B 完成 → C，C 出错 → A
    expect(edgeOf('s1:done')?.textContent).toBe('完成 → B')
    expect(edgeOf('s2:done')?.textContent).toBe('完成 → C')
    expect(edgeOf('s3:errored')?.textContent).toBe('出错 → A')

    // 选中 B：删除前先确认并说明会清掉指向它的出口；取消则保留
    await user.click(screen.getByRole('button', { name: '阶段3' }))
    await user.click(screen.getByRole('button', { name: '删除' }))
    const dialog = screen.getByRole('dialog', { name: '删除阶段' })
    expect(dialog).toHaveTextContent('删除阶段「B」会清掉指向它的出口，且不可撤销。')
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '阶段3' })).toHaveTextContent('B')

    // 确认删除 B：A 的完成出口清空（不静默指到 C），C 的出错出口仍然指向 A 且下标前移
    await user.click(screen.getByRole('button', { name: '删除' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).map(
        (card) => card.dataset.stageName,
      ),
    ).toEqual(['待办', 'A', 'C', '已完成', '已取消', '已阻塞'])
    expect(edgeOf('s1:done')).toBeNull()
    expect(edgeOf('s2:done')).toBeNull()
    expect(edgeOf('s3:errored')?.textContent).toBe('出错 → A')
    // 删除后选中项落在被删位置（现在那里是 C）
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('C')

    // A 的完成出口变成未指定：保存前拦住并定位到出口小节；重选 C 后可保存且下标是删除后的新下标
    await user.click(screen.getByRole('button', { name: '阶段2' }))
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
    await user.click(screen.getByRole('button', { name: '阶段1' }))
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()
  }, 30_000)

  it('没有选中阶段时用排序手柄拖动/键盘排序：顺序变化、出口重映射且保持指标视图', async () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent', exits: { done: 'B' } },
      { name: 'B', entryMode: 'agent' },
      { name: 'C', entryMode: 'agent', exits: { done: 'A' } },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedViews([wf])
    kernel.onDispatch((() => ({ facts: [], value: null })) as never)
    const user = userEvent.setup()
    renderCanvas(wf)

    // 取消选中回到指标，再用排序手柄键盘排序（↓ 把 A 挪到 B 后）
    await user.click(screen.getByRole('region', { name: '阶段画布' }))
    expect(screen.getByRole('region', { name: '阶段指标' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '拖动排序：阶段2' }))
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: '阶段2' }).textContent).toContain('B')
    expect(screen.getByRole('button', { name: '阶段3' }).textContent).toContain('A')
    // 取消选中状态不被排序改变：属性面板仍是指标
    expect(screen.queryByLabelText('阶段2名称')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: '阶段指标' })).toBeInTheDocument()
    // 出口按新下标重映射：A 完成目标原 B 现下标 1；C 出错/完成目标原 A 现下标 2
    expect(edgeOf('s1:done')?.textContent).toBe('完成 → B')
    expect(edgeOf('s3:done')?.textContent).toBe('完成 → A')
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

  it('出口编辑立即重画连线：选目标变实线，选回默认恢复虚线，同阶段不同触发键互不影响', async () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent' },
      { name: 'B', entryMode: 'agent' },
      { name: 'C', entryMode: 'agent' },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedViews([wf])
    const user = userEvent.setup()
    renderCanvas(wf)

    // 初始两条都是默认虚线：完成去下一阶段，出错去已阻塞
    expect(edgeOf('s1:done')).toHaveTextContent('默认：下一阶段')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-dashed', 'true')
    expect(edgeOf('s1:errored')).toHaveTextContent('默认：已阻塞')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-dashed', 'true')

    // 完成 → 进入指定阶段 → 选 C：立即出现实线，默认虚线消失；出错仍保持默认虚线
    await user.click(screen.getByRole('button', { name: '阶段2' }))
    await choose(user, '阶段2完成时去向', '进入指定阶段')
    expect(edgeOf('s1:done')).toBeNull()
    expect(screen.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toHaveTextContent(
      '选择阶段',
    )
    await choose(user, '阶段2完成时目标阶段', 'C')
    expect(edgeOf('s1:done')?.textContent).toBe('完成 → C')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-dashed', 'false')
    expect(edgeOf('s1:errored')?.textContent).toBe('默认：已阻塞')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-dashed', 'true')

    // 再给出错选 B：两条各自独立；把完成改回默认只恢复完成那条虚线
    await choose(user, '阶段2出错时去向', '进入指定阶段')
    await choose(user, '阶段2出错时目标阶段', 'B')
    expect(edgeOf('s1:errored')?.textContent).toBe('出错 → B')
    await choose(user, '阶段2完成时去向', '默认（下一阶段）')
    expect(edgeOf('s1:done')?.textContent).toBe('默认：下一阶段')
    expect(edgeOf('s1:done')).toHaveAttribute('data-edge-dashed', 'true')
    expect(edgeOf('s1:errored')?.textContent).toBe('出错 → B')
    expect(edgeOf('s1:errored')).toHaveAttribute('data-edge-dashed', 'false')
    expect(screen.queryByRole('combobox', { name: '阶段2完成时目标阶段' })).not.toBeInTheDocument()
  })
})

describe('工作流画布：草稿、保存与校验', () => {
  it('取消丢弃草稿并通知外层；编辑与保存时草稿变化通知 dirty 状态', async () => {
    const user = userEvent.setup()
    const { onCancel, onDirtyChange, unmount } = renderCanvas(editableWorkflow())
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)

    await user.clear(screen.getByLabelText('工作流名称'))
    await user.type(screen.getByLabelText('工作流名称'), '改过的名字')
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
    seedViews([])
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

    await user.type(screen.getByLabelText('工作流名称'), '  新流程  ')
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
    await user.type(screen.getByLabelText('工作流名称'), '第二条')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(2))
    expect(second.onCreated).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
    expect(screen.getByLabelText('工作流名称')).toHaveValue('第二条')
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
    seedViews([wf])
    let updateCommand: WorkflowInput | null = null
    kernel.onDispatch(((command: { type: string; id?: string; input: WorkflowInput }) => {
      if (command.type !== 'workflow.update') return { facts: [], value: null }
      updateCommand = command.input
      return { facts: [], value: null }
    }) as never)
    const user = userEvent.setup()
    const { unmount } = renderCanvas(wf)

    // 本地先改描述
    await user.clear(screen.getByLabelText('工作流描述'))
    await user.type(screen.getByLabelText('工作流描述'), '本地改动')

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
    expect(screen.getByLabelText('工作流描述')).toHaveValue('本地改动')
    unmount()
  }, 30_000)

  it('既有工作流保存：返回实体时采用返回定义并夹住选中；查询失败时按原草稿提交', async () => {
    const wf = editableWorkflow()
    seedViews([wf])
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
    await user.click(screen.getByRole('button', { name: '阶段7' }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(dispatchedInput).not.toBeNull())
    await waitFor(() => expect(screen.getByLabelText('工作流名称')).toHaveValue('服务端归一名称'))
    expect(screen.getByRole('button', { name: '阶段6' })).toHaveAttribute('aria-current', 'true')
    expect(screen.queryByLabelText('阶段7名称')).not.toBeInTheDocument()
    unmount()

    // 查询失败：不拦保存，按草稿原样提交
    kernel.setView('workflows.all', undefined, [wf])
    const second = renderCanvas(wf)
    await user.clear(screen.getByLabelText('工作流描述'))
    await user.type(screen.getByLabelText('工作流描述'), '查询挂了也要保存')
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
    seedViews([wf])
    kernel.onDispatch((() => {
      throw new Error('磁盘写不进去')
    }) as never)
    const user = userEvent.setup()
    renderCanvas(wf)

    await user.clear(screen.getByLabelText('工作流名称'))
    await user.type(screen.getByLabelText('工作流名称'), '不许丢')
    await user.click(screen.getByRole('button', { name: '保存' }))

    const alert = await screen.findByText('保存失败：磁盘写不进去')
    expect(alert).toBeInTheDocument()
    const toolbar = screen.getByRole('toolbar', { name: '画布工具条' })
    expect(toolbar.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(screen.getByLabelText('工作流名称')).toHaveValue('不许丢')
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
  })

  it('校验定位：空名称聚焦名称框；出口不能指向自己并切到出口小节；校验失败不提交', async () => {
    const user = userEvent.setup()
    const first = renderCanvas(null, { workflowId: null })
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('工作流名称必填')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('工作流名称')).toHaveFocus())
    expect(kernel.dispatched).toHaveLength(0)
    first.unmount()

    seedViews()
    renderCanvas(editableWorkflow())
    await user.click(screen.getByRole('button', { name: '阶段2' }))
    await choose(user, '阶段2完成时去向', '进入指定阶段')
    await choose(user, '阶段2完成时目标阶段', '写代码')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('「写代码」的流转目标不能指向自己')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '阶段2' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText('出口', { selector: '[data-stage-section="exit"]' })).toHaveFocus()
    expect(kernel.dispatched).toHaveLength(0)
  }, 30_000)

  it('关闭/刷新标签页前：仅在有未保存改动时拦截 beforeunload', async () => {
    const user = userEvent.setup()
    const { unmount } = renderCanvas(editableWorkflow())

    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)

    await user.type(screen.getByLabelText('工作流描述'), '改动')
    const dirtyEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirtyEvent)
    expect(dirtyEvent.defaultPrevented).toBe(true)

    unmount()
    const afterUnmount = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(afterUnmount)
    expect(afterUnmount.defaultPrevented).toBe(false)
  })
})

function dispatchMouse(type: string, target: EventTarget, init: MouseEventInit): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  Object.defineProperty(event, 'view', { value: window })
  act(() => {
    target.dispatchEvent(event)
  })
}

/** 在 jsdom 里用两段位移触发 React Flow 节点拖动：第二段相对第一段的位移即节点位移 */
function dragCard(name: string, dx: number, dy: number): void {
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
  dispatchMouse('mousedown', node, { button: 0, buttons: 1, clientX: 150, clientY: 130 })
  dispatchMouse('mousemove', window, { button: 0, buttons: 1, clientX: 200, clientY: 170 })
  dispatchMouse('mousemove', window, {
    button: 0,
    buttons: 1,
    clientX: 200 + dx,
    clientY: 170 + dy,
  })
  dispatchMouse('mouseup', window, {
    button: 0,
    buttons: 0,
    clientX: 200 + dx,
    clientY: 170 + dy,
  })
}

function nodePosition(name: string): { x: number; y: number } {
  const node = cardOf(name).closest('.react-flow__node') as HTMLElement
  const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(node.style.transform)
  if (match === null) throw new Error(`unexpected transform: ${node.style.transform}`)
  return { x: Number(match[1]), y: Number(match[2]) }
}

function isDraggableNode(name: string): boolean {
  const node = cardOf(name).closest('.react-flow__node')
  return node?.classList.contains('draggable') ?? false
}

describe('工作流画布：卡片坐标偏好', () => {
  it('按工作流与阶段恢复坐标，未拖阶段与内置阶段保持自动布局；损坏或读取失败回退自动布局', () => {
    window.localStorage.setItem(
      canvasPositionsStorageKey('w1'),
      JSON.stringify({ s1: { x: 480, y: 96 }, 'builtin:done': { x: 10, y: 10 } }),
    )
    const first = renderCanvas(editableWorkflow())
    expect(nodePosition('写代码')).toEqual({ x: 480, y: 96 })
    expect(nodePosition('评审')).toEqual({ x: 600, y: 0 })
    expect(nodePosition('已完成')).toEqual({ x: 1200, y: 0 })
    expect(nodePosition('已阻塞')).toEqual({ x: 900, y: 232 })
    // 自建阶段可拖，内置阶段与终端不可拖
    expect(isDraggableNode('写代码')).toBe(true)
    expect(isDraggableNode('待办')).toBe(false)
    expect(isDraggableNode('已完成')).toBe(false)
    expect(isDraggableNode('写代码')).toBe(true)
    first.unmount()

    // 损坏 JSON 回退自动布局
    window.localStorage.setItem(canvasPositionsStorageKey('w1'), '{oops')
    const second = renderCanvas(editableWorkflow())
    expect(nodePosition('写代码')).toEqual({ x: 300, y: 0 })
    second.unmount()

    // 存储读取抛错也回退自动布局
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage denied')
    })
    renderCanvas(editableWorkflow())
    expect(nodePosition('写代码')).toEqual({ x: 300, y: 0 })
  })

  it('拖动自建阶段只改摆放坐标并落盘，不改顺序也不标脏；内置阶段拖不动也不落盘', () => {
    const { onDirtyChange } = renderCanvas(editableWorkflow())
    const cardNames = (): Array<string | undefined> =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).map(
        (card) => card.dataset.stageName,
      )
    const before = cardNames()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)

    dragCard('写代码', 70, 50)
    expect(nodePosition('写代码')).toEqual({ x: 370, y: 50 })
    expect(JSON.parse(window.localStorage.getItem(canvasPositionsStorageKey('w1'))!)).toEqual({
      s1: { x: 370, y: 50 },
    })
    expect(cardNames()).toEqual(before)
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)

    // 内置阶段不可拖：位置不变、不新增存储
    dragCard('待办', 70, 50)
    expect(nodePosition('待办')).toEqual({ x: 0, y: 0 })
    expect(JSON.parse(window.localStorage.getItem(canvasPositionsStorageKey('w1'))!)).toEqual({
      s1: { x: 370, y: 50 },
    })
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('新建草稿与保存前的新阶段没有稳定阶段 id：只在本会话摆位，不写 localStorage', async () => {
    const user = userEvent.setup()
    const existing = renderCanvas(editableWorkflow())
    await user.click(
      within(screen.getByRole('toolbar', { name: '画布工具条' })).getByRole('button', {
        name: '添加阶段',
      }),
    )
    // 新增的「阶段4」还没有阶段 id
    expect(nodePosition('阶段4')).toEqual({ x: 1200, y: 0 })
    dragCard('阶段4', 70, 50)
    expect(nodePosition('阶段4')).toEqual({ x: 1270, y: 50 })
    expect(window.localStorage.getItem(canvasPositionsStorageKey('w1'))).toBeNull()
    existing.unmount()

    // 新建草稿没有工作流 id：拖完同样不落盘
    window.localStorage.clear()
    renderCanvas(null, { workflowId: null })
    await user.click(
      within(screen.getByRole('toolbar', { name: '画布工具条' })).getByRole('button', {
        name: '添加阶段',
      }),
    )
    dragCard('阶段1', 70, 50)
    expect(nodePosition('阶段1')).toEqual({ x: 370, y: 50 })
    expect(window.localStorage.length).toBe(0)
  })
})

describe('工作流画布：可访问名、选中态与 Esc', () => {
  it('卡片、列表项、出口手柄与图标按钮有可访问名；列表项带阶段名与类别说明；Esc 被消费并取消选中', async () => {
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())

    // 卡片：阶段名 + 类别，内置另带「内置」；选中态用 aria-current 可被读屏识别
    expect(cardOf('写代码')).toHaveAttribute('aria-label', '阶段 写代码，智能体')
    expect(cardOf('待办')).toHaveAttribute('aria-label', '阶段 待办，不交接，内置')
    expect(cardOf('写代码')).toHaveAttribute('aria-current', 'true')
    expect(cardOf('评审')).not.toHaveAttribute('aria-current')

    // 列表项：保留位置名，另以可访问描述读出阶段名、类别与内置
    const row = screen.getByRole('button', { name: '阶段2' })
    expect(row).toHaveAttribute('aria-current', 'true')
    const descId = row.getAttribute('aria-describedby')!
    expect(document.getElementById(descId)).toHaveTextContent('写代码，智能体')
    const builtinRow = screen.getByRole('button', { name: '阶段1' })
    expect(document.getElementById(builtinRow.getAttribute('aria-describedby')!)).toHaveTextContent(
      '待办，不交接，内置',
    )

    // 出口手柄按触发键命名；排序抓手是带操作名的图标按钮
    expect(screen.getByLabelText('写代码 完成出口')).toBeInTheDocument()
    expect(screen.getByLabelText('写代码 出错出口')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '拖动排序：阶段2' })).toBeInTheDocument()

    // 键盘在列表选中另一阶段，再按 Esc：事件被消费（不会触发出栈离开），回到阶段指标
    const row3 = screen.getByRole('button', { name: '阶段3' })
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
    expect(screen.getByRole('region', { name: '阶段指标' })).toBeInTheDocument()
  })

  it('只用键盘：工具条添加阶段、属性面板删除并确认，Esc 只取消选中', async () => {
    const user = userEvent.setup()
    renderCanvas(editableWorkflow())
    const toolbar = screen.getByRole('toolbar', { name: '画布工具条' })
    const add = within(toolbar).getByRole('button', { name: '添加阶段' })
    add.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: '阶段5' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByLabelText('阶段5名称')).toHaveValue('阶段4')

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
    // 被删的是刚加的阶段4；原已阻塞顺延到阶段5，内置阶段没有删除入口
    expect(screen.getByRole('button', { name: '阶段5' })).toHaveTextContent('已阻塞')
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('region', { name: '阶段指标' })).toBeInTheDocument()
  })

  it('只用键盘：列表选中阶段、抓手 ↑ / ↓ 调顺序、属性面板配置各触发键出口', async () => {
    const wf = workflowOf([
      { name: '待办', entryMode: 'none', builtin: 'todo' },
      { name: 'A', entryMode: 'agent' },
      { name: 'B', entryMode: 'agent' },
      { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
      { name: '已完成', entryMode: 'none', builtin: 'done' },
      { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
    ])
    seedViews([wf])
    const user = userEvent.setup()
    renderCanvas(wf)

    // 列表聚焦回车选中 B
    const rowB = screen.getByRole('button', { name: '阶段3' })
    rowB.focus()
    expect(rowB).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('B')

    // 排序抓手上移：B 回到 A 前，选中跟随
    const handle = screen.getByRole('button', { name: '拖动排序：阶段3' })
    handle.focus()
    expect(handle).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByRole('button', { name: '阶段2' })).toHaveTextContent('B')
    expect(screen.getByRole('button', { name: '阶段3' })).toHaveTextContent('A')
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('B')

    // 完成时去向：默认 → 进入指定阶段 → 选 A → 结束并归档 → 停在这里等人 → 回默认
    const doneTo = screen.getByRole('combobox', { name: '阶段2完成时去向' })
    doneTo.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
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
    expect(edgeOf('s2:done')?.textContent).toBe('完成 → A')

    // 修改为「结束并归档」→ 指向终端；再改为「停在这里等人」→ 不画线只留等待标签
    const doneToAgain = screen.getByRole('combobox', { name: '阶段2完成时去向' })
    doneToAgain.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('listbox')
    await user.keyboard('{End}{Enter}')
    expect(edgeOf('s2:done')?.textContent).toBe('完成 → 结束并归档')

    const doneToThird = screen.getByRole('combobox', { name: '阶段2完成时去向' })
    doneToThird.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('listbox')
    await user.keyboard('{ArrowUp}{Enter}')
    expect(edgeOf('s2:done')).toBeNull()
    expect(within(cardOf('B')).getByText('停在这里等人')).toBeInTheDocument()

    // 改回默认：恢复虚线
    const doneToFourth = screen.getByRole('combobox', { name: '阶段2完成时去向' })
    doneToFourth.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('listbox')
    await user.keyboard('{Home}{Enter}')
    expect(edgeOf('s2:done')?.textContent).toBe('默认：下一阶段')
    expect(edgeOf('s2:done')).toHaveAttribute('data-edge-dashed', 'true')
  })
})
