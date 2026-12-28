import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Agent, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { ScheduleDialog } from '@workbench/client-app-ai-workflow/components/ScheduleDialog'
import {
  DANGER_STAGE_ERROR,
  DANGER_STAGE_NOTICE,
  GATE_STAGE_NOTICE,
  NON_EXECUTABLE_STAGE_NOTICE,
} from '@workbench/client-app-ai-workflow/model/schedule-target'

const stage = (id: string, over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id,
  workflowId: 'w1',
  name: id,
  position: 0,
  entryMode: 'none',
  agentId: null,
  exits: {},
  judge: null,
  handoffs: [],
  ...over,
})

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

const workflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [
    stage('st-todo', { name: '待办', position: 0, builtin: 'todo' }),
    stage('st-run', { name: '执行', position: 1, entryMode: 'agent', agentId: 'a1' }),
    stage('st-danger', { name: '危险', position: 2, entryMode: 'agent', agentId: 'a2' }),
    stage('st-gate', {
      name: '闸门',
      position: 3,
      entryMode: 'agent',
      agentId: 'a2',
      judge: { maxFails: 3 },
    }),
    stage('st-user', { name: '验收', position: 4, entryMode: 'user' }),
  ],
}

const noneWorkflow: WorkflowWithStages = {
  id: 'w2',
  name: '纯手工',
  description: '',
  createdAt: 't',
  stages: [
    stage('w2-todo', { workflowId: 'w2', name: '待办', position: 0, builtin: 'todo' }),
    stage('w2-user', { workflowId: 'w2', name: '验收', position: 1, entryMode: 'user' }),
  ],
}

const blank = (workflowId = 'w1'): AutomationRule => ({
  id: 'r-new',
  name: '',
  when: { cron: '0 9 * * *' },
  to: { workflowId },
  enabled: true,
})

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: combobox }))
  await user.click(await screen.findByRole('option', { name: option }, { timeout: 5000 }))
}

describe('ScheduleDialog 工作流默认起点与阶段警示', () => {
  it('新建默认选首个非内置可执行阶段并写显式 stageId', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blank()}
        isNew
        workflows={[workflow, noneWorkflow]}
        agents={agents}
        projects={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    expect(screen.getByRole('combobox', { name: '执行起始阶段' })).toHaveTextContent('执行')
    expect(screen.queryByText(NON_EXECUTABLE_STAGE_NOTICE)).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('定时任务名称'), '默认执行')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(onSubmit.mock.calls[0][0].to).toEqual({
      workflowId: 'w1',
      stageId: 'st-run',
    })
  })

  it('主动选内置 / 手工阶段时提示只建任务，切回可执行阶段提示消失', async () => {
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blank()}
        isNew
        workflows={[workflow]}
        agents={agents}
        projects={[]}
        onSubmit={() => Promise.resolve()}
        onCancel={() => {}}
      />,
    )

    await choose(user, '执行起始阶段', '待办')
    expect(screen.getByText(NON_EXECUTABLE_STAGE_NOTICE)).toBeInTheDocument()
    await choose(user, '执行起始阶段', '验收')
    expect(screen.getByText(NON_EXECUTABLE_STAGE_NOTICE)).toBeInTheDocument()
    await choose(user, '执行起始阶段', '执行')
    expect(screen.queryByText(NON_EXECUTABLE_STAGE_NOTICE)).not.toBeInTheDocument()
  })

  it('工作流没有可执行阶段：默认不写 stageId 并明示只建任务', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blank('w2')}
        isNew
        workflows={[noneWorkflow]}
        agents={agents}
        projects={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    expect(screen.getByText(NON_EXECUTABLE_STAGE_NOTICE)).toBeInTheDocument()
    await user.type(screen.getByLabelText('定时任务名称'), '手工流程')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(onSubmit.mock.calls[0][0].to).toEqual({ workflowId: 'w2' })
  })

  it('非闸门危险阶段展示警示并拦截保存；闸门阶段只提示完全访问可信', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blank()}
        isNew
        workflows={[workflow]}
        agents={agents}
        projects={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '危险阶段')
    await choose(user, '执行起始阶段', '危险')
    expect(screen.getByText(DANGER_STAGE_NOTICE)).toBeInTheDocument()
    expect(screen.queryByText(GATE_STAGE_NOTICE)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText(DANGER_STAGE_ERROR)).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '执行起始阶段' })).toHaveFocus()
    expect(onSubmit).not.toHaveBeenCalled()

    await choose(user, '执行起始阶段', '闸门')
    expect(screen.getByText(GATE_STAGE_NOTICE)).toBeInTheDocument()
    expect(screen.queryByText(DANGER_STAGE_NOTICE)).not.toBeInTheDocument()
  })

  it('切换工作流时落到新工作流的默认可执行阶段', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blank('w2')}
        isNew
        workflows={[noneWorkflow, workflow]}
        agents={agents}
        projects={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '切换流程')
    await choose(user, '执行目标工作流', '研发')
    expect(screen.getByRole('combobox', { name: '执行起始阶段' })).toHaveTextContent('执行')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(onSubmit.mock.calls[0][0].to).toEqual({
      workflowId: 'w1',
      stageId: 'st-run',
    })
  })
})
