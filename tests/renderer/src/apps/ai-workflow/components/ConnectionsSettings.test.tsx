import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LarkStatusView } from '@workbench/protocol/ipc'
import type { PluginView } from '@workbench/protocol/plugins'
import type { SystemDependency } from '@workbench/protocol/system-deps'
import {
  ConnectionDetail,
  ConnectionsSettings,
} from '@workbench/client-app-ai-workflow/components/ConnectionsSettings'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
  vi.restoreAllMocks()
})

function pluginOf(overrides: Partial<PluginView> = {}): PluginView {
  return {
    id: 'webhook',
    kind: 'source',
    category: 'connections',
    name: 'Webhook 来源',
    version: '1.0.0',
    description: '接收外部系统推来的事件',
    builtin: true,
    enabled: true,
    declared: ['net'],
    granted: [],
    configFields: [
      { key: 'port', label: '监听端口', type: 'number', default: 47615 },
      { key: 'path', label: '请求路径', type: 'text', default: '/webhook' },
      { key: 'secret', label: '签名密钥', type: 'secret' },
      {
        key: 'toleranceSeconds',
        label: '时间窗（秒）',
        type: 'number',
        default: 300,
        advanced: true,
      },
    ],
    config: { port: 47615, path: '/webhook', toleranceSeconds: 300 },
    secretKeys: [],
    status: 'unauthorized',
    error: null,
    ...overrides,
  }
}

function ghDep(overrides: Partial<SystemDependency> = {}): SystemDependency {
  return {
    id: 'gh',
    label: 'GitHub CLI',
    purpose: '为 git:mr 自动创建 GitHub PR 提供凭据',
    status: 'ok',
    version: '2.108.0',
    path: 'C:/Program Files/GitHub CLI/gh.exe',
    authSource: 'gh',
    hint: null,
    ...overrides,
  }
}

const larkStatus: LarkStatusView = {
  ok: true,
  program: '/usr/local/bin/lark-cli',
  error: null,
  workspace: 'local',
  appId: 'cli_workbench',
  identity: 'bot',
  available: true,
  tokenStatus: 'ready',
  profiles: [],
  foreign: null,
  conflict: false,
  hint: null,
}

function stubLark(): void {
  window.workbench = {
    ...window.workbench,
    lark: (() => Promise.resolve(larkStatus)) as unknown as typeof window.workbench.lark,
  }
}

