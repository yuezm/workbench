// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TIER_RULES,
  hasVerifiableAcceptance,
  tierFloorFromSignals,
  type TierSignalInput,
} from '@workbench/kernel/scopes/workflow/tier'

/** 什么都不命中的基线输入。 */
const quiet: TierSignalInput = {
  text: '加一个导出按钮',
  description: '在列表页加导出按钮',
  files: [],
  gateFails: 0,
  runFails: 0,
  spawnCount: 0,
}

const signals = (over: Partial<TierSignalInput>): TierSignalInput => ({ ...quiet, ...over })

describe('kernel/workflow/tier hasVerifiableAcceptance', () => {
  it('认得命令 / URL / 期望输出 / 当…应… 四种可核形状', () => {
    expect(hasVerifiableAcceptance('跑 pnpm check:fast 过了就算完')).toBe(true)
    expect(hasVerifiableAcceptance('打开 https://example.com 能看到按钮')).toBe(true)
    expect(hasVerifiableAcceptance('接口应该返回 200')).toBe(true)
    expect(hasVerifiableAcceptance('当用户点击时，应该弹出确认框')).toBe(true)
    expect(hasVerifiableAcceptance('退出码 0')).toBe(true)
  })

  it('纯叙述、没有可核形状时返回 false', () => {
    expect(hasVerifiableAcceptance('把导出功能做得好看一点，方便大家用')).toBe(false)
    expect(hasVerifiableAcceptance('')).toBe(false)
  })

  it('「当…时」句式单独成命（不依赖「应该」）', () => {
    expect(hasVerifiableAcceptance('当构建失败时终止流程')).toBe(true)
  })
})

describe('kernel/workflow/tier tierFloorFromSignals 硬信号', () => {
  it('不可逆动作 → full（最强信号，先于其它命中）', () => {
    const floor = tierFloorFromSignals(
      signals({ text: '把这次改动发布到生产', description: '跑 pnpm check:fast 后发布' }),
    )
    expect(floor).toEqual({ tier: 'full', signal: 'irreversible', reason: '命中不可逆动作：发布' })
  })

  it('触受保护路径 → full：文本命中或本轮回执文件命中都算', () => {
    expect(tierFloorFromSignals(signals({ text: '改一下 schema' }))?.signal).toBe('protected-path')
    expect(
      tierFloorFromSignals(signals({ files: ['src/db/migrations/001.sql'.replace('src/db/', '')] }))
        ?.signal,
    ).toBe('protected-path')
  })

  it('波及面 → full：文件数达阈值', () => {
    const files = Array.from({ length: DEFAULT_TIER_RULES.fileLimit }, (_, i) => `src/a${i}.ts`)
    expect(tierFloorFromSignals(signals({ files }))).toEqual({
      tier: 'full',
      signal: 'scope',
      reason: `波及面：${files.length} 个文件 / 1 个一级目录`,
    })
  })

  it('波及面 → full：跨够一级目录数（文件不多也算散）', () => {
    const files = ['src/a.ts', 'docs/b.md', 'tests/c.ts']
    expect(tierFloorFromSignals(signals({ files }))?.signal).toBe('scope')
  })

  it('没有目录前缀的文件算一层（落在仓库根），不因缺分隔符漏判', () => {
    const files = ['src/a.ts', 'docs/b.md', 'c.ts']
    expect(tierFloorFromSignals(signals({ files }))).toEqual({
      tier: 'full',
      signal: 'scope',
      reason: '波及面：3 个文件 / 3 个一级目录',
    })
  })

  it('缺验收条件 → standard：长描述里抽不出可核形状', () => {
    const floor = tierFloorFromSignals(
      signals({ description: '把导出的字段整理一下，顺便看看排版是不是需要调整，尽量好看一点' }),
    )
    expect(floor).toEqual({
      tier: 'standard',
      signal: 'no-acceptance',
      reason: '描述里没有可判定的验收条件',
    })
  })

  it('空描述 / 很短描述不抬档（信息不足靠 ask，不靠多一道闸门）', () => {
    expect(tierFloorFromSignals(signals({ description: '' }))).toBeNull()
    expect(tierFloorFromSignals(signals({ description: '改个文案' }))).toBeNull()
  })

  it('闸门连败 → standard', () => {
    expect(tierFloorFromSignals(signals({ gateFails: 1 }))).toEqual({
      tier: 'standard',
      signal: 'gate-fails',
      reason: '闸门已连续未通过 1 次',
    })
  })

  it('执行连败 ≥2 → standard；只失败一次不抬', () => {
    expect(tierFloorFromSignals(signals({ runFails: 1 }))).toBeNull()
    expect(tierFloorFromSignals(signals({ runFails: 2 }))?.signal).toBe('run-fails')
  })

  it('拆解膨胀 → standard', () => {
    expect(tierFloorFromSignals(signals({ spawnCount: 2 }))).toBeNull()
    expect(tierFloorFromSignals(signals({ spawnCount: 3 }))?.signal).toBe('spawn-expand')
  })

  it('都不命中 → null（quiet 基线不抬档）', () => {
    expect(tierFloorFromSignals(quiet)).toBeNull()
  })

  it('词表大小写不敏感（标题里写 Force Push 也拦得住）', () => {
    expect(tierFloorFromSignals(signals({ text: 'Force Push 到主干' }))?.signal).toBe(
      'irreversible',
    )
  })
})
