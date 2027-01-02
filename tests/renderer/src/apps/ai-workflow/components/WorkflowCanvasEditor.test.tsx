import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  STAGE_EXIT_GUARDS,
  type Agent,
  type BuiltinStageKey,
  type EntryMode,
  type OnChildrenSettled,
  type SpawnPolicy,
  type StageExitGuard,
  type StageExits,
  type StageHandoff,
  type StageInput,
  type StagePrimary,
  type StageScript,
  type Runtime,
  type WorkflowInput,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import { WorkflowCanvasPage } from '@workbench/client-app-ai-workflow/components/WorkflowCanvasPage'
import { moveStageToIndex } from '@workbench/client-app-ai-workflow/model/stage-draft'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'
import type { NormalizedStage } from '@workbench/client-app-ai-workflow/model/stage-draft'

function stageRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]'))
}

function stageRow(index: number): HTMLElement {
  const row = stageRows()[index - 1]
  if (row === undefined) throw new Error(`missing stage row ${index}`)
  return row
}

function queryStageRow(index: number): HTMLElement | null {
  return stageRows()[index - 1] ?? null
}

/** 打开右侧工作流设置（当前选中阶段时先点画布空白取消选中），再取名称/描述输入。 */
function workflowField(label: '工作流名称' | '工作流描述'): HTMLElement {
  if (screen.queryByLabelText(label) === null) {
    fireEvent.click(screen.getByRole('region', { name: '阶段画布' }))
  }
  return screen.getByLabelText(label)
}

/** 选中一行（序号 1 基）后点选中卡片右侧操作条的「上移」/「下移」图标挪一格 */
async function moveStageByPanel(
  user: ReturnType<typeof userEvent.setup>,
  index: number,
  direction: '上移' | '下移',
): Promise<void> {
  fireEvent.click(stageRow(index))
  const name = stageRow(index).dataset.stageName ?? ''
  await user.click(screen.getByRole('button', { name: `${direction}阶段 ${name}` }))
}

const agent: Agent = {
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

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

/** 选自定义下拉项：先点触发器，再点浮层里的 option */
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: combobox }))
  await user.click(await screen.findByRole('option', { name: option }))
}

/** 把旧编辑器用例的 `initial` 预填草稿转成一个合成工作流，供画布草稿页还原。 */
function workflowFromInput(input: WorkflowInput): WorkflowWithStages {
  const id = 'w-initial'
  const ids = input.stages.map((stage, index) => stage.id ?? `s${index}`)
  const exitsOf = (stage: StageInput): StageExits => {
    const exits: StageExits = {}
    for (const exit of stage.exits ?? []) {
      exits[exit.on] =
        exit.do === 'goto'
          ? {
              do: 'goto',
              stageId:
                exit.stageIndex == null
                  ? ''
                  : (ids[exit.stageIndex] ?? `missing-${exit.stageIndex}`),
            }
          : { do: exit.do }
    }
    return exits
  }
  return {
    id,
    name: input.name,
    description: input.description ?? '',
    createdAt: 't',
    stages: input.stages.map((stage, index) => ({
      id: ids[index],
      workflowId: id,
      name: stage.name,
      position: index,
      entryMode: stage.entryMode,
      builtin: stage.builtin ?? null,
      agentId: stage.agentId ?? null,
      exits: exitsOf(stage),
      judge: stage.judge == null ? null : { maxFails: stage.judge.maxFails ?? null },
      handoffs: [...(stage.handoffs ?? [])],
      subtaskStageId: stage.subtaskStageId ?? null,
      onChildrenSettled: stage.onChildrenSettled ?? null,
      spawnPolicy: stage.spawnPolicy ?? null,
      instructions: stage.instructions ?? '',
      acceptance: [...(stage.acceptance ?? [])],
      runTimeoutMs: stage.runTimeoutMs ?? null,
      notifyOnPark: stage.notifyOnPark ?? false,
      minTier: stage.minTier ?? 'quick',
      script: stage.script ?? null,
    })),
  }
}

/** 阶段属性表单测试适配器：画布页走真实 workflow.create/update 派发，再转给旧的 onSave 断言。 */
function CanvasWorkflowEditor({
  workflow,
  initial,
  onSave,
  onCancel,
}: {
  workflow: WorkflowWithStages | null
  initial?: WorkflowInput | null
  onSave: (input: WorkflowInput) => Promise<void> | void
  onCancel: () => void
}): ReactElement {
  kernel.onDispatch((async (command: { type: string; input: WorkflowInput }) => {
    if (command.type === 'workflow.create' || command.type === 'workflow.update') {
      await onSave(command.input)
    }
    return { facts: [], value: null }
  }) as unknown as Parameters<FakeKernel['onDispatch']>[0])
  const editing = initial != null ? workflowFromInput(initial) : workflow
  return (
    <WorkflowCanvasPage
      workflowId={editing === null ? null : editing.id}
      workflow={editing}
      onBack={onCancel}
      onCancel={onCancel}
      onCreated={vi.fn()}
      onDirtyChange={vi.fn()}
    />
  )
}

async function confirmDelete(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: '删除' }))
  const dialog = await screen.findByRole('dialog', { name: '删除阶段' })
  await user.click(within(dialog).getByRole('button', { name: '删除' }))
}

/** 出口表的一格：`{ goto: 阶段名 }` = 进入该阶段；`await` = 停在这里等人；`close` 仅用于造旧数据 */
type ExitSpec = { goto: string } | 'await' | 'close'

/** 阶段规格：按最终顺序写，出口表的目标用**阶段名**表达（可读，也不受下标漂移影响） */
interface StageSpec {
  name: string
  builtin?: BuiltinStageKey
  entryMode?: EntryMode
  agentId?: string | null
  /** 出口表：只写配了的触发条件，缺省的由内核保存时补齐 */
  exits?: Partial<Record<StageExitGuard, ExitSpec>>
  handoffs?: StageHandoff[]
  subtaskStageId?: string | null
  onChildrenSettled?: OnChildrenSettled | null
  spawnPolicy?: SpawnPolicy | null
  instructions?: string
  acceptance?: readonly string[]
  /** 判定者（非空 = 判定阶段，出口只有通过 / 未通过 / 出错三行） */
  judge?: { maxFails: number | null }
  script?: StageScript
  runTimeoutMs?: number | null
}

function workflowOf(specs: StageSpec[]): WorkflowWithStages {
  const ids = specs.map((_, index) => `s${index}`)
  const idByName = new Map(specs.map((spec, index) => [spec.name, ids[index]]))
  /** 出口表：阶段名换成阶段 id；名字指不到任何阶段时留一个查不到的 id（界面上还原成未指定） */
  const exitsOf = (spec: StageSpec): StageExits => {
    const exits: StageExits = {}
    for (const guard of STAGE_EXIT_GUARDS) {
      const target = spec.exits?.[guard]
      if (target === undefined) continue
      exits[guard] =
        target === 'await' || target === 'close'
          ? { do: target }
          : { do: 'goto', stageId: idByName.get(target.goto) ?? target.goto }
    }
    return exits
  }
  return {
    id: 'w',
    name: '研发',
    description: '',
    createdAt: 't',
    stages: specs.map((spec, index) => ({
      id: ids[index],
      workflowId: 'w',
      name: spec.name,
      position: index,
      entryMode: spec.entryMode ?? 'agent',
      builtin: spec.builtin ?? null,
      agentId: spec.agentId === undefined ? 'ag1' : spec.agentId,
      exits: exitsOf(spec),
      judge: spec.judge ?? null,
      handoffs: spec.handoffs ?? [],
      subtaskStageId: spec.subtaskStageId ?? null,
      onChildrenSettled: spec.onChildrenSettled ?? null,
      spawnPolicy: spec.spawnPolicy ?? null,
      instructions: spec.instructions ?? '',
      acceptance: spec.acceptance ?? [],
      runTimeoutMs: spec.runTimeoutMs ?? null,
      notifyOnPark: false,
      minTier: 'quick',
      script: spec.script ?? null,
    })),
  }
}

/** 四件套的内置阶段（进入时停下、不派活） */
const BUILTIN_SPECS: StageSpec[] = [
  { name: '待办', builtin: 'todo', entryMode: 'none', agentId: null },
  { name: '已阻塞', builtin: 'blocked', entryMode: 'none', agentId: null },
  { name: '已完成', builtin: 'done', entryMode: 'none', agentId: null },
  { name: '已取消', builtin: 'cancelled', entryMode: 'none', agentId: null },
]

/** 只写自己添加的阶段：内置四件套自动排在两侧（顺序即看板顺序） */
function workflowWith(users: StageSpec[]): WorkflowWithStages {
  return workflowOf([BUILTIN_SPECS[0], ...users, ...BUILTIN_SPECS.slice(1)])
}

/** 保存结果里按名字取阶段（断言流转下标时比记数组位置稳） */
function savedStage(draft: WorkflowInput, name: string): StageInput {
  const stage = draft.stages.find((item) => item.name === name)
  if (stage === undefined) throw new Error(`保存结果里没有阶段：${name}`)
  return stage
}

