import { describe, expect, it } from 'vitest'
import type { AutomationRule } from '@workbench/protocol/rules'
import { replaceCronRules } from '@workbench/client-app-ai-workflow/model/schedule-rules'

const eventRule: AutomationRule = {
  id: 'event-1',
  name: 'Issue 进研发',
  when: { source: 'github', types: ['issues.opened'] },
  to: { workflowId: 'w1' },
  enabled: true,
}

const cronRule = (id: string, enabled = true): AutomationRule => ({
  id,
  name: id,
  when: { cron: '0 9 * * *' },
  to: { workflowId: 'w1' },
  enabled,
})

describe('replaceCronRules', () => {
  it('保留事件规则原位置，cron 规则按 id 原位替换，删除的移除，新规则追加', () => {
    const existing = [eventRule, cronRule('a'), cronRule('b')]
    const next = [cronRule('a', false), cronRule('c')]
    expect(replaceCronRules(existing, next)).toEqual([eventRule, cronRule('a', false), cronRule('c')])
  })

  it('清空定时任务不会删掉事件规则', () => {
    expect(replaceCronRules([eventRule, cronRule('a')], [])).toEqual([eventRule])
  })

  it('空规则集只追加新定时任务', () => {
    expect(replaceCronRules([], [cronRule('a')])).toEqual([cronRule('a')])
  })
})
