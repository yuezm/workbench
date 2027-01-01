import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Command } from '@workbench/protocol/commands'
import type { WorkflowWithStages } from '@workbench/protocol/entities'
import type { DispatchResult } from '@workbench/protocol/ipc'
import { WorkflowManager } from '@workbench/client-app-ai-workflow/components/WorkflowManager'
import {
  ENTITY_ORDER_STORAGE_KEYS,
  resetEntityOrderForTest,
} from '@workbench/client-app-ai-workflow/model/entity-order'
import { SOP_TEMPLATES } from '@workbench/client-app-ai-workflow/model/sop-templates'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function wf(id: string, name: string, stages = 0, description = ''): WorkflowWithStages {
  return {
    id,
    name,
    description,
    createdAt: 't',
    stages: Array.from({ length: stages }, (_, i) => ({
      id: `${id}-s${i}`,
      workflowId: id,
      name: `阶段${i + 1}`,
      position: i,
      entryMode: 'none' as const,
      agentId: null,
      exits: {},
      judge: null,
      handoffs: [],
    })),
  }
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
  // 顺序是渲染层偏好（localStorage）：每个用例从「没调过顺序」开始
  resetEntityOrderForTest()
})

afterEach(() => {
  stopFakeKernel()
  resetEntityOrderForTest()
})

/** dispatch 注入：绕过 onDispatch 的泛型签名，测试里按命令 type 分支 */
function handleDispatch(
  handler: (command: Command) => Promise<DispatchResult<unknown>> | DispatchResult<unknown>,
): void {
  kernel.onDispatch(handler as unknown as Parameters<FakeKernel['onDispatch']>[0])
}

function renderManager(): {
  onOpenWorkflow: ReturnType<typeof vi.fn>
  onCreateWorkflow: ReturnType<typeof vi.fn>
} {
  const onOpenWorkflow = vi.fn()
  const onCreateWorkflow = vi.fn()
  render(<WorkflowManager onOpenWorkflow={onOpenWorkflow} onCreateWorkflow={onCreateWorkflow} />)
  return { onOpenWorkflow, onCreateWorkflow }
}

