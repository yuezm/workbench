import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import { AiWorkflowPage } from '@workbench/client-app-ai-workflow/AiWorkflowPage'
import { resetEntityOrderForTest } from '@workbench/client-app-ai-workflow/model/entity-order'
import { SIDEBAR_COLLAPSED_KEY } from '@workbench/client-app-ai-workflow/model/sidebar'
import { resetThemeForTest } from '@workbench/client-ui-kit/theme'
import { resetOpenTargetForTest } from '@workbench/client-shell/openTarget'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function stage(
  id: string,
  name: string,
  position: number,
  entryMode: WorkflowStage['entryMode'],
  extra: Partial<WorkflowStage> = {},
): WorkflowStage {
  return {
    id,
    workflowId: 'w1',
    name,
    position,
    entryMode,
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
    builtin: null,
    ...extra,
  }
}

const workflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '日常交付',
  createdAt: 't',
  stages: [
    stage('s0', '待办', 0, 'none', { builtin: 'todo' }),
    stage('s1', '写代码', 1, 'agent', {
      exits: {
        done: { do: 'goto', stageId: 's2' },
        errored: { do: 'await' },
      },
    }),
    stage('s2', '评审', 2, 'agent', {
      judge: { maxFails: 2 },
      exits: {
        failed: { do: 'goto', stageId: 's1' },
        passed: { do: 'close' },
      },
    }),
    stage('s3', '验收', 3, 'user'),
    stage('s4', '跑测试', 4, 'script'),
    stage('s5', '已阻塞', 5, 'none', { builtin: 'blocked' }),
    stage('s6', '已完成', 6, 'none', { builtin: 'done' }),
    stage('s7', '已取消', 7, 'none', { builtin: 'cancelled' }),
  ],
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
  window.history.replaceState(null, '', '/')
  resetOpenTargetForTest()
  resetEntityOrderForTest()
  window.localStorage.removeItem(SIDEBAR_COLLAPSED_KEY)
  resetThemeForTest()
})

afterEach(() => {
  stopFakeKernel()
  resetEntityOrderForTest()
})

function seed(workflows: WorkflowWithStages[] = [workflow]): void {
  kernel.setView('projects.all', undefined, [])
  kernel.setView('workflows.all', undefined, workflows)
  kernel.setView('agents.all', undefined, [])
  kernel.setView('tasks.unassigned', undefined, [])
  kernel.setView('cards.open', undefined, [])
  kernel.setView('plugins.all', undefined, [])
  kernel.setView('projects.executing', undefined, { projectIds: [], unassigned: false })
  kernel.setView('runtimes.all', undefined, [])
  kernel.setView('rules.all', undefined, { version: 0, rules: [] })
}

function cardOf(name: string): HTMLElement {
  const cards = document.querySelectorAll<HTMLElement>(
    `[data-stage-card][data-stage-name="${name}"]`,
  )
  if (cards.length !== 1) throw new Error(`expected one card ${name}, got ${cards.length}`)
  return cards[0]
}