describe('CanvasWorkflowEditor', () => {
  it('新建：填名称、加阶段、改类型与流转目标、删阶段并保存', async () => {
    kernel.setView('agents.all', undefined, [agent])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onCancel = vi.fn()
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={onCancel} />)

    // 空白草稿就是四件套，默认展开「待办」：类型可编辑（名称与位置锁着）
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段1类型' })).toBeInTheDocument(),
    )
    await user.type(workflowField('工作流名称'), '研发')
    await user.type(workflowField('工作流描述'), 'desc')

    // 新阶段落在「已阻塞」之前并自动展开
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('阶段1')
    await choose(user, '阶段2类型', '智能体')
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段2智能体' })).toBeInTheDocument(),
    )
    await user.click(screen.getByRole('combobox', { name: '阶段2智能体' }))
    await user.click(screen.getByRole('option', { name: 'coder' }))
    // 选过再清空（回落 null），再选回来
    await user.click(screen.getByRole('combobox', { name: '阶段2智能体' }))
    await user.click(screen.getByRole('option', { name: '选择' }))
    await user.click(screen.getByRole('combobox', { name: '阶段2智能体' }))
    await user.click(screen.getByRole('option', { name: 'coder' }))
    // 出口表：完成时先选「进入指定阶段」再选目标（可以指向内置阶段），也能选回默认（下一阶段）
    await choose(user, '阶段2完成时去向', '进入指定阶段')
    await choose(user, '阶段2完成时目标阶段', '已完成')
    await choose(user, '阶段2完成时去向', '下一阶段')
    await choose(user, '阶段2完成时去向', '进入指定阶段')
    await choose(user, '阶段2完成时目标阶段', '已完成')
    // 另一种动作占一行：停在这里等人；不再提供「结束」
    await choose(user, '阶段2完成时去向', '停在这里等人')
    expect(screen.getByRole('combobox', { name: '阶段2完成时去向' })).toHaveTextContent(
      '停在这里等人',
    )
    await choose(user, '阶段2完成时去向', '进入指定阶段')
    await choose(user, '阶段2完成时目标阶段', '已完成')
    // 出错时也能指到具体阶段，再收回默认（进入已阻塞）→ 这一行不写进出口表
    await choose(user, '阶段2出错时去向', '进入指定阶段')
    await choose(user, '阶段2出错时目标阶段', '待办')
    await choose(user, '阶段2出错时去向', '进入已阻塞')

    // 再加一个阶段后删掉，覆盖删除分支（新建阶段会自动展开，删除的就是它）
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    await confirmDelete(user)

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.name).toBe('研发')
    expect(draft.stages.map((stage) => stage.name)).toEqual([
      '待办',
      '阶段1',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(draft.stages.map((stage) => stage.builtin ?? null)).toEqual([
      'todo',
      null,
      'blocked',
      'done',
      'cancelled',
    ])
    expect(savedStage(draft, '阶段1')).toMatchObject({
      entryMode: 'agent',
      agentId: 'ag1',
      // 「已完成」在下标 3；出错时被收回默认（进入已阻塞），不写进出口表
      exits: [{ on: 'done', do: 'goto', stageIndex: 3 }],
    })

    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(onCancel).toHaveBeenCalled()
  }, 30_000)

  it('空白草稿就是四件套：名称只读、没有删除与移动入口，其它字段照常可编辑', async () => {
    kernel.setView('agents.all', undefined, [agent])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    // 顺序固定：待办 → 已阻塞 → 已完成 → 已取消
    for (const [index, name] of ['待办', '已阻塞', '已完成', '已取消'].entries()) {
      expect(stageRow(index + 1).textContent).toContain(name)
    }

    // 名称只读、带「内置」徽标与类别；没有删除、没有排序按钮
    const nameInput = screen.getByLabelText('阶段1名称')
    expect(nameInput).toHaveValue('待办')
    expect(nameInput).toHaveAttribute('readonly')
    expect(screen.getAllByText('内置').length).toBeGreaterThan(0)
    expect(screen.getByText('未开始')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '拖动排序：阶段1' })).not.toBeInTheDocument()

    // 类别跟着内置键走：已取消是「已关闭」
    fireEvent.click(stageRow(4))
    expect(screen.getByText('已关闭')).toBeInTheDocument()

    // 其它字段照常可编辑：把「待办」改成交给智能体并绑定智能体
    fireEvent.click(stageRow(1))
    await choose(user, '阶段1类型', '智能体')
    await choose(user, '阶段1智能体', 'coder')
    await user.type(workflowField('工作流名称'), '研发')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages[0]).toMatchObject({
      name: '待办',
      builtin: 'todo',
      entryMode: 'agent',
      agentId: 'ag1',
    })
  }, 30_000)

  it('阶段详情按谁来做 / 出口 / 验收 / 派单 / 子任务分组，自建阶段不显示「进行中」徽标', async () => {
    render(
      <CanvasWorkflowEditor
        workflow={workflowWith([
          { name: '开发', instructions: '写代码' },
          { name: '评审', judge: { maxFails: 3 }, acceptance: ['测试通过'] },
        ])}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    for (const heading of ['谁来做', '出口', '派单', '子任务']) {
      expect(screen.getByText(heading)).toBeInTheDocument()
    }
    // 自建阶段一律属于 active：这个徽标在编辑器里会被误读为「正在运行」，不再显示
    expect(screen.queryByText('进行中')).not.toBeInTheDocument()

    // 闸门阶段才有验收（待办 → 开发 → 评审，评审是第 3 个阶段）
    fireEvent.click(stageRow(3))
    expect(screen.getByRole('textbox', { name: '阶段3名称' })).toHaveValue('评审')
    expect(screen.getByText('验收')).toBeInTheDocument()
    expect(screen.queryByText('进行中')).not.toBeInTheDocument()
  })

  it('编辑已有工作流：把出口表里的阶段 id 还原成下标', async () => {
    const existing = workflowOf([
      { name: '待办', builtin: 'todo', exits: { done: { goto: '进行中' } } },
      { name: '进行中', exits: { errored: { goto: '待办' } } },
      BUILTIN_SPECS[1],
      BUILTIN_SPECS[2],
      BUILTIN_SPECS[3],
    ])
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={vi.fn()} onCancel={vi.fn()} />)
    expect(workflowField('工作流名称')).toHaveValue('研发')

    // 默认展开第一个自己添加的阶段（进行中）
    fireEvent.click(stageRow(1))
    // 上游 Select 的触发器不带 value 属性：改成打开浮层看哪一项是选中项
    await user.click(screen.getByRole('combobox', { name: '阶段1完成时去向' }))
    expect(screen.getByRole('option', { name: '进入指定阶段' })).toHaveAttribute(
      'data-state',
      'checked',
    )
    await user.keyboard('{Escape}')
    // 目标阶段按 id 还原成下标后回显
    expect(screen.getByRole('combobox', { name: '阶段1完成时目标阶段' })).toHaveTextContent(
      '进行中',
    )
    // 第二段详情要点卡片才展开
    fireEvent.click(stageRow(2))
    await user.click(screen.getByRole('combobox', { name: '阶段2出错时去向' }))
    expect(screen.getByRole('option', { name: '进入指定阶段' })).toHaveAttribute(
      'data-state',
      'checked',
    )
    await user.keyboard('{Escape}')
    expect(screen.getByRole('combobox', { name: '阶段2出错时目标阶段' })).toHaveTextContent('待办')
  })

  it('工作流没有描述时描述输入框留空', () => {
    const existing = workflowOf([])
    existing.description = undefined as unknown as string
    render(<CanvasWorkflowEditor workflow={existing} onSave={vi.fn()} onCancel={vi.fn()} />)
    expect(workflowField('工作流描述')).toHaveValue('')
    // 视图里一个阶段都没有：编辑器补出四件套，不至于落到空态
    expect(stageRow(4)).toBeInTheDocument()
  })

  it('未选中阶段时保存：保存后仍保持未选中并显示工作流设置', async () => {
    const existing = workflowWith([{ name: 'A' }])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    await user.click(screen.getByRole('region', { name: '阶段画布' }))
    expect(screen.queryByLabelText('阶段2名称')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(screen.queryByLabelText('阶段2名称')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: '工作流设置' })).toBeInTheDocument()
  })

  it('卡片右侧操作条上移 / 下移阶段：只在用户区块里重排，并同步重映射流转目标下标', async () => {
    const existing = workflowWith([
      { name: 'A' },
      { name: 'B', exits: { done: { goto: 'C' } } },
      { name: 'C', exits: { errored: { goto: 'A' } } },
    ])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 卡片顺序即草稿阶段顺序（内置阶段占首尾）
    const order = (): (string | null)[] =>
      [2, 3, 4].map((index) => stageRow(index).dataset.stageName ?? null)

    // 选中第三个阶段（C）再上移：顺序变为 A、C、B，选中跟着 C 走
    await moveStageByPanel(user, 4, '上移')
    expect(order()).toEqual(['A', 'C', 'B'])
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('C')
    // 属性面板不再有「顺序」小节；内置阶段与未选中卡片没有排序图标
    expect(screen.queryByText('顺序')).not.toBeInTheDocument()
    fireEvent.click(stageRow(1))
    expect(screen.queryByRole('button', { name: /^(上移|下移)阶段 待办$/ })).not.toBeInTheDocument()
    // 用户阶段首条上移禁用、尾条下移禁用
    fireEvent.click(stageRow(2))
    expect(screen.getByRole('button', { name: '上移阶段 A' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下移阶段 A' })).toBeEnabled()
    expect(screen.queryByText('已在最前')).not.toBeInTheDocument()
    fireEvent.click(stageRow(4))
    expect(screen.getByRole('button', { name: '上移阶段 B' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '下移阶段 B' })).toBeDisabled()
    expect(screen.queryByText('已在最后')).not.toBeInTheDocument()

    // 再下移 C 回去：A、B、C
    await moveStageByPanel(user, 3, '下移')
    expect(order()).toEqual(['A', 'B', 'C'])

    // 卡片排序图标键盘可用：中间一条 ↑ / ↓ 各挪一格，首条上移禁用
    fireEvent.click(stageRow(3))
    const bUp = screen.getByRole('button', { name: '上移阶段 B' })
    bUp.focus()
    await user.keyboard('{Enter}')
    expect(order()).toEqual(['B', 'A', 'C'])
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('B')
    const bDown = screen.getByRole('button', { name: '下移阶段 B' })
    bDown.focus()
    await user.keyboard('{Enter}')
    expect(order()).toEqual(['A', 'B', 'C'])
    fireEvent.click(stageRow(2))
    expect(screen.getByRole('button', { name: '上移阶段 A' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '上移阶段 A' }))
    expect(order()).toEqual(['A', 'B', 'C'])

    // 再次上移 C 后保存，验证目标下标随重排重映射
    await moveStageByPanel(user, 4, '上移')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    // B 的「完成时」指向 C：C 从下标 3 移到 2
    expect(savedStage(draft, 'B').exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 2 }])
    // C 的「出错时」指向 A：A 仍在下标 1
    expect(savedStage(draft, 'C').exits).toEqual([{ on: 'errored', do: 'goto', stageIndex: 1 }])
  }, 20_000)

  it('新建工作流：交接目标候选为全部工作流，保存回传目标工作流与目标阶段', async () => {
    const other: WorkflowWithStages = {
      id: 'w2',
      name: '写作',
      description: '',
      createdAt: 't',
      stages: [
        {
          id: 'b0',
          workflowId: 'w2',
          name: '草稿',
          position: 0,
          entryMode: 'agent',
          agentId: 'ag1',
          exits: {},
          judge: null,
          handoffs: [],
        },
        {
          id: 'b1',
          workflowId: 'w2',
          name: '发布',
          position: 1,
          entryMode: 'agent',
          agentId: 'ag1',
          exits: {},
          judge: null,
          handoffs: [],
        },
      ],
    }
    kernel.setView('workflows.all', undefined, [other])
    kernel.setView('agents.all', undefined, [])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    // 内置「待办」不是终态：派单照常可配（名称与位置才锁）
    await user.type(workflowField('工作流名称'), '派单流')
    fireEvent.click(stageRow(1))
    await choose(user, '阶段1类型', '智能体')
    await user.click(screen.getByRole('button', { name: '阶段1新增派单' }))
    await user.click(screen.getByRole('combobox', { name: '阶段1派单1目标工作流' }))
    await user.click(await screen.findByRole('option', { name: '写作' }))
    await user.click(screen.getByRole('combobox', { name: '阶段1派单1目标阶段' }))
    expect(await screen.findByRole('option', { name: '草稿' })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: '发布' }))

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages[0]).toMatchObject({
      builtin: 'todo',
      handoffs: [{ on: 'done', workflowId: 'w2', stageId: 'b1' }],
    })
  })

  it('派单行的话题下拉：缺省「沿用来源话题」，改成「新开话题」后回传 thread=new', async () => {
    const other: WorkflowWithStages = {
      id: 'w2',
      name: '写作',
      description: '',
      createdAt: 't',
      stages: [
        {
          id: 'b0',
          workflowId: 'w2',
          name: '草稿',
          position: 0,
          entryMode: 'agent',
          agentId: 'ag1',
          exits: {},
          judge: null,
          handoffs: [],
        },
        {
          id: 'b1',
          workflowId: 'w2',
          name: '发布',
          position: 1,
          entryMode: 'agent',
          agentId: 'ag1',
          exits: {},
          judge: null,
          handoffs: [],
        },
      ],
    }
    kernel.setView('workflows.all', undefined, [other])
    kernel.setView('agents.all', undefined, [])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await user.type(workflowField('工作流名称'), '派单流')
    fireEvent.click(stageRow(1))
    await choose(user, '阶段1类型', '智能体')
    await user.click(screen.getByRole('button', { name: '阶段1新增派单' }))
    // 缺省：沿用来源话题
    expect(screen.getByRole('combobox', { name: '阶段1派单1话题' })).toHaveTextContent(
      '沿用来源话题',
    )
    await choose(user, '阶段1派单1话题', '新开话题')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages[0]?.handoffs?.[0]).toMatchObject({ thread: 'new' })
  })

  it('编辑已有工作流：回显交接目标、排除自身候选、切换工作流重置阶段、回传阶段 id', async () => {
    const current = workflowOf([
      {
        name: '待办',
        builtin: 'todo',
        handoffs: [{ on: 'done', workflowId: 'w2', stageId: 'b1' }],
      },
      { name: '进行中' },
      BUILTIN_SPECS[1],
      BUILTIN_SPECS[2],
      BUILTIN_SPECS[3],
    ])
    const target: WorkflowWithStages = {
      id: 'w2',
      name: '写作',
      description: '',
      createdAt: 't',
      stages: [
        {
          id: 'b0',
          workflowId: 'w2',
          name: '草稿',
          position: 0,
          entryMode: 'agent',
          agentId: 'ag1',
          exits: {},
          judge: null,
          handoffs: [],
        },
        {
          id: 'b1',
          workflowId: 'w2',
          name: '发布',
          position: 1,
          entryMode: 'agent',
          agentId: 'ag1',
          exits: {},
          judge: null,
          handoffs: [],
        },
      ],
    }
    const archive: WorkflowWithStages = { ...target, id: 'w3', name: '归档', stages: [] }
    kernel.setView('workflows.all', undefined, [current, target, archive])
    kernel.setView('agents.all', undefined, [])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={current} onSave={onSave} onCancel={vi.fn()} />)

    // 默认展开第一个自己添加的阶段（进行中）；派单挂在「待办」上，点开它
    fireEvent.click(stageRow(1))
    expect(
      await screen.findByRole('combobox', { name: '阶段1派单1目标工作流' }),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段1派单1目标工作流' })).toHaveTextContent(
        '写作',
      ),
    )
    expect(screen.getByRole('combobox', { name: '阶段1派单1目标阶段' })).toHaveTextContent('发布')
    // 进行中没配派单：它一行都没有
    fireEvent.click(stageRow(2))
    expect(screen.queryByRole('combobox', { name: '阶段2派单1目标阶段' })).not.toBeInTheDocument()
    fireEvent.click(stageRow(1))

    // 当前工作流不在候选里
    await user.click(screen.getByRole('combobox', { name: '阶段1派单1目标工作流' }))
    expect(screen.queryByRole('option', { name: '研发' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    // 删除这一行 → 整行消失；再加一行 → 触发条件回到本阶段的默认（跑完时）、
    await user.click(screen.getByRole('button', { name: '阶段1删除派单1' }))
    expect(screen.queryByRole('combobox', { name: '阶段1派单1目标工作流' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '阶段1新增派单' }))
    expect(screen.getByRole('combobox', { name: '阶段1派单1触发' })).toHaveTextContent('跑完时')
    expect(screen.getByRole('combobox', { name: '阶段1派单1目标阶段' })).toHaveTextContent('草稿')
    await choose(user, '阶段1派单1目标阶段', '发布')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages[0]).toMatchObject({
      id: 's0',
      handoffs: [{ on: 'done', workflowId: 'w2', stageId: 'b1' }],
    })
    expect(draft.stages[1]).toMatchObject({ id: 's1', handoffs: [] })
  }, 30_000)

  it('换目标工作流：目标阶段跟着落到新流程第一个会派活的阶段（M53）', async () => {
    const current = workflowWith([
      {
        name: '进行中',
        entryMode: 'agent',
        agentId: 'ag1',
        handoffs: [{ on: 'done', workflowId: 'w2', stageId: 'a0' }],
      },
    ])
    const targetA: WorkflowWithStages = {
      id: 'w2',
      name: '写作',
      description: '',
      createdAt: 't',
      stages: [
        {
          id: 'a0',
          workflowId: 'w2',
          name: '草稿',
          position: 0,
          entryMode: 'none',
          agentId: null,
          exits: {},
          judge: null,
          handoffs: [],
        },
        {
          id: 'a1',
          workflowId: 'w2',
          name: '执笔',
          position: 1,
          entryMode: 'agent',
          agentId: 'ag1',
          exits: {},
          judge: null,
          handoffs: [],
        },
      ],
    }
    const targetB: WorkflowWithStages = {
      id: 'w3',
      name: '发布流',
      description: '',
      createdAt: 't',
      stages: [
        {
          id: 'b0',
          workflowId: 'w3',
          name: '排版',
          position: 0,
          entryMode: 'agent',
          agentId: 'ag1',
          exits: {},
          judge: null,
          handoffs: [],
        },
        {
          id: 'b1',
          workflowId: 'w3',
          name: '上线',
          position: 1,
          entryMode: 'none',
          agentId: null,
          exits: {},
          judge: null,
          handoffs: [],
        },
      ],
    }
    kernel.setView('workflows.all', undefined, [current, targetA, targetB])
    kernel.setView('agents.all', undefined, [agent])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={current} onSave={onSave} onCancel={vi.fn()} />)

    // 原来指向「写作 / 草稿」（不派活）：照原值回显，不再就地提示
    fireEvent.click(stageRow(2))
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段2派单1目标阶段' })).toHaveTextContent(
        '草稿',
      ),
    )
    expect(screen.queryByText(/不派活/)).not.toBeInTheDocument()

    // 换到「发布流」：目标阶段自动落到它第一个会派活的阶段
    await choose(user, '阶段2派单1目标工作流', '发布流')
    expect(screen.getByRole('combobox', { name: '阶段2派单1目标阶段' })).toHaveTextContent('排版')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '进行中').handoffs?.[0]).toMatchObject({
      workflowId: 'w3',
      stageId: 'b0',
    })
  })

  it('交接目标工作流已不在清单：目标阶段候选为空，仍按视图值回显', () => {
    const existing = workflowOf([
      {
        name: '待办',
        builtin: 'todo',
        handoffs: [{ on: 'done', workflowId: 'gone', stageId: 'gs0' }],
      },
      BUILTIN_SPECS[1],
      BUILTIN_SPECS[2],
      BUILTIN_SPECS[3],
    ])
    kernel.setView('workflows.all', undefined, [])
    kernel.setView('agents.all', undefined, [])
    render(<CanvasWorkflowEditor workflow={existing} onSave={vi.fn()} onCancel={vi.fn()} />)
    // 目标的 id 仍原样回传（不在候选里，下拉按未设置展示），目标阶段候选为空
    expect(screen.getByRole('combobox', { name: '阶段1派单1目标工作流' })).toHaveTextContent(
      '选择工作流',
    )
    expect(screen.getByRole('combobox', { name: '阶段1派单1目标阶段' })).toHaveTextContent('首阶段')
  })

  it('子任务三字段：落点阶段 / 完成后动作 / 是否允许拆（M8）', async () => {
    const existing = workflowWith([{ name: '进行中' }])
    // 「待办」交给智能体才会展示子任务三字段：内置阶段只锁名称与位置
    const stages = existing.stages.map((stage) =>
      stage.builtin === 'todo' ? { ...stage, entryMode: 'agent' as const } : stage,
    )
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={{ ...existing, stages }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    // 默认展开第一个自己添加的阶段；内置「待办」要自己点开
    fireEvent.click(stageRow(1))
    await choose(user, '阶段1子任务落点阶段', '进行中')
    await choose(user, '阶段1子任务完成后', '唤醒父 Agent')
    await choose(user, '阶段1允许拆子任务', '禁止')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages[0]).toMatchObject({
      subtaskStageId: 's1',
      onChildrenSettled: 'wake',
      spawnPolicy: 'off',
    })
  }, 30_000)

  it('最低档位（M58）：缺省所有任务都能进，改成「仅 full」后保存原样提交', async () => {
    const existing = workflowWith([{ name: '实现' }])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 缺省 quick：触发器显示「所有任务」
    expect(screen.getByRole('combobox', { name: '阶段2最低档位' })).toHaveTextContent('所有任务')
    // 内置阶段不参与档位过滤，所以没有这个下拉
    expect(screen.queryByRole('combobox', { name: '阶段1最低档位' })).toBeNull()

    await choose(user, '阶段2最低档位', '仅 full（只有人验收的单才进）')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '实现')).toMatchObject({ minTier: 'full' })
  })

  it('阶段「要干什么」：按阶段独立编辑，切换阶段不丢（M9）', { timeout: 20_000 }, async () => {
    const existing = workflowWith([
      { name: '方案', instructions: '读需求，出方案' },
      { name: '实现' },
    ])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('workflows.all', undefined, [])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 默认展开第一个自己添加的阶段：已有说明回显
    expect(screen.getByLabelText('阶段2要干什么')).toHaveValue('读需求，出方案')
    await user.clear(screen.getByLabelText('阶段2要干什么'))
    await user.type(screen.getByLabelText('阶段2要干什么'), '读需求，列改动文件')

    fireEvent.click(stageRow(3))
    expect(screen.getByLabelText('阶段3要干什么')).toHaveValue('')
    await user.type(screen.getByLabelText('阶段3要干什么'), '按方案实现并自测')

    // 回到阶段 2：草稿仍在
    fireEvent.click(stageRow(2))
    expect(screen.getByLabelText('阶段2要干什么')).toHaveValue('读需求，列改动文件')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '方案')).toMatchObject({
      id: 's1',
      instructions: '读需求，列改动文件',
    })
    expect(savedStage(draft, '实现')).toMatchObject({ id: 's2', instructions: '按方案实现并自测' })
  })

  it('重排阶段：选中跟随被移动的阶段，属性面板始终显示当前选中项', async () => {
    const existing = workflowWith([{ name: 'A' }, { name: 'B' }, { name: 'C' }])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('workflows.all', undefined, [])
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={vi.fn()} onCancel={vi.fn()} />)

    const order = (): (string | null)[] =>
      [2, 3, 4].map((index) => stageRow(index).dataset.stageName ?? null)

    // 选中 C 并上移：顺序变为 A、C、B，选中与属性面板跟着 C 走
    await moveStageByPanel(user, 4, '上移')
    expect(order()).toEqual(['A', 'C', 'B'])
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('C')

    // 选中 B（现在第 4 行）并上移：顺序回到 A、B、C，选中跟着 B 到第 3 行
    await moveStageByPanel(user, 4, '上移')
    expect(order()).toEqual(['A', 'B', 'C'])
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('B')
  })

  it('删掉自己添加的唯一阶段：四个内置阶段仍在，右侧落回内置阶段', async () => {
    const user = userEvent.setup()
    kernel.setView('agents.all', undefined, [])
    kernel.setView('workflows.all', undefined, [])
    render(<CanvasWorkflowEditor workflow={null} onSave={vi.fn()} onCancel={vi.fn()} />)

    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    expect(stageRow(5)).toBeInTheDocument()
    await confirmDelete(user)

    // 内置四件套一个都不少，右侧回到内置阶段（名称只读、没有删除入口）
    expect(queryStageRow(5)).not.toBeInTheDocument()
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('已阻塞')
    expect(screen.getByLabelText('阶段2名称')).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()

    // 还能继续加阶段
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    expect(screen.getByLabelText('阶段2名称')).toHaveValue('阶段1')
  })

  it('重排阶段：目标指向被让位的阶段时，目标下标 +1（重映射往上挪的方向）', async () => {
    const existing = workflowWith([
      { name: 'A', exits: { done: { goto: 'B' } } },
      { name: 'B' },
      { name: 'C' },
    ])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('workflows.all', undefined, [])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // C 拖到 B 的位置：B 从下标 3 被挤到 4，A 指向 B 的下标要同步 +1
    await moveStageByPanel(user, 4, '上移')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages.map((s) => s.name)).toEqual([
      '待办',
      'A',
      'C',
      'B',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(savedStage(draft, 'A').exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 3 }])
  })

  it('重排阶段：目标指向被让位的阶段时，目标下标 -1（重映射往下挪的方向）', async () => {
    const existing = workflowWith([
      { name: 'A' },
      { name: 'B' },
      { name: 'C', exits: { done: { goto: 'B' } } },
    ])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('workflows.all', undefined, [])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // A 拖到 B 的位置：B 从下标 3 被挤到 2，C 指向 B 的下标要同步 -1
    await moveStageByPanel(user, 2, '下移')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages.map((s) => s.name)).toEqual([
      '待办',
      'B',
      'A',
      'C',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(savedStage(draft, 'C').exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 1 }])
  })

  it('子任务三字段可清空回默认：选空项落 null', async () => {
    const existing = workflowWith([{ name: '待办2' }])
    const stages = existing.stages.map((stage) =>
      stage.builtin === 'todo' ? { ...stage, entryMode: 'agent' as const } : stage,
    )
    kernel.setView('agents.all', undefined, [])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={{ ...existing, stages }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    fireEvent.click(stageRow(1))
    // 先设为非空再清空：每次选空项都应落回 null（清空即回默认）
    await choose(user, '阶段1子任务落点阶段', '待办2')
    await choose(user, '阶段1子任务落点阶段', '跟随当前阶段')
    await choose(user, '阶段1子任务完成后', '仅通知')
    await choose(user, '阶段1子任务完成后', '按阶段推断')
    await choose(user, '阶段1允许拆子任务', '禁止')
    await choose(user, '阶段1允许拆子任务', '允许')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages[0]).toMatchObject({
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
    })
  }, 30_000)

  it('闸门：切到闸门自动交给智能体，护栏与两侧出口可编辑（M32）', async () => {
    const existing = workflowWith([{ name: '执行' }, { name: '自测' }, { name: '结束' }])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    fireEvent.click(stageRow(3))
    await choose(user, '阶段3类型', '智能体闸门')

    // 切到闸门即自动交给智能体，并给出默认 3 次护栏
    expect(screen.getByRole('combobox', { name: '阶段3智能体' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '阶段3放行护栏' })).toHaveTextContent('3 次')
    // 判定阶段没有「完成时」这一行：跑完没结论不构成去向
    expect(screen.queryByRole('combobox', { name: '阶段3完成时去向' })).not.toBeInTheDocument()

    await choose(user, '阶段3放行护栏', '5 次')
    await choose(user, '阶段3智能体', 'coder')
    await choose(user, '阶段3通过时去向', '进入指定阶段')
    await choose(user, '阶段3通过时目标阶段', '结束')
    await choose(user, '阶段3未通过时去向', '进入指定阶段')
    await choose(user, '阶段3未通过时目标阶段', '执行')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '自测')).toMatchObject({
      entryMode: 'agent',
      agentId: 'ag1',
      judge: { maxFails: 5 },
      // 「结束」在下标 3、「执行」在下标 1
      exits: [
        { on: 'passed', do: 'goto', stageIndex: 3 },
        { on: 'failed', do: 'goto', stageIndex: 1 },
      ],
    })
  }, 30_000)

  it('闸门：已有配置还原成判定者 + 出口表，切回普通类型清掉判定者（M32）', async () => {
    const existing = workflowWith([
      { name: '执行' },
      {
        name: '自测',
        judge: { maxFails: 2 },
        exits: { passed: { goto: '结束' }, failed: { goto: '执行' } },
      },
      { name: '结束' },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    fireEvent.click(stageRow(3))
    // 还原：类型显示为闸门，护栏与两侧出口的目标阶段按下标回填
    expect(screen.getByRole('combobox', { name: '阶段3类型' })).toHaveTextContent('智能体闸门')
    expect(screen.getByRole('combobox', { name: '阶段3放行护栏' })).toHaveTextContent('2 次')
    expect(screen.getByRole('combobox', { name: '阶段3通过时目标阶段' })).toHaveTextContent('结束')
    expect(screen.getByRole('combobox', { name: '阶段3未通过时目标阶段' })).toHaveTextContent(
      '执行',
    )

    // 切回普通类型：判定者消失，出口表换成完成 / 出错两行
    await choose(user, '阶段3类型', '智能体')
    expect(screen.queryByRole('combobox', { name: '阶段3放行护栏' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '阶段3通过时去向' })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '阶段3完成时去向' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    // 判定两侧的出口一并收掉（内核不接受非判定阶段有通过 / 未通过）
    expect(savedStage(draft, '自测')).toMatchObject({
      entryMode: 'agent',
      judge: null,
      exits: [],
    })
  }, 30_000)

  it('不交接：同样只留名称与类型，保存时把看不见的字段归一', async () => {
    const existing = workflowWith([
      {
        name: '实现',
        exits: { done: { goto: '收尾' }, errored: { goto: '收尾' } },
        subtaskStageId: '收尾',
        onChildrenSettled: 'notify',
        spawnPolicy: 'off',
        instructions: '按方案实现',
      },
      { name: '收尾' },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    await choose(user, '阶段2类型', '不交接')

    for (const label of [
      '阶段2智能体',
      '阶段2完成时去向',
      '阶段2出错时去向',
      '阶段2放行护栏',
      '阶段2派单1目标工作流',
      '阶段2子任务落点阶段',
      '阶段2子任务完成后',
      '阶段2允许拆子任务',
    ]) {
      expect(screen.queryByRole('combobox', { name: label })).not.toBeInTheDocument()
    }
    expect(screen.queryByLabelText('阶段2要干什么')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '实现')).toEqual({
      id: 's1',
      name: '实现',
      entryMode: 'none',
      builtin: null,
      agentId: null,
      exits: [],
      handoffs: [],
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
      instructions: '按方案实现',
      acceptance: [],
      runTimeoutMs: null,
      notifyOnPark: false,
      minTier: 'quick',
      judge: null,
      script: null,
    })
  }, 30_000)

  it('交给用户：只留名称与类型，保存时把看不见的字段归一', async () => {
    const existing = workflowWith([
      {
        name: '实现',
        exits: { done: { goto: '收尾' } },
        subtaskStageId: '收尾',
        onChildrenSettled: 'wake',
        spawnPolicy: 'off',
        instructions: '按方案实现',
      },
      { name: '收尾' },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    await choose(user, '阶段2类型', '交给用户')

    // 除名称与类型外一律不展示
    expect(screen.getByLabelText('阶段2名称')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '阶段2类型' })).toHaveTextContent('交给用户')
    for (const label of [
      '阶段2智能体',
      '阶段2完成时去向',
      '阶段2出错时去向',
      '阶段2放行护栏',
      '阶段2派单1目标工作流',
      '阶段2子任务落点阶段',
      '阶段2子任务完成后',
      '阶段2允许拆子任务',
    ]) {
      expect(screen.queryByRole('combobox', { name: label })).not.toBeInTheDocument()
    }
    expect(screen.queryByLabelText('阶段2要干什么')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '实现')).toEqual({
      id: 's1',
      name: '实现',
      entryMode: 'user',
      builtin: null,
      agentId: null,
      exits: [],
      handoffs: [],
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
      // 提示词资料段没有副作用，原文保留，切回智能体还能用
      instructions: '按方案实现',
      acceptance: [],
      runTimeoutMs: null,
      notifyOnPark: false,
      minTier: 'quick',
      judge: null,
      script: null,
    })
  }, 30_000)

  it('闸门：派单可配（不含「跑完时」），子任务仍不展示，保存时归一', async () => {
    const existing = workflowWith([
      {
        name: '实现',
        // 判定阶段没有「完成时」这一支：面板上不展示，保存前要归一掉
        exits: { done: { goto: '收尾' }, passed: { goto: '收尾' }, failed: { goto: '收尾' } },
        subtaskStageId: '收尾',
        onChildrenSettled: 'wake',
        spawnPolicy: 'off',
        instructions: '跑一遍验收命令',
        judge: { maxFails: 3 },
      },
      { name: '收尾' },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 闸门只判定：护栏与通过 / 未通过 / 出错三行在，子任务不在；派单可以配（跑完没结论不算离开）
    expect(screen.getByRole('combobox', { name: '阶段2放行护栏' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '阶段2通过时去向' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '阶段2出错时去向' })).toBeInTheDocument()
    expect(screen.getByLabelText('阶段2要干什么')).toHaveValue('跑一遍验收命令')
    expect(screen.getByRole('button', { name: '阶段2新增派单' })).toBeInTheDocument()
    expect(screen.getByText('不派单。')).toBeInTheDocument()
    for (const label of [
      '阶段2派单1目标工作流',
      '阶段2子任务落点阶段',
      '阶段2子任务完成后',
      '阶段2允许拆子任务',
      // 判定阶段跑完不给结论就不算离开，没有「完成时」这一行
      '阶段2完成时去向',
    ]) {
      expect(screen.queryByRole('combobox', { name: label })).not.toBeInTheDocument()
    }

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '实现')).toMatchObject({
      entryMode: 'agent',
      agentId: 'ag1',
      judge: { maxFails: 3 },
      // 「收尾」在下标 2，「实现」在下标 1；「完成时」那一行保存前被归一掉
      exits: [
        { on: 'passed', do: 'goto', stageIndex: 2 },
        { on: 'failed', do: 'goto', stageIndex: 2 },
      ],
      instructions: '跑一遍验收命令',
    })
    // 闸门不拆子任务：子任务三项保存时归一
    expect(savedStage(draft, '实现')).toMatchObject({
      handoffs: [],
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
    })
  }, 30_000)

  it('已完成 / 已取消是终态：交接两块不展示，保存清掉旧交接配置', async () => {
    const existing = workflowOf([
      BUILTIN_SPECS[0],
      BUILTIN_SPECS[1],
      {
        name: '已完成',
        builtin: 'done',
        entryMode: 'agent',
        handoffs: [{ on: 'done', workflowId: 'w2', stageId: 'b1' }],
      },
      { name: '已取消', builtin: 'cancelled', entryMode: 'agent' },
    ])
    kernel.setView('workflows.all', undefined, [])
    kernel.setView('agents.all', undefined, [agent])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    for (const [position, name, rowName] of [
      ['阶段3', '已完成', '阶段 已完成，智能体，内置'],
      ['阶段4', '已取消', '阶段 已取消，智能体，内置'],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: rowName }))
      expect(screen.getByLabelText(`${position}名称`)).toHaveValue(name)
      // 派单不渲染，取而代之的是一句说明
      expect(
        screen.queryByRole('combobox', { name: `${position}派单1目标工作流` }),
      ).not.toBeInTheDocument()
      expect(screen.getByText('已完成 / 已取消是终态，不派单。')).toBeInTheDocument()
      // 子任务是派活落点，不是交接：仍然可配
      expect(
        screen.getByRole('combobox', { name: `${position}子任务落点阶段` }),
      ).toBeInTheDocument()
    }

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '已完成')).toMatchObject({
      handoffs: [],
    })
  }, 30_000)

  it('派单：闸门阶段的行不含「跑完时」，换目标工作流后目标阶段回到首阶段', async () => {
    const existing = workflowWith([{ name: '评审', judge: { maxFails: 2 } }, { name: '修复' }])
    const target: WorkflowWithStages = {
      id: 'w2',
      name: '写作',
      description: '',
      createdAt: 't',
      stages: [
        {
          id: 'b0',
          workflowId: 'w2',
          name: '草稿',
          position: 0,
          entryMode: 'none',
          agentId: null,
          exits: {},
          judge: null,
          handoffs: [],
        },
        {
          id: 'b1',
          workflowId: 'w2',
          name: '发布',
          position: 1,
          entryMode: 'none',
          agentId: null,
          exits: {},
          judge: null,
          handoffs: [],
        },
      ],
    }
    const empty: WorkflowWithStages = { ...target, id: 'w3', name: '归档', stages: [] }
    kernel.setView('workflows.all', undefined, [existing, target, empty])
    kernel.setView('agents.all', undefined, [agent])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 「评审」是第 2 行（待办之后）；闸门只判定，跑完没结论不算离开
    fireEvent.click(stageRow(2))
    await user.click(screen.getByRole('button', { name: '阶段2新增派单' }))
    await user.click(screen.getByRole('combobox', { name: '阶段2派单1触发' }))
    expect(screen.queryByRole('option', { name: '跑完时' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('option', { name: '通过时' }))

    // 选好目标阶段后换目标工作流：目标阶段回到「首阶段」
    await user.click(screen.getByRole('combobox', { name: '阶段2派单1目标工作流' }))
    await user.click(await screen.findByRole('option', { name: '写作' }))
    await choose(user, '阶段2派单1目标阶段', '发布')
    await user.click(screen.getByRole('combobox', { name: '阶段2派单1目标工作流' }))
    await user.click(await screen.findByRole('option', { name: '归档' }))
    expect(screen.getByRole('combobox', { name: '阶段2派单1目标阶段' })).toHaveTextContent('首阶段')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '评审')).toMatchObject({
      handoffs: [{ on: 'passed', workflowId: 'w3', stageId: null }],
    })
  }, 30_000)

  it('新增阶段落在「已阻塞」之前：指向内置阶段的出口下标顺延', async () => {
    const existing = workflowWith([{ name: 'A', exits: { done: { goto: '已阻塞' } } }])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 插入前：A = 阶段2、「已阻塞」= 阶段3
    expect(stageRow(3).textContent).toContain('已阻塞')
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])

    // 插入后：新阶段占第 3 行，「已阻塞」被挤到第 4 行，并且新阶段直接展开
    expect(stageRow(4).textContent).toContain('已阻塞')
    expect(screen.getByLabelText('阶段3名称')).toHaveValue('阶段2')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages.map((s) => s.name)).toEqual([
      '待办',
      'A',
      '阶段2',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    // 「已阻塞」从下标 2 顺延到 3
    expect(savedStage(draft, 'A').exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 3 }])
    expect(savedStage(draft, '阶段2').builtin).toBeNull()
  })

  it('编辑老数据：视图里没有内置阶段时隐式补出，保存带上 builtin 键', async () => {
    const existing = workflowOf([{ name: '方案' }, { name: '实现' }])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 默认展开第一个自己添加的阶段（方案）；补出来的「待办」要点开看
    fireEvent.click(stageRow(1))
    expect(screen.getByLabelText('阶段1名称')).toHaveValue('待办')
    expect(screen.getByLabelText('阶段1名称')).toHaveAttribute('readonly')
    expect(stageRow(6).textContent).toContain('已取消')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages.map((s) => s.name)).toEqual([
      '待办',
      '方案',
      '实现',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(draft.stages.map((s) => s.builtin ?? null)).toEqual([
      'todo',
      null,
      null,
      'blocked',
      'done',
      'cancelled',
    ])
    // 补出来的内置阶段不带 id（由内核分配），既有阶段 id 原样回传
    expect(draft.stages.map((s) => s.id)).toEqual([
      undefined,
      's0',
      's1',
      undefined,
      undefined,
      undefined,
    ])
  })
})