describe('WorkflowManager', () => {
  it('清单行主体与行尾编辑按钮都进入画布页；不再保留清单内选中态', async () => {
    kernel.setView('workflows.all', undefined, [
      wf('w1', '研发', 3, '日常研发'),
      wf('w2', '写作', 1),
    ])
    const user = userEvent.setup()
    const { onOpenWorkflow } = renderManager()

    expect(await screen.findByText('3 阶段')).toBeInTheDocument()
    const first = screen.getByRole('button', { name: '编辑工作流 研发' })
    // 旧选中态「当前」与选中动作一并移除
    expect(within(first).queryByText('当前')).toBeNull()
    expect(screen.queryByRole('button', { name: /^选择工作流 / })).toBeNull()

    await user.click(first)
    expect(onOpenWorkflow).toHaveBeenCalledWith('w1')

    await user.click(screen.getAllByRole('button', { name: '编辑' })[1])
    expect(onOpenWorkflow).toHaveBeenLastCalledWith('w2')
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('列表展示阶段链（多阶段用箭头连接）', async () => {
    kernel.setView('workflows.all', undefined, [wf('w1', '研发', 2)])
    renderManager()
    expect(await screen.findByLabelText('阶段链：研发')).toHaveTextContent('阶段1阶段2')
    expect(document.querySelector('svg')).not.toBeNull()
  })

  it('拖动行调整清单顺序并落盘：落点「占位」而不是交换，顺序不改定义', async () => {
    kernel.setView('workflows.all', undefined, [
      wf('w1', '研发'),
      wf('w2', '写作'),
      wf('w3', '发布'),
    ])
    const user = userEvent.setup()
    renderManager()
    await screen.findByText('研发')

    /** 清单当前次序（按行内编辑工作流按钮的 aria-label 读，跟视觉顺序一致） */
    const order = (): string[] =>
      screen
        .getAllByRole('button', { name: /^编辑工作流 / })
        .map((button) => button.getAttribute('aria-label')?.replace('编辑工作流 ', '') ?? '')

    expect(order()).toEqual(['研发', '写作', '发布'])

    // 首行拖到末行：占末行的位置，首尾都能拖（不再有禁用态）
    fireEvent.dragStart(screen.getByRole('button', { name: '拖动排序：工作流 研发' }))
    fireEvent.dragOver(screen.getByRole('button', { name: '拖动排序：工作流 发布' }))
    fireEvent.drop(screen.getByRole('button', { name: '拖动排序：工作流 发布' }))
    expect(order()).toEqual(['写作', '发布', '研发'])
    // 顺序落盘为整份 id 清单（渲染层偏好，不发命令、不改工作流定义）
    expect(window.localStorage.getItem(ENTITY_ORDER_STORAGE_KEYS.workflow)).toBe('["w2","w3","w1"]')
    expect(kernel.dispatched).toHaveLength(0)

    // 键盘兜底：抓手聚焦后 ↑ / ↓ 各挪一格
    await user.click(screen.getByRole('button', { name: '拖动排序：工作流 研发' }))
    await user.keyboard('{ArrowUp}')
    expect(order()).toEqual(['写作', '研发', '发布'])
    expect(window.localStorage.getItem(ENTITY_ORDER_STORAGE_KEYS.workflow)).toBe('["w2","w1","w3"]')

    await user.click(screen.getByRole('button', { name: '拖动排序：工作流 写作' }))
    await user.keyboard('{ArrowDown}')
    expect(order()).toEqual(['研发', '写作', '发布'])
    expect(window.localStorage.getItem(ENTITY_ORDER_STORAGE_KEYS.workflow)).toBe('["w1","w2","w3"]')

    // 首行按 ↑、末行按 ↓ 不动（对应方向回调不存在）
    await user.click(screen.getByRole('button', { name: '拖动排序：工作流 研发' }))
    await user.keyboard('{ArrowUp}')
    await user.click(screen.getByRole('button', { name: '拖动排序：工作流 发布' }))
    await user.keyboard('{ArrowDown}')
    expect(order()).toEqual(['研发', '写作', '发布'])
  })

  it('空清单显示空态；新建入口都走画布新建草稿回调', async () => {
    kernel.setView('workflows.all', undefined, [])
    const user = userEvent.setup()
    const { onCreateWorkflow } = renderManager()

    expect(await screen.findByText('还没有工作流')).toBeInTheDocument()
    expect(
      screen.getByText('工作流定义任务要经过哪些阶段；先建一个，才能新建任务和规则。'),
    ).toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: '新建工作流' })
    expect(trigger).toHaveAttribute('data-size', 'sm')
    expect(trigger).toHaveTextContent('新建工作流')

    await user.click(trigger)
    const menu = screen.getByRole('menu', { name: '新建工作流' })
    expect(menu).toHaveTextContent('SOP 模板')
    expect(screen.getByRole('menuitem', { name: '从空白新建工作流' })).toHaveTextContent(
      '内置四列，中间可加阶段',
    )
    for (const template of SOP_TEMPLATES) {
      const item = screen.getByRole('menuitem', { name: `使用模板 ${template.name}` })
      expect(item).toHaveTextContent(template.description)
      expect(item).toHaveTextContent(`${template.stages.length} 阶段`)
    }
    expect(kernel.dispatched).toHaveLength(0)

    await user.click(screen.getByRole('menuitem', { name: '从空白新建工作流' }))
    expect(onCreateWorkflow).toHaveBeenLastCalledWith()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '新建工作流' }))
    await user.click(screen.getByRole('menuitem', { name: `使用模板 ${SOP_TEMPLATES[0].name}` }))
    expect(onCreateWorkflow).toHaveBeenLastCalledWith(SOP_TEMPLATES[0].id)

    await user.click(screen.getByRole('button', { name: '新建第一个工作流' }))
    expect(onCreateWorkflow).toHaveBeenCalledTimes(3)
    expect(onCreateWorkflow).toHaveBeenLastCalledWith()
  })

  it('新建下拉可按 Esc 关闭：不回调、不 dispatch', async () => {
    kernel.setView('workflows.all', undefined, [])
    const user = userEvent.setup()
    const { onCreateWorkflow } = renderManager()
    await screen.findByText('还没有工作流')

    await user.click(screen.getByRole('button', { name: '新建工作流' }))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expect(onCreateWorkflow).not.toHaveBeenCalled()
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('删除工作流：先弹确认并写明连带范围，取消不发命令', async () => {
    kernel.setView('workflows.all', undefined, [wf('w1', '研发')])
    const user = userEvent.setup()
    renderManager()
    await screen.findByText('研发')

    await user.click(screen.getByRole('button', { name: '删除工作流 研发' }))
    const confirm = screen.getByRole('dialog', { name: '删除工作流' })
    expect(confirm).toHaveTextContent('会一并删除它的阶段、任务与执行记录')
    expect(kernel.dispatched).toHaveLength(0)

    await user.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('删除工作流：dispatch workflow.remove，成功后该行消失', async () => {
    let list = [wf('w1', '研发'), wf('w2', '写作')]
    kernel.setView('workflows.all', undefined, list)
    handleDispatch((command) => {
      if (command.type === 'workflow.remove') {
        list = list.filter((item) => item.id !== command.id)
        kernel.setView('workflows.all', undefined, list)
        return { facts: [], value: null }
      }
      return { facts: [], value: null }
    })
    const user = userEvent.setup()
    renderManager()
    expect(await screen.findByText('写作')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '删除工作流 写作' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除工作流' })).getByRole('button', {
        name: '删除',
      }),
    )
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({ type: 'workflow.remove', id: 'w2' })
    await waitFor(() => expect(screen.queryByText('写作')).not.toBeInTheDocument())
  })

  it('删除失败展示错误，行保留；非 Error 原因按字符串展示', async () => {
    kernel.setView('workflows.all', undefined, [wf('w1', '研发')])
    handleDispatch(() => Promise.reject(new Error('remove-fail')))
    const user = userEvent.setup()
    renderManager()
    await screen.findByText('研发')

    await user.click(screen.getByRole('button', { name: '删除工作流 研发' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除工作流' })).getByRole('button', {
        name: '删除',
      }),
    )
    // 写命令失败必须是可播报的 alert，并且能手动关掉
    expect(await screen.findByRole('alert')).toHaveTextContent('remove-fail')
    expect(screen.getByText('研发')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByText('remove-fail')).not.toBeInTheDocument()

    handleDispatch(() => Promise.reject('纯文本删除失败'))
    await user.click(screen.getByRole('button', { name: '删除工作流 研发' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除工作流' })).getByRole('button', {
        name: '删除',
      }),
    )
    expect(await screen.findByText('纯文本删除失败')).toBeInTheDocument()
  })

  it('工作流视图读取失败展示错误（不给关闭入口）', async () => {
    kernel.failView('workflows.all', undefined, 'wf-down')
    renderManager()
    expect(await screen.findByText('wf-down')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '关闭错误提示' })).not.toBeInTheDocument()
  })
})