describe('工作流画布页（只读）', () => {
  it('已有工作流：设置壳层、固定工具条与只读卡片/出口可视化', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows/w1?project=default&workflow=w1')
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('button', { name: '返回工作流' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).getByRole('button', { name: '工作流' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).getByRole('button', { name: '智能体' })).not.toHaveAttribute('aria-current')

    // 固定工具条：名称、描述只读回显，操作按钮齐全
    expect(screen.getByLabelText('工作流名称')).toHaveValue('研发')
    expect(screen.getByLabelText('工作流描述')).toHaveValue('日常交付')
    const toolbar = screen.getByRole('toolbar', { name: '画布工具条' })
    for (const name of ['添加阶段', '保存', '取消']) {
      expect(within(toolbar).getByRole('button', { name })).toBeInTheDocument()
    }
    // 阶段列表里也有「添加阶段」
    expect(
      within(screen.getByRole('complementary', { name: '阶段列表侧栏' })).getByRole('button', {
        name: '添加阶段',
      }),
    ).toBeInTheDocument()

    // 卡片含四个内置阶段与全部自建阶段：主行按序，旁路行已阻塞追加在后
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]'))
    expect(cards.map((card) => card.dataset.stageName)).toEqual([
      '待办',
      '写代码',
      '评审',
      '验收',
      '跑测试',
      '已完成',
      '已取消',
      '已阻塞',
    ])
    expect(screen.getByText('结束并归档')).toBeInTheDocument()

    // 类别徽标与内置标记
    expect(within(cardOf('待办')).getByText('不交接')).toBeInTheDocument()
    expect(within(cardOf('待办')).getByText('内置')).toBeInTheDocument()
    expect(cardOf('待办')).toHaveAttribute('data-builtin', 'true')
    expect(within(cardOf('写代码')).getByText('智能体')).toBeInTheDocument()
    expect(within(cardOf('评审')).getByText('智能体闸门')).toBeInTheDocument()
    expect(within(cardOf('验收')).getByText('交给用户')).toBeInTheDocument()
    expect(within(cardOf('跑测试')).getByText('执行脚本')).toBeInTheDocument()
    expect(screen.queryByText('进行中')).not.toBeInTheDocument()
    for (const builtin of ['已完成', '已取消']) {
      expect(within(cardOf(builtin)).getByText('内置')).toBeInTheDocument()
    }
    expect(within(cardOf('写代码')).queryByText('内置')).not.toBeInTheDocument()

    // 出口手柄：智能体 完成/出错，闸门 通过/未通过/出错，其余无手柄
    const code = cardOf('写代码')
    expect(within(code).getByLabelText('写代码 完成出口')).toBeInTheDocument()
    expect(within(code).getByLabelText('写代码 出错出口')).toBeInTheDocument()
    expect(within(code).queryByLabelText(/通过出口|未通过出口/)).not.toBeInTheDocument()
    const review = cardOf('评审')
    for (const guard of ['通过', '未通过', '出错']) {
      expect(within(review).getByLabelText(`评审 ${guard}出口`)).toBeInTheDocument()
    }
    for (const noHandle of ['待办', '验收']) {
      expect(within(cardOf(noHandle)).queryByLabelText(/出口$/)).not.toBeInTheDocument()
    }
    // 脚本阶段有完成/出错
    expect(within(cardOf('跑测试')).getByLabelText('跑测试 完成出口')).toBeInTheDocument()
    expect(within(cardOf('跑测试')).getByLabelText('跑测试 出错出口')).toBeInTheDocument()
    // 交给用户与内置阶段没有手柄
    expect(within(cardOf('验收')).queryByLabelText(/出口$/)).not.toBeInTheDocument()
    expect(within(cardOf('已完成')).queryByLabelText(/出口$/)).not.toBeInTheDocument()

    // 显式 goto 实线标签、回环弧线标签（带 maxFails）、close 终端、显式 await 不计连线
    expect(screen.getByText('完成 → 评审')).toBeInTheDocument()
    expect(screen.getByText('未通过 → 写代码 · 2 次后放行')).toBeInTheDocument()
    expect(screen.getByText('通过 → 结束并归档')).toBeInTheDocument()
    expect(within(code).getByText('停在这里等人')).toBeInTheDocument()
    expect(screen.queryByText(/出错 →/)).not.toBeInTheDocument()
    // 显式 done 出口不画默认虚线
    expect(
      document.querySelector('[data-edge-id="s1:done"][data-edge-kind="default-success"]'),
    ).toBeNull()

    // 未配置触发键画只读虚线默认：出错全去已阻塞，完成/通过去下一阶段或已完成
    const defaults = screen.getAllByText('默认：已阻塞')
    expect(defaults.length).toBeGreaterThanOrEqual(2)
    for (const label of defaults) {
      expect(label).toHaveAttribute('data-edge-dashed', 'true')
      expect(label).toHaveAttribute('data-edge-kind', 'default-failure')
    }
    const nextDefaults = screen.getAllByText('默认：下一阶段')
    expect(nextDefaults.length).toBeGreaterThanOrEqual(1)
    expect(nextDefaults.every((label) => label.getAttribute('data-edge-dashed') === 'true')).toBe(
      true,
    )
    // 显式连线不是虚线
    expect(screen.getByText('完成 → 评审')).toHaveAttribute('data-edge-dashed', 'false')
    expect(screen.getByText('未通过 → 写代码 · 2 次后放行')).toHaveAttribute(
      'data-edge-kind',
      'loop',
    )
    expect(screen.getByText('通过 → 结束并归档')).toHaveAttribute('data-edge-kind', 'close')
  })

  it('新建空白页只带四个内置阶段；模板参数预填草稿；未知模板按空白', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows/new')
    const view = render(<AiWorkflowPage />)
    expect(await screen.findByRole('button', { name: '返回工作流' })).toBeInTheDocument()
    expect(screen.getByLabelText('工作流名称')).toHaveValue('')
    expect(screen.getByLabelText('工作流描述')).toHaveValue('')
    expect(Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]'))).toHaveLength(4)
    expect(screen.queryByText(/默认：/)).not.toBeInTheDocument()
    view.unmount()

    window.history.replaceState(null, '', '/settings/workflows/new?template=dev-delivery')
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('button', { name: '返回工作流' })).toBeInTheDocument()
    expect(screen.getByLabelText('工作流名称')).toHaveValue('研发交付')
    expect(cardOf('需求澄清')).toBeInTheDocument()
    expect(cardOf('代码评审')).toBeInTheDocument()
    // 模板里的打回环路直接呈现
    expect(screen.getByText(/未通过 → 编码实现 · 3 次后放行/)).toBeInTheDocument()
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('未知模板按空白且地址归一化；未知工作流回看板并归一化地址', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows/new?template=ghost')
    const first = render(<AiWorkflowPage />)
    expect(await screen.findByRole('button', { name: '返回工作流' })).toBeInTheDocument()
    expect(screen.getByLabelText('工作流名称')).toHaveValue('')
    expect(Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]'))).toHaveLength(4)
    await waitFor(() => expect(window.location.pathname).toBe('/settings/workflows/new'))
    expect(window.location.search).toBe('')
    first.unmount()

    window.history.replaceState(null, '', '/settings/workflows/ghost?project=default&workflow=w1')
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    await waitFor(() => {
      expect(window.location.pathname).toBe('/')
      expect(window.location.search).toBe('?project=default&workflow=w1')
    })
    expect(screen.queryByRole('button', { name: '返回工作流' })).not.toBeInTheDocument()
  })

  it('返回工作流回到清单页；清单入口与新菜单都切到画布页，旧弹窗不再出现', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows/w1')
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await user.click(await screen.findByRole('button', { name: '返回工作流' }))
    expect(await screen.findByRole('heading', { name: '工作流' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/workflows')
    expect(screen.getByRole('button', { name: '新建工作流' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // 清单行主体与行尾编辑按钮都进 /settings/workflows/<id>
    await user.click(screen.getByRole('button', { name: '编辑工作流 研发' }))
    expect(await screen.findByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '返回工作流' }))
    await screen.findByRole('heading', { name: '工作流' })

    await user.click(screen.getByRole('button', { name: '编辑' }))
    expect(await screen.findByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    await user.click(screen.getByRole('button', { name: '返回工作流' }))
    await screen.findByRole('heading', { name: '工作流' })
  })

  it('画布页按 Esc 只取消选中：不关闭页面、不弹离开确认，未保存草稿仍在', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows/w1')
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('button', { name: '返回工作流' })
    await user.type(screen.getByLabelText('工作流名称'), '改')
    expect(screen.getByLabelText('阶段2名称')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    expect(screen.getByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('工作流名称')).toHaveValue('研发改')
    expect(screen.queryByLabelText('阶段2名称')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: '阶段指标' })).toBeInTheDocument()
  })

  it('只读画布不发写命令、不改工作流定义', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows/w1')
    render(<AiWorkflowPage />)
    await screen.findByRole('button', { name: '返回工作流' })
    expect(kernel.dispatched).toHaveLength(0)
  })
})
