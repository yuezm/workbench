import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PluginView } from '@workbench/protocol/plugins'
import { NotificationsSettings } from '@workbench/client-app-ai-workflow/components/NotificationsSettings'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function makePlugin(overrides: Partial<PluginView> = {}): PluginView {
  return {
    id: 'desktop',
    kind: 'channel',
    category: 'notifications',
    name: '桌面通知',
    version: '1.0.0',
    description: '用系统通知提醒需要你拍板的卡片',
    builtin: true,
    enabled: true,
    declared: ['notify'],
    granted: ['notify'],
    configFields: [],
    config: {},
    secretKeys: [],
    status: 'ready',
    error: null,
    ...overrides,
  }
}

const desktopPlugin = makePlugin()
const inAppPlugin = makePlugin({
  id: 'in-app',
  name: '应用内',
  description: '在应用内接收需要你拍板的卡片',
  enabled: false,
  declared: [],
  granted: [],
  status: 'disabled',
})

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

describe('NotificationsSettings', () => {
  it('只列出通知类通道插件，卡片显示名称、状态、内置标记与说明，每卡有启停与配置授权入口', async () => {
    kernel.setView('plugins.all', undefined, [
      desktopPlugin,
      inAppPlugin,
      makePlugin({ id: 'feishu', category: 'connections', name: '飞书' }),
      makePlugin({ id: 'claude', kind: 'executor', category: 'harness', name: 'Claude Code' }),
      makePlugin({ id: 'misc', kind: 'app', category: 'general', name: '通用插件' }),
      makePlugin({ id: 'notify-app', kind: 'app', category: 'notifications', name: '应用通知' }),
    ])
    render(<NotificationsSettings />)

    expect(await screen.findByText('桌面通知')).toBeInTheDocument()
    const cards = screen.getAllByRole('listitem')
    expect(cards).toHaveLength(2)

    const desktopCard = cards[0]
    expect(within(desktopCard).getByText('桌面通知')).toBeInTheDocument()
    expect(within(desktopCard).getByText('可用')).toBeInTheDocument()
    expect(within(desktopCard).getByText('内置')).toBeInTheDocument()
    expect(within(desktopCard).getByText('用系统通知提醒需要你拍板的卡片')).toBeInTheDocument()
    expect(within(desktopCard).getByRole('switch', { name: '启用插件 桌面通知' })).toBeChecked()
    expect(
      within(desktopCard).getByRole('button', { name: '配置与授权：桌面通知' }),
    ).toBeInTheDocument()

    const inAppCard = cards[1]
    expect(within(inAppCard).getByText('应用内')).toBeInTheDocument()
    expect(within(inAppCard).getByText('已停用')).toBeInTheDocument()
    expect(within(inAppCard).getByText('内置')).toBeInTheDocument()
    expect(within(inAppCard).getByText('在应用内接收需要你拍板的卡片')).toBeInTheDocument()
    expect(within(inAppCard).getByRole('switch', { name: '启用插件 应用内' })).not.toBeChecked()
    expect(
      within(inAppCard).getByRole('button', { name: '配置与授权：应用内' }),
    ).toBeInTheDocument()

    // 非通知类插件不出现
    expect(screen.queryByText('飞书')).not.toBeInTheDocument()
    expect(screen.queryByText('Claude Code')).not.toBeInTheDocument()
    expect(screen.queryByText('通用插件')).not.toBeInTheDocument()
    expect(screen.queryByText('应用通知')).not.toBeInTheDocument()

    // 不设假开关：开关数等于通知通道数，也没有事件偏好或软件更新占位
    expect(screen.getAllByRole('switch')).toHaveLength(2)
    expect(screen.queryByText(/软件更新|事件.*偏好|提醒偏好/)).not.toBeInTheDocument()
  })

  it('启停开关 dispatch plugin.set', async () => {
    kernel.setView('plugins.all', undefined, [desktopPlugin])
    const user = userEvent.setup()
    render(<NotificationsSettings />)
    await screen.findByText('桌面通知')

    const toggle = screen.getByRole('switch', { name: '启用插件 桌面通知' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    await user.click(toggle)
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'desktop',
      enabled: false,
    })
  })

  it('启停进行中禁用开关，不并发提交', async () => {
    kernel.onDispatch(() => new Promise(() => {}))
    kernel.setView('plugins.all', undefined, [desktopPlugin])
    const user = userEvent.setup()
    render(<NotificationsSettings />)
    await screen.findByText('桌面通知')

    await user.click(screen.getByRole('switch', { name: '启用插件 桌面通知' }))
    expect(await screen.findByRole('switch', { name: '启用插件 桌面通知' })).toBeDisabled()
  })

  it('启停失败在页面上展示 IPC 错误，开关保持视图值且错误可关闭', async () => {
    kernel.onDispatch(() => Promise.reject(new Error('通知通道不可用')))
    kernel.setView('plugins.all', undefined, [desktopPlugin])
    const user = userEvent.setup()
    render(<NotificationsSettings />)
    await screen.findByText('桌面通知')

    await user.click(screen.getByRole('switch', { name: '启用插件 桌面通知' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('通知通道不可用')
    expect(screen.getByRole('switch', { name: '启用插件 桌面通知' })).toHaveAttribute(
      'aria-checked',
      'true',
    )

    await user.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByText('通知通道不可用')).not.toBeInTheDocument()
  })

  it('启停失败抛出非 Error 值时错误文案转成字符串展示', async () => {
    kernel.onDispatch(() => Promise.reject('通知通道不可用'))
    kernel.setView('plugins.all', undefined, [desktopPlugin])
    const user = userEvent.setup()
    render(<NotificationsSettings />)
    await screen.findByText('桌面通知')

    await user.click(screen.getByRole('switch', { name: '启用插件 桌面通知' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('通知通道不可用')
  })

  it('配置与授权入口打开插件弹窗，可勾选能力并保存', async () => {
    kernel.setView('plugins.all', undefined, [makePlugin({ granted: [], status: 'unauthorized' })])
    const user = userEvent.setup()
    render(<NotificationsSettings />)
    await screen.findByText('桌面通知')

    await user.click(screen.getByRole('button', { name: '配置与授权：桌面通知' }))
    expect(screen.getByRole('dialog', { name: '编辑插件' })).toBeInTheDocument()
    expect(screen.getByText(/勾选能力并保存后启动/)).toBeInTheDocument()
    const granted = screen.getByRole('checkbox', { name: '桌面通知 授权 notify' })
    expect(granted).not.toBeChecked()
    await user.click(granted)
    await user.click(screen.getByRole('button', { name: '保存插件 桌面通知' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'desktop',
      enabled: true,
      granted: ['notify'],
      config: {},
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('通知类插件声明 config 字段时弹窗内展示表单并保存', async () => {
    kernel.setView('plugins.all', undefined, [
      makePlugin({
        configFields: [{ key: 'sound', label: '提示音', type: 'boolean', default: true }],
        config: { sound: true },
      }),
    ])
    const user = userEvent.setup()
    render(<NotificationsSettings />)
    await screen.findByText('桌面通知')

    await user.click(screen.getByRole('button', { name: '配置与授权：桌面通知' }))
    const sound = screen.getByLabelText('桌面通知 提示音')
    expect(sound).toBeChecked()
    await user.click(sound)
    await user.click(screen.getByRole('button', { name: '保存插件 桌面通知' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'desktop',
      config: { sound: false },
    })
  })

  it('未就绪显示加载中；无通知通道显示空态', async () => {
    render(<NotificationsSettings />)
    expect(await screen.findByText('正在读取插件清单…')).toBeInTheDocument()

    kernel.setView('plugins.all', undefined, [])
    expect(await screen.findByText('未发现通知通道')).toBeInTheDocument()
  })

  it('plugins.all 读取失败展示错误文案', async () => {
    kernel.failView('plugins.all', undefined, '插件视图不可用')
    render(<NotificationsSettings />)
    expect(await screen.findByText('插件视图不可用')).toBeInTheDocument()
  })
})
