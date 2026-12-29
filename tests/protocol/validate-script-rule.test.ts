import { describe, expect, it } from 'vitest'
import { validateCommand } from '@workbench/protocol/validate'

const script = {
  runtimeId: 'rt-cmd',
  steps: [{ label: '检查', args: ['--version'] }],
  cwd: null,
  env: {},
  timeoutMs: 60_000,
  runAll: true,
}

const rule = (to: unknown) => ({
  id: 'r-script',
  name: '定时脚本',
  when: { cron: '0 9 * * *' },
  to,
  enabled: true,
})

const message = (to: unknown): string => {
  const result = validateCommand({
    commandId: 'c1',
    type: 'rules.replace',
    rules: [rule(to)],
  })
  return result.ok ? '' : result.message
}

describe('rules.replace 脚本目标协议校验', () => {
  it('独立脚本目标合法', () => {
    expect(
      validateCommand({
        commandId: 'c1',
        type: 'rules.replace',
        rules: [rule({ script, projectId: 'pj1' })],
      }).ok,
    ).toBe(true)
  })

  it('三种目标互斥，脚本与工作流 / 智能体不可并存', () => {
    expect(message({ script, workflowId: 'wf1' })).toBe(
      'rules[0].to 只能三选一：workflowId、agentId 或 script',
    )
    expect(message({ script, agentId: 'ag1' })).toBe(
      'rules[0].to 只能三选一：workflowId、agentId 或 script',
    )
    // 残留分支键为 null 也按「存在」拒收，避免内核把 null 当分支对象读取
    expect(message({ workflowId: 'wf1', script: null })).toBe(
      'rules[0].to 只能三选一：workflowId、agentId 或 script',
    )
    expect(message({ script, agentId: null })).toBe(
      'rules[0].to 只能三选一：workflowId、agentId 或 script',
    )
  })

  it('脚本目标拒绝工作流专属字段', () => {
    expect(message({ script, stageId: 'st1' })).toBe('rules[0].to.stageId 仅适用于工作流目标')
    expect(message({ script, task: { labels: ['x'] } })).toBe('rules[0].to.task 仅适用于工作流目标')
    expect(message({ script, thread: { keyFrom: 'subject' } })).toBe(
      'rules[0].to.thread 仅适用于工作流目标',
    )
  })

  it('脚本目标内部形状复用阶段脚本校验', () => {
    expect(message({ script: { ...script, runtimeId: '' } })).toBe(
      'rules[0].to.script.runtimeId必填',
    )
    expect(message({ script: { ...script, steps: [] } })).toBe('rules[0].to.script.steps 至少一步')
    expect(message({ script, projectId: 7 })).toBe('rules[0].to.projectId必须是字符串')
  })
})
