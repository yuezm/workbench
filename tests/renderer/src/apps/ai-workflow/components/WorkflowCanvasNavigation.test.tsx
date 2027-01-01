import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Agent,
  Runtime,
  StageExitGuard,
  StageExits,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { AiWorkflowPage } from '@workbench/client-app-ai-workflow/AiWorkflowPage'
import { resetEntityOrderForTest } from '@workbench/client-app-ai-workflow/model/entity-order'
import { SIDEBAR_COLLAPSED_KEY } from '@workbench/client-app-ai-workflow/model/sidebar'
import { resetThemeForTest } from '@workbench/client-ui-kit/theme'
import { resetOpenTargetForTest } from '@workbench/client-shell/openTarget'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

let kernel: FakeKernel

const coder: Agent = {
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
const reviewer: Agent = { ...coder, id: 'ag2', name: 'reviewer' }
const commandRuntime: Runtime = {
  id: 'rt1',
  name: '本机命令',
  executorKey: 'command',
  command: 'pnpm',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: 't',
  lastProbe: null,
}

interface StageSpec {
  name: string
  entryMode: WorkflowStage['entryMode']
  builtin?: WorkflowStage['builtin']
  agentId?: string | null
  judge?: WorkflowStage['judge']
  exits?: Partial<Record<StageExitGuard, string | 'await' | 'close'>>
}

function workflowOf(specs: StageSpec[], name = '研发交付'): WorkflowWithStages {
  const ids = specs.map((_, index) => `s${index}`)
  const idByName = new Map(specs.map((spec, index) => [spec.name, ids[index]]))
  const wfId = 'w1'
  return {
    id: wfId,
    name,
    description: '日常交付',
    createdAt: 't',
    stages: specs.map((spec, index) => {
      const exits: StageExits = {}
      for (const [guard, target] of Object.entries(spec.exits ?? {})) {
        if (target === undefined) continue
        exits[guard as StageExitGuard] =
          target === 'await' || target === 'close'
            ? { do: target }
            : { do: 'goto', stageId: idByName.get(target) ?? 'missing' }
      }
      return {
        id: ids[index],
        workflowId: wfId,
        name: spec.name,
        position: index,
        entryMode: spec.entryMode,
        builtin: spec.builtin ?? null,
        agentId:
          spec.agentId === undefined ? (spec.entryMode === 'agent' ? 'ag1' : null) : spec.agentId,
        exits,
        judge: spec.judge ?? null,
        handoffs: [],
      }
    }),
  }
}

function editableWorkflow(): WorkflowWithStages {
  return workflowOf([
    { name: '待办', entryMode: 'none', builtin: 'todo' },
    { name: '写代码', entryMode: 'agent', agentId: 'ag1' },
    { name: '评审', entryMode: 'agent', agentId: 'ag2', judge: { maxFails: 2 } },
    { name: '交付', entryMode: 'user' },
    { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
    { name: '已完成', entryMode: 'none', builtin: 'done' },
    { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
  ])
}

function seed(workflows: WorkflowWithStages[] = [editableWorkflow()]): void {
  kernel.setView('projects.all', undefined, [])
  kernel.setView('workflows.all', undefined, workflows)
  kernel.setView('agents.all', undefined, [coder, reviewer])
  kernel.setView('tasks.unassigned', undefined, [])
  kernel.setView('cards.open', undefined, [])
  kernel.setView('plugins.all', undefined, [])
  kernel.setView('projects.executing', undefined, { projectIds: [], unassigned: false })
  kernel.setView('runtimes.all', undefined, [commandRuntime])
  kernel.setView('rules.all', undefined, { version: 0, rules: [] })
}

beforeEach(() => {
  kernel = installFakeKernel()
  window.history.replaceState(null, '', '/')
  resetOpenTargetForTest()
  resetEntityOrderForTest()
  window.localStorage.removeItem(SIDEBAR_COLLAPSED_KEY)
  resetThemeForTest()
})

afterEach(() => {
  vi.restoreAllMocks()
  stopFakeKernel()
  resetEntityOrderForTest()
})

describe('工作流画布导航：入口切换与离开确认', () => {
  it('清单行主体、行尾编辑与新建菜单（空白 / 模板）都进入画布页并预填，保存前不落库', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows')
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    // 清单保留且没有旧弹窗编辑器
    await screen.findByRole('button', { name: '编辑工作流 研发交付' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建工作流' })).toBeInTheDocument()

    // 行主体进入 /settings/workflows/<id>
    await user.click(screen.getByRole('button', { name: '编辑工作流 研发交付' }))
    expect(await screen.findByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    expect(screen.getByLabelText('工作流名称')).toHaveValue('研发交付')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '返回工作流' }))
    await screen.findByRole('heading', { name: '工作流' })
    expect(window.location.pathname).toBe('/settings/workflows')

    // 行尾编辑按钮同样进入画布页
    await user.click(screen.getByRole('button', { name: '编辑' }))
    expect(await screen.findByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    await user.click(screen.getByRole('button', { name: '返回工作流' }))
    await screen.findByRole('heading', { name: '工作流' })

    // 从空白新建：进入 new 草稿页，只有内置四阶段，未保存不落库
    await user.click(screen.getByRole('button', { name: '新建工作流' }))
    await user.click(await screen.findByRole('menuitem', { name: '从空白新建工作流' }))
    expect(await screen.findByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/workflows/new')
    expect(window.location.search).toBe('')
    expect(screen.getByLabelText('工作流名称')).toHaveValue('')
    expect(document.querySelectorAll('[data-stage-card]')).toHaveLength(4)
    expect(kernel.dispatched).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: '返回工作流' }))
    await screen.findByRole('heading', { name: '工作流' })
    expect(window.location.pathname).toBe('/settings/workflows')

    // SOP 模板：进入 new 草稿页并预填模板内容，未保存不落库
    await user.click(screen.getByRole('button', { name: '新建工作流' }))
    await user.click(await screen.findByRole('menuitem', { name: '使用模板 研发交付' }))
    expect(await screen.findByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/workflows/new')
    expect(window.location.search).toBe('?template=dev-delivery')
    expect(screen.getByLabelText('工作流名称')).toHaveValue('研发交付')
    expect(document.querySelector('[data-stage-card][data-stage-name="需求澄清"]')).not.toBeNull()
    expect(document.querySelector('[data-stage-card][data-stage-name="代码评审"]')).not.toBeNull()
    expect(kernel.dispatched).toHaveLength(0)
  }, 30_000)

  it('有未保存改动时返回工作流、切换设置栏目都先确认；继续编辑保留草稿，放弃后离开', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows/w1')
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('toolbar', { name: '画布工具条' })

    await user.clear(screen.getByLabelText('工作流名称'))
    await user.type(screen.getByLabelText('工作流名称'), '改造中')

    // 返回工作流先弹确认，地址和草稿都还在
    await user.click(screen.getByRole('button', { name: '返回工作流' }))
    const dialog = await screen.findByRole('dialog', { name: '放弃未保存的改动？' })
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    expect(screen.getByLabelText('工作流名称')).toHaveValue('改造中')

    // 继续编辑：关弹窗、保留草稿
    await user.click(within(dialog).getByRole('button', { name: '继续编辑' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    expect(screen.getByLabelText('工作流名称')).toHaveValue('改造中')

    // 切换设置栏目也先确认；Esc 关闭弹窗等同继续编辑
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    await user.click(within(nav).getByRole('button', { name: '智能体' }))
    await screen.findByRole('dialog', { name: '放弃未保存的改动？' })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    expect(screen.getByLabelText('工作流名称')).toHaveValue('改造中')

    // 放弃改动：真正切到智能体栏目
    await user.click(within(nav).getByRole('button', { name: '智能体' }))
    const second = await screen.findByRole('dialog', { name: '放弃未保存的改动？' })
    await user.click(within(second).getByRole('button', { name: '放弃改动' }))
    await waitFor(() => expect(window.location.pathname).toBe('/settings/agents'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByRole('toolbar', { name: '画布工具条' })).not.toBeInTheDocument()
  }, 30_000)

  it('浏览器后退遇到未保存改动：恢复画布地址并确认，继续编辑留下、放弃后回到目标页', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows/w1')
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('toolbar', { name: '画布工具条' })

    await user.clear(screen.getByLabelText('工作流名称'))
    await user.type(screen.getByLabelText('工作流名称'), '后退保护')

    const goBack = (): void => {
      act(() => {
        window.history.replaceState(null, '', '/settings/workflows')
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
    }

    goBack()
    const dialog = await screen.findByRole('dialog', { name: '放弃未保存的改动？' })
    // 先恢复了画布地址，确认前不真正离开
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    await user.click(within(dialog).getByRole('button', { name: '继续编辑' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    expect(screen.getByLabelText('工作流名称')).toHaveValue('后退保护')

    goBack()
    const again = await screen.findByRole('dialog', { name: '放弃未保存的改动？' })
    await user.click(within(again).getByRole('button', { name: '放弃改动' }))
    await waitFor(() => expect(window.location.pathname).toBe('/settings/workflows'))
    expect(await screen.findByRole('heading', { name: '工作流' })).toBeInTheDocument()
    expect(screen.queryByRole('toolbar', { name: '画布工具条' })).not.toBeInTheDocument()
  }, 30_000)

  it('既有工作流保存成功后留在画布页且清除未保存状态，返回清单不再确认', async () => {
    seed()
    window.history.replaceState(null, '', '/settings/workflows/w1')
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('toolbar', { name: '画布工具条' })

    await user.clear(screen.getByLabelText('工作流名称'))
    await user.type(screen.getByLabelText('工作流名称'), '研发交付改')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0].type).toBe('workflow.update')
    expect(window.location.pathname).toBe('/settings/workflows/w1')
    expect(screen.getByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()

    // 保存后不再算脏：返回清单直接走，不弹确认
    await user.click(screen.getByRole('button', { name: '返回工作流' }))
    expect(await screen.findByRole('heading', { name: '工作流' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/workflows')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  }, 30_000)

  it('新建保存成功后地址替换为 /settings/workflows/<新 id> 并留在画布，视图刷新后也不会被当成未知工作流', async () => {
    seed([])
    window.history.replaceState(null, '', '/settings/workflows/new')
    let created: WorkflowWithStages = {
      ...workflowOf(
        [
          { name: '待办', entryMode: 'none', builtin: 'todo' },
          { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
          { name: '已完成', entryMode: 'none', builtin: 'done' },
          { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
        ],
        '新流程',
      ),
      id: 'w-new',
      description: '',
    }
    kernel.onDispatch(((command: { type: string; input: { name: string } }) => {
      if (command.type !== 'workflow.create') return { facts: [], value: null }
      created = { ...created, name: command.input.name }
      return { facts: [], value: created }
    }) as never)
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('toolbar', { name: '画布工具条' })

    await user.type(screen.getByLabelText('工作流名称'), '新流程')
    const pushSpy = vi.spyOn(window.history, 'pushState')
    const replaceSpy = vi.spyOn(window.history, 'replaceState')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(window.location.pathname).toBe('/settings/workflows/w-new'))
    expect(kernel.dispatched[0].type).toBe('workflow.create')
    expect(pushSpy).not.toHaveBeenCalled()
    expect(replaceSpy).toHaveBeenCalled()
    expect(replaceSpy.mock.calls.at(-1)?.[2]).toBe('/settings/workflows/w-new')
    // 视图还没刷新也不会被打回看板：留在画布并用新建返回值渲染
    expect(screen.getByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(screen.getByLabelText('工作流名称')).toHaveValue('新流程')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // 随后 workflows.all 刷新出这个新工作流：待确认 id 清掉，页面仍稳定留在新地址
    await act(async () => {
      kernel.setView('workflows.all', undefined, [created])
    })
    await waitFor(() => expect(window.location.pathname).toBe('/settings/workflows/w-new'))
    expect(screen.getByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    expect(screen.getByLabelText('工作流名称')).toHaveValue('新流程')
  }, 30_000)
})
