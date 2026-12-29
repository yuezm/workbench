import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SettingsNav } from '@workbench/client-app-ai-workflow/components/SettingsNav'
import { SETTINGS_NAV, type SettingsNavEntry } from '@workbench/client-app-ai-workflow/model/route'

describe('SettingsNav', () => {
  it('按约定顺序列出设置入口并隐藏规则，标记当前项，点击回调目标', async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(<SettingsNav value={{ section: 'agents' }} onChange={onChange} />)

    expect(screen.getByRole('navigation', { name: '设置栏目' })).toBeInTheDocument()
    // 侧栏按组显示小标题，但不改变原有栏目按钮顺序
    for (const label of ['偏好', '运行', '集成与系统']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    // 静态目录不包含条件子项；通用插件子项由页面按存在性动态追加
    expect(screen.getAllByRole('button')).toHaveLength(11)
    expect(screen.getByRole('button', { name: '智能体' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '通用' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('button', { name: '服务' })).not.toHaveAttribute('aria-current')
    expect(screen.queryByRole('button', { name: '规则' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '插件' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '通用' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '连接' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Harness' })).not.toBeInTheDocument()

    for (const label of [
      '通用',
      '外观',
      '通知',
      '智能体',
      '工作流',
      '定时任务',
      '用量',
      '连接',
      'Harness',
      '依赖',
      '服务',
    ]) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: '运行时' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '通用' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'general' })
    await user.click(screen.getByRole('button', { name: '外观' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'appearance' })
    await user.click(screen.getByRole('button', { name: '通知' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'notifications' })
    await user.click(screen.getByRole('button', { name: '智能体' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'agents' })
    await user.click(screen.getByRole('button', { name: '工作流' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'workflows' })
    await user.click(screen.getByRole('button', { name: '定时任务' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'schedules' })
    await user.click(screen.getByRole('button', { name: '用量' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'usage' })
    await user.click(screen.getByRole('button', { name: '连接' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'connections' })
    await user.click(screen.getByRole('button', { name: 'Harness' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'harness' })
    await user.click(screen.getByRole('button', { name: '依赖' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'dependencies' })
    await user.click(screen.getByRole('button', { name: '服务' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'service' })
  })

  it('服务栏选中时标记当前项', () => {
    render(<SettingsNav value={{ section: 'service' }} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: '服务' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '依赖' })).not.toHaveAttribute('aria-current')
  })

  it('定时任务栏选中时标记当前项', () => {
    render(<SettingsNav value={{ section: 'schedules' }} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: '定时任务' })).toHaveAttribute('aria-current', 'page')
  })

  it('通知栏选中时标记当前项', () => {
    render(<SettingsNav value={{ section: 'notifications' }} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: '通知' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '外观' })).not.toHaveAttribute('aria-current')
  })

  it('目录默认结构：通用与连接、Harness 是分组，插件/运行时不再是一级栏目', () => {
    const general = SETTINGS_NAV.find((entry) => entry.id === 'general')
    expect(general).toMatchObject({ kind: 'group', label: '通用' })
    expect(general).not.toHaveProperty('items')
    expect(SETTINGS_NAV.find((entry) => entry.id === 'connections')).toMatchObject({
      kind: 'group',
    })
    expect(SETTINGS_NAV.find((entry) => entry.id === 'harness')).toMatchObject({
      kind: 'group',
    })
    const ids = SETTINGS_NAV.map((entry) => entry.id as string)
    expect(ids).not.toContain('plugins')
    expect(ids).not.toContain('runtimes')
  })

  it('分组展示子项：点分组标题进总览，点子项进子页，当前子项标记 aria-current', async () => {
    const entries = [
      { kind: 'leaf', id: 'agents', label: '智能体' },
      {
        kind: 'group',
        id: 'connections',
        label: '连接',
        items: [
          { id: 'feishu', label: '飞书' },
          { id: 'webhook', label: 'Webhook 来源' },
        ],
      },
      { kind: 'group', id: 'harness', label: 'Harness' },
      { kind: 'group', id: 'service', label: '空分组', items: [] },
    ] as const satisfies readonly SettingsNavEntry[]
    const onChange = vi.fn()
    const user = userEvent.setup()
    const view = render(
      <SettingsNav
        entries={entries}
        value={{ section: 'connections', item: 'feishu' }}
        onChange={onChange}
      />,
    )

    expect(screen.getByRole('button', { name: '连接' })).not.toHaveAttribute('aria-current')
    expect(within(screen.getByRole('group', { name: '连接' })).getAllByRole('button')).toHaveLength(
      2,
    )
    expect(screen.getByRole('button', { name: '飞书' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Webhook 来源' })).not.toHaveAttribute('aria-current')
    // 未声明静态子项/空子项的分组不渲染子项
    expect(screen.queryByRole('group', { name: 'Harness' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '空分组' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '连接' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'connections' })
    await user.click(screen.getByRole('button', { name: 'Webhook 来源' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'connections', item: 'webhook' })
    await user.click(screen.getByRole('button', { name: 'Harness' }))
    expect(onChange).toHaveBeenLastCalledWith({ section: 'harness' })

    // 分组总览选中：分组标题带 aria-current，子项不带
    view.rerender(
      <SettingsNav entries={entries} value={{ section: 'connections' }} onChange={onChange} />,
    )
    expect(screen.getByRole('button', { name: '连接' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '飞书' })).not.toHaveAttribute('aria-current')

    // 独立栏目的 item 不匹配任何已注册子项时也不标当前项
    view.rerender(
      <SettingsNav entries={entries} value={{ section: 'agents' }} onChange={onChange} />,
    )
    expect(screen.getByRole('button', { name: '智能体' })).toHaveAttribute('aria-current', 'page')

    // 子项不再渲染在侧栏时，分组标题标记为当前页（如连接/Harness 子页）
    view.rerender(
      <SettingsNav
        entries={entries}
        value={{ section: 'harness', item: 'claude' }}
        onChange={onChange}
      />,
    )
    expect(screen.getByRole('button', { name: 'Harness' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '连接' })).not.toHaveAttribute('aria-current')
  })
})
