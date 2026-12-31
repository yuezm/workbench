import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type {
  Agent,
  Project,
  Runtime,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { ScheduleDialog } from '@workbench/client-app-ai-workflow/components/ScheduleDialog'
import { defaultScript } from '@workbench/client-app-ai-workflow/model/stage-script'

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

const dshRuntime: Runtime = {
  ...runtime,
  id: 'rt-dsh',
  name: 'dsh',
  executorKey: 'dsh',
  command: 'dsh',
}

const project: Project = {
  id: 'p1',
  name: '工作台',
  path: 'D:/proj',
  description: '',
  mainBranch: '',
  createdAt: 't',
  updatedAt: 't',
}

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

const workflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [stage('w1-s0', { name: '待办', builtin: 'todo' })],
}

const blank = (over: Partial<AutomationRule> = {}): AutomationRule => ({
  id: 'r-new',
  name: '',
  when: { cron: '0 9 * * *' },
  to: { workflowId: 'w1' },
  enabled: true,
  ...over,
})

const agent: Agent = {
  id: 'a1',
  name: '实现者',
  description: '',
  runtimeId: 'rt-dsh',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: 't',
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: combobox }))
  await user.click(await screen.findByRole('option', { name: option }, { timeout: 5000 }))
}

describe('ScheduleDialog 独立脚本目标', () => {
  it('脚本页默认选首个命令运行时；可增删步骤并保存完整脚本目标，省略提示词', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blank()}
        isNew
        workflows={[workflow]}
        agents={[agent]}
        projects={[project]}
        runtimes={[dshRuntime, runtime]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '定时脚本')
    await user.click(screen.getByRole('tab', { name: '脚本' }))
    expect(screen.getByRole('combobox', { name: '脚本运行时' })).toHaveTextContent('通用命令')
    expect(screen.queryByLabelText('定时任务提示词')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '添加脚本步骤' }))
    await user.type(screen.getByLabelText('脚本步骤1标签'), '检查')
    await user.type(screen.getByLabelText('脚本步骤1参数'), '--check{enter}--verbose')
    await user.type(screen.getByLabelText('脚本步骤2标签'), '构建')
    await user.type(screen.getByLabelText('脚本工作目录'), 'D:/custom')
    await user.clear(screen.getByLabelText('脚本环境变量'))
    await user.type(screen.getByLabelText('脚本环境变量'), 'CI=1')
    await choose(user, '脚本跑法', '首个失败即停（省时间）')
    await choose(user, '脚本超时', '5 分钟')
    await user.click(screen.getByRole('button', { name: '删除脚本步骤2' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
    const saved = onSubmit.mock.calls[0][0]
    expect(saved).toEqual({
      id: 'r-new',
      name: '定时脚本',
      when: { cron: '0 9 * * *' },
      to: {
        script: {
          runtimeId: 'rt-cmd',
          steps: [{ label: '检查', args: ['--check', '--verbose'] }],
          cwd: 'D:/custom',
          env: { CI: '1' },
          timeoutMs: 300_000,
          runAll: false,
        },
        projectId: 'p1',
      },
      enabled: true,
    })
    expect(saved).not.toHaveProperty('prompt')
  })

  it('没有命令运行时给出新建指引，保存拦截并聚焦运行时', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={blank()}
        isNew
        workflows={[workflow]}
        agents={[agent]}
        projects={[]}
        runtimes={[dshRuntime]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.type(screen.getByLabelText('定时任务名称'), '无运行时脚本')
    await user.click(screen.getByRole('tab', { name: '脚本' }))
    expect(
      screen.getByText(
        '还没有「通用命令」运行时：到「运行时」页新建一条（执行器选「通用命令」），再回来选。',
      ),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('请选择脚本运行时')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '脚本运行时' })).toHaveFocus()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('编辑既有脚本规则保留脚本配置；运行时不可用时要求重选', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    const initial = blank({
      name: '旧脚本',
      to: { script: defaultScript('rt-cmd'), projectId: 'p1' },
      prompt: '旧提示词',
    })
    const { rerender } = render(
      <ScheduleDialog
        initial={initial}
        isNew={false}
        workflows={[workflow]}
        agents={[agent]}
        projects={[project]}
        runtimes={[runtime]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    expect(screen.getByRole('tab', { name: '脚本' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('combobox', { name: '脚本运行时' })).toHaveTextContent('通用命令')
    expect(screen.queryByLabelText('定时任务提示词')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(onSubmit.mock.calls[0][0].to).toEqual({
      script: defaultScript('rt-cmd'),
      projectId: 'p1',
    })
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('prompt')

    rerender(
      <ScheduleDialog
        initial={initial}
        isNew={false}
        workflows={[workflow]}
        agents={[agent]}
        projects={[project]}
        runtimes={[{ ...runtime, enabled: false }]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('请选择脚本运行时')).toBeInTheDocument()
  })
})
