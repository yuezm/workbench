import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Agent, WorkflowWithStages } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { RulesManager } from '@workbench/client-app-ai-workflow/components/RulesManager'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

const agent: Agent = {
  id: 'a1',
  name: '实现者',
  description: '',
  runtimeId: 'rt1',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: 't',
}

const workflows: WorkflowWithStages[] = []

describe('RulesManager 智能体目标展示', () => {
  it('智能体存在时显示名称，不存在时回落 id', async () => {
    const rules: AutomationRule[] = [
      {
        id: 'r1',
        name: '直接执行',
        when: { cron: '0 9 * * *' },
        to: { agentId: 'a1' },
        enabled: true,
      },
      {
        id: 'r2',
        name: '悬空智能体',
        when: { cron: '0 9 * * *' },
        to: { agentId: 'a-missing' },
        enabled: true,
      },
    ]
    kernel.setView('rules.all', undefined, { version: 1, rules })
    kernel.setView('workflows.all', undefined, workflows)
    kernel.setView('agents.all', undefined, [agent])
    kernel.setViewAnyParams('rules.next', [])
    render(<RulesManager />)

    expect(await screen.findByText('→ 智能体 · 实现者')).toBeInTheDocument()
    expect(screen.getByText('→ a-missing')).toBeInTheDocument()
  })
})
