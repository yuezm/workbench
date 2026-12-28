import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, Project, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { SchedulesManager } from '@workbench/client-app-ai-workflow/components/SchedulesManager'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function stage(id: string, workflowId: string, name: string, position: number): WorkflowStage {
  return {
    id,
    workflowId,
    name,
    position,
    entryMode: 'none',
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
  }
}

function wf(id: string, name: string, stageNames: string[]): WorkflowWithStages {
  return {
    id,
    name,
    description: '',
    createdAt: 't',
    stages: stageNames.map((stageName, index) => stage(`${id}-s${index}`, id, stageName, index)),
  }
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

const project: Project = {
  id: 'p1',
  name: '工作台',
  path: 'D:\\Codes\\workbench',
  description: '',
  createdAt: 't',
  updatedAt: 't',
}

const eventRule: AutomationRule = {
  id: 'r-event',
  name: 'Issue 进研发',
  when: { source: 'github', types: ['issues.opened'] },
  to: { workflowId: 'w1' },
  enabled: true,
}

const workflowCron: AutomationRule = {
  id: 'r-wf',
  name: '每日巡检',
  when: { cron: '0 9 * * *' },
  to: { workflowId: 'w1', stageId: 'w1-s0', projectId: 'p1' },
  prompt: '巡检一下',
  enabled: true,
}

const agentCron: AutomationRule = {
  id: 'r-agent',
  name: '晚间总结',
  when: { cron: '0 18 * * 1-5' },
  to: { agentId: 'a1', projectId: 'p1' },
  prompt: '总结今天',
  enabled: false,
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
  vi.unstubAllGlobals()
})

function seed(rules: AutomationRule[] = [eventRule, workflowCron, agentCron], version = 2): void {
  kernel.setView('rules.all', undefined, { version, rules })
  kernel.setView('workflows.all', undefined, [wf('w1', '研发', ['待办', '审核'])])
  kernel.setView('agents.all', undefined, [agent])
  kernel.setView('projects.all', undefined, [project])
  kernel.setViewAnyParams('rules.next', [
    { ruleId: 'r-event', enabled: true, nextAt: null },
    { ruleId: 'r-wf', enabled: true, nextAt: '2026-11-15T01:00:00.000Z' },
    { ruleId: 'r-agent', enabled: false, nextAt: null },
  ])
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: combobox }))
  await user.click(await screen.findByRole('option', { name: option }, { timeout: 5000 }))
}

