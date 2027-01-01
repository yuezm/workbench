// @vitest-environment node
/** 卡片正文长度控制：截断只发生在超长列表或字段上，短文本原样输出，总长不超过协议上限。 */
import { describe, expect, it } from 'vitest'
import {
  CARD_TEXT_LIMIT,
  clipText,
  fitInlineList,
  joinCapped,
} from '@workbench/host-code-host/card-text'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'

describe('卡片正文长度控制', () => {
  it('上限与协议回执 ask.text 上限同源', () => {
    expect(CARD_TEXT_LIMIT).toBe(COMMAND_LIMITS.description)
  })

  it('clipText：短文本原样返回，超长截断并加省略号；上限不超过 1 时只取前若干字符', () => {
    expect(clipText('abc', 5)).toBe('abc')
    expect(clipText('abcdef', 5)).toBe('abcd…')
    expect(clipText('abc', 1)).toBe('a')
    expect(clipText('abc', 0)).toBe('')
  })

  it('joinCapped：放得下全部原样返回（无列表项时只有 head 行）', () => {
    expect(
      joinCapped(['PR/MR 链接：https://example.com/1', '失败原因：'], ['- 冲突', '- 缺少审批']),
    ).toBe('PR/MR 链接：https://example.com/1\n失败原因：\n- 冲突\n- 缺少审批')
    expect(joinCapped(['只有一行'], [])).toBe('只有一行')
  })

  it('joinCapped：放不下时保留尽量多的列表项并写「…等 N 项」；无列表项或首项都放不下时整体截断', () => {
    const partial = joinCapped(['head'], ['- aaaa', '- bbbb', '- cccc'], 24)
    expect(partial).toBe('head\n- aaaa\n…等 3 项')
    expect(partial.length).toBeLessThanOrEqual(24)

    const noneFit = joinCapped(['head'], ['x'.repeat(60)], 20)
    expect(noneFit.length).toBe(20)
    expect(noneFit.endsWith('…')).toBe(true)

    const longHead = joinCapped(['h'.repeat(60)], [], 20)
    expect(longHead.length).toBe(20)
    expect(longHead.endsWith('…')).toBe(true)
  })

  it('fitInlineList：放得下原样；放不下按分隔符截断并写「…等 N 项」；首项都放不下时只留计数', () => {
    expect(fitInlineList(['a', 'b'], 10)).toBe('a、b')
    expect(fitInlineList(['lint', 'test', 'build'], 14)).toBe('lint、…等 3 项')
    expect(fitInlineList(['冲突', '缺少审批'], 20, '；')).toBe('冲突；缺少审批')
    expect(fitInlineList(['冲突原因很长很长', '缺少审批'], 12, '；')).toBe('；…等 2 项')
    expect(fitInlineList(['x'.repeat(40), 'b'], 8)).toBe('、…等 2 项')
  })
})