describe('CanvasWorkflowEditor 校验与失败反馈', () => {
  beforeEach(() => {
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [])
  })

  it('名称为空点保存：不发命令，名称下方就地给必填提示', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('工作流名称必填')).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
    // 名称错误会把选中拉到右侧工作流设置：面板里只剩名称一个必填标识
    expect(screen.getAllByText('必填')).toHaveLength(1)
    expect(screen.getByLabelText('工作流名称')).toHaveFocus()
    // 只填空格也算空
    await user.type(workflowField('工作流名称'), '   ')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('阶段名称为空：拦住保存，并把右侧展开拉到出错的阶段', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={workflowWith([{ name: '进行中' }])}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    fireEvent.click(stageRow(2))
    await user.clear(screen.getByLabelText('阶段2名称'))
    // 展开回阶段 1：保存时应自动跳回出错的阶段 2
    fireEvent.click(stageRow(1))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('阶段名称必填')).toBeInTheDocument()
    expect(stageRow(2)).toHaveAttribute('aria-current', 'true')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('阶段名重复：拦住保存，把右侧展开拉到重复的阶段并就地提示', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={workflowWith([{ name: '进行中' }, { name: '收尾' }])}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    fireEvent.click(stageRow(3))
    await user.clear(screen.getByLabelText('阶段3名称'))
    await user.type(screen.getByLabelText('阶段3名称'), ' 进行中 ')
    // 展开回阶段 2：保存时应自动跳回重复的阶段 3
    fireEvent.click(stageRow(2))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('阶段名称「进行中」重复，请保持阶段名唯一')).toBeInTheDocument()
    expect(stageRow(3)).toHaveAttribute('aria-current', 'true')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('空白草稿直接保存：内置阶段不算「没有阶段」，只报工作流名称必填', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('工作流名称必填')).toBeInTheDocument()
    expect(screen.queryByText('工作流至少要有一个阶段')).not.toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('流转目标悬空：拦住保存并说明要重新选', async () => {
    const stale: WorkflowInput = {
      name: '旧流',
      description: '',
      stages: [
        {
          name: '待办',
          entryMode: 'agent',
          agentId: 'ag1',
          exits: [{ on: 'done', do: 'goto', stageIndex: 5 }],
          handoffs: [],
          subtaskStageId: null,
          onChildrenSettled: null,
          spawnPolicy: null,
          instructions: '',
          acceptance: [],
          runTimeoutMs: null,
          notifyOnPark: false,
          minTier: 'quick',
          judge: null,
        },
      ],
    }
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor workflow={null} initial={stale} onSave={onSave} onCancel={vi.fn()} />,
    )

    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText(/的流转目标还没选，请选择目标阶段/)).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('悬空目标的错误条：展开别的阶段后仍在页脚可见（不被切走）', async () => {
    const initial: WorkflowInput = {
      name: '旧流',
      description: '',
      stages: [
        {
          name: '待办',
          entryMode: 'agent',
          agentId: 'ag1',
          exits: [{ on: 'done', do: 'goto', stageIndex: 9 }],
          handoffs: [],
          subtaskStageId: null,
          onChildrenSettled: null,
          spawnPolicy: null,
          instructions: '',
          acceptance: [],
          runTimeoutMs: null,
          notifyOnPark: false,
          minTier: 'quick',
          judge: null,
        },
      ],
    }
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={initial}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText(/的流转目标还没选，请选择目标阶段/)).toBeInTheDocument()

    // 切到别的阶段：阶段面板里看不到这条错误了，但页脚仍要说清楚哪里不对
    fireEvent.click(stageRow(3))
    expect(screen.getByText(/的流转目标还没选，请选择目标阶段/)).toBeInTheDocument()
  })

  it('保存失败：就地展示原因、草稿不丢、按钮恢复可点', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('磁盘写不进去'))
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await user.type(workflowField('工作流名称'), '研发')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('保存失败：磁盘写不进去')).toBeInTheDocument()
    expect(workflowField('工作流名称')).toHaveValue('研发')
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
  })

  it('保存失败为非 Error 值时按字符串展示', async () => {
    // 桥接可能抛出非 Error 值：错误文案统一转成字符串
    const onSave = vi.fn().mockRejectedValue('磁盘写不进去')
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await user.type(workflowField('工作流名称'), '研发')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('保存失败：磁盘写不进去')).toBeInTheDocument()
    expect(workflowField('工作流名称')).toHaveValue('研发')
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
  })

  it('保存提进行中：按钮文案交代原因，且不接受第二次点击', async () => {
    const onSave = vi.fn(() => new Promise<void>(() => {}))
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await user.type(workflowField('工作流名称'), '研发')
    await user.click(screen.getByRole('button', { name: '保存' }))

    const saving = await screen.findByRole('button', { name: '保存中…' })
    expect(saving).toBeDisabled()
    await user.click(saving)
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('保存前 trim：名称两端空格不落库', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await user.type(workflowField('工作流名称'), '  研发  ')
    // 内置阶段的名称改不了，trim 只作用在自己添加的阶段上
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    await user.clear(screen.getByLabelText('阶段2名称'))
    await user.type(screen.getByLabelText('阶段2名称'), '  阶段甲  ')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.name).toBe('研发')
    expect(draft.stages.map((stage) => stage.name)).toEqual([
      '待办',
      '阶段甲',
      '已阻塞',
      '已完成',
      '已取消',
    ])
  })

  it('删除中间阶段：后面的流转下标跟着前移，不会静默指错', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    const existing = workflowWith([
      { name: 'A', exits: { done: { goto: 'C' } } },
      { name: 'B', exits: { done: { goto: 'C' } } },
      { name: 'C' },
    ])
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 删掉 B：C 从下标 4 前移到 3，A 的「完成时」出口要跟着改
    fireEvent.click(stageRow(3))
    await confirmDelete(user)
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages.map((stage) => stage.name)).toEqual([
      '待办',
      'A',
      'C',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(savedStage(draft, 'A').exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 2 }])
  })
})

