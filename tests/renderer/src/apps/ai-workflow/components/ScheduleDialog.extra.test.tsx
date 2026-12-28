import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { ScheduleDialog } from '@workbench/client-app-ai-workflow/components/ScheduleDialog'

const cronRule: AutomationRule = {
  id: 'r1',
  name: '早报',
  when: { cron: '0 9 * * *' },
  to: { workflowId: 'w1' },
  enabled: true,
}

describe('ScheduleDialog 关闭出口', () => {
  it('Esc 关闭走 onCancel', async () => {
    const onCancel = vi.fn()
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={cronRule}
        isNew={false}
        workflows={[]}
        agents={[]}
        projects={[]}
        onSubmit={() => Promise.resolve()}
        onCancel={onCancel}
      />,
    )

    await user.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalled()
  })
})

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

describe('ScheduleDialog 其余分支', () => {
  it('编辑智能体目标且不选工作区：目标不带 projectId', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={{
          id: 'r2',
          name: '直接执行',
          when: { cron: '0 9 * * *' },
          to: { agentId: 'a1' },
          enabled: true,
        }}
        isNew={false}
        workflows={[]}
        agents={[agent]}
        projects={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ to: { agentId: 'a1' } })
    expect(onSubmit.mock.calls[0][0].to).not.toHaveProperty('projectId')
  })

  it('非 Error 的保存失败按字符串展示', async () => {
    const onSubmit = vi.fn(() => Promise.reject('桥接断开'))
    const user = userEvent.setup()
    render(
      <ScheduleDialog
        initial={cronRule}
        isNew={false}
        workflows={[]}
        agents={[agent]}
        projects={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('桥接断开')).toBeInTheDocument()
  })
})