describe('ConnectionsSettings（连接总览）', () => {
  it('列内置 GitHub 与连接类非 app 插件卡片：名称、描述、状态摘要，点击进入对应子页', async () => {
    kernel.setView('system.dependencies', undefined, [ghDep()])
    kernel.setView('plugins.all', undefined, [
      pluginOf({
        id: 'feishu',
        kind: 'channel',
        name: '飞书',
        description: '只把需要人拍板的事推到飞书',
        declared: ['spawn'],
        granted: ['spawn'],
        configFields: [],
        config: {},
        status: 'ready',
      }),
      pluginOf(),
      pluginOf({
        id: 'desktop',
        kind: 'channel',
        category: 'notifications',
        name: '桌面通知',
        status: 'ready',
      }),
      pluginOf({
        id: 'ai-workflow',
        kind: 'app',
        category: 'general',
        name: 'AI 工作流',
        status: 'ready',
      }),
      pluginOf({
        id: 'board',
        kind: 'app',
        category: 'connections',
        name: '看板应用',
        status: 'ready',
      }),
    ])
    const onOpen = vi.fn()
    const user = userEvent.setup()
    render(<ConnectionsSettings onOpen={onOpen} />)

    const githubCard = await screen.findByRole('button', { name: '打开连接 GitHub' })
    expect(within(githubCard).getByText('GitHub')).toBeInTheDocument()
    expect(await within(githubCard).findByText('可用')).toBeInTheDocument()
    expect(within(githubCard).getByText('内置')).toBeInTheDocument()
    expect(
      within(githubCard).getByText('为 git:mr 自动创建 GitHub PR 提供凭据'),
    ).toBeInTheDocument()
    expect(within(githubCard).queryByRole('switch')).not.toBeInTheDocument()

    const feishuCard = await screen.findByRole('button', { name: '打开连接 飞书' })
    const webhookCard = screen.getByRole('button', { name: '打开连接 Webhook 来源' })
    expect(within(feishuCard).getByText('可用')).toBeInTheDocument()
    expect(within(webhookCard).getByText('未授权')).toBeInTheDocument()
    expect(within(feishuCard).getByText('只把需要人拍板的事推到飞书')).toBeInTheDocument()
    expect(screen.queryByText('桌面通知')).not.toBeInTheDocument()
    expect(screen.queryByText('AI 工作流')).not.toBeInTheDocument()
    expect(screen.queryByText('看板应用')).not.toBeInTheDocument()

    await user.click(githubCard)
    expect(onOpen).toHaveBeenLastCalledWith('github')
    await user.click(feishuCard)
    expect(onOpen).toHaveBeenLastCalledWith('feishu')
    await user.click(webhookCard)
    expect(onOpen).toHaveBeenLastCalledWith('webhook')
  })

  it.each([
    ['ok', '可用'],
    ['missing', '未安装'],
    ['needs_login', '未登录'],
  ] as const)('GitHub 卡片状态摘要跟随 gh 项（%s → %s）', async (status, label) => {
    kernel.setView('system.dependencies', undefined, [
      ghDep({
        status,
        authSource: status === 'ok' ? 'gh' : null,
        version: status === 'missing' ? null : '2.108.0',
        path: status === 'missing' ? null : 'C:/Program Files/GitHub CLI/gh.exe',
        hint: status === 'ok' ? null : '按指引修复凭据或安装 GitHub CLI。',
      }),
    ])
    kernel.setView('plugins.all', undefined, [])
    render(<ConnectionsSettings onOpen={vi.fn()} />)

    const card = await screen.findByRole('button', { name: '打开连接 GitHub' })
    expect(await within(card).findByText(label)).toBeInTheDocument()
    expect(screen.getByText('未发现其他连接插件')).toBeInTheDocument()
  })

  it('加载中、空清单与读取失败都有明确展示', async () => {
    kernel.setView('system.dependencies', undefined, [])
    const first = render(<ConnectionsSettings onOpen={vi.fn()} />)
    expect(await screen.findByText('正在读取插件清单…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '打开连接 GitHub' })).toBeInTheDocument()

    kernel.setView('plugins.all', undefined, [])
    expect(await screen.findByText('未发现其他连接插件')).toBeInTheDocument()
    first.unmount()

    kernel.failView('plugins.all', undefined, '插件视图不可用')
    render(<ConnectionsSettings onOpen={vi.fn()} />)
    expect(await screen.findByText('插件视图不可用')).toBeInTheDocument()
  })

  it('gh 检测失败时 GitHub 卡片显示检查失败并展示错误，仍可进入子页', async () => {
    kernel.setView('plugins.all', undefined, [])
    kernel.failView('system.dependencies', undefined, '依赖检测失败')
    const onOpen = vi.fn()
    const user = userEvent.setup()
    render(<ConnectionsSettings onOpen={onOpen} />)

    expect(await screen.findByText('依赖检测失败')).toBeInTheDocument()
    const card = screen.getByRole('button', { name: '打开连接 GitHub' })
    expect(await within(card).findByText('检查失败')).toBeInTheDocument()
    await user.click(card)
    expect(onOpen).toHaveBeenLastCalledWith('github')
  })
})

describe('ConnectionDetail（连接子页）', () => {
  it('无专属面板的连接插件：状态/启停/授权 + 通用 config 表单（secret 只写、advanced 折叠、校验与保存）', async () => {
    kernel.setView('plugins.all', undefined, [
      pluginOf({ secretKeys: ['secret'], status: 'unauthorized' }),
    ])
    const user = userEvent.setup()
    render(<ConnectionDetail pluginId="webhook" />)

    expect(await screen.findByRole('heading', { name: 'Webhook 来源' })).toBeInTheDocument()
    expect(screen.getByText('未授权')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: '启用插件 Webhook 来源' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.getByRole('checkbox', { name: 'Webhook 来源 授权 net' })).not.toBeChecked()
    expect(screen.getByText(/勾选能力并保存后启动/)).toBeInTheDocument()

    // 常用字段铺开；advanced 默认收起
    expect(screen.getByLabelText('Webhook 来源 监听端口')).toHaveValue('47615')
    expect(screen.getByLabelText('Webhook 来源 请求路径')).toHaveValue('/webhook')
    expect(screen.queryByLabelText('Webhook 来源 时间窗（秒）')).not.toBeInTheDocument()
    const advanced = screen.getByRole('button', { name: 'Webhook 来源 高级设置' })
    expect(advanced).toHaveTextContent('高级（1 项）')
    await user.click(advanced)
    expect(screen.getByLabelText('Webhook 来源 时间窗（秒）')).toHaveValue('300')

    // secret 只写：已设置给出占位提示，不回显
    expect(screen.getByText('已设置')).toBeInTheDocument()
    const secret = screen.getByLabelText('Webhook 来源 签名密钥')
    expect(secret).toHaveAttribute('type', 'password')
    expect(secret).toHaveAttribute('placeholder', '已设置，留空不修改')

    // 数字校验：非法输入就地报错、不提交命令
    const port = screen.getByLabelText('Webhook 来源 监听端口')
    await user.clear(port)
    await user.type(port, 'abc')
    await user.click(screen.getByRole('button', { name: '保存插件 Webhook 来源' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('必须是数字，留空用缺省值')
    expect(kernel.dispatched).toHaveLength(0)
    expect(port).toHaveValue('abc')

    // 改回合法值后红字撤销；授权 + config + secret 一次提交
    await user.clear(port)
    await user.type(port, '47616')
    expect(screen.queryByText('必须是数字，留空用缺省值')).not.toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: 'Webhook 来源 授权 net' }))
    await user.type(secret, 's3cr3t')
    await user.clear(screen.getByLabelText('Webhook 来源 请求路径'))
    await user.type(screen.getByLabelText('Webhook 来源 请求路径'), '/hook')
    await user.click(screen.getByRole('button', { name: '保存插件 Webhook 来源' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'webhook',
      enabled: true,
      granted: ['net'],
      config: { port: 47616, path: '/hook', toleranceSeconds: 300 },
      secrets: { secret: 's3cr3t' },
    })
    // 已写入的 secret 草稿清空；下次留空保存不带 secrets
    expect(screen.getByLabelText('Webhook 来源 签名密钥')).toHaveValue('')
  })

  it('启停与保存失败都在页面上展示原因', async () => {
    kernel.setView('plugins.all', undefined, [pluginOf()])
    kernel.onDispatch(() => Promise.reject(new Error('插件不存在: webhook')))
    const user = userEvent.setup()
    render(<ConnectionDetail pluginId="webhook" />)
    await screen.findByRole('heading', { name: 'Webhook 来源' })

    await user.click(screen.getByRole('switch', { name: '启用插件 Webhook 来源' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('插件不存在: webhook')
    await user.click(screen.getByRole('button', { name: '保存插件 Webhook 来源' }))
    expect(await screen.findByText('插件不存在: webhook')).toBeInTheDocument()
  })

  it('飞书子页：插件启停/能力授权与专属连接面板都在同一页', async () => {
    stubLark()
    kernel.setView('plugins.all', undefined, [
      pluginOf({
        id: 'feishu',
        kind: 'channel',
        name: '飞书',
        description: '只把需要人拍板的事推到飞书',
        declared: ['spawn'],
        granted: ['spawn'],
        configFields: [],
        config: {},
        status: 'ready',
      }),
    ])
    const user = userEvent.setup()
    render(<ConnectionDetail pluginId="feishu" />)

    expect(await screen.findByRole('heading', { name: '飞书' })).toBeInTheDocument()
    expect(screen.getAllByText('可用').length).toBeGreaterThan(0)
    expect(screen.getByRole('switch', { name: '启用插件 飞书' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.getByRole('checkbox', { name: '飞书 授权 spawn' })).toBeChecked()
    // 原飞书专属面板全部内容
    expect(screen.getByRole('heading', { name: '飞书连接' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '添加连接' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '管理本机应用' })).toBeInTheDocument()
    expect(await screen.findByText('/usr/local/bin/lark-cli')).toBeInTheDocument()

    // 取消授权并保存：一次 dispatch 提交授权状态
    await user.click(screen.getByRole('checkbox', { name: '飞书 授权 spawn' }))
    await user.click(screen.getByRole('button', { name: '保存插件 飞书' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'feishu',
      enabled: true,
      granted: [],
      config: {},
    })
  })

  it('不存在的连接插件展示未找到；视图读取失败与加载中都有说明', async () => {
    kernel.setView('plugins.all', undefined, [pluginOf()])
    const first = render(<ConnectionDetail pluginId="ghost" />)
    expect(await screen.findByText('未找到连接插件')).toBeInTheDocument()
    first.unmount()

    kernel.failView('plugins.all', undefined, '插件视图不可用')
    render(<ConnectionDetail pluginId="webhook" />)
    expect(await screen.findByText('插件视图不可用')).toBeInTheDocument()
  })
})
