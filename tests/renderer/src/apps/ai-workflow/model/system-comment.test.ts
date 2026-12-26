import { describe, expect, it } from 'vitest'
import { describeSystemComment } from '@workbench/client-app-ai-workflow/model/system-comment'

describe('describeSystemComment：评审漏项', () => {
  it('阻断项 + 建议项：给出人话摘要，原文保留在 detail', () => {
    const text =
      '评审清单（报告 rev 1）还有未处置条目（阻断级）：run-1:1#R1、run-1:1#O1。' +
      '在回执块 `addresses` 里逐条回应（`fixed` 需带 `checkRef`，`rejected` / `deferred` 需写理由）后才会进入下一阶段。' +
      '另有 6 条建议项（medium/low）只留痕，不拦推进。'
    expect(describeSystemComment(text)).toEqual({
      summary: '第 1 版评审还有 2 条阻断问题待处理，另有 6 条建议。处理完才能进入下一阶段。',
      detail: text,
    })
  })

  it('没有建议项：摘要不提建议；超过 10 条时按「等 N 条」计数', () => {
    const text =
      '评审清单（报告 rev 12）还有未处置条目（阻断级）：a#R1、b#R2 等 15 条。在回执块 `addresses` 里逐条回应。'
    expect(describeSystemComment(text)).toEqual({
      summary: '第 12 版评审还有 15 条阻断问题待处理。处理完才能进入下一阶段。',
      detail: text,
    })
  })
})

describe('describeSystemComment：闸门没给结论', () => {
  const gate = (body: string, retrying = false): string =>
    `闸门「验收」没给结论：${body}${retrying ? '已自动补一轮回执，按上面的口径重交即可。' : '已停住等人处理。'}`

  it.each([
    [
      '本轮回执里没有 `verdict`（也没有被接收的 `ask`）。补一次判定。',
      '闸门「验收」还没给出结论：本轮没有提交判定结果。',
    ],
    [
      '给了 `pass` 但一条 `checks` 都没有；`pass` 必须带全 0 的证据。',
      '闸门「验收」判定通过，但没有附上验收证据。',
    ],
    ['给了 `pass`，但证据里有非 0 退出码。', '闸门「验收」判定通过，但验收证据里有失败步骤。'],
    ['第 2 条验收没有全 0 的证据（本轮 4 条）。', '闸门「验收」还缺第 2 条验收的通过证据。'],
    ['这一轮没拿到退出码（timeout）。', '闸门「验收」这一轮没拿到退出码。'],
    [
      '回执里有字段被拒收——verdict 不是合法值。',
      '闸门「验收」提交的回执未被接收，部分字段不合格。',
    ],
  ])('问题文案：%s', (body, summary) => {
    const stopped = gate(body)
    expect(describeSystemComment(stopped)?.summary).toBe(`${summary}任务已停住，等你处理。`)

    const retrying = gate(body, true)
    expect(describeSystemComment(retrying)?.summary).toBe(`${summary}系统已自动补一轮回执。`)
    expect(describeSystemComment(retrying)?.detail).toBe(retrying)
  })

  it('闸门文案认不出原因且不是阶段错误：返回 null 走原文展示', () => {
    expect(describeSystemComment('闸门「验收」没给结论：未知原因。')).toBeNull()
    expect(describeSystemComment('阶段「实现」已静默 30 分钟。')).toBeNull()
  })
})

describe('describeSystemComment：阶段无法推进', () => {
  it('评审缺少逐条处置：说明已移到已阻塞', () => {
    const text = '阶段「实现」无法推进：评审补了 2 轮回执仍缺逐条处置（run-1:1#R1 等 3 条）。'
    expect(describeSystemComment(text)).toEqual({
      summary: '阶段「实现」暂时无法推进：评审问题还没逐条处理完，任务已移到「已阻塞」。',
      detail: text,
    })
  })

  it('补回执预算用尽：说明次数已用完', () => {
    const text = '阶段「实现」无法推进：本份评审下已跑满 2 轮补回执。'
    expect(describeSystemComment(text)).toEqual({
      summary: '阶段「实现」暂时无法推进：补交回执的次数已用完，任务已移到「已阻塞」。',
      detail: text,
    })
  })

  it('补过一轮仍没有可用结论：单独说明', () => {
    const text = '阶段「验收」补过一轮回执仍没有可用结论：回执里仍没有可用的 `verdict` / `checks`。'
    expect(describeSystemComment(text)).toEqual({
      summary: '阶段「验收」暂时无法推进：补交的回执仍未给出有效结论，任务已移到「已阻塞」。',
      detail: text,
    })
  })

  it('普通文本：不匹配任何模式，返回 null', () => {
    expect(describeSystemComment('我改好了')).toBeNull()
  })
})
