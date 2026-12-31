import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type {
  Agent,
  Project,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { ScheduleDialog } from '@workbench/client-app-ai-workflow/components/ScheduleDialog'

function agent(id: string, name: string, permissionMode: Agent['permissionMode']): Agent {
  return {
    id,
    name,
    description: '',
    runtimeId: 'rt1',
    systemPrompt: '',
    model: null,
    reasoningEffort: null,
    maxConcurrent: 1,
    permissionMode,
    env: {},
    createdAt: 't',
  }
}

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

const gateWorkflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [stage('w1-s0', 'w1', '待办', 0), stage('w1-s1', 'w1', '评审', 1, { maxFails: 3 })],
}

const agents = [
  agent('a1', '实现者', 'workspace-write'),
  agent('a2', '全权助手', 'danger-full-access'),
]

const projects: Project[] = [
  {
    id: 'p1',
    name: '工作台',
    path: 'D:\\Codes\\workbench',
    description: '',
    mainBranch: '',
    createdAt: 't',
    updatedAt: 't',
  },
]

const rule = (over: Partial<AutomationRule> = {}): AutomationRule => ({
  id: 'r-1',
  name: '巡检',
  when: { cron: '0 9 * * *' },
  to: { workflowId: 'w1' },
  enabled: true,
  ...over,
})

describe('ScheduleDialog 权限与闸门边界', () => {
  it('完全访问智能体在选项中禁用并标注原因', async () => {
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={rule({ to: { agentId: 'a1' } })}
        isNew={false}
        workflows={[gateWorkflow]}
        agents={agents}
        projects={projects}
        onSubmit={() => Promise.resolve()}
        onCancel={() => {}}
      />,
    )

    await user.click(screen.getByRole('combobox', { name: '执行目标智能体' }))
    const danger = await screen.findByRole(
      'option',
      { name: '全权助手（完全访问，不可用于定时任务）' },
      { timeout: 5000 },
    )
    expect(danger).toHaveAttribute('aria-disabled', 'true')
    const normal = screen.getByRole('option', { name: '实现者' })
    expect(normal).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('已有规则指向完全访问智能体：展示警示并在保存时拦截', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={rule({ to: { agentId: 'a2' } })}
        isNew={false}
        workflows={[gateWorkflow]}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    expect(screen.getByText('该智能体使用完全访问权限，不能作为定时任务目标。')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('完全访问权限的智能体不能用于定时任务')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('普通智能体不展示完全访问警示', () => {
    render(
      <ScheduleDialog
        initial={rule({ to: { agentId: 'a1' } })}
        isNew={false}
        workflows={[gateWorkflow]}
        agents={agents}
        projects={projects}
        onSubmit={() => Promise.resolve()}
        onCancel={() => {}}
      />,
    )
    expect(
      screen.queryByText('该智能体使用完全访问权限，不能作为定时任务目标。'),
    ).not.toBeInTheDocument()
  })

  it('起始阶段为闸门阶段时提示运行时使用完全访问权限，切回普通阶段消失', async () => {
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={rule({ to: { workflowId: 'w1', stageId: 'w1-s1' } })}
        isNew={false}
        workflows={[gateWorkflow]}
        agents={agents}
        projects={projects}
        onSubmit={() => Promise.resolve()}
        onCancel={() => {}}
      />,
    )

    expect(
      screen.getByText('闸门阶段运行使用完全访问权限：请确认该工作流与阶段可信。'),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('combobox', { name: '执行起始阶段' }))
    await user.click(await screen.findByRole('option', { name: '待办' }, { timeout: 5000 }))
    expect(
      screen.queryByText('闸门阶段运行使用完全访问权限：请确认该工作流与阶段可信。'),
    ).not.toBeInTheDocument()
  })
})
