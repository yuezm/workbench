// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { numberedAcceptance, stripAcceptanceOrdinal } from '@workbench/protocol/acceptance'

describe('protocol/acceptance stripAcceptanceOrdinal', () => {
  it('剥掉行首阿拉伯数字序号的各种写法', () => {
    expect(stripAcceptanceOrdinal('1. 正确性、可读性')).toBe('正确性、可读性')
    expect(stripAcceptanceOrdinal('2) 没有阻塞项')).toBe('没有阻塞项')
    expect(stripAcceptanceOrdinal('3、不改 schema')).toBe('不改 schema')
    expect(stripAcceptanceOrdinal('（4）五轴都过了一遍')).toBe('五轴都过了一遍')
    expect(stripAcceptanceOrdinal('(5) 审查全部通过')).toBe('审查全部通过')
    expect(stripAcceptanceOrdinal('6．全角点')).toBe('全角点')
    expect(stripAcceptanceOrdinal('① 圈号也行')).toBe('圈号也行')
    expect(stripAcceptanceOrdinal('  10. 前导空白一并剥掉')).toBe('前导空白一并剥掉')
  })

  it('不是行首序号的内容保持原样（小数、正文中的数字、bullet、标题缩进）', () => {
    expect(stripAcceptanceOrdinal('1.5 秒内响应')).toBe('1.5 秒内响应')
    expect(stripAcceptanceOrdinal('第 1. 条不改写')).toBe('第 1. 条不改写')
    expect(stripAcceptanceOrdinal('- 覆盖每条验收标准')).toBe('- 覆盖每条验收标准')
    expect(stripAcceptanceOrdinal('  ## 我自己分段')).toBe('  ## 我自己分段')
  })

  it('剥完为空时保留原文，不吞掉只写了序号的条目', () => {
    expect(stripAcceptanceOrdinal('1.')).toBe('1.')
    expect(stripAcceptanceOrdinal('1.   ')).toBe('1.   ')
  })
})

describe('protocol/acceptance numberedAcceptance', () => {
  it('统一 1 基序号，条目自带的序号先剥掉', () => {
    expect(numberedAcceptance(['1. 正确性', '2) 安全', '3、性能'])).toEqual([
      '1. 正确性',
      '2. 安全',
      '3. 性能',
    ])
  })

  it('无序号条目只加规范序号，保留原有缩进与多行', () => {
    expect(numberedAcceptance(['pnpm check 退出码 0', '- 覆盖每条\n  含边界用例'])).toEqual([
      '1. pnpm check 退出码 0',
      '2. - 覆盖每条\n  含边界用例',
    ])
  })
})
