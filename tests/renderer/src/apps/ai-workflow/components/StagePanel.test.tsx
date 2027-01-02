import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Agent, Runtime, WorkflowWithStages } from '@workbench/protocol/entities'
import {
  StagePanel,
  type StagePanelOptions,
} from '@workbench/client-app-ai-workflow/components/StagePanel'
import {
  emptyStage,
  withBuiltinStages,
  type NormalizedStage,
} from '@workbench/client-app-ai-workflow/model/stage-draft'

const agent: Agent = {
  id: 'ag1',
  name: 'coder',
  description: '',
  runtimeId: 'r1',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: 't',
}

const runtime: Runtime = {
  id: 'rt-cmd',
  name: '本机命令',
  executorKey: 'command',
  command: 'pnpm',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: 't',
  lastProbe: null,
}

const otherWorkflow: WorkflowWithStages = {
  id: 'w2',
  name: '写作',
  description: '',
  createdAt: 't',
  stages: [
    {
      id: 'b0',
      workflowId: 'w2',
      name: '草稿',
      position: 0,
      entryMode: 'agent',
      agentId: 'ag1',
      exits: {},
      judge: null,
      handoffs: [],
    },
  ],
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: string,
  option: string,
): Promise<void> {
  await user.click(screen.getByRole('combobox', { name: combobox }))
  await user.click(await screen.findByRole('option', { name: option }))
}

function fixture(): { stages: ReturnType<typeof withBuiltinStages>; options: StagePanelOptions } {
  const stages = withBuiltinStages([
    { ...emptyStage('实现'), entryMode: 'agent', agentId: 'ag1' },
    emptyStage('收尾'),
  ])
  return {
    stages,
    options: {
      stages,
      agents: [agent],
      commandRuntimes: [runtime],
      handoffWorkflows: [otherWorkflow],
      workflows: [otherWorkflow],
    },
  }
}

describe('StagePanel（不依赖全局状态的阶段属性面板）', () => {
  it('按传入的阶段与可选项渲染，并通过回调回传字段补丁与删除动作', async () => {
    const { stages, options } = fixture()
    const onPatch = vi.fn()
    const onDelete = vi.fn()
    const user = userEvent.setup()
    render(
      <StagePanel
        stage={stages[1]}
        index={1}
        options={options}
        nameError="阶段名称必填"
        onPatch={onPatch}
        onDelete={onDelete}
      />,
    )

    for (const heading of ['谁来做', '出口', '派单', '子任务']) {
      expect(screen.getByText(heading)).toBeInTheDocument()
    }
    expect(screen.getByText('阶段名称必填')).toBeInTheDocument()
    const name = screen.getByLabelText('阶段2名称')
    expect(name).toHaveValue('实现')
    expect(screen.getByRole('combobox', { name: '阶段2类型' })).toHaveTextContent('智能体')
    expect(screen.getByRole('combobox', { name: '阶段2智能体' })).toHaveTextContent('coder')
    expect(screen.getByRole('combobox', { name: '阶段2完成时去向' })).toHaveTextContent('下一阶段')

    fireEvent.change(name, { target: { value: '改过的名称' } })
    expect(onPatch).toHaveBeenLastCalledWith({ name: '改过的名称' })

    await user.click(screen.getByRole('combobox', { name: '阶段2完成时去向' }))
    expect(await screen.findByRole('option', { name: '停在这里等人' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: '结束' })).toBeNull()
    await user.click(screen.getByRole('option', { name: '停在这里等人' }))
    expect(onPatch).toHaveBeenLastCalledWith({ exits: [{ on: 'done', do: 'await' }] })

    await choose(user, '阶段2类型', '智能体闸门')
    expect(onPatch).toHaveBeenLastCalledWith({
      entryMode: 'agent',
      judge: { maxFails: 3 },
      script: null,
    })

    await user.click(screen.getByRole('button', { name: '阶段2新增派单' }))
    expect(onPatch).toHaveBeenLastCalledWith({
      handoffs: [{ on: 'done', workflowId: 'w2', stageId: 'b0' }],
    })

    await user.click(screen.getByRole('button', { name: '删除' }))
    expect(onDelete).toHaveBeenCalledTimes(1)

    // 阶段设置面板不再承载排序控件（排序只在画布选中卡片标题行）
    expect(screen.queryByText('顺序')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^阶段2(上移|下移)$/ })).not.toBeInTheDocument()
  })

  it('内置阶段：名称只读、带内置徽标、没有删除入口', () => {
    const { stages, options } = fixture()
    const onDelete = vi.fn()
    render(
      <StagePanel
        stage={stages[0]}
        index={0}
        options={options}
        onPatch={vi.fn()}
        onDelete={onDelete}
      />,
    )

    const name = screen.getByLabelText('阶段1名称')
    expect(name).toHaveValue('待办')
    expect(name).toHaveAttribute('readonly')
    expect(screen.getByText('内置')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '阶段1上移' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '阶段1下移' })).not.toBeInTheDocument()
    expect(screen.getByText('不交接：不派活，由你在看板上拖到下一阶段。')).toBeInTheDocument()
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('闸门阶段：验收条目按 1 基序号展示', () => {
    const stages = withBuiltinStages([
      {
        ...emptyStage('评审'),
        entryMode: 'agent',
        agentId: 'ag1',
        judge: { maxFails: 2 },
        acceptance: ['测试通过'],
      },
    ])
    const options: StagePanelOptions = {
      stages,
      agents: [agent],
      commandRuntimes: [],
      handoffWorkflows: [],
      workflows: [],
    }
    render(
      <StagePanel
        stage={stages[1]}
        index={1}
        options={options}
        onPatch={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(screen.getByText('验收')).toBeInTheDocument()
    expect(screen.getByLabelText('阶段2验收')).toHaveValue('测试通过')
    expect(screen.getByText('1. 测试通过')).toBeInTheDocument()
  })

  it('旧数据缺可选字段时按缺省值渲染：派单空、默认档位、空指令与空验收', () => {
    const raw = {
      name: '评审',
      entryMode: 'agent',
      judge: { maxFails: 2 },
      exits: [],
    } as unknown as NormalizedStage
    const options: StagePanelOptions = {
      stages: [raw],
      agents: [agent],
      commandRuntimes: [runtime],
      handoffWorkflows: [otherWorkflow],
      workflows: [],
    }
    render(
      <StagePanel stage={raw} index={1} options={options} onPatch={vi.fn()} onDelete={vi.fn()} />,
    )
    expect(screen.getByText('不派单。')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '阶段2最低档位' })).toHaveTextContent(
      '所有任务（快档也进）',
    )
    expect(screen.getByLabelText('阶段2要干什么')).toHaveValue('')
    expect(screen.getByLabelText('阶段2验收')).toHaveValue('')
  })

  it('派单指向的工作流不在列表里：目标阶段回落为空选项', () => {
    const raw = {
      name: '开发',
      entryMode: 'agent',
      exits: [],
      handoffs: [{ on: 'done', workflowId: 'w2', stageId: 'b0' }],
    } as unknown as NormalizedStage
    const options: StagePanelOptions = {
      stages: [raw],
      agents: [agent],
      commandRuntimes: [runtime],
      handoffWorkflows: [otherWorkflow],
      workflows: [],
    }
    render(
      <StagePanel stage={raw} index={1} options={options} onPatch={vi.fn()} onDelete={vi.fn()} />,
    )
    expect(screen.getByRole('combobox', { name: '阶段2派单1目标工作流' })).toHaveTextContent('写作')
    expect(screen.getByRole('combobox', { name: '阶段2派单1目标阶段' })).toHaveTextContent('首阶段')
  })
})
