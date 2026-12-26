import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Command } from '@workbench/protocol/commands'
import type { Agent, Runtime, RuntimeProbe, RuntimeProbeState } from '@workbench/protocol/entities'
import type { DispatchResult } from '@workbench/protocol/ipc'
import { AgentManager } from '@workbench/client-app-ai-workflow/components/AgentManager'
import {
  ENTITY_ORDER_STORAGE_KEYS,
  resetEntityOrderForTest,
} from '@workbench/client-app-ai-workflow/model/entity-order'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function probe(state: RuntimeProbeState, over: Partial<RuntimeProbe> = {}): RuntimeProbe {
  return {
    state,
    path: 'C:/tools/dsh.exe',
    cliVersion: '1.2.3',
    protocolVersion: 1,
    pluginVersion: null,
    error: state === 'ready' ? null : '登录态失效',
    output: '',
    elapsedMs: 12,
    checkedAt: 't',
    ...over,
  }
}

function makeRuntime(over: Partial<Runtime> = {}): Runtime {
  return {
    id: 'r1',
    name: 'ds',
    executorKey: 'dsh',
    argsTemplate: '',
    command: 'dsh',
    profile: 'multica',
    enabled: true,
    createdAt: 't',
    lastProbe: probe('ready'),
    ...over,
  }
}

const rt = makeRuntime()
const rt2 = makeRuntime({ id: 'r2', name: 'claude' })

/** 智能体 = 派活目标 + 执行配置（模型 / 思考强度 / 并发 / 权限 / 目录 / 环境变量） */
function agent(over: Partial<Agent> = {}): Agent {
  return {
    id: 'a1',
    name: 'old',
    description: '',
    runtimeId: 'r1',
    systemPrompt: '',
    model: null,
    reasoningEffort: null,
    maxConcurrent: 1,
    permissionMode: 'workspace-write',
    workdir: null,
    env: {},
    createdAt: 't',
    ...over,
  }
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
  // 顺序是渲染层偏好（localStorage）：每个用例从「没调过顺序」开始
  resetEntityOrderForTest()
})

afterEach(() => {
  stopFakeKernel()
  resetEntityOrderForTest()
})

/** 预置两个视图：智能体清单与绑定运行时下拉的上游 */
function setup(agents: Agent[], runtimes: Runtime[]): void {
  kernel.setView('agents.all', undefined, agents)
  kernel.setView('runtimes.all', undefined, runtimes)
}

/** dispatch 注入：绕过 onDispatch 的泛型签名，测试里按命令 type 分支 */
function handleDispatch(
  handler: (command: Command) => Promise<DispatchResult<unknown>> | DispatchResult<unknown>,
): void {
  kernel.onDispatch(handler as unknown as Parameters<FakeKernel['onDispatch']>[0])
}

