import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Agent, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import type { AutomationRule, RuleRuns } from '@workbench/protocol/rules'
import { SchedulesManager } from '@workbench/client-app-ai-workflow/components/SchedulesManager'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function stage(
  id: string,
  workflowId: string,
  name: string,
  position: number,
  judge: WorkflowStage['judge'] = null,
): WorkflowStage {
  return {
    id,
    workflowId,
    name,
    position,
    entryMode: 'none',
    agentId: null,
    exits: {},
    judge,
    handoffs: [],
  }
}

const workflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [
    stage('w1-s0', 'w1', '待办', 0),
    stage('w1-s1', 'w1', '评审', 1, { maxFails: 3 }),
  ],
}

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

const agentCron: AutomationRule = {
  id: 'r-agent',
  name: '晚间总结',
  when: { cron: '0 18 * * *' },
  to: { agentId: 'a1' },
  prompt: '总结今天',
  enabled: true,
}

const gateCron: AutomationRule = {
  id: 'r-gate',
  name: '评审巡检',
  when: { cron: '0 9 * * *' },
  to: { workflowId: 'w1', stageId: 'w1-s1' },
  enabled: true,
}

const lastRun: RuleRuns['lastRun'] = {
  id: 'run-1',
  status: 'succeeded',
  taskId: null,
  conversationId: 'cv-1',
  output: '巡检正常',
  error: null,
  createdAt: '2026-12-29T01:00:00.000Z',
  startedAt: '2026-12-29T01:00:00.000Z',
  endedAt: '2026-12-29T01:01:00.000Z',
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

function seed(rules: AutomationRule[], runs: RuleRuns[]): void {
  kernel.setView('rules.all', undefined, { version: 1, rules })
  kernel.setView('workflows.all', undefined, [workflow])
  kernel.setView('agents.all', undefined, [agent])
  kernel.setView('projects.all', undefined, [])
  kernel.setViewAnyParams('rules.next', [])
  kernel.setView('rules.runs', undefined, runs)
}

describe('SchedulesManager 最近触发未执行原因与闸门标注', () => {
  it('展示最近一次定时触发未执行原因，旧最近运行仍保留', async () => {
    seed(
      [agentCron],
      [
        {
          ruleId: 'r-agent',
          lastRun,
          conversationIds: ['cv-1'],
          lastFireSkippedReason: '目标运行时已停用',
        },
      ],
    )
    render(<SchedulesManager />)

    expect(await screen.findByText('晚间总结')).toBeInTheDocument()
    expect(screen.getByText('最近一次定时触发未执行：目标运行时已停用')).toBeInTheDocument()
    expect(screen.getByText(/最近运行 成功/)).toBeInTheDocument()
    expect(screen.getByText('输出：巡检正常')).toBeInTheDocument()
  })

  it('没有未执行原因时不展示提示', async () => {
    seed([agentCron], [{ ruleId: 'r-agent', lastRun, conversationIds: ['cv-1'] }])
    render(<SchedulesManager />)

    expect(await screen.findByText('晚间总结')).toBeInTheDocument()
    expect(screen.queryByText(/最近一次定时触发未执行/)).not.toBeInTheDocument()
  })

  it('目标为闸门阶段时在目标标签标注闸门与完全访问', async () => {
    seed([gateCron], [])
    render(<SchedulesManager />)

    expect(await screen.findByText('评审巡检')).toBeInTheDocument()
    expect(
      screen.getByText('→ 工作流 · 研发 / 评审（闸门 · 完全访问）'),
    ).toBeInTheDocument()
  })
})