describe('CanvasWorkflowEditor 阶段流转目标与闸门去向', () => {
  beforeEach(() => {
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [])
  })

  it('闸门出口指向已不存在的阶段：目标还原成未指定（等重新选）', async () => {
    const existing = workflowWith([
      { name: '执行' },
      { name: '判定', judge: { maxFails: 2 } },
      { name: '收尾' },
    ])
    // 目标阶段已被删：视图里只剩 id，编辑器还原不出下标
    const gone: StagePrimary = { do: 'goto', stageId: 'gone' }
    const stages = existing.stages.map((stage) =>
      stage.name === '判定' ? { ...stage, exits: { ...stage.exits, passed: gone } } : stage,
    )
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={{ ...existing, stages }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    // 落点不在阶段列表里：目标按「未指定」回显，未通过这一行仍是默认（进入已阻塞）
    fireEvent.click(stageRow(3))
    expect(screen.getByRole('combobox', { name: '阶段3通过时去向' })).toHaveTextContent(
      '进入指定阶段',
    )
    expect(screen.getByRole('combobox', { name: '阶段3通过时目标阶段' })).toHaveTextContent(
      '选择阶段',
    )
    expect(screen.getByRole('combobox', { name: '阶段3未通过时去向' })).toHaveTextContent(
      '进入已阻塞',
    )

    // 目标没还原出来：保存前拦住并定位到出口小节；重新选好目标后才能保存
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('「判定」的流转目标还没选，请选择目标阶段')).toBeInTheDocument()
    expect(stageRow(3)).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText('出口', { selector: '[data-stage-section="exit"]' })).toHaveFocus()
    expect(onSave).not.toHaveBeenCalled()

    await choose(user, '阶段3通过时目标阶段', '收尾')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '判定').judge).toEqual({ maxFails: 2 })
    expect(savedStage(draft, '判定').exits).toEqual([{ on: 'passed', do: 'goto', stageIndex: 3 }])
  })

  it('删掉被别的阶段指向的阶段：那个目标清成 null（不会静默指到别的阶段）', async () => {
    const existing = workflowWith([
      { name: 'A', exits: { done: { goto: 'B' } } },
      { name: 'B' },
      // C 指回 A：删掉中间的 B 时，它前面的目标不该被动到
      { name: 'C', exits: { errored: { goto: 'A' } } },
    ])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 删掉 B：A 的「完成时」正好指向它，清成 null 后保存被拦下，不会静默指到 C
    fireEvent.click(stageRow(3))
    await confirmDelete(user)
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('「A」的流转目标还没选，请选择目标阶段')).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()

    // 重新给 A 选好目标 C 后再保存：C 指向 A 的下标也不受删除影响
    fireEvent.click(stageRow(2))
    await choose(user, '阶段2完成时目标阶段', 'C')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages.map((stage) => stage.name)).toEqual([
      '待办',
      'A',
      'C',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(savedStage(draft, 'A').exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 2 }])
    // C 指向删除点之前的 A：下标不变
    expect(savedStage(draft, 'C').exits).toEqual([{ on: 'errored', do: 'goto', stageIndex: 1 }])
  })

  it('删阶段：带判定的阶段保住判定者并重映射出口，没判定的阶段判定者仍为 null', async () => {
    const existing = workflowWith([
      { name: 'A' },
      { name: '判定', judge: { maxFails: 2 }, exits: { passed: { goto: 'C' } } },
      { name: 'C' },
    ])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 删掉 A：判定阶段还在，它的判定者要保住，出口跟着重映射
    fireEvent.click(stageRow(2))
    await confirmDelete(user)
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages.map((stage) => stage.name)).toEqual([
      '待办',
      '判定',
      'C',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    // C 从下标 3 前移到 2，判定的「通过时」跟着改
    expect(savedStage(draft, '判定').judge).toEqual({ maxFails: 2 })
    expect(savedStage(draft, '判定').exits).toEqual([{ on: 'passed', do: 'goto', stageIndex: 2 }])
    // 没判定的阶段判定者仍是 null
    expect(savedStage(draft, 'C').judge).toBeNull()
  })

  it('重排阶段：带判定的阶段保住判定者，出口跟着重映射', async () => {
    const existing = workflowWith([
      { name: 'A' },
      { name: '判定', judge: { maxFails: 2 }, exits: { passed: { goto: 'C' } } },
      { name: 'C' },
    ])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // C 拖到判定的位置：C 从下标 3 移到 2，判定的「通过时」要跟着改
    await moveStageByPanel(user, 4, '上移')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(draft.stages.map((stage) => stage.name)).toEqual([
      '待办',
      'A',
      'C',
      '判定',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(savedStage(draft, '判定').judge).toEqual({ maxFails: 2 })
    expect(savedStage(draft, '判定').exits).toEqual([{ on: 'passed', do: 'goto', stageIndex: 2 }])
  })

  it('闸门两个去向可以选回默认：通过=下一阶段、未通过=进入已阻塞', async () => {
    const existing = workflowWith([
      { name: '执行' },
      {
        name: '判定',
        judge: { maxFails: 2 },
        exits: { passed: { goto: '收尾' }, failed: { goto: '执行' } },
      },
      { name: '收尾' },
    ])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    fireEvent.click(stageRow(3))
    // 先换成别的动作，再选回「默认」：这一行从出口表里收回去，由内核补缺省
    await choose(user, '阶段3通过时去向', '停在这里等人')
    await choose(user, '阶段3未通过时去向', '停在这里等人')
    await choose(user, '阶段3通过时去向', '下一阶段')
    await choose(user, '阶段3未通过时去向', '进入已阻塞')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '判定').judge).toEqual({ maxFails: 2 })
    expect(savedStage(draft, '判定').exits).toEqual([])
  })

  it('预填草稿里的阶段没有「要干什么」：输入框回显空串', () => {
    const initial: WorkflowInput = {
      name: '研发',
      description: '',
      stages: [
        {
          name: '待办',
          entryMode: 'agent',
          agentId: 'ag1',
          exits: [],
          handoffs: [],
          subtaskStageId: null,
          onChildrenSettled: null,
          spawnPolicy: null,
          judge: null,
        },
      ],
    }
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={initial}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    expect(screen.getByLabelText('阶段1要干什么')).toHaveValue('')
  })

  it('执行阶段不渲染验收输入框：判据只属于闸门（M34）', async () => {
    const existing = workflowWith([
      { name: '执行', acceptance: ['pnpm check 退出码 0'] },
      { name: '收尾' },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    render(<CanvasWorkflowEditor workflow={existing} onSave={vi.fn()} onCancel={vi.fn()} />)

    fireEvent.click(stageRow(2))
    // 交智能体的执行阶段：要干什么在，验收与轮次都不在
    expect(screen.getByLabelText('阶段2要干什么')).toBeInTheDocument()
    expect(screen.queryByLabelText('阶段2验收')).not.toBeInTheDocument()
    expect(screen.queryByText(/判定者要逐条给证据/)).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '阶段2轮次上限' })).not.toBeInTheDocument()
  }, 30_000)

  it('保存执行阶段时验收归一为空：看不见的判据不提交', async () => {
    const existing = workflowWith([
      { name: '执行', acceptance: ['pnpm check 退出码 0', '不改数据库 schema'] },
      { name: '收尾' },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    // 执行阶段不声明验收：留着内核会以「非判定阶段配了验收」整份拒收
    expect(savedStage(draft, '执行').acceptance).toEqual([])
    expect(savedStage(draft, '执行')).toMatchObject({ entryMode: 'agent', judge: null })
  }, 30_000)

  it('闸门阶段渲染验收：一条一行、按 1 基序号展示，并给出逐条给证据的提示', async () => {
    const existing = workflowWith([
      { name: '执行' },
      {
        name: '评审',
        judge: { maxFails: 2 },
        acceptance: ['pnpm check 退出码 0', '覆盖每条 Given/When/Then'],
      },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    fireEvent.click(stageRow(3))
    // 提示写清判定者的义务：checks 里带 acceptance 序号，漏一条算没给结论
    expect(screen.getByText(/checks 带 acceptance 序号/)).toBeInTheDocument()
    const acceptance = screen.getByLabelText('阶段3验收')
    expect(acceptance).toHaveValue('pnpm check 退出码 0\n覆盖每条 Given/When/Then')

    // 序号与提示词同口径（1 基），编辑时仍按行
    const sequence = screen.getByRole('list', { name: '阶段3验收序号' })
    expect(
      within(sequence)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1. pnpm check 退出码 0', '2. 覆盖每条 Given/When/Then'])

    fireEvent.change(acceptance, {
      target: { value: 'pnpm check 退出码 0\n覆盖每条 Given/When/Then\n没有 P0 未解决问题' },
    })
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '评审')).toMatchObject({
      judge: { maxFails: 2 },
      acceptance: ['pnpm check 退出码 0', '覆盖每条 Given/When/Then', '没有 P0 未解决问题'],
    })
  }, 30_000)

  it('闸门阶段验收自带序号时预览不叠号：仍按 1 基序号展示，输入框保留原文', async () => {
    const existing = workflowWith([
      { name: '执行' },
      {
        name: '评审',
        judge: { maxFails: 2 },
        acceptance: ['1. pnpm check 退出码 0', '2) 覆盖每条 Given/When/Then'],
      },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    render(<CanvasWorkflowEditor workflow={existing} onSave={vi.fn()} onCancel={vi.fn()} />)

    fireEvent.click(stageRow(3))
    expect(screen.getByLabelText('阶段3验收')).toHaveValue(
      '1. pnpm check 退出码 0\n2) 覆盖每条 Given/When/Then',
    )
    const sequence = screen.getByRole('list', { name: '阶段3验收序号' })
    expect(
      within(sequence)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1. pnpm check 退出码 0', '2. 覆盖每条 Given/When/Then'])
  }, 30_000)

  it('闸门没有验收条目：说明只要求一条全 0 的 checks，保存提交空数组', async () => {
    const existing = workflowWith([{ name: '执行' }, { name: '评审', judge: { maxFails: 2 } }])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    fireEvent.click(stageRow(3))
    expect(screen.getByText(/只要求一条全 0 的 checks/)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: '阶段3验收序号' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '评审').acceptance).toEqual([])
  }, 30_000)

  it('闸门阶段：单轮超时选「默认」回落到 null（改用全局缺省）', async () => {
    const existing = workflowWith([{ name: '执行' }, { name: '评审', judge: { maxFails: 2 } }])
    const gate = existing.stages.find((item) => item.name === '评审')
    if (gate === undefined) throw new Error('夹具缺「评审」阶段')
    gate.runTimeoutMs = 600_000
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    fireEvent.click(stageRow(3))
    expect(screen.getByRole('combobox', { name: '阶段3单轮超时' })).toHaveTextContent('10 分钟')
    await choose(user, '阶段3单轮超时', '默认（60 分钟）')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    // null 表示用全局缺省，不是 0 / 60 分钟写死
    expect(savedStage(draft, '评审')).toMatchObject({ runTimeoutMs: null })
  }, 30_000)
})

describe('moveStageToIndex（排序落点：跨多行也一样重映射）', () => {
  const stages = (): NormalizedStage[] => [
    {
      name: 'A',
      entryMode: 'agent',
      exits: [{ on: 'done', do: 'goto', stageIndex: 1 }],
      judge: null,
    },
    {
      name: 'B',
      entryMode: 'agent',
      exits: [{ on: 'errored', do: 'goto', stageIndex: 0 }],
      judge: null,
    },
    {
      name: 'C',
      entryMode: 'agent',
      judge: { maxFails: 2 },
      exits: [
        { on: 'passed', do: 'goto', stageIndex: 0 },
        { on: 'failed', do: 'goto', stageIndex: 2 },
      ],
    },
    { name: 'D', entryMode: 'none', exits: [], judge: null },
  ]

  it('相邻一格（面板 ↑ / ↓ 走同一条路径）：换位且选中跟着走', () => {
    const moved = moveStageToIndex(stages(), 0, 0, 1)
    expect(moved.stages.map((stage) => stage.name)).toEqual(['B', 'A', 'C', 'D'])
    expect(moved.selected).toBe(1)
  })

  it('往下拖：被跨过的整体前移一格，出口表的下标跟着重映射', () => {
    const moved = moveStageToIndex(stages(), 1, 0, 2)
    expect(moved.stages.map((stage) => stage.name)).toEqual(['B', 'C', 'A', 'D'])
    // A 从 0 落到 2：它自己的「完成时」原本指向 B(1)，B 让到 0
    expect(moved.stages[2].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 0 }])
    // B 的「出错时」原本指向 A(0)，A 现在在 2
    expect(moved.stages[0].exits).toEqual([{ on: 'errored', do: 'goto', stageIndex: 2 }])
    // 选中跟着让位后的下标走
    expect(moved.selected).toBe(0)
  })

  it('往上拖：被跨过的整体后移一格，判定两侧的出口一起重映射', () => {
    const moved = moveStageToIndex(stages(), 2, 2, 0)
    expect(moved.stages.map((stage) => stage.name)).toEqual(['C', 'A', 'B', 'D'])
    // C 自己带着判定：通过 = A(0) 现在在 1，「未通过 = 自己」从 2 变 0
    expect(moved.stages[0].judge).toEqual({ maxFails: 2 })
    expect(moved.stages[0].exits).toEqual([
      { on: 'passed', do: 'goto', stageIndex: 1 },
      { on: 'failed', do: 'goto', stageIndex: 0 },
    ])
    // A 的「完成时」原本指向 B(1)，B 让到 2；B 的「出错时」指向 A(0)，A 让到 1
    expect(moved.stages[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 2 }])
    expect(moved.stages[2].exits).toEqual([{ on: 'errored', do: 'goto', stageIndex: 1 }])
    expect(moved.selected).toBe(0)
  })

  it('原地 / 越界：阶段与选中下标原样返回', () => {
    const original = stages()
    expect(moveStageToIndex(original, 1, 0, 0)).toEqual({ stages: original, selected: 1 })
    expect(moveStageToIndex(original, 1, -1, 2)).toEqual({ stages: original, selected: 1 })
    expect(moveStageToIndex(original, 1, 0, -1)).toEqual({ stages: original, selected: 1 })
    expect(moveStageToIndex(original, 1, 0, 4)).toEqual({ stages: original, selected: 1 })
    expect(moveStageToIndex(original, 1, 4, 0)).toEqual({ stages: original, selected: 1 })
  })
})