describe('AgentManager', () => {
  it('默认只显示清单，点击「新建智能体」才弹出表单', async () => {
    setup([agent()], [rt])

    const user = userEvent.setup()
    render(<AgentManager />)
    expect(await screen.findByText('old')).toBeInTheDocument()
    expect(screen.queryByLabelText('智能体名称')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '新建智能体' }))
    expect(screen.getByLabelText('智能体名称')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('智能体名称')).not.toBeInTheDocument()
  })

  it('拖动行调整清单顺序并落盘：落点「占位」而不是交换，顺序不改实体', async () => {
    setup(
      [
        agent({ id: 'a1', name: 'one' }),
        agent({ id: 'a2', name: 'two' }),
        agent({ id: 'a3', name: 'three' }),
      ],
      [rt],
    )
    const user = userEvent.setup()
    render(<AgentManager />)
    await screen.findByText('one')

    /** 清单当前次序（按行内「编辑」按钮的 aria-label 读，跟视觉顺序一致） */
    const order = (): string[] =>
      screen
        .getAllByRole('button', { name: /^编辑智能体 / })
        .map((button) => button.getAttribute('aria-label')?.replace('编辑智能体 ', '') ?? '')

    expect(order()).toEqual(['one', 'two', 'three'])

    // 首行拖到末行：占末行的位置（首尾都能拖，不再有禁用态）
    fireEvent.dragStart(screen.getByRole('button', { name: '拖动排序：智能体 one' }))
    fireEvent.dragOver(screen.getByRole('button', { name: '拖动排序：智能体 three' }))
    fireEvent.drop(screen.getByRole('button', { name: '拖动排序：智能体 three' }))
    expect(order()).toEqual(['two', 'three', 'one'])
    // 顺序落盘为整份 id 清单（渲染层偏好，不发命令、不改智能体本身）
    expect(window.localStorage.getItem(ENTITY_ORDER_STORAGE_KEYS.agent)).toBe('["a2","a3","a1"]')
    expect(kernel.dispatched).toHaveLength(0)

    // 末行拖回首位：整份清单跟着换，落盘同步
    fireEvent.dragStart(screen.getByRole('button', { name: '拖动排序：智能体 one' }))
    fireEvent.drop(screen.getByRole('button', { name: '拖动排序：智能体 two' }))
    expect(order()).toEqual(['one', 'two', 'three'])
    expect(window.localStorage.getItem(ENTITY_ORDER_STORAGE_KEYS.agent)).toBe('["a1","a2","a3"]')

    // 键盘兜底：抓手聚焦后 ↓ / ↑ 各挪一格（原生拖拽本来不可键盘操作）
    await user.click(screen.getByRole('button', { name: '拖动排序：智能体 one' }))
    await user.keyboard('{ArrowDown}')
    expect(order()).toEqual(['two', 'one', 'three'])
    expect(window.localStorage.getItem(ENTITY_ORDER_STORAGE_KEYS.agent)).toBe('["a2","a1","a3"]')

    await user.keyboard('{ArrowUp}')
    expect(order()).toEqual(['one', 'two', 'three'])
    expect(window.localStorage.getItem(ENTITY_ORDER_STORAGE_KEYS.agent)).toBe('["a1","a2","a3"]')
  })

  it('行内展示绑定运行时名、健康状态，以及模型 / 访问权限', async () => {
    setup(
      [
        agent({
          description: '写代码',
          model: 'deepseek/chat',
          permissionMode: 'danger-full-access',
        }),
        agent({ id: 'a3', name: 'ghost', runtimeId: 'missing' }),
      ],
      [
        makeRuntime({ id: 'r1', name: 'ds', lastProbe: probe('unavailable') }),
        makeRuntime({ id: 'r2', name: 'claude', lastProbe: probe('ready') }),
      ],
    )
    render(<AgentManager />)

    // 执行配置归智能体：清单行把它们一起展示出来（模型缺省写「默认」）
    expect(
      await screen.findByText(/运行时：ds · 不可用 · 模型 deepseek\/chat · 并发 1 · 完全访问/),
    ).toBeInTheDocument()
    expect(screen.getByText(/写代码/)).toBeInTheDocument()
    expect(
      screen.getByText(/运行时：missing · 未检测 · 模型 默认 · 并发 1 · 可写/),
    ).toBeInTheDocument()
  })

  it('新建智能体（切换运行时、填描述与能力）后删除：都走 dispatch 且视图刷新', async () => {
    let agents: Agent[] = [agent()]
    setup(agents, [rt, rt2])
    handleDispatch((command) => {
      if (command.type === 'agent.create') {
        const created = agent({
          id: 'a2',
          name: command.input.name,
          runtimeId: command.input.runtimeId,
          description: command.input.description ?? '',
          systemPrompt: command.input.systemPrompt ?? '',
        })
        agents = [...agents, created]
        kernel.setView('agents.all', undefined, agents)
        return { facts: [], value: created }
      }
      if (command.type === 'agent.remove') {
        agents = agents.filter((item) => item.id !== command.id)
        kernel.setView('agents.all', undefined, agents)
        return { facts: [], value: null }
      }
      return { facts: [], value: null }
    })

    render(<AgentManager />)
    expect(await screen.findByText('old')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '新建智能体' }))
    await user.type(screen.getByLabelText('智能体名称'), 'coder')
    await user.click(screen.getByRole('combobox', { name: '智能体运行时' }))
    await user.click(screen.getByRole('option', { name: 'claude · 可用' }))
    await user.type(screen.getByLabelText('智能体描述'), '写代码')
    await user.type(screen.getByLabelText('Instructions'), 'you are coder')
    await user.click(screen.getByRole('button', { name: '添加' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'agent.create',
      input: {
        name: 'coder',
        runtimeId: 'r2',
        description: '写代码',
        systemPrompt: 'you are coder',
        // 执行配置随创建一起落库（缺省：默认模型 / 默认强度 / 并发 1 / 可写 / 无目录 / 无变量）
        model: null,
        reasoningEffort: null,
        maxConcurrent: 1,
        permissionMode: 'workspace-write',
        workdir: null,
        env: {},
      },
    })
    expect(await screen.findByText('coder')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '删除智能体 old' }))
    expect(kernel.dispatched).toHaveLength(1)
    await user.click(
      within(screen.getByRole('dialog', { name: '删除智能体' })).getByRole('button', {
        name: '删除',
      }),
    )
    await waitFor(() => expect(kernel.dispatched).toHaveLength(2))
    expect(kernel.dispatched[1]).toMatchObject({ type: 'agent.remove', id: 'a1' })
    // 并行全量跑时 userEvent 逐字符输入会排队：给用例更长的超时，断言一条不动
  }, 30_000)

  it('无运行时则禁用添加并提示；未知运行时的智能体显示原始 id 与描述', async () => {
    setup([agent({ id: 'a1', name: 'x', runtimeId: 'ghost', description: '有描述' })], [])

    const user = userEvent.setup()
    render(<AgentManager />)
    expect(await screen.findByText(/运行时：ghost · 未检测/)).toBeInTheDocument()
    expect(screen.getByText(/有描述/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '新建智能体' }))
    expect(screen.getByRole('button', { name: '添加' })).toBeDisabled()
    expect(screen.getByText(/先添加运行时/)).toBeInTheDocument()
  })

  it('智能体清单读取失败展示错误（非 Error 也会字符串化）', async () => {
    kernel.failView('agents.all', undefined, 'boom')
    kernel.setView('runtimes.all', undefined, [])
    render(<AgentManager />)
    expect(await screen.findByRole('alert')).toHaveTextContent('boom')
  })

  it('新建失败在弹窗内展示错误；删除失败展示错误', async () => {
    setup([agent()], [rt])
    handleDispatch((command) => {
      if (command.type === 'agent.create') return Promise.reject(new Error('create-fail'))
      if (command.type === 'agent.remove') return Promise.reject(new Error('remove-fail'))
      return { facts: [], value: null }
    })

    render(<AgentManager />)
    expect(await screen.findByText('old')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '新建智能体' }))
    await user.type(screen.getByLabelText('智能体名称'), 'x')
    await user.click(screen.getByRole('button', { name: '添加' }))
    expect(await screen.findByText('create-fail')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '取消' }))
    await user.click(screen.getByRole('button', { name: '删除智能体 old' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除智能体' })).getByRole('button', {
        name: '删除',
      }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('remove-fail')
    // 写命令的失败可手动关掉
    await user.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByText('remove-fail')).not.toBeInTheDocument()
  })

  it('删除失败为非 Error 时按字符串展示', async () => {
    setup([agent()], [rt])
    handleDispatch((command) =>
      command.type === 'agent.remove'
        ? Promise.reject('删除纯文本失败')
        : { facts: [], value: null },
    )

    render(<AgentManager />)
    expect(await screen.findByText('old')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '删除智能体 old' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除智能体' })).getByRole('button', {
        name: '删除',
      }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('删除纯文本失败')
  })

  it('写入后清单重取失败也展示错误', async () => {
    setup([agent()], [rt])
    handleDispatch((command) => {
      if (command.type === 'agent.create') {
        // 命令成功落事实，但紧随其后的视图重取失败
        kernel.failView('agents.all', undefined, 'reload-boom')
        return { facts: [], value: agent({ id: 'a2', name: 'x' }) }
      }
      return { facts: [], value: null }
    })

    render(<AgentManager />)
    expect(await screen.findByText('old')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '新建智能体' }))
    await user.type(screen.getByLabelText('智能体名称'), 'x')
    await user.click(screen.getByRole('button', { name: '添加' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('reload-boom')
  })

  it('新增运行时后经内核视图同步绑定下拉', async () => {
    setup([], [])

    const user = userEvent.setup()
    render(<AgentManager />)
    await user.click(screen.getByRole('button', { name: '新建智能体' }))
    expect(screen.getByRole('button', { name: '添加' })).toBeDisabled()

    kernel.setView('runtimes.all', undefined, [rt])
    await waitFor(() => expect(screen.getByRole('button', { name: '添加' })).toBeEnabled())
    // 上游 Select 触发器不带 value 属性：打开浮层看选中项
    await user.click(screen.getByRole('combobox', { name: '智能体运行时' }))
    expect(screen.getByRole('option', { name: 'ds · 可用' })).toHaveAttribute(
      'data-state',
      'checked',
    )
    await user.keyboard('{Escape}')
    expect(screen.getByRole('combobox', { name: '智能体运行时' })).toHaveTextContent('ds · 可用')

    // 运行时被删光后，下拉回落到空
    kernel.setView('runtimes.all', undefined, [])
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '智能体运行时' })).toHaveTextContent('无'),
    )
    // 回落项就是那条空值项「无」
    await user.click(screen.getByRole('combobox', { name: '智能体运行时' }))
    expect(screen.getByRole('option', { name: '无' })).toHaveAttribute('data-state', 'checked')
    await user.keyboard('{Escape}')
  })

  it('点击「编辑」预填表单并提交 agent.update（patch 覆盖）', async () => {
    let agents: Agent[] = [agent({ name: 'old', description: '旧描述' })]
    setup(agents, [rt])
    handleDispatch((command) => {
      if (command.type === 'agent.update') {
        agents = agents.map((item) =>
          item.id === command.id ? { ...item, ...command.patch } : item,
        )
        kernel.setView('agents.all', undefined, agents)
        return { facts: [], value: agents.find((item) => item.id === command.id) ?? null }
      }
      return { facts: [], value: null }
    })

    render(<AgentManager />)
    expect(await screen.findByText('old')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '编辑智能体 old' }))

    expect(screen.getByRole('dialog')).toHaveTextContent('编辑智能体')
    expect(screen.getByLabelText('智能体名称')).toHaveValue('old')
    expect(screen.getByLabelText('智能体描述')).toHaveValue('旧描述')

    await user.clear(screen.getByLabelText('智能体名称'))
    await user.type(screen.getByLabelText('智能体名称'), 'new-name')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'agent.update',
      id: 'a1',
      patch: {
        name: 'new-name',
        runtimeId: 'r1',
        description: '旧描述',
        systemPrompt: '',
        // 执行配置跟着 patch 走：编辑弹窗提交的是全量执行配置，不是只改名字
        model: null,
        reasoningEffort: null,
        permissionMode: 'workspace-write',
        workdir: null,
        env: {},
      },
    })
    expect(await screen.findByText('new-name')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('删除智能体：先弹确认，取消不发命令', async () => {
    setup([agent()], [rt])
    const user = userEvent.setup()
    render(<AgentManager />)
    await screen.findByText('old')

    await user.click(screen.getByRole('button', { name: '删除智能体 old' }))
    const confirm = screen.getByRole('dialog', { name: '删除智能体' })
    expect(confirm).toHaveTextContent('智能体「old」删除后不可撤销。')
    expect(kernel.dispatched).toHaveLength(0)

    await user.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('删除进行中：该行按钮禁用并说明原因', async () => {
    setup([agent()], [rt])
    handleDispatch(() => new Promise(() => {}))
    const user = userEvent.setup()
    render(<AgentManager />)
    await screen.findByText('old')

    await user.click(screen.getByRole('button', { name: '删除智能体 old' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除智能体' })).getByRole('button', {
        name: '删除',
      }),
    )

    expect(await screen.findByText('删除中…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '删除智能体 old' })).toBeDisabled()
  })

  it('编辑时保留已不可用的原绑定运行时，不被替换成其它运行时', async () => {
    setup(
      [agent({ runtimeId: 'r1' })],
      [makeRuntime({ id: 'r1', name: 'ds', lastProbe: probe('unavailable') }), rt2],
    )
    const user = userEvent.setup()
    render(<AgentManager />)
    expect(await screen.findByText('old')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '编辑智能体 old' }))
    // 上游 Select 触发器不带 value 属性：打开浮层看选中项仍是原绑定（不可用但保留）
    await user.click(screen.getByRole('combobox', { name: '智能体运行时' }))
    expect(screen.getByRole('option', { name: 'ds · 不可用' })).toHaveAttribute(
      'data-state',
      'checked',
    )
    expect(screen.getByRole('option', { name: 'claude · 可用' })).not.toHaveAttribute(
      'data-state',
      'checked',
    )
  })

  it('更新失败在弹窗内展示错误并保持打开', async () => {
    setup([agent()], [rt])
    handleDispatch((command) =>
      command.type === 'agent.update'
        ? Promise.reject(new Error('update-fail'))
        : { facts: [], value: null },
    )

    render(<AgentManager />)
    expect(await screen.findByText('old')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '编辑智能体 old' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('update-fail')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('空清单没有运行时：说明智能体作用与前置依赖，不给创建按钮', async () => {
    setup([], [])
    render(<AgentManager />)

    expect(await screen.findByText('还没有智能体')).toBeInTheDocument()
    expect(
      screen.getByText('智能体是执行任务的角色，需要绑定一个运行时和模型。'),
    ).toBeInTheDocument()
    expect(screen.getByText('还没有运行时，先到「设置 → 运行时」添加一个。')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '创建第一个智能体' })).toBeNull()
    expect(screen.getByRole('button', { name: '新建智能体' })).toHaveTextContent('新建智能体')
  })

  it('空清单已有运行时：点「创建第一个智能体」打开空白表单', async () => {
    setup([], [rt])
    const user = userEvent.setup()
    render(<AgentManager />)

    expect(await screen.findByText('还没有智能体')).toBeInTheDocument()
    expect(screen.queryByText(/先到「设置 → 运行时」/)).toBeNull()
    await user.click(screen.getByRole('button', { name: '创建第一个智能体' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText('智能体名称')).toHaveValue('')
  })
})
