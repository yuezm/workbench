import { describe, expect, it } from 'vitest'
import { validateCommand } from '@workbench/protocol/validate'

describe('rules.replace 目标校验补充分支', () => {
  it('workflowId 为空串且没有 agentId 时仍按工作流必填拒绝', () => {
    const result = validateCommand({
      commandId: 'c1',
      type: 'rules.replace',
      rules: [
        {
          id: 'r1',
          name: '空目标',
          when: { cron: '0 9 * * *' },
          to: { workflowId: '' },
          enabled: true,
        },
      ],
    })
    expect(result).toEqual({ ok: false, message: 'rules[0].to.workflowId必填' })
  })
})