describe('出口表的健壮性（M32）', () => {
  it('视图里的阶段缺 exits 字段时按「没配」渲染，不抛错', () => {
    const legacy = workflowWith([{ name: '评审' }])
    // 半迁移 / 老库数据：阶段行没有 exits
    const broken = {
      ...legacy,
      stages: legacy.stages.map((item) => {
        const clone = { ...item } as Record<string, unknown>
        delete clone.exits
        return clone
      }),
    } as unknown as WorkflowWithStages
    kernel.setView('workflows.all', undefined, [broken])
    kernel.setView('agents.all', undefined, [agent])

    render(<CanvasWorkflowEditor workflow={broken} onSave={vi.fn()} onCancel={vi.fn()} />)

    expect(screen.getByRole('combobox', { name: '阶段2完成时去向' })).toHaveTextContent('下一阶段')
  })
})

describe('出口表：没有原地重跑（M34）', () => {
  it('去向里不再有「原地重跑」，也没有重跑次数下拉', async () => {
    const existing = workflowWith([{ name: '实现' }, { name: '收尾' }])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('workflows.all', undefined, [existing])
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={vi.fn()} onCancel={vi.fn()} />)

    await user.click(screen.getByRole('combobox', { name: '阶段2出错时去向' }))
    expect(await screen.findByRole('option', { name: '停在这里等人' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: '原地重跑' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('combobox', { name: '阶段2出错时最多重跑' })).not.toBeInTheDocument()
  }, 30_000)
})

describe('CanvasWorkflowEditor：阶段脚本（M40）', () => {
  const commandRuntime: Runtime = {
    id: 'rt-cmd',
    name: '本机命令',
    executorKey: 'command',
    command: 'pnpm',
    profile: '',
    argsTemplate: '',
    enabled: true,
    createdAt: 't',
    lastProbe: null,
  }
  const dshRuntime: Runtime = {
    ...commandRuntime,
    id: 'rt-dsh',
    name: 'dsh 连接',
    executorKey: 'dsh',
  }
  /** 第二条命令执行器：用来覆盖「换运行时」这一支 */
  const spareRuntime: Runtime = { ...commandRuntime, id: 'rt-cmd2', name: '备用命令' }

  it('新建：切到「执行脚本」后能填步骤参数 / 目录 / 环境变量 / 超时，保存原样提交（不带命令）', async () => {
    kernel.setView('agents.all', undefined, [agent])
    // 只列命令执行器：dsh 连接不出现在下拉里
    kernel.setView('runtimes.all', undefined, [commandRuntime, dshRuntime, spareRuntime])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段1类型' })).toBeInTheDocument(),
    )
    await user.type(workflowField('工作流名称'), '自测流程')
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    await choose(user, '阶段2类型', '执行脚本')

    // 脚本块出现：运行时下拉只有命令执行器
    expect(screen.getByRole('combobox', { name: '阶段2脚本运行时' })).toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: '阶段2脚本运行时' }))
    expect(await screen.findByRole('option', { name: '本机命令' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'dsh 连接' })).toBeNull()
    // 换到另一条命令执行器
    await user.click(screen.getByRole('option', { name: '备用命令' }))

    // 命令不可输入：脚本块里根本没有那个输入框，只把运行时命中的命令读出来
    expect(screen.queryByLabelText('阶段2脚本命令')).toBeNull()
    expect(screen.getByText(/命令：pnpm/)).toBeInTheDocument()

    await user.type(screen.getByLabelText('阶段2步骤1标签'), '门禁')
    await user.type(screen.getByLabelText('阶段2步骤1参数'), 'check{Enter}--reporter=dot')
    await user.type(screen.getByLabelText('阶段2脚本工作目录'), 'C:/repo')
    await user.type(screen.getByLabelText('阶段2脚本环境变量'), 'CI=1')
    await choose(user, '阶段2脚本超时', '5 分钟')
    await choose(user, '阶段2脚本跑法', '首个失败即停（省时间）')

    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, '阶段1').script).toEqual({
      runtimeId: 'rt-cmd2',
      steps: [{ label: '门禁', args: ['check', '--reporter=dot'] }],
      cwd: 'C:/repo',
      env: { CI: '1' },
      timeoutMs: 300_000,
      runAll: false,
    })
    expect(savedStage(draft, '阶段1').entryMode).toBe('script')
    expect(savedStage(draft, '阶段1').agentId ?? null).toBeNull()
  })

  it('脚本闸门：判定开关随类型打开；切回智能体时脚本被清空', async () => {
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [commandRuntime])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段1类型' })).toBeInTheDocument(),
    )
    await user.type(workflowField('工作流名称'), '脚本闸门')
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    await choose(user, '阶段2类型', '脚本闸门')

    // 判定阶段：出口只有通过 / 未通过 / 出错三行
    expect(screen.getByRole('combobox', { name: '阶段2通过时去向' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '阶段2完成时去向' })).toBeNull()

    // 切回智能体：脚本字段收起，脚本配置在保存时归空
    await choose(user, '阶段2类型', '智能体')
    await user.click(screen.getByRole('combobox', { name: '阶段2智能体' }))
    await user.click(screen.getByRole('option', { name: 'coder' }))
    expect(screen.queryByRole('combobox', { name: '阶段2脚本运行时' })).toBeNull()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    const saved = savedStage(draft, '阶段1')
    expect(saved.entryMode).toBe('agent')
    expect(saved.agentId).toBe('ag1')
    expect(saved.script).toBeNull()
  })

  const stageScript = (
    runtimeId: string,
    steps: StageScript['steps'] = [{ label: '门禁', args: ['check'] }],
  ): StageScript => ({
    runtimeId,
    steps,
    cwd: null,
    env: {},
    timeoutMs: 600_000,
  })

  it('编辑既有脚本阶段：运行时 / 步骤 / 目录 / 环境变量 / 超时全部回填并原样保存', async () => {
    const existing = workflowWith([
      {
        name: '自测',
        entryMode: 'script',
        agentId: null,
        script: {
          ...stageScript('rt-cmd', [{ label: '门禁', args: ['check', '-r', 'dot'] }]),
          cwd: 'C:/repo',
          env: { CI: '1' },
          timeoutMs: 300_000,
        },
      },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [commandRuntime])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 少一行 `script: s.script` 就会整块不渲染：这条断言防的就是那个回归
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段2脚本运行时' })).toHaveTextContent(
        '本机命令',
      ),
    )
    // 命令不在阶段上：只读展示运行时命中的那条
    expect(screen.queryByLabelText('阶段2脚本命令')).toBeNull()
    expect(screen.getByText(/命令：pnpm/)).toBeInTheDocument()
    expect(screen.getByLabelText('阶段2步骤1标签')).toHaveValue('门禁')
    expect(screen.getByLabelText('阶段2步骤1参数')).toHaveValue('check\n-r\ndot')
    expect(screen.getByLabelText('阶段2脚本工作目录')).toHaveValue('C:/repo')
    expect(screen.getByLabelText('阶段2脚本环境变量')).toHaveValue('CI=1')
    expect(screen.getByRole('combobox', { name: '阶段2脚本超时' })).toHaveTextContent('5 分钟')
    // 没写 runAll 的老配置按「全部跑完」展示
    expect(screen.getByRole('combobox', { name: '阶段2脚本跑法' })).toHaveTextContent(
      '全部跑完再判（证据全）',
    )

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(savedStage(onSave.mock.calls[0][0] as WorkflowInput, '自测').script).toEqual({
      runtimeId: 'rt-cmd',
      steps: [{ label: '门禁', args: ['check', '-r', 'dot'] }],
      cwd: 'C:/repo',
      env: { CI: '1' },
      timeoutMs: 300_000,
      runAll: true,
    })
  })

  it('执行脚本：不渲染「要干什么」「验收」「单轮超时」，保存时归一成空', async () => {
    const existing = workflowWith([
      { name: '实现', instructions: '逐条实现验收项', runTimeoutMs: 1_800_000 },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [commandRuntime])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 切之前是智能体阶段：三块都在
    expect(screen.getByLabelText('阶段2要干什么')).toHaveValue('逐条实现验收项')
    expect(screen.getByRole('combobox', { name: '阶段2单轮超时' })).toBeInTheDocument()

    await choose(user, '阶段2类型', '执行脚本')

    expect(screen.queryByLabelText('阶段2要干什么')).toBeNull()
    expect(screen.queryByLabelText('阶段2验收')).toBeNull()
    expect(screen.queryByRole('combobox', { name: '阶段2单轮超时' })).toBeNull()

    // 脚本阶段不需要额外填命令（命令来自运行时）
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const saved = savedStage(onSave.mock.calls[0][0] as WorkflowInput, '实现')
    expect(saved.entryMode).toBe('script')
    // 看不见的配置不提交（否则会变成存得下、看不着、改不动的残留）
    expect(saved.instructions).toBe('')
    expect(saved.acceptance).toEqual([])
    expect(saved.runTimeoutMs ?? null).toBeNull()
  })

  it('脚本闸门：不要「要干什么」「单轮超时」，验收由步骤逐条兜住（M42）', async () => {
    const existing = workflowWith([
      { name: '评审', judge: { maxFails: 3 }, acceptance: ['`pnpm check` 退出码 0'] },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [commandRuntime])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 智能体闸门：验收逐条展示
    expect(screen.getByLabelText('阶段2验收')).toBeInTheDocument()

    await choose(user, '阶段2类型', '脚本闸门')

    expect(screen.queryByLabelText('阶段2要干什么')).toBeNull()
    expect(screen.queryByRole('combobox', { name: '阶段2单轮超时' })).toBeNull()
    // 验收与智能体闸门同一份口径，保留原值并就地可改
    const acceptance = screen.getByLabelText('阶段2验收')
    expect(acceptance).toHaveValue('`pnpm check` 退出码 0')
    expect(screen.getByText(/每条验收都要有步骤指向/)).toBeInTheDocument()
    // 放行护栏属于判定本身，与执行目标无关：仍要能配
    expect(screen.getByRole('combobox', { name: '阶段2放行护栏' })).toBeInTheDocument()
    // 步骤行有「对应验收」：把这条证据钉到第 1 条验收上
    await choose(user, '阶段2步骤1验收', '第 1 条')

    // 再加一条验收 + 一步：第二条验收也要有步骤兜住
    fireEvent.change(acceptance, { target: { value: '`pnpm check` 退出码 0\n单测全绿' } })
    await user.click(screen.getByRole('button', { name: '阶段2添加步骤' }))
    await user.type(screen.getByLabelText('阶段2步骤2参数'), 'test')
    await choose(user, '阶段2步骤2验收', '第 2 条')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const saved = savedStage(onSave.mock.calls[0][0] as WorkflowInput, '评审')
    expect(saved.entryMode).toBe('script')
    expect(saved.judge).toEqual({ maxFails: 3 })
    expect(saved.acceptance).toEqual(['`pnpm check` 退出码 0', '单测全绿'])
    expect(saved.script?.steps).toEqual([
      { label: '', args: [], acceptance: 1 },
      { label: '', args: ['test'], acceptance: 2 },
    ])
    expect(saved.instructions).toBe('')
  })

  it('脚本闸门没有验收条目：说明只按每一步的退出码判，别让人以为漏配了', async () => {
    const existing = workflowWith([
      {
        name: '自测',
        entryMode: 'script',
        agentId: null,
        script: stageScript('rt-cmd'),
        judge: { maxFails: null },
      },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [commandRuntime])
    render(<CanvasWorkflowEditor workflow={existing} onSave={vi.fn()} onCancel={vi.fn()} />)

    expect(screen.getByLabelText('阶段2验收')).toHaveValue('')
    expect(screen.getByText('没有验收条目：只按退出码判。')).toBeInTheDocument()
  })

  it('脚本闸门：可以配派单，触发档位按闸门给（没有「跑完时」）', async () => {
    const other = { ...workflowWith([{ name: '收尾' }]), id: 'w2' }
    const existing = workflowWith([
      {
        name: '自测',
        entryMode: 'script',
        agentId: null,
        script: stageScript('rt-cmd'),
        judge: { maxFails: null },
      },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [commandRuntime])
    kernel.setView('workflows.all', undefined, [existing, other])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: '阶段2新增派单' }))
    await user.click(screen.getByRole('combobox', { name: '阶段2派单1触发' }))
    // 闸门跑完没结论不构成去向：选项里没有「跑完时」
    expect(await screen.findByRole('option', { name: '通过时' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: '跑完时' })).toBeNull()
    await user.click(screen.getByRole('option', { name: '人工拖动时' }))
    expect(screen.getByRole('combobox', { name: '阶段2派单1触发' })).toHaveTextContent('人工拖动时')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(savedStage(onSave.mock.calls[0][0] as WorkflowInput, '自测').handoffs).toEqual([
      { on: 'manual', workflowId: 'w2', stageId: 's1' },
    ])
  })

  it('没有命令执行器的运行时：脚本块给指路提示，保存被就地拦住', async () => {
    kernel.setView('agents.all', undefined, [agent])
    // 只有 dsh 连接：脚本阶段没有可选连接
    kernel.setView('runtimes.all', undefined, [dshRuntime])
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段1类型' })).toBeInTheDocument(),
    )
    await user.type(workflowField('工作流名称'), '自测流程')
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    await choose(user, '阶段2类型', '执行脚本')

    expect(screen.getByText(/还没有「通用命令」运行时/)).toBeInTheDocument()
    // 没选连接时命令说明也不冒充「没有命令」：先让人把运行时选上
    expect(screen.getByText(/先选一条命令运行时/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '保存' }))

    // 拦住的位置要能指出是哪个阶段，而不是协议层的 `input.stages[N].script.runtimeId必填`
    expect(await screen.findByText(/选了执行脚本但还没选运行时/)).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('命令只来自运行时：没有命令输入框，界面把运行时命中的那条读出来', async () => {
    const npmRuntime: Runtime = {
      ...commandRuntime,
      id: 'rt-npm',
      name: 'npm 连接',
      command: 'npm',
    }
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [npmRuntime])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段1类型' })).toBeInTheDocument(),
    )
    await user.type(workflowField('工作流名称'), '自测流程')
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    await choose(user, '阶段2类型', '执行脚本')

    // 运行时已自动预填：命令不可输入，只展示「将执行哪一条」
    expect(screen.queryByLabelText('阶段2脚本命令')).toBeNull()
    expect(screen.getByText(/命令：npm/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const saved = savedStage(onSave.mock.calls[0][0] as WorkflowInput, '阶段1')
    expect(saved.entryMode).toBe('script')
    expect(saved.script).toEqual({
      runtimeId: 'rt-npm',
      steps: [{ label: '', args: [] }],
      cwd: null,
      env: {},
      timeoutMs: 600_000,
      runAll: true,
    })
  })

  it('所选运行时自己没有命令（老数据 / 手工改库）：保存前拦住并指出是哪条连接', async () => {
    const legacyRuntime: Runtime = {
      ...commandRuntime,
      id: 'rt-empty',
      name: '空命令连接',
      command: '',
    }
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [legacyRuntime])
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={null} onSave={onSave} onCancel={vi.fn()} />)

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '阶段1类型' })).toBeInTheDocument(),
    )
    await user.type(workflowField('工作流名称'), '自测流程')
    await user.click(screen.getAllByRole('button', { name: '添加阶段' })[0])
    await choose(user, '阶段2类型', '执行脚本')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText(/的脚本运行时「空命令连接」没有命令/)).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('所选脚本运行时被停用：保存时说「已停用或被删除」，不冒充「没选」', async () => {
    const existing = workflowWith([
      { name: '自测', entryMode: 'script', agentId: null, script: stageScript('rt-cmd') },
    ])
    kernel.setView('agents.all', undefined, [agent])
    // 停用后不再出现在下拉候选里：引用的运行时「还在，但用不了」
    kernel.setView('runtimes.all', undefined, [{ ...commandRuntime, enabled: false }])
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText(/的脚本运行时已停用或被删除，请重新选择/)).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('CanvasWorkflowEditor：从其它阶段复制脚本配置（M49）', () => {
  const commandRuntime: Runtime = {
    id: 'rt-cmd',
    name: '本机命令',
    executorKey: 'command',
    command: 'pnpm',
    profile: '',
    argsTemplate: '',
    enabled: true,
    createdAt: 't',
    lastProbe: null,
  }
  const agent = { id: 'ag1', name: 'coder' } as never

  it('整套复制步骤 / 目录 / 环境变量 / 超时 / 跑法，运行时跟着来源走', async () => {
    const existing = workflowWith([
      {
        name: '自测A',
        entryMode: 'script',
        agentId: null,
        script: {
          runtimeId: 'rt-cmd',
          steps: [
            { label: '类型', args: ['tsc'], acceptance: 1 },
            { label: '单测', args: ['test'] },
          ],
          cwd: 'C:/repo',
          env: { CI: '1' },
          timeoutMs: 300_000,
          runAll: false,
        },
      },
      {
        name: '自测B',
        entryMode: 'script',
        agentId: null,
        script: {
          runtimeId: 'rt-cmd',
          steps: [{ label: '', args: [] }],
          cwd: null,
          env: {},
          timeoutMs: 600_000,
        },
      },
    ])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [commandRuntime])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    // 展开第二个脚本阶段，再把第一阶段整套复制过来
    fireEvent.click(stageRow(3))
    await choose(user, '阶段3复制脚本配置', '自测A')

    expect(screen.getByLabelText('阶段3步骤1标签')).toHaveValue('类型')
    expect(screen.getByLabelText('阶段3步骤1参数')).toHaveValue('tsc')
    expect(screen.getByLabelText('阶段3步骤2标签')).toHaveValue('单测')
    expect(screen.getByLabelText('阶段3脚本工作目录')).toHaveValue('C:/repo')
    expect(screen.getByLabelText('阶段3脚本环境变量')).toHaveValue('CI=1')
    expect(screen.getByRole('combobox', { name: '阶段3脚本跑法' })).toHaveTextContent(
      '首个失败即停（省时间）',
    )

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(savedStage(onSave.mock.calls[0][0] as WorkflowInput, '自测B').script).toEqual({
      runtimeId: 'rt-cmd',
      steps: [
        { label: '类型', args: ['tsc'], acceptance: 1 },
        { label: '单测', args: ['test'] },
      ],
      cwd: 'C:/repo',
      env: { CI: '1' },
      timeoutMs: 300_000,
      runAll: false,
    })
  })
})

