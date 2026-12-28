import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ConfigField } from '@workbench/protocol/manifest'
import type { Agent } from '@workbench/protocol/entities'
import type { PluginView } from '@workbench/protocol/plugins'
import {
  choicesOf,
  numberFieldErrors,
} from '@workbench/client-app-ai-workflow/components/PluginEditor'
import { PluginsManager } from '@workbench/client-app-ai-workflow/components/PluginsManager'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

/** webhook 来源插件的 config 字段：覆盖 text / number / boolean / select / secret 五种 */
const configFields: ConfigField[] = [
  { key: 'port', label: '端口', type: 'number', default: 47615 },
  { key: 'path', label: '路径', type: 'text', default: '/webhook' },
  { key: 'mode', label: '模式', type: 'select', options: ['json', 'text'], default: 'json' },
  { key: 'secure', label: '校验签名', type: 'boolean', default: true },
  { key: 'secret', label: '密钥', type: 'secret' },
]

function makePlugin(overrides: Partial<PluginView> = {}): PluginView {
  return {
    id: 'webhook',
    kind: 'source',
    category: 'general',
    name: 'webhook',
    version: '1.0.0',
    description: '接收本机 POST 事件',
    builtin: false,
    enabled: true,
    declared: ['net'],
    granted: [],
    configFields,
    config: { port: 47615, path: '/webhook', mode: 'json', secure: true },
    secretKeys: [],
    status: 'unauthorized',
    error: null,
    ...overrides,
  }
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: combobox }))
  await user.click(await screen.findByRole('option', { name: option }))
}

/** 从列表打开某个插件的编辑弹窗 */
async function openDetail(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: `编辑插件 ${name}` }))
  expect(screen.getByRole('dialog', { name: '编辑插件' })).toBeInTheDocument()
}

