// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  PLUGIN_CATEGORIES,
  PLUGIN_KINDS,
  resolvePluginCategory,
  type PluginCategory,
  type PluginKind,
} from '@workbench/protocol/manifest'

describe('插件分类（category）', () => {
  it('枚举固定为 5 个设置分组', () => {
    expect([...PLUGIN_CATEGORIES]).toEqual([
      'general',
      'appearance',
      'notifications',
      'connections',
      'harness',
    ])
  })

  it('显式 category 优先于 kind 兜底', () => {
    const cases: Array<[PluginKind, PluginCategory]> = [
      ['channel', 'notifications'],
      ['channel', 'connections'],
      ['source', 'appearance'],
      ['executor', 'general'],
      ['app', 'connections'],
    ]
    for (const [kind, category] of cases) {
      expect(resolvePluginCategory(kind, category), `${kind}/${category}`).toBe(category)
    }
  })

  it('未声明 category 按 kind 兜底', () => {
    const expected: Record<PluginKind, PluginCategory> = {
      channel: 'connections',
      executor: 'harness',
      source: 'connections',
      app: 'general',
    }
    for (const kind of PLUGIN_KINDS) {
      expect(resolvePluginCategory(kind), kind).toBe(expected[kind])
    }
  })
})