describe('moveStageToIndex：缺出口表 / 非 goto 出口 / 空下标（M32）', () => {
  it('缺 exits 的阶段按空表重排；非 goto 出口原样保留；空下标重映射后仍为空', () => {
    const input: NormalizedStage[] = [
      { name: 'A', entryMode: 'agent', judge: null, exits: [] },
      {
        name: 'B',
        entryMode: 'agent',
        judge: null,
        exits: [{ on: 'errored', do: 'await' }],
      },
      {
        name: 'C',
        entryMode: 'agent',
        judge: null,
        exits: [{ on: 'done', do: 'goto', stageIndex: null }],
      },
    ]
    const moved = moveStageToIndex(input, 0, 0, 2)
    expect(moved.stages.map((s) => s.name)).toEqual(['B', 'C', 'A'])
    // A 没有出口表：结果归一成空数组
    expect(moved.stages[2].exits).toEqual([])
    // B 的「停在这里等人」不参与重映射
    expect(moved.stages[0].exits).toEqual([{ on: 'errored', do: 'await' }])
    // C 的目标本来就是空（未指定）：重排后仍为空
    expect(moved.stages[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: null }])
  })
})

/** 直接造一条草稿阶段（缺省字段按最简填写，供 `initial` 用） */
const draftStage = (over: Partial<StageInput> & { name: string }): StageInput => ({
  entryMode: 'agent',
  judge: null,
  ...over,
})

