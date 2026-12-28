import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type {
  Agent,
  Runtime,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { SchedulesManager } from '@workbench/client-app-ai-workflow/components/SchedulesManager'
import { defaultScript } from '@workbench/client-app-ai-workflow/model/stage-script'
import {
  DANGER_STAGE_NOTICE,
  NON_EXECUTABLE_STAGE_NOTICE,
} from '@workbench/client-app-ai-workflow/model/schedule-target'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

const stage = (
  id: string,
  name: string,
  position: number,
  over: Partial<WorkflowStage> = {},
): WorkflowStage => ({
  id,
  workflowId: 'w1',
  name,
  position,
  entryMode: 'none',
  agentId: null,
  exits: {},
  judge: null,
  handoffs: [],
  ...over,
})

const workflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [
    stage('st-todo', '待办', 0, { builtin: 'todo' }),
    stage('st-run', '执行', 1, { entryMode: 'agent', agentId: 'a1' }),
    stage('st-danger', '危险', 2, { entryMode: 'agent', agentId: 'a2' }),
  ],
}

const agents: Agent[] = [
  {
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
  },
  {
    id: 'a2',
    name: '全权',
    description: '',
    runtimeId: 'rt',
    systemPrompt: '',
    model: null,
    reasoningEffort: null,
    maxConcurrent: 1,
    permissionMode: 'danger-full-access',
    env: {},
    createdAt: 't',
  },
]

const runtime: Runtime = {
  id: 'rt-cmd',
  name: '通用命令',
  executorKey: 'command',
  command: 'echo',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: 't',
  lastProbe: null,
}

const rule = (id: string, name: string, to: AutomationRule['to']): AutomationRule => ({
  id,
  name,
  when: { cron: '0 9 * * *' },
  to,
  enabled: true,
})

const todoRule = rule('r-todo', '手工任务', { workflowId: 'w1', stageId: 'st-todo' })
const dangerRule = rule('r-danger', '危险任务', { workflowId: 'w1', stageId: 'st-danger' })
const scriptRule = rule('r-script', '脚本任务', { script: defaultScript('rt-cmd') })

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

function seed(rules: AutomationRule[]): void {
  kernel.setView('rules.all', undefined, { version: 1, rules })
  kernel.setView('workflows.all', undefined, [workflow])
  kernel.setView('agents.all', undefined, [agents[0]!, agents[1]!])
  kernel.setView('projects.all', undefined, [])
  kernel.setView('runtimes.all', undefined, [runtime])
  kernel.setViewAnyParams('rules.next', [])
  kernel.setView('rules.runs', undefined, [])
}

describe('SchedulesManager 脚本目标与阶段警示', () => {
  it('列表展示脚本目标、只建任务提示与危险阶段警示', async () => {
    seed([todoRule, dangerRule, scriptRule])
    render(<SchedulesManager />)

    expect(await screen.findByText('→ 脚本 · 通用命令')).toBeInTheDocument()
    expect(screen.getByText('→ 工作流 · 研发 / 待办')).toBeInTheDocument()
    expect(screen.getByText('→ 工作流 · 研发 / 危险')).toBeInTheDocument()
    expect(screen.getByText(NON_EXECUTABLE_STAGE_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(DANGER_STAGE_NOTICE)).toBeInTheDocument()
  })

  it('脚本目标运行时已删时回落到 id', async () => {
    seed([rule('r-orphan', '孤儿脚本', { script: defaultScript('rt-missing') })])
    render(<SchedulesManager />)

    expect(await screen.findByText('→ 脚本 · rt-missing')).toBeInTheDocument()
  })

  it('只有命令运行时时仍可新建脚本任务；新建工作流默认选中可执行阶段', async () => {
    kernel.setView('rules.all', undefined, { version: 0, rules: [] })
    kernel.setView('workflows.all', undefined, [])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('projects.all', undefined, [])
    kernel.setView('runtimes.all', undefined, [runtime])
    kernel.setViewAnyParams('rules.next', [])
    kernel.setView('rules.runs', undefined, [])
    const user = userEvent.setup()
    render(<SchedulesManager />)

    await screen.findByText('暂无定时任务')
    expect(screen.queryByText('先建工作流或智能体')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '新建定时任务' }))
    expect(await screen.findByRole('tab', { name: '脚本' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('新建工作流任务时默认阶段落到可执行阶段而非内置待办', async () => {
    kernel.setView('rules.all', undefined, { version: 0, rules: [] })
    kernel.setView('workflows.all', undefined, [workflow])
    kernel.setView('agents.all', undefined, [agents[0]!, agents[1]!])
    kernel.setView('projects.all', undefined, [])
    kernel.setView('runtimes.all', undefined, [runtime])
    kernel.setViewAnyParams('rules.next', [])
    kernel.setView('rules.runs', undefined, [])
    const user = userEvent.setup()
    render(<SchedulesManager />)

    await screen.findByText('暂无定时任务')
    await user.click(screen.getByRole('button', { name: '新建定时任务' }))
    expect(await screen.findByRole('combobox', { name: '执行起始阶段' })).toHaveTextContent('执行')
    expect(screen.queryByText(NON_EXECUTABLE_STAGE_NOTICE)).not.toBeInTheDocument()
  })
})