describe('PluginsManager（通用 → 插件）', () => {
  it('只列通用分类的非 app 插件；列表只展示概览：名称/状态/种类版本/内置标记/一行描述；能力与错误进详情', async () => {
    kernel.setView('plugins.all', undefined, [
      makePlugin(),
      makePlugin({
        id: 'remote',
        kind: 'executor',
        name: 'remote',
        version: '0.2.0',
        builtin: true,
        enabled: false,
        declared: [],
        granted: [],
        configFields: [],
        status: 'disabled',
      }),
      makePlugin({
        id: 'notify',
        kind: 'channel',
        name: 'notify',
        builtin: true,
        status: 'manifest_error',
        error: '清单缺少入口文件',
        declared: [],
        granted: [],
        configFields: [],
        description: '',
      }),
      makePlugin({
        id: 'board',
        kind: 'app',
        name: 'board',
        status: 'ready',
        builtin: true,
        declared: ['net'],
        granted: ['net'],
      }),
      makePlugin({
        id: 'feishu',
        kind: 'channel',
        category: 'connections',
        name: '飞书',
        status: 'ready',
        builtin: true,
        declared: ['spawn'],
        granted: ['spawn'],
        configFields: [],
        description: '',
      }),
      makePlugin({
        id: 'legacy',
        kind: 'source',
        name: 'legacy',
        version: '0.1.0',
        builtin: false,
        declared: [],
        granted: [],
        configFields: [
          { key: 'suffix', label: '后缀', type: 'text' },
          { key: 'variant', label: '变体', type: 'select' },
          { key: 'retry', label: '重试', type: 'number', default: 3 },
          { key: 'flag', label: '开关', type: 'boolean' },
          { key: 'token', label: '令牌', type: 'secret' },
        ],
        config: {},
        secretKeys: [],
        status: 'disabled',
        description: '',
      }),
    ])
    const user = userEvent.setup()
    render(<PluginsManager />)

    expect(await screen.findByText('webhook')).toBeInTheDocument()
    expect(screen.getByText('未授权')).toBeInTheDocument()
    expect(screen.getAllByText('外部')).toHaveLength(2)
    expect(screen.getByText('来源 · v1.0.0')).toBeInTheDocument()
    expect(screen.getAllByText('已停用')).toHaveLength(1)
    expect(screen.getByText('通道 · v1.0.0')).toBeInTheDocument()
    expect(screen.getByText('清单不合法')).toBeInTheDocument()
    expect(screen.getByText('内置')).toBeInTheDocument()
    expect(screen.getAllByText('接收本机 POST 事件').length).toBeGreaterThan(0)
    expect(screen.getByText('共 3 个')).toBeInTheDocument()
    // app、其它分类与执行器（即使显式 general）都不出现在「通用 → 插件」列表
    expect(screen.queryByText('remote')).toBeNull()
    expect(screen.queryByText('执行器 · v0.2.0')).toBeNull()
    expect(screen.queryByText('board')).toBeNull()
    expect(screen.queryByText('飞书')).toBeNull()
    expect(screen.queryByText('应用 · v1.0.0')).toBeNull()
    expect(screen.queryByText('子进程崩溃')).toBeNull()

    // 列表不出现详情内容：错误原因、授权勾选、config 表单、保存按钮
    expect(screen.queryByText('清单缺少入口文件')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /^保存插件/ })).toBeNull()

    // 弹窗里才有错误原因与声明能力；取消后回到概览列表
    await openDetail(user, 'notify')
    expect(screen.getByRole('alert')).toHaveTextContent('清单缺少入口文件')
    expect(screen.queryByRole('button', { name: '返回插件列表' })).toBeNull()
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('共 3 个')).toBeInTheDocument()

    await openDetail(user, 'webhook')
    expect(screen.getByRole('checkbox', { name: 'webhook 授权 net' })).toBeInTheDocument()
    expect(screen.getByLabelText('webhook 端口')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存插件 webhook' })).toBeInTheDocument()
  })

  it('启停开关 dispatch plugin.set；失败在列表上方展示 IPC 错误', async () => {
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')

    const toggle = screen.getByRole('switch', { name: '启用插件 webhook' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    await user.click(toggle)
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'webhook',
      enabled: false,
    })
  })

  it('编辑弹窗按 Esc 关闭：不提交草稿，再次打开回到视图值', async () => {
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')
    await openDetail(user, 'webhook')
    expect(screen.queryByText('secret 不回显。')).not.toBeInTheDocument()

    const port = screen.getByLabelText('webhook 端口')
    await user.clear(port)
    await user.type(port, '47616')
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(kernel.dispatched).toHaveLength(0)

    await openDetail(user, 'webhook')
    expect(screen.getByLabelText('webhook 端口')).toHaveValue('47615')
  })

  it('启停失败：错误留在页面上，开关保持视图值', async () => {
    kernel.onDispatch(() => Promise.reject(new Error('插件不存在: webhook')))
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')

    await user.click(screen.getByRole('switch', { name: '启用插件 webhook' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('插件不存在: webhook')
    expect(screen.getByRole('switch', { name: '启用插件 webhook' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    // 启停失败可手动关掉
    await user.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByText('插件不存在: webhook')).not.toBeInTheDocument()
  })

  it('启停失败：非 Error 拒绝原因也转为文本展示', async () => {
    kernel.onDispatch(() => Promise.reject('磁盘只读'))
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')

    await user.click(screen.getByRole('switch', { name: '启用插件 webhook' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('磁盘只读')
  })

  it('弹窗里同样能启停，失败留在弹窗内；插件从视图消失时弹窗关闭', async () => {
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')
    await openDetail(user, 'webhook')

    await user.click(screen.getByRole('switch', { name: '启用插件 webhook' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({ type: 'plugin.set', enabled: false })

    // 弹窗里的启停失败：错误就地展示（弹窗不关）
    kernel.onDispatch(() => Promise.reject(new Error('启停失败')))
    await user.click(screen.getByRole('switch', { name: '启用插件 webhook' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('启停失败')
    expect(screen.getByRole('button', { name: '保存插件 webhook' })).toBeInTheDocument()

    // 插件被移除（视图里没了）：弹窗自动关闭
    kernel.setView('plugins.all', undefined, [
      makePlugin({ id: 'other', name: 'other', description: '' }),
    ])
    expect(await screen.findByText('other')).toBeInTheDocument()
    expect(screen.getByText('共 1 个')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('保存：一次 dispatch 合并授权 / config / secret，secret 只写不回显', async () => {
    kernel.setView('plugins.all', undefined, [
      makePlugin({ declared: ['net', 'fs.read'], granted: ['fs.read'] }),
    ])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')
    await openDetail(user, 'webhook')

    // 授权：取消未声明的旧授权、勾选 net（只提交 declared 范围内的能力）
    await user.click(screen.getByRole('checkbox', { name: 'webhook 授权 fs.read' }))
    await user.click(screen.getByRole('checkbox', { name: 'webhook 授权 net' }))
    // config：改数字 / 文本 / 下拉 / 布尔
    await user.clear(screen.getByLabelText('webhook 端口'))
    await user.type(screen.getByLabelText('webhook 端口'), '47616')
    await user.clear(screen.getByLabelText('webhook 路径'))
    await user.type(screen.getByLabelText('webhook 路径'), '/hook')
    await choose(user, 'webhook 模式', 'text')
    await user.click(screen.getByRole('checkbox', { name: 'webhook 校验签名' }))
    // secret：输入后保存，草稿清空（先输入再清空，覆盖空值不提交的路径）
    const secret = screen.getByLabelText('webhook 密钥')
    expect(secret).toHaveAttribute('type', 'password')
    await user.type(secret, 'x')
    await user.clear(secret)
    await user.type(secret, 's3cr3t')

    await user.click(screen.getByRole('button', { name: '保存插件 webhook' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    const command = kernel.dispatched[0]
    expect(command).toMatchObject({
      type: 'plugin.set',
      pluginId: 'webhook',
      enabled: true,
      granted: ['net'],
      config: { port: 47616, path: '/hook', mode: 'text', secure: false },
      secrets: { secret: 's3cr3t' },
    })
    const config = (command as { config: Record<string, unknown> }).config
    expect(typeof config.port).toBe('number')
    expect(config.secure).toBe(false)
    // 保存成功即关闭弹窗；再次打开时密钥草稿已清空
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await openDetail(user, 'webhook')
    expect(screen.getByLabelText('webhook 密钥')).toHaveValue('')
  })

  it('缺省值缺失的字段按 manifest default 回显；空文本不写入 config（下拉清空写空串）', async () => {
    kernel.setView('plugins.all', undefined, [
      makePlugin({
        id: 'legacy',
        kind: 'source',
        name: 'legacy',
        declared: [],
        granted: [],
        configFields: [
          { key: 'suffix', label: '后缀', type: 'text' },
          { key: 'variant', label: '变体', type: 'select' },
          { key: 'retry', label: '重试', type: 'number', default: 3 },
          { key: 'flag', label: '开关', type: 'boolean' },
          { key: 'token', label: '令牌', type: 'secret' },
        ],
        config: {},
        secretKeys: [],
        status: 'disabled',
      }),
    ])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('legacy')
    await openDetail(user, 'legacy')

    expect(screen.getByLabelText('legacy 后缀')).toHaveValue('')
    expect(screen.getByLabelText('legacy 重试')).toHaveValue('3')
    expect(screen.getByRole('combobox', { name: 'legacy 变体' })).toHaveTextContent('未设置')
    expect(screen.getByLabelText('legacy 开关')).not.toBeChecked()
    expect(screen.getByLabelText('legacy 令牌')).toHaveAttribute('placeholder', '未设置')

    await user.click(screen.getByRole('button', { name: '保存插件 legacy' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({ config: { retry: 3, flag: false } })
    const config = (kernel.dispatched[0] as { config: Record<string, unknown> }).config
    expect(config).not.toHaveProperty('suffix')
    // 下拉例外：空值要显式写进去，否则选了「未设置」旧值还留着
    expect(config).toHaveProperty('variant', '')
    expect(config).not.toHaveProperty('token')
  })

  it('已写入的 secret 显示「已设置」；留空保存不带 secrets 字段', async () => {
    kernel.setView('plugins.all', undefined, [
      makePlugin({ secretKeys: ['secret'], status: 'ready', granted: ['net'] }),
    ])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')
    await openDetail(user, 'webhook')

    expect(screen.getByText('已设置')).toBeInTheDocument()
    expect(screen.getByLabelText('webhook 密钥')).toHaveAttribute(
      'placeholder',
      '已设置，留空不修改',
    )

    await user.click(screen.getByRole('button', { name: '保存插件 webhook' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).not.toHaveProperty('secrets')
    expect(kernel.dispatched[0]).toMatchObject({ granted: ['net'] })
  })

  it('保存失败：展示 IPC 错误 message', async () => {
    // 桥接可能抛出非 Error 值：错误文案统一转成字符串
    kernel.onDispatch(() => Promise.reject('secret 存储不可用'))
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')
    await openDetail(user, 'webhook')

    await user.click(screen.getByRole('button', { name: '保存插件 webhook' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('secret 存储不可用')
  })

  it('数字字段填了非数字：就地报错且不提交，草稿保留', async () => {
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')
    await openDetail(user, 'webhook')

    const port = screen.getByLabelText('webhook 端口')
    await user.clear(port)
    await user.type(port, 'abc')
    await user.click(screen.getByRole('button', { name: '保存插件 webhook' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('必须是数字，留空用缺省值')
    expect(kernel.dispatched).toHaveLength(0)
    expect(port).toHaveValue('abc')

    // 改回合法值后红字撤掉，保存可用
    await user.clear(port)
    await user.type(port, '47616')
    expect(screen.queryByText('必须是数字，留空用缺省值')).toBeNull()
    await user.click(screen.getByRole('button', { name: '保存插件 webhook' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({ config: { port: 47616 } })
  })

  it('数字字段留空：按缺省值处理，不写空串也不报警', async () => {
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')
    await openDetail(user, 'webhook')

    expect(screen.getByText('只填数字；留空用缺省值')).toBeInTheDocument()
    await user.clear(screen.getByLabelText('webhook 端口'))
    await user.click(screen.getByRole('button', { name: '保存插件 webhook' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    const config = (kernel.dispatched[0] as { config: Record<string, unknown> }).config
    expect(config).not.toHaveProperty('port')
  })

  it('未授权的插件在详情里说明为什么不会启动', async () => {
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')
    await openDetail(user, 'webhook')

    expect(screen.getByText(/勾选能力并保存后启动/)).toBeInTheDocument()
  })

  it('保存进行中禁用开关与保存按钮（不并发提交）', async () => {
    kernel.onDispatch(() => new Promise(() => {}))
    kernel.setView('plugins.all', undefined, [makePlugin()])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('webhook')
    await openDetail(user, 'webhook')

    await user.click(screen.getByRole('button', { name: '保存插件 webhook' }))
    expect(await screen.findByRole('switch', { name: '启用插件 webhook' })).toBeDisabled()
    // 禁用要交代原因：按钮文案自己说「正在保存」
    expect(screen.getByRole('button', { name: '保存插件 webhook' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存插件 webhook' })).toHaveTextContent('保存中…')
  })

  it('未就绪显示加载中；空清单显示空态', async () => {
    render(<PluginsManager />)
    expect(await screen.findByText('正在读取插件清单…')).toBeInTheDocument()

    kernel.setView('plugins.all', undefined, [])
    expect(await screen.findByText('未发现插件')).toBeInTheDocument()
    expect(screen.getByText('共 0 个')).toBeInTheDocument()
  })

  it('plugins.all 读取失败展示错误文案', async () => {
    kernel.failView('plugins.all', undefined, '插件视图不可用')
    render(<PluginsManager />)
    expect(await screen.findByText('插件视图不可用')).toBeInTheDocument()
  })

  it('内置插件无声明能力 / 无 config 字段：不出表单，保存提交空授权与空 config', async () => {
    kernel.setView('plugins.all', undefined, [
      makePlugin({
        id: 'ticker',
        kind: 'source',
        name: 'ticker',
        version: '2.0.0',
        builtin: true,
        enabled: true,
        declared: [],
        granted: [],
        configFields: [],
        config: {},
        status: 'ready',
        description: '',
      }),
    ])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('ticker')
    await openDetail(user, 'ticker')

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '保存插件 ticker' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'ticker',
      granted: [],
      config: {},
    })
    expect(kernel.dispatched[0]).not.toHaveProperty('secrets')
  })
})

describe('numberFieldErrors', () => {
  it('数字字段缺省（表单项里没有这个 key）：按空值处理，不算非法', () => {
    const fields: ConfigField[] = [{ key: 'port', label: '端口', type: 'number' }]
    expect(numberFieldErrors(fields, {})).toEqual({})
    // 有值但不是数字：仍要就地报错
    expect(numberFieldErrors(fields, { port: 'abc' })).toEqual({
      port: '必须是数字，留空用缺省值',
    })
  })
})

describe('PluginsManager：动态下拉与高级字段', () => {
  const feishuFields: ConfigField[] = [
    { key: 'agent', label: '派给哪个智能体', type: 'select', optionsFrom: 'agents' },
    { key: 'lark', label: 'lark-cli 命令', type: 'text', advanced: true, default: 'lark-cli' },
    { key: 'user', label: '接收人 open_id', type: 'text', advanced: true },
  ]

  /** 智能体清单里的一项（下拉只用到 id / name） */
  function agentOf(id: string, name: string): Agent {
    return {
      id,
      name,
      description: '',
      runtimeId: 'rt-1',
      systemPrompt: '',
      model: null,
      reasoningEffort: null,
      maxConcurrent: 1,
      permissionMode: 'workspace-write',
      env: {},
      createdAt: '2026-11-15T00:00:00.000Z',
    }
  }

  function feishuPlugin(overrides: Partial<PluginView> = {}): PluginView {
    return makePlugin({
      id: 'feishu',
      kind: 'channel',
      category: 'general',
      name: '飞书',
      builtin: true,
      declared: ['spawn'],
      granted: ['spawn'],
      configFields: feishuFields,
      config: { lark: 'lark-cli' },
      status: 'ready',
      error: null,
      ...overrides,
    })
  }

  beforeEach(() => {
    // 连接面板挂载时会探测本机 CLI：这里给一个最小桥接，避免真去跑子进程
    window.workbench = {
      ...window.workbench,
      lark: (() =>
        Promise.resolve({
          ok: true,
          program: '/usr/local/bin/lark-cli',
          error: null,
          workspace: 'local',
          appId: 'cli_x',
          identity: 'bot',
          available: true,
          tokenStatus: 'ready',
          profiles: [],
          foreign: null,
          conflict: false,
          hint: null,
        })) as unknown as typeof window.workbench.lark,
    }
  })

  it('choicesOf：静态 options 认值；agents 显示名称存 id；认不出来留说明项', () => {
    const agents = [agentOf('ag-1', '管家（Moos）'), agentOf('ag-2', '产品经理')]
    const dynamic: ConfigField = {
      key: 'agent',
      label: '智能体',
      type: 'select',
      optionsFrom: 'agents',
    }
    expect(choicesOf(dynamic, '', agents)).toEqual({
      choices: [
        { value: 'ag-1', label: '管家（Moos）' },
        { value: 'ag-2', label: '产品经理' },
      ],
      selected: '',
    })
    // 老值：存的是 id → 直接选中
    expect(choicesOf(dynamic, 'ag-2', agents).selected).toBe('ag-2')
    // 老值：存的是名字 → 认出来按 id 选中（显示仍是名字）
    expect(choicesOf(dynamic, '产品经理', agents).selected).toBe('ag-2')
    // 认不出来：留一条说明项，别静默清空
    const gone = choicesOf(dynamic, 'ag-gone', agents)
    expect(gone.selected).toBe('ag-gone')
    expect(gone.choices[0]).toEqual({ value: 'ag-gone', label: 'ag-gone（找不到对应智能体）' })

    const staticField: ConfigField = {
      key: 'mode',
      label: '模式',
      type: 'select',
      options: ['a', 'b'],
    }
    expect(choicesOf(staticField, 'b', agents)).toEqual({
      choices: [
        { value: 'a', label: 'a' },
        { value: 'b', label: 'b' },
      ],
      selected: 'b',
    })
    expect(choicesOf(staticField, 'zzz', agents).selected).toBe('')
  })

  it('choicesOf：非下拉字段（文本 / 数字 / 布尔 / 密钥）没有候选', () => {
    const textField: ConfigField = { key: 'name', label: '名称', type: 'text' }
    expect(choicesOf(textField, '任意值', [])).toEqual({ choices: [], selected: '' })
  })

  it('下拉字段在 config 里没有值：按空串回显占位，不报错', async () => {
    kernel.setView('plugins.all', undefined, [
      makePlugin({
        config: {},
        configFields: [{ key: 'mode', label: '模式', type: 'select', options: ['json', 'text'] }],
      }),
    ])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await user.click(await screen.findByRole('button', { name: '编辑插件 webhook' }))
    expect(await screen.findByRole('combobox', { name: 'webhook 模式' })).toHaveTextContent(
      '未设置',
    )
  })

  it('常用字段铺开，advanced 字段收进「高级」；通用弹窗不再嵌入飞书专属连接面板', async () => {
    kernel.setView('plugins.all', undefined, [feishuPlugin()])
    kernel.setView('agents.all', undefined, [agentOf('ag-1', '管家（Moos）')])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('飞书')
    await openDetail(user, '飞书')

    expect(screen.getByLabelText('飞书 派给哪个智能体')).toBeInTheDocument()
    // 不需要的项不占版面：改坏了才动的字段收起，展开才渲染
    expect(screen.queryByLabelText('飞书 lark-cli 命令')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('飞书 接收人 open_id')).not.toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: '飞书 高级设置' })
    expect(toggle).toHaveTextContent('高级（2 项）')

    await user.click(toggle)
    expect(screen.getByLabelText('飞书 lark-cli 命令')).toBeInTheDocument()
    expect(screen.getByLabelText('飞书 接收人 open_id')).toBeInTheDocument()

    await user.click(toggle)
    expect(screen.queryByLabelText('飞书 lark-cli 命令')).not.toBeInTheDocument()

    // 飞书专属连接面板已迁到「连接 → 飞书」子页，通用插件弹窗不再嵌入
    expect(screen.queryByLabelText('飞书 飞书连接（JSON）')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '飞书连接' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '添加连接' })).not.toBeInTheDocument()
  })

  it('「派给哪个智能体」是下拉：选项来自智能体清单，保存落 id', async () => {
    kernel.setView('plugins.all', undefined, [feishuPlugin()])
    kernel.setView('agents.all', undefined, [
      agentOf('ag-1', '管家（Moos）'),
      agentOf('ag-2', '产品经理'),
    ])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('飞书')
    await openDetail(user, '飞书')

    await user.click(screen.getByRole('combobox', { name: '飞书 派给哪个智能体' }))
    await user.click(await screen.findByRole('option', { name: '产品经理' }))
    await user.click(screen.getByRole('button', { name: '保存插件 飞书' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'feishu',
      config: { agent: 'ag-2' },
    })
  })

  it('还没有智能体：下拉空着并给指路提示；选回「只发卡」会把空值写进去', async () => {
    kernel.setView('plugins.all', undefined, [
      feishuPlugin({ config: { agent: 'ag-1', lark: 'lark-cli' } }),
    ])
    kernel.setView('agents.all', undefined, [])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('飞书')
    await openDetail(user, '飞书')

    expect(screen.getByText('还没有智能体，先到「智能体」页新建')).toBeInTheDocument()
    // 旧值认不出来：留一条说明项，当前仍选中它
    await user.click(screen.getByRole('combobox', { name: '飞书 派给哪个智能体' }))
    await user.click(await screen.findByRole('option', { name: '不指定智能体（只发卡）' }))
    await user.click(screen.getByRole('button', { name: '保存插件 飞书' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    // 清空要显式写空串，否则旧绑定会一直留着（选了「不指定智能体」却照旧带着它）
    expect(kernel.dispatched[0]).toMatchObject({ config: { agent: '' } })
  })

  it('保存：收起的高级字段照样提交，且不会把 connections 一起提交', async () => {
    kernel.setView('plugins.all', undefined, [
      feishuPlugin({ config: { lark: '/opt/lark-cli', connections: '[]' } }),
    ])
    kernel.setView('agents.all', undefined, [agentOf('ag-1', '管家（Moos）')])
    const user = userEvent.setup()
    render(<PluginsManager />)
    await screen.findByText('飞书')
    await openDetail(user, '飞书')

    await user.click(screen.getByRole('button', { name: '保存插件 飞书' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'feishu',
      config: { lark: '/opt/lark-cli' },
    })
    expect(kernel.dispatched[0]).not.toHaveProperty('config.connections')
  })
})