describe('CanvasWorkflowEditor：脏投影与未配字段的兜底', () => {
  it('出口指向的阶段 id 为空（脏投影）：还原成「未指定」，不下标错位', async () => {
    const existing = workflowWith([{ name: 'A', exits: { done: { goto: 'B' } } }, { name: 'B' }])
    existing.stages[1]!.exits = { done: { do: 'goto', stageId: null as unknown as string } }
    render(<CanvasWorkflowEditor workflow={existing} onSave={vi.fn()} onCancel={vi.fn()} />)

    expect(screen.getByRole('combobox', { name: '阶段2完成时去向' })).toHaveTextContent(
      '进入指定阶段',
    )
    expect(screen.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toHaveTextContent(
      '选择阶段',
    )
  })

  it('停在这里等人不显示目标阶段；旧数据里的 close 出口打开时折算为进入已完成', async () => {
    const existing = workflowWith([{ name: 'A', exits: { done: 'await', errored: 'close' } }])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    expect(screen.getByRole('combobox', { name: '阶段2完成时去向' })).toHaveTextContent(
      '停在这里等人',
    )
    expect(screen.queryByRole('combobox', { name: '阶段2完成时目标阶段' })).toBeNull()
    expect(screen.getByRole('combobox', { name: '阶段2出错时去向' })).toHaveTextContent(
      '进入指定阶段',
    )
    expect(screen.getByRole('combobox', { name: '阶段2出错时目标阶段' })).toHaveTextContent(
      '已完成',
    )
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(savedStage(onSave.mock.calls[0][0] as WorkflowInput, 'A').exits).toEqual([
      { on: 'done', do: 'await' },
      { on: 'errored', do: 'goto', stageIndex: 3 },
    ])
  })

  it('闸门护栏选「不设护栏」：回传 maxFails=null', async () => {
    const existing = workflowWith([{ name: 'G', judge: { maxFails: 3 } }])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    await choose(user, '阶段2放行护栏', '不设护栏')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(savedStage(onSave.mock.calls[0][0] as WorkflowInput, 'G').judge).toEqual({
      maxFails: null,
    })
  })

  it('交给用户的自定义阶段（老数据误标了判定者）：出现「进入这个阶段时提醒我」开关，切换写进草稿', async () => {
    // 脏投影：人肉阶段（entryMode=user）却带着判定者 → 走闸门的展示块，才轮到「提醒我」
    const existing = workflowWith([
      { name: 'U', entryMode: 'user', agentId: null, judge: { maxFails: 1 } },
    ])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<CanvasWorkflowEditor workflow={existing} onSave={onSave} onCancel={vi.fn()} />)

    const toggle = screen.getByRole('switch', { name: '阶段2进入时提醒我' })
    await user.click(toggle)
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(savedStage(onSave.mock.calls[0][0] as WorkflowInput, 'U').notifyOnPark).toBe(true)
  })
})

