import { describe, expect, it } from 'vitest'
import type { PluginKind, PluginCategory } from '@workbench/protocol/manifest'
import {
  connectionPluginsOf,
  generalPluginsOf,
  harnessPluginsOf,
  isConnectionItem,
  isSettingsPlugin,
  notificationPluginsOf,
  settingsNavEntriesOf,
  type SettingsPluginLike,
} from '@workbench/client-app-ai-workflow/model/settings-nav'

function plugin(
  id: string,
  category: PluginCategory,
  kind: PluginKind = 'source',
  name = id,
): SettingsPluginLike {
  return { id, name, category, kind }
}

describe('设置插件归位', () => {
  it('app 插件不出现在设置里（即使分类是 general / connections）', () => {
    expect(isSettingsPlugin({ kind: 'app' })).toBe(false)
    expect(isSettingsPlugin({ kind: 'source' })).toBe(true)
    expect(isSettingsPlugin({ kind: 'channel' })).toBe(true)
    expect(isSettingsPlugin({ kind: 'executor' })).toBe(true)
    expect(generalPluginsOf([plugin('ai-workflow', 'general', 'app')])).toEqual([])
    expect(connectionPluginsOf([plugin('board', 'connections', 'app')])).toEqual([])
  })

  it('连接插件按解析分类归入 connections，non-app 且保持原顺序', () => {
    const plugins = [
      plugin('desktop', 'notifications', 'channel'),
      plugin('feishu', 'connections', 'channel', '飞书'),
      plugin('webhook', 'connections', 'source', 'Webhook 来源'),
      plugin('claude', 'harness', 'executor'),
      plugin('webhook-channel', 'connections', 'channel', 'Webhook 通道'),
      plugin('ai-workflow', 'connections', 'app', '应用'),
    ]
    expect(connectionPluginsOf(plugins).map((item) => item.id)).toEqual([
      'feishu',
      'webhook',
      'webhook-channel',
    ])
  })

  it('通用插件只收 general 分类的非 app 插件', () => {
    const plugins = [
      plugin('ai-workflow', 'general', 'app', 'AI 工作流'),
      plugin('misc', 'general', 'source', '杂项'),
      plugin('feishu', 'connections', 'channel', '飞书'),
    ]
    expect(generalPluginsOf(plugins).map((item) => item.id)).toEqual(['misc'])
  })

  it('通知插件只收非 app 的 notifications 分类', () => {
    const plugins = [
      plugin('desktop', 'notifications', 'channel', '桌面通知'),
      plugin('in-app', 'notifications', 'channel', '应用内'),
      plugin('notify-app', 'notifications', 'app', '应用通知'),
      plugin('feishu', 'connections', 'channel', '飞书'),
    ]
    expect(notificationPluginsOf(plugins).map((item) => item.id)).toEqual(['desktop', 'in-app'])
  })

  it('Harness 只按 kind=executor 判定：非执行器声明 harness 不算，执行器显式其它分类仍归 Harness', () => {
    const plugins = [
      plugin('exec-harness', 'harness', 'executor', '执行器 A'),
      plugin('exec-connections', 'connections', 'executor', '执行器 B'),
      plugin('exec-general', 'general', 'executor', '执行器 C'),
      plugin('channel-harness', 'harness', 'channel', '伪执行器通道'),
      plugin('source-harness', 'harness', 'source', '伪执行器来源'),
      plugin('app-harness', 'harness', 'app', '应用外壳'),
    ]
    expect(harnessPluginsOf(plugins).map((item) => item.id)).toEqual([
      'exec-harness',
      'exec-connections',
      'exec-general',
    ])
    expect(generalPluginsOf(plugins).map((item) => item.id)).toEqual([])
    expect(connectionPluginsOf(plugins).map((item) => item.id)).toEqual([])
    expect(settingsNavEntriesOf(plugins).find((entry) => entry.id === 'harness')).toMatchObject({
      kind: 'group',
      label: 'Harness',
    })
    expect(
      settingsNavEntriesOf(plugins).find((entry) => entry.id === 'harness'),
    ).not.toHaveProperty('items')
  })

  it('连接子项只认内置 GitHub 与连接类非执行器插件', () => {
    const plugins = [
      plugin('feishu', 'connections', 'channel', '飞书'),
      plugin('notify', 'notifications', 'channel', '桌面通知'),
      plugin('exec', 'connections', 'executor', '执行器'),
      plugin('board', 'connections', 'app', '应用'),
    ]
    expect(isConnectionItem(plugins, 'github')).toBe(true)
    expect(isConnectionItem(plugins, 'feishu')).toBe(true)
    expect(isConnectionItem(plugins, 'notify')).toBe(false)
    expect(isConnectionItem(plugins, 'exec')).toBe(false)
    expect(isConnectionItem(plugins, 'board')).toBe(false)
    expect(isConnectionItem(plugins, 'ghost')).toBe(false)
  })
})