describe('SchedulesManager', () => {
  it('只列定时规则，显示时间、目标、提示词标记、下次触发与版本', async () => {
    seed()
    render(<SchedulesManager />)

    expect(await screen.findByText('每日巡检')).toBeInTheDocument()
    expect(screen.getByText('晚间总结')).toBeInTheDocument()
    expect(screen.queryByText('Issue 进研发')).not.toBeInTheDocument()
    expect(screen.getByText('每天 09:00')).toBeInTheDocument()
    expect(screen.getByText('工作日 18:00')).toBeInTheDocument()
    expect(screen.getByText('→ 工作流 · 研发 / 待办 · 含提示词')).toBeInTheDocument()
    expect(screen.getByText('→ 智能体 · 实现者 · 含提示词')).toBeInTheDocument()
    expect(screen.getAllByText(/^下次触发 /)).toHaveLength(1)
    expect(screen.getByText('已停用')).toBeInTheDocument()
    expect(screen.getByText('共 2 条')).toBeInTheDocument()
    expect(screen.getByText('v2')).toBeInTheDocument()
    expect(screen.getByLabelText('启用定时任务 晚间总结')).not.toBeChecked()
    expect(screen.getByRole('button', { name: '立即运行 晚间总结' })).toBeDisabled()
  })

  it('空清单显示空态；无工作流与智能体时提示先建目标', async () => {
    kernel.setView('rules.all', undefined, { version: 0, rules: [] })
    kernel.setView('workflows.all', undefined, [])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('projects.all', undefined, [])
    kernel.setViewAnyParams('rules.next', [])
    render(<SchedulesManager />)

    expect(await screen.findByText('暂无定时任务')).toBeInTheDocument()
    expect(screen.getByText('先建工作流或智能体')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建定时任务' })).toBeEnabled()
  })

  it('悬空工作流、无阶段工作流、悬空智能体都回落到 id 或名称', async () => {
    seed([
      {
        id: 'r1',
        name: '缺工作流',
        when: { cron: '0 9 * * *' },
        to: { workflowId: 'w-missing' },
        enabled: true,
      },
      {
        id: 'r2',
        name: '无阶段',
        when: { cron: '0 9 * * *' },
        to: { workflowId: 'w1' },
        enabled: true,
      },
      {
        id: 'r3',
        name: '缺智能体',
        when: { cron: '0 9 * * *' },
        to: { agentId: 'a-missing' },
        enabled: true,
      },
    ])
    render(<SchedulesManager />)

    expect(await screen.findByText('→ 工作流 · w-missing')).toBeInTheDocument()
    expect(screen.getByText('→ 工作流 · 研发')).toBeInTheDocument()
    expect(screen.getByText('→ 智能体 · a-missing')).toBeInTheDocument()
  })

  it('新建定时任务：保存整批写回并保留事件规则，成功后关闭弹窗', async () => {
    seed([eventRule, workflowCron])
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('每日巡检')

    await user.click(screen.getByRole('button', { name: '新建定时任务' }))
    expect(await screen.findByRole('dialog', { name: '新建定时任务' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('定时任务名称'), '晨间检查')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'rules.replace',
      rules: [
        eventRule,
        workflowCron,
        {
          id: expect.any(String),
          name: '晨间检查',
          when: { cron: '0 9 * * *' },
          to: { workflowId: 'w1', projectId: 'p1' },
          enabled: true,
        },
      ],
    })
    expect(screen.queryByLabelText('定时任务名称')).not.toBeInTheDocument()
  })

  it('没有工作流但有智能体时，新建默认指向智能体', async () => {
    seed([])
    kernel.setView('workflows.all', undefined, [])
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('暂无定时任务')

    await user.click(screen.getByRole('button', { name: '新建定时任务' }))
    expect(await screen.findByRole('tab', { name: '智能体' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await user.type(screen.getByLabelText('定时任务名称'), '直接跑')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'rules.replace',
      rules: [
        {
          name: '直接跑',
          when: { cron: '0 9 * * *' },
          to: { agentId: 'a1', projectId: 'p1' },
        },
      ],
    })
  })

  it('编辑保存：按 id 原位替换，其余规则不动', async () => {
    seed()
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('每日巡检')

    await user.click(screen.getByRole('button', { name: '编辑定时任务 每日巡检' }))
    const nameInput = await screen.findByLabelText('定时任务名称')
    expect(nameInput).toHaveValue('每日巡检')
    await user.clear(nameInput)
    await user.type(nameInput, '每日巡检 v2')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'rules.replace',
      rules: [
        eventRule,
        { id: 'r-wf', name: '每日巡检 v2', to: { workflowId: 'w1', stageId: 'w1-s0' } },
        agentCron,
      ],
    })
  })

  it('编辑智能体定时任务：保留智能体目标与停用状态', async () => {
    seed()
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('晚间总结')

    await user.click(screen.getByRole('button', { name: '编辑定时任务 晚间总结' }))
    expect(await screen.findByRole('tab', { name: '智能体' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'rules.replace',
      rules: [
        eventRule,
        workflowCron,
        { id: 'r-agent', to: { agentId: 'a1', projectId: 'p1' }, enabled: false },
      ],
    })
  })

  it('启停：整批 dispatch rules.replace，事件规则保留', async () => {
    seed()
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('每日巡检')

    await user.click(screen.getByLabelText('启用定时任务 每日巡检'))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'rules.replace',
      rules: [
        eventRule,
        { id: 'r-wf', enabled: false },
        agentCron,
      ],
    })
  })

  it('删除：先确认，取消不发命令，确认后只移除该规则', async () => {
    seed()
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('每日巡检')

    await user.click(screen.getByRole('button', { name: '删除定时任务 每日巡检' }))
    const confirm = screen.getByRole('dialog', { name: '删除定时任务' })
    expect(confirm).toHaveTextContent('定时任务「每日巡检」删除后不可撤销')
    expect(kernel.dispatched).toHaveLength(0)
    await user.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(kernel.dispatched).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: '删除定时任务 每日巡检' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除定时任务' })).getByRole('button', {
        name: '删除',
      }),
    )
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'rules.replace',
      rules: [eventRule, agentCron],
    })
  })

  it('立即运行：dispatch rule.trigger；失败展示内核文案', async () => {
    seed()
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('每日巡检')

    await user.click(screen.getByRole('button', { name: '立即运行 每日巡检' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({ type: 'rule.trigger', ruleId: 'r-wf' })

    kernel.onDispatch(() => Promise.reject(new Error('规则已停用')))
    await user.click(screen.getByRole('button', { name: '立即运行 每日巡检' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('规则已停用')
  })

  it('立即运行中按钮显示运行中', async () => {
    kernel.onDispatch(() => new Promise(() => {}))
    seed()
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('每日巡检')

    await user.click(screen.getByRole('button', { name: '立即运行 每日巡检' }))
    expect(screen.getByRole('button', { name: '立即运行 每日巡检' })).toHaveTextContent('运行中…')
  })

  it('写操作失败：列表不变并展示原因，可手动关闭错误', async () => {
    kernel.onDispatch(() => Promise.reject(new Error('整批非法')))
    seed()
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('每日巡检')

    await user.click(screen.getByRole('button', { name: '删除定时任务 每日巡检' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除定时任务' })).getByRole('button', {
        name: '删除',
      }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('整批非法')
    expect(screen.getByRole('button', { name: '编辑定时任务 每日巡检' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByText('整批非法')).not.toBeInTheDocument()
  })

  it('整批替换进行中禁用行内动作与新建', async () => {
    kernel.onDispatch(() => new Promise(() => {}))
    seed()
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('每日巡检')

    await user.click(screen.getByRole('button', { name: '删除定时任务 每日巡检' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除定时任务' })).getByRole('button', {
        name: '删除',
      }),
    )
    expect(await screen.findByRole('button', { name: '新建定时任务' })).toBeDisabled()
    expect(screen.getByLabelText('启用定时任务 每日巡检')).toBeDisabled()
    expect(screen.getByRole('button', { name: '立即运行 每日巡检' })).toBeDisabled()
    expect(screen.getByText('正在写入定时任务…')).toBeInTheDocument()
  })

  it('保存失败：错误留在弹窗内，弹窗不关闭', async () => {
    kernel.onDispatch(() => Promise.reject(new Error('cron 非法')))
    seed([])
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('暂无定时任务')

    await user.click(screen.getByRole('button', { name: '新建定时任务' }))
    await user.type(await screen.findByLabelText('定时任务名称'), '坏任务')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByText('cron 非法')).toBeInTheDocument()
    expect(screen.getByLabelText('定时任务名称')).toBeInTheDocument()
  })

  it('取消新建弹窗：不 dispatch', async () => {
    seed([])
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('暂无定时任务')

    await user.click(screen.getByRole('button', { name: '新建定时任务' }))
    await screen.findByLabelText('定时任务名称')
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('定时任务名称')).not.toBeInTheDocument()
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('rules.all 读取失败展示错误', async () => {
    kernel.failView('rules.all', undefined, 'rules-down')
    render(<SchedulesManager />)
    expect(await screen.findByRole('alert')).toHaveTextContent('rules-down')
  })

  it('无 WebCrypto 时用时间戳 + 计数生成定时任务 id', async () => {
    seed([])
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('暂无定时任务')

    vi.stubGlobal('crypto', {})
    await user.click(screen.getByRole('button', { name: '新建定时任务' }))
    vi.unstubAllGlobals()
    await user.type(await screen.findByLabelText('定时任务名称'), '回退 id')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'rules.replace',
      rules: [{ id: expect.stringMatching(/^rule-\d+-\d+$/), name: '回退 id' }],
    })
  })

  it('项目可选：选默认目录时不写 projectId', async () => {
    seed([])
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('暂无定时任务')

    await user.click(screen.getByRole('button', { name: '新建定时任务' }))
    await user.type(await screen.findByLabelText('定时任务名称'), '不选项目')
    await choose(user, '执行目标工作区', '默认目录')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'rules.replace',
      rules: [{ name: '不选项目', to: { workflowId: 'w1' } }],
    })
  })
})