describe('CanvasWorkflowEditor：脚本阶段的老数据与复制（M40 / M49）', () => {
  const cmdRuntime: Runtime = {
    id: 'rt-cmd',
    name: '本机命令',
    executorKey: 'command',
    command: 'pnpm',
    profile: '',
    argsTemplate: '',
    enabled: true,
    createdAt: 't',
    lastProbe: null,
  }

  it('执行脚本但脚本配置缺失（手工改库 / 老数据）：保存前拦住并指明阶段', async () => {
    kernel.setView('runtimes.all', undefined, [])
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={{
          name: '自测',
          description: '',
          stages: [
            draftStage({ name: '待办', entryMode: 'none', builtin: 'todo' }),
            draftStage({ name: 'S', entryMode: 'script', script: null }),
          ],
        }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText(/还没选运行时/u)).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('脚本超时缺省按「10 分钟」回显；工作目录清空写回 null', async () => {
    kernel.setView('runtimes.all', undefined, [cmdRuntime])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={{
          name: '自测',
          description: '',
          stages: [
            draftStage({ name: '待办', entryMode: 'none', builtin: 'todo' }),
            draftStage({
              name: 'S',
              entryMode: 'script',
              script: {
                runtimeId: 'rt-cmd',
                steps: [{ label: '门禁', args: ['check'] }],
                cwd: 'C:/repo',
                env: {},
                timeoutMs: null,
              },
            }),
          ],
        }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    expect(screen.getByRole('combobox', { name: '阶段2脚本超时' })).toHaveTextContent('10 分钟')
    await user.clear(screen.getByLabelText('阶段2脚本工作目录'))
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(savedStage(onSave.mock.calls[0][0] as WorkflowInput, 'S').script?.cwd).toBeNull()
  })

  it('从别的阶段复制脚本：来源运行时已不在本机时保留当前连接；名字空的来源显示默认名；runAll 缺省按 true', async () => {
    kernel.setView('runtimes.all', undefined, [cmdRuntime])
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={{
          name: '自测',
          description: '',
          stages: [
            draftStage({ name: '待办', entryMode: 'none', builtin: 'todo' }),
            draftStage({
              name: 'S1',
              entryMode: 'script',
              script: {
                runtimeId: 'rt-cmd',
                steps: [{ label: '保留', args: [] }],
                cwd: null,
                env: {},
                timeoutMs: 600_000,
                runAll: true,
              },
            }),
            draftStage({
              name: '',
              entryMode: 'script',
              script: {
                runtimeId: 'rt-gone',
                steps: [{ label: '来源', args: ['x'] }],
                cwd: null,
                env: { K: 'v' },
                timeoutMs: 300_000,
              },
            }),
            // 执行脚本但没有脚本配置：复制候选里不会出现它（steps 按 0 计），也不该抛错
            draftStage({ name: 'S3', entryMode: 'script', script: null }),
          ],
        }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    // 名字为空的来源按默认名「阶段3」出现在复制候选里；script 为空的 S3 不在候选里
    await user.click(screen.getByRole('combobox', { name: '阶段2复制脚本配置' }))
    expect(await screen.findByRole('option', { name: '阶段3' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'S3' })).toBeNull()
    await user.click(screen.getByRole('option', { name: '阶段3' }))

    // 步骤整套搬过来（验收序号缺省就不写），运行时保留 S1 自己的连接
    expect(screen.getByLabelText('阶段2步骤1标签')).toHaveValue('来源')
    await user.click(screen.getByRole('combobox', { name: '阶段2脚本运行时' }))
    expect(await screen.findByRole('option', { name: '本机命令' })).toHaveAttribute(
      'data-state',
      'checked',
    )
  })
})

describe('CanvasWorkflowEditor：老数据缺 handoffs / acceptance 字段', () => {
  it('阶段没有 handoffs 字段：按「不派单」渲染，点「+ 派单」补一条；保存时归一成数组', async () => {
    const other = workflowOf([{ name: '待办', entryMode: 'none' }])
    other.id = 'w-other'
    kernel.setView('workflows.all', undefined, [other])
    kernel.setView('agents.all', undefined, [agent])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={{
          name: '自测',
          description: '',
          stages: [
            draftStage({ name: '待办', entryMode: 'none', builtin: 'todo' }),
            draftStage({ name: 'A', agentId: 'ag1' }),
            draftStage({
              name: 'G',
              judge: { maxFails: 2 },
              handoffs: [
                { on: 'done', workflowId: 'w-other', stageId: null },
                { on: 'passed', workflowId: 'w-other', stageId: null },
              ],
            }),
            draftStage({
              name: 'U',
              entryMode: 'user',
              agentId: null,
              handoffs: [{ on: 'manual', workflowId: 'w-other', stageId: null }],
            }),
          ],
        }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    // 展开 A（阶段2）：没有 handoffs 字段 → 显示「不派单」
    fireEvent.click(stageRow(2))
    expect(screen.getByText('不派单。')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '阶段2新增派单' }))
    expect(screen.getByRole('combobox', { name: '阶段2派单1目标工作流' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const draft = onSave.mock.calls[0][0] as WorkflowInput
    expect(savedStage(draft, 'A').handoffs).toHaveLength(1)
    // 判定阶段（G）只留判定两侧的派单，「跑完时」被归一掉；人肉阶段（U）只留「人工拖动时」
    expect(savedStage(draft, 'G').handoffs).toEqual([
      { on: 'passed', workflowId: 'w-other', stageId: null },
    ])
    expect(savedStage(draft, 'U').handoffs).toEqual([
      { on: 'manual', workflowId: 'w-other', stageId: null },
    ])
  })

  it('闸门阶段缺 acceptance 字段（老数据）：验收输入框按空处理', async () => {
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={{
          name: '自测',
          description: '',
          stages: [
            draftStage({ name: '待办', entryMode: 'none', builtin: 'todo' }),
            draftStage({ name: 'G', judge: { maxFails: 2 } }),
          ],
        }}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('阶段2验收')).toHaveValue('')
  })
})

describe('CanvasWorkflowEditor：脚本闸门步骤与阶段超时（M40 / M42）', () => {
  const cmdRuntime: Runtime = {
    id: 'rt-cmd',
    name: '本机命令',
    executorKey: 'command',
    command: 'pnpm',
    profile: '',
    argsTemplate: '',
    enabled: true,
    createdAt: 't',
    lastProbe: null,
  }

  it('脚本闸门的步骤：验收序号可指到某条验收、也能收回「不挂钩」；多余步骤能删掉', async () => {
    kernel.setView('runtimes.all', undefined, [cmdRuntime])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={{
          name: '自测',
          description: '',
          stages: [
            draftStage({ name: '待办', entryMode: 'none', builtin: 'todo' }),
            draftStage({
              name: 'SG',
              entryMode: 'script',
              judge: { maxFails: 2 },
              acceptance: ['命令退出码 0', '覆盖率不降'],
              script: {
                runtimeId: 'rt-cmd',
                steps: [
                  { label: '一', args: ['a'] },
                  { label: '二', args: ['b'] },
                ],
                cwd: null,
                env: {},
                timeoutMs: 600_000,
                runAll: true,
              },
            }),
          ],
        }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    // 第 1 条步骤的验收：选「第 1 条」（写回序号 1），再收回「不挂钩」（写回 undefined）
    await choose(user, '阶段2步骤1验收', '第 1 条')
    await choose(user, '阶段2步骤1验收', '不与验收挂钩')
    // 删掉第 2 条步骤（两条时才可删）
    await user.click(screen.getByRole('button', { name: '阶段2删除步骤2' }))
    expect(screen.queryByLabelText('阶段2步骤2标签')).toBeNull()

    // 两条验收都没有步骤指向：保存前拦住并定位到验收小节
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('「SG」的第 1 条验收没有脚本步骤指向它')).toBeInTheDocument()
    expect(
      screen.getByText('验收', { selector: '[data-stage-section="acceptance"]' }),
    ).toHaveFocus()
    expect(onSave).not.toHaveBeenCalled()

    // 没有验收条目了：只按退出码判，保存通过且步骤不写 acceptance 字段
    fireEvent.change(screen.getByLabelText('阶段2验收'), { target: { value: '' } })
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const steps = savedStage(onSave.mock.calls[0][0] as WorkflowInput, 'SG').script?.steps ?? []
    expect(steps).toHaveLength(1)
    // 收回「不挂钩」后不写 acceptance 字段
    expect(steps[0].acceptance).toBeUndefined()
  })

  it('闸门阶段的单轮超时：选具体档位写回毫秒；缺 acceptance 时验收框按空', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={{
          name: '自测',
          description: '',
          stages: [
            draftStage({ name: '待办', entryMode: 'none', builtin: 'todo' }),
            draftStage({ name: 'G', judge: { maxFails: 2 } }),
          ],
        }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    expect(screen.getByLabelText('阶段2验收')).toHaveValue('')
    await choose(user, '阶段2单轮超时', '30 分钟')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(savedStage(onSave.mock.calls[0][0] as WorkflowInput, 'G').runTimeoutMs).toBe(30 * 60_000)
  })
})

describe('CanvasWorkflowEditor：一个阶段挂两条派单（M29）', () => {
  it('改第二条的目标工作流 / 话题，改第一条的触发与目标阶段：逐行只动自己那一行', async () => {
    const w2 = workflowOf([{ name: '待办', entryMode: 'none' }, { name: '实现' }])
    w2.id = 'w2'
    w2.name = '流程二'
    const w3 = workflowOf([{ name: '待办', entryMode: 'none' }, { name: '联调' }])
    w3.id = 'w3'
    w3.name = '流程三'
    kernel.setView('workflows.all', undefined, [w2, w3])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <CanvasWorkflowEditor
        workflow={null}
        initial={{
          name: '自测',
          description: '',
          stages: [
            draftStage({ name: '待办', entryMode: 'none', builtin: 'todo' }),
            draftStage({
              name: 'A',
              agentId: 'ag1',
              handoffs: [
                { on: 'done', workflowId: 'w2', stageId: null },
                { on: 'errored', workflowId: 'w2', stageId: null },
              ],
            }),
          ],
        }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    // 第一条：触发改成「人工拖动时」，目标阶段先选具体阶段再收回「首阶段」、最后又选回具体阶段
    await choose(user, '阶段2派单1触发', '人工拖动时')
    await choose(user, '阶段2派单1目标阶段', '实现')
    await choose(user, '阶段2派单1目标阶段', '首阶段')
    await choose(user, '阶段2派单1目标阶段', '实现')
    // 第二条：换目标工作流（并落到新流程第一个会派活的阶段），话题改「新开话题」
    await choose(user, '阶段2派单2目标工作流', '流程三')
    await choose(user, '阶段2派单2话题', '新开话题')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const handoffs = savedStage(onSave.mock.calls[0][0] as WorkflowInput, 'A').handoffs ?? []
    expect(handoffs).toHaveLength(2)
    expect(handoffs[0]).toMatchObject({ on: 'manual', workflowId: 'w2', stageId: 's1' })
    expect(handoffs[1]).toMatchObject({ workflowId: 'w3', stageId: 's1', thread: 'new' })
  })
})
