import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Runtime, RuntimeExecutorChoice } from '@workbench/protocol/entities'
import type { PluginView } from '@workbench/protocol/plugins'
import { HarnessDetail } from '@workbench/client-app-ai-workflow/components/HarnessDetail'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function makePlugin(over: Partial<PluginView> = {}): PluginView {
  return {
    id: 'claude',
    kind: 'executor',
    category: 'harness',
    name: 'Claude Code',
    version: '1.0.0',
    description: '用 Claude Code CLI 执行任务',
    builtin: true,
    enabled: true,
    declared: ['spawn'],
    granted: ['spawn'],
    configFields: [
      { key: 'command', label: '命令', type: 'text', required: true, default: 'claude' },
      { key: 'profile', label: 'Profile', type: 'text', default: '' },
    ],
    config: {},
    secretKeys: [],
    status: 'ready',
    error: null,
    ...over,
  }
}

function makeRuntime(over: Partial<Runtime> = {}): Runtime {
  return {
    id: 'r1',
    name: 'claude',
    executorKey: 'claude',
    command: 'claude',
    profile: '',
    argsTemplate: '',
    enabled: true,
    createdAt: 't',
    lastProbe: null,
    ...over,
  }
}

const EXECUTORS: RuntimeExecutorChoice[] = [
  { key: 'dsh', label: 'DeepSeek Harness', command: 'dsh', profile: 'multica' },
  { key: 'claude', label: 'Claude Code', command: 'claude', profile: '' },
]

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

function setup(plugin: PluginView = makePlugin()): void {
  kernel.setView('plugins.all', undefined, [plugin])
  kernel.setView('runtimes.all', undefined, [
    makeRuntime(),
    makeRuntime({ id: 'r2', name: 'ds', executorKey: 'dsh', command: 'dsh' }),
  ])
  kernel.setView('runtimes.statuses', undefined, [])
  kernel.setView('runtimes.executors', undefined, EXECUTORS)
  kernel.setView('runtimes.detected', undefined, [])
}

describe('HarnessDetail', () => {
  it('内联展示插件启停、能力授权与 manifest 配置默认值，并可保存', async () => {
    setup()
    const user = userEvent.setup()
    render(<HarnessDetail executorId="claude" />)

    expect(await screen.findByText('Claude Code')).toBeInTheDocument()
    expect(screen.getByText('用 Claude Code CLI 执行任务')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Claude Code 授权 spawn' })).toBeChecked()
    expect(screen.getByLabelText('Claude Code 命令')).toHaveValue('claude')
    expect(screen.getByLabelText('Claude Code Profile')).toHaveValue('')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    const toggle = screen.getByRole('switch', { name: '启用插件 Claude Code' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    await user.click(toggle)
    await waitFor(() =>
      expect(kernel.dispatched[0]).toMatchObject({
        type: 'plugin.set',
        pluginId: 'claude',
        enabled: false,
      }),
    )

    await user.clear(screen.getByLabelText('Claude Code 命令'))
    await user.type(screen.getByLabelText('Claude Code 命令'), '/opt/claude')
    await user.click(screen.getByRole('checkbox', { name: 'Claude Code 授权 spawn' }))
    await user.click(screen.getByRole('button', { name: '保存插件 Claude Code' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(2))
    expect(kernel.dispatched[1]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'claude',
      enabled: true,
      granted: [],
      config: { command: '/opt/claude' },
    })
  })

  it('高级配置默认折叠，展开后可见；折叠不影响保存字段', async () => {
    setup(
      makePlugin({
        configFields: [
          { key: 'command', label: '命令', type: 'text', default: 'claude' },
          { key: 'timeout', label: '超时', type: 'number', advanced: true, default: 30 },
        ],
      }),
    )
    const user = userEvent.setup()
    render(<HarnessDetail executorId="claude" />)

    expect(await screen.findByLabelText('Claude Code 命令')).toBeInTheDocument()
    expect(screen.queryByLabelText('Claude Code 超时')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Claude Code 高级设置' }))
    expect(screen.getByLabelText('Claude Code 超时')).toHaveValue('30')
    await user.click(screen.getByRole('button', { name: '保存插件 Claude Code' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      config: { command: 'claude', timeout: 30 },
    })
  })

  it('运行时区只列出当前 executorKey 的运行时，新建时固定当前执行器', async () => {
    setup()
    const user = userEvent.setup()
    render(<HarnessDetail executorId="claude" />)

    expect(await screen.findByRole('button', { name: '编辑运行时 claude' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '编辑运行时 ds' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '新建运行时' }))
    const executor = screen.getByRole('combobox', { name: '运行时执行器' })
    expect(executor).toBeDisabled()
    await waitFor(() => expect(executor).toHaveTextContent('Claude Code'))
    expect(screen.getByLabelText('运行时命令')).toHaveValue('claude')
  })

  it('app 与非执行器插件即使分类为 harness 也不当作执行器展示', async () => {
    kernel.setView('plugins.all', undefined, [
      makePlugin({ id: 'shell-app', kind: 'app', name: '应用外壳' }),
      makePlugin({ id: 'harness-channel', kind: 'channel', name: '通道插件' }),
    ])
    const appView = render(<HarnessDetail executorId="shell-app" />)
    expect(await screen.findByText('未找到执行器插件「shell-app」')).toBeInTheDocument()
    appView.unmount()
    render(<HarnessDetail executorId="harness-channel" />)
    expect(await screen.findByText('未找到执行器插件「harness-channel」')).toBeInTheDocument()
  })

  it('executor 插件显式声明其它分类时仍按执行器展示', async () => {
    setup(makePlugin({ id: 'cross-exec', category: 'connections', name: '跨分类执行器' }))
    render(<HarnessDetail executorId="cross-exec" />)

    expect(await screen.findByText('跨分类执行器')).toBeInTheDocument()
    expect(screen.getByLabelText('跨分类执行器 命令')).toHaveValue('claude')
  })

  it('未找到执行器插件时给出说明；插件读取失败展示错误', async () => {
    setup()
    const first = render(<HarnessDetail executorId="ghost" />)
    expect(await screen.findByText('未找到执行器插件「ghost」')).toBeInTheDocument()
    first.unmount()

    kernel.failView('plugins.all', undefined, 'plugins-down')
    render(<HarnessDetail executorId="claude" />)
    expect(await screen.findByText('plugins-down')).toBeInTheDocument()
  })
})
