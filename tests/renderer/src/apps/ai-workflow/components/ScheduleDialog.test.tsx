import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Agent, Project, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { ScheduleDialog } from '@workbench/client-app-ai-workflow/components/ScheduleDialog'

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

function agent(id: string, name: string): Agent {
  return {
    id,
    name,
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
}

const workflows = [wf('w1', '研发', ['待办', '审核']), wf('w2', '写作', ['草稿'])]
const agents = [agent('a1', '实现者'), agent('a2', '审稿人')]
const projects: Project[] = [
  { id: 'p1', name: '工作台', path: 'D:\\Codes\\workbench', description: '', createdAt: 't', updatedAt: 't' },
]

const blankRule = (over: Partial<AutomationRule> = {}): AutomationRule => ({
  id: 'r-new',
  name: '',
  when: { cron: '0 9 * * *' },
  to: { workflowId: 'w1' },
  enabled: true,
  ...over,
})

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: combobox }))
  await user.click(await screen.findByRole('option', { name: option }, { timeout: 5000 }))
}

describe('ScheduleDialog', () => {
  it('空白新建：名称必填就地提示并聚焦；取消回调', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const onCancel = vi.fn()
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blankRule()}
        isNew
        workflows={workflows}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    )

    expect(screen.getByText('新建定时任务')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('定时任务名称不能为空')).toBeInTheDocument()
    expect(screen.getByLabelText('定时任务名称')).toHaveFocus()
    expect(onSubmit).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(onCancel).toHaveBeenCalled()
  })

  it('选择工作日 10:30、工作流与起始阶段后保存', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blankRule()}
        isNew
        workflows={workflows}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '晨间巡检')
    await choose(user, '重复方式', '工作日')
    fireEvent.change(screen.getByLabelText('执行时间'), { target: { value: '10:30' } })
    await choose(user, '执行目标工作流', '研发')
    await choose(user, '执行起始阶段', '审核')
    await user.type(screen.getByLabelText('定时任务提示词'), '检查昨日构建')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0][0]).toEqual({
      id: 'r-new',
      name: '晨间巡检',
      when: { cron: '30 10 * * 1-5' },
      to: { workflowId: 'w1', stageId: 'w1-s1', projectId: 'p1' },
      prompt: '检查昨日构建',
      enabled: true,
    })
  })

  it('每周模式选择星期；切换工作流会清掉不属于新工作流的阶段', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blankRule({ to: { workflowId: 'w1', stageId: 'w1-s1', projectId: 'p1' } })}
        isNew={false}
        workflows={workflows}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '周报')
    await choose(user, '重复方式', '每周')
    await choose(user, '星期', '周三')
    await choose(user, '执行目标工作流', '写作')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      when: { cron: '0 9 * * 3' },
      to: { workflowId: 'w2', projectId: 'p1' },
    })
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('to.stageId')
  })

  it('自定义 cron：切换时预填当前表达式；非法段数就地提示', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blankRule()}
        isNew
        workflows={workflows}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '自定义任务')
    await choose(user, '重复方式', '自定义')
    const cronInput = screen.getByLabelText('cron 表达式')
    expect(cronInput).toHaveValue('0 9 * * *')
    await user.clear(cronInput)
    await user.type(cronInput, 'bad')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('cron 需 5 段')).toBeInTheDocument()
    expect(cronInput).toHaveFocus()
    expect(onSubmit).not.toHaveBeenCalled()

    await user.clear(cronInput)
    await user.type(cronInput, '15 4 * * 2')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      when: { cron: '15 4 * * 2' },
    })
  })

  it('执行时间格式非法时就地提示', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blankRule()}
        isNew
        workflows={workflows}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '坏时间')
    fireEvent.change(screen.getByLabelText('执行时间'), { target: { value: '' } })
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('执行时间格式为 HH:mm')).toBeInTheDocument()
    expect(screen.getByLabelText('执行时间')).toHaveFocus()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('智能体目标：选择智能体并填写提示词；启用勾选可取消', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blankRule()}
        isNew
        workflows={workflows}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '直接执行')
    await user.click(screen.getByRole('tab', { name: '智能体' }))
    await choose(user, '执行目标智能体', '审稿人')
    await user.type(screen.getByLabelText('定时任务提示词'), '检查今天的改动')
    await user.click(screen.getByLabelText('启用定时任务'))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(onSubmit.mock.calls[0][0]).toEqual({
      id: 'r-new',
      name: '直接执行',
      when: { cron: '0 9 * * *' },
      to: { agentId: 'a2', projectId: 'p1' },
      prompt: '检查今天的改动',
      enabled: false,
    })
  })

  it('没有工作流也没有智能体：提示先建目标；缺目标时校验拦截', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blankRule({ to: { workflowId: '' } })}
        isNew
        workflows={[]}
        agents={[]}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    expect(screen.getByText('先建工作流或智能体：定时任务需要一个执行目标。')).toBeInTheDocument()
    await user.type(screen.getByLabelText('定时任务名称'), '无目标')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('请选择目标工作流')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '执行目标工作流' })).toHaveFocus()

    await user.click(screen.getByRole('tab', { name: '智能体' }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('请选择目标智能体')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '执行目标智能体' })).toHaveFocus()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('编辑工作流定时任务：保留任务标签、线程策略、并行数与合并策略', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={{
          id: 'r-old',
          name: '旧任务',
          when: { cron: '0 9 * * *' },
          to: {
            workflowId: 'w1',
            stageId: 'w1-s0',
            projectId: 'p1',
            task: { labels: ['日报'] },
            thread: { keyFrom: 'subject', onExisting: 'new-task' },
          },
          prompt: '原提示词',
          parallel: 2,
          merge: 'none',
          enabled: true,
        }}
        isNew={false}
        workflows={workflows}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    expect(screen.getByText('编辑定时任务')).toBeInTheDocument()
    expect(screen.getByLabelText('定时任务名称')).toHaveValue('旧任务')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(onSubmit.mock.calls[0][0]).toEqual({
      id: 'r-old',
      name: '旧任务',
      when: { cron: '0 9 * * *' },
      to: {
        workflowId: 'w1',
        stageId: 'w1-s0',
        projectId: 'p1',
        task: { labels: ['日报'] },
        thread: { keyFrom: 'subject', onExisting: 'new-task' },
      },
      prompt: '原提示词',
      parallel: 2,
      merge: 'none',
      enabled: true,
    })
  })

  it('提交失败：错误留在弹窗内，弹窗保持打开', async () => {
    const onSubmit = vi.fn(() => Promise.reject(new Error('保存失败')))
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blankRule()}
        isNew
        workflows={workflows}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '失败任务')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('保存失败')).toBeInTheDocument()
    expect(screen.getByLabelText('定时任务名称')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByText('保存失败')).not.toBeInTheDocument()
  })

  it('保存中禁用保存按钮', async () => {
    const onSubmit = vi.fn(() => new Promise<void>(() => {}))
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blankRule()}
        isNew
        workflows={workflows}
        agents={agents}
        projects={projects}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '慢任务')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
  })
})
