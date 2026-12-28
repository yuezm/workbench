import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Agent, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { SchedulesManager } from '@workbench/client-app-ai-workflow/components/SchedulesManager'
import {
  DANGER_STAGE_NOTICE,
  NON_EXECUTABLE_STAGE_NOTICE,
} from '@workbench/client-app-ai-workflow/model/schedule-target'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

const agent: Agent = {
  id: 'a1',
  name: '实现者',
  description: '',
  runtimeId: 'rt',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: 't',
}

const stage: WorkflowStage = {
  id: 'st-run',
  workflowId: 'w1',
  name: '执行',
  position: 0,
  entryMode: 'agent',
  agentId: 'a1',
  exits: {},
  judge: null,
  handoffs: [],
}

const workflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [stage],
}

const rule: AutomationRule = {
  id: 'r-run',
  name: '可执行任务',
  when: { cron: '0 9 * * *' },
  to: { workflowId: 'w1', stageId: 'st-run' },
  enabled: true,
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

describe('SchedulesManager 可执行阶段无警示', () => {
  it('指向普通可执行阶段时不显示单阶段警示', async () => {
    kernel.setView('rules.all', undefined, { version: 1, rules: [rule] })
    kernel.setView('workflows.all', undefined, [workflow])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('projects.all', undefined, [])
    kernel.setView('runtimes.all', undefined, [])
    kernel.setViewAnyParams('rules.next', [])
    kernel.setView('rules.runs', undefined, [])
    render(<SchedulesManager />)

    expect(await screen.findByText('→ 工作流 · 研发 / 执行')).toBeInTheDocument()
    expect(screen.queryByText(NON_EXECUTABLE_STAGE_NOTICE)).not.toBeInTheDocument()
    expect(screen.queryByText(DANGER_STAGE_NOTICE)).not.toBeInTheDocument()
  })
})
