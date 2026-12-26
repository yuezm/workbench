import { describe, expect, it } from 'vitest'
import { formatDuration, sourceLabel } from '@workbench/client-app-ai-workflow/model/display'

describe('sourceLabel：来源显示文案', () => {
  it('已知来源翻译成人话，任务与线程共用一份映射', () => {
    expect(sourceLabel('manual')).toBe('手工创建')
    expect(sourceLabel('rule')).toBe('规则创建')
    expect(sourceLabel('handoff')).toBe('跨工作流交接')
    expect(sourceLabel('spawn')).toBe('Agent 派生')
    expect(sourceLabel('github')).toBe('GitHub')
    expect(sourceLabel('mail')).toBe('邮件')
  })

  it('未知来源（如外部事件原值 / app:<id>）原样展示，不编造名称', () => {
    expect(sourceLabel('webhook')).toBe('webhook')
    expect(sourceLabel('app:feishu')).toBe('app:feishu')
  })
})

describe('formatDuration：耗时可读格式', () => {
  it('1 秒内显示毫秒', () => {
    expect(formatDuration(0)).toBe('0 毫秒')
    expect(formatDuration(350)).toBe('350 毫秒')
    expect(formatDuration(999)).toBe('999 毫秒')
  })

  it('1 分钟内显示秒，最多两位小数并去掉多余的 0', () => {
    expect(formatDuration(1000)).toBe('1 秒')
    expect(formatDuration(1500)).toBe('1.5 秒')
    expect(formatDuration(3966)).toBe('3.97 秒')
    expect(formatDuration(59_999)).toBe('60 秒')
  })

  it('1 小时内显示「分 秒」，秒补零到两位', () => {
    expect(formatDuration(60_000)).toBe('1 分 00 秒')
    expect(formatDuration(906_000)).toBe('15 分 06 秒')
    expect(formatDuration(3_599_000)).toBe('59 分 59 秒')
  })

  it('1 小时及以上显示「小时 分」，分补零到两位', () => {
    expect(formatDuration(3_600_000)).toBe('1 小时 00 分')
    expect(formatDuration(3_900_000)).toBe('1 小时 05 分')
    expect(formatDuration(90_600_000)).toBe('25 小时 10 分')
  })
})