describe('settingsNavEntriesOf', () => {
  it('没有通用插件时通用子项为空；连接与 Harness 只保留分组标题、不在侧栏列子项', () => {
    const entries = settingsNavEntriesOf([])
    expect(entries.map((entry) => entry.id)).toEqual([
      'general',
      'appearance',
      'notifications',
      'agents',
      'workflows',
      'schedules',
      'usage',
      'connections',
      'harness',
      'dependencies',
      'service',
    ])
    expect(entries.find((entry) => entry.id === 'general')).toMatchObject({
      kind: 'group',
      label: '通用',
      items: [],
    })
    expect(entries.find((entry) => entry.id === 'connections')).toMatchObject({
      kind: 'group',
      label: '连接',
    })
    expect(entries.find((entry) => entry.id === 'connections')).not.toHaveProperty('items')
    expect(entries.find((entry) => entry.id === 'harness')).toMatchObject({
      kind: 'group',
      label: 'Harness',
    })
    expect(entries.find((entry) => entry.id === 'harness')).not.toHaveProperty('items')
  })

  it('通用插件子项仅在存在通用非 app 插件时出现，app 单独存在不算', () => {
    expect(
      settingsNavEntriesOf([plugin('ai-workflow', 'general', 'app')]).find(
        (entry) => entry.id === 'general',
      ),
    ).toMatchObject({ items: [] })
    expect(
      settingsNavEntriesOf([plugin('misc', 'general', 'channel', '杂项')]).find(
        (entry) => entry.id === 'general',
      ),
    ).toMatchObject({ items: [{ id: 'plugins', label: '插件' }] })
  })

  it('连接插件再多也不在侧栏生成子项，连接子页改为从总览卡片进入', () => {
    const entries = settingsNavEntriesOf([
      plugin('feishu', 'connections', 'channel', '飞书'),
      plugin('desktop', 'notifications', 'channel', '桌面通知'),
      plugin('webhook', 'connections', 'source', 'Webhook 来源'),
    ])
    expect(entries.find((entry) => entry.id === 'connections')).toMatchObject({
      kind: 'group',
      label: '连接',
    })
    expect(entries.find((entry) => entry.id === 'connections')).not.toHaveProperty('items')
  })

  it('执行器插件只在 Harness 总览卡片中出现，不在侧栏生成子项', () => {
    const plugins = [
      plugin('claude', 'harness', 'executor', 'Claude Code'),
      plugin('desktop', 'notifications', 'channel', '桌面通知'),
      plugin('dsh', 'harness', 'executor', 'DeepSeek Harness'),
      plugin('ai-workflow', 'harness', 'app', '应用'),
      plugin('fake-exec', 'harness', 'channel', '伪执行器通道'),
      plugin('cross-exec', 'connections', 'executor', '跨分类执行器'),
    ]
    expect(harnessPluginsOf(plugins).map((item) => item.id)).toEqual([
      'claude',
      'dsh',
      'cross-exec',
    ])
    expect(settingsNavEntriesOf(plugins).find((entry) => entry.id === 'harness')).toMatchObject({
      kind: 'group',
      label: 'Harness',
    })
    expect(
      settingsNavEntriesOf(plugins).find((entry) => entry.id === 'harness'),
    ).not.toHaveProperty('items')
  })
})
