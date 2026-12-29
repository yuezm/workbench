import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { AutomationRule } from '@workbench/protocol/rules'
import { RuleDialog } from '@workbench/client-app-ai-workflow/components/RuleDialog'

describe('RuleDialog 智能体目标回填', () => {
  it('编辑智能体目标规则时工作流留空，选工作流后按工作流目标保存', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    render(
      <RuleDialog
        initial={{
          id: 'r1',
          name: '直接执行',
          when: { cron: '0 9 * * *' },
          to: { agentId: 'a1' },
          enabled: true,
        }}
        isNew={false}
        workflows={[
          {
            id: 'w1',
            name: '研发',
            description: '',
            createdAt: 't',
            stages: [],
          },
        ]}
        projects={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    expect(screen.getByRole('combobox', { name: '规则目标工作流' })).toHaveTextContent(
      '选择工作流',
    )
    await user.click(screen.getByRole('combobox', { name: '规则目标工作流' }))
    await user.click(await screen.findByRole('option', { name: '研发' }, { timeout: 5000 }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ to: { workflowId: 'w1' } })
  })
})
