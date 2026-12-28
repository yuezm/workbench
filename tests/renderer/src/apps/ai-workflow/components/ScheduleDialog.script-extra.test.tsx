import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Runtime } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { ScheduleDialog } from '@workbench/client-app-ai-workflow/components/ScheduleDialog'
import { defaultScript } from '@workbench/client-app-ai-workflow/model/stage-script'

const runtime = (id: string, name: string): Runtime => ({
  id,
  name,
  executorKey: 'command',
  command: 'echo',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: 't',
  lastProbe: null,
})

describe('ScheduleDialog 脚本目标补充覆盖', () => {
  it('切换命令运行时、清空工作目录、空项目与旧脚本无超时均可保存', async () => {
    const onSubmit = vi.fn((_rule: AutomationRule): Promise<void> => Promise.resolve())
    const user = userEvent.setup()
    const initial: AutomationRule = {
      id: 'r-old-script',
      name: '旧脚本',
      when: { cron: '0 9 * * *' },
      to: {
        script: {
          ...defaultScript('rt-1'),
          cwd: 'D:/old',
          timeoutMs: null,
        },
      },
      enabled: true,
    }
    render(
      <ScheduleDialog
        initial={initial}
        isNew={false}
        workflows={[]}
        agents={[]}
        projects={[]}
        runtimes={[runtime('rt-1', '命令一'), runtime('rt-2', '命令二')]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    )

    await user.click(screen.getByRole('combobox', { name: '脚本运行时' }))
    await user.click(await screen.findByRole('option', { name: '命令二' }, { timeout: 5000 }))
    await user.clear(screen.getByLabelText('脚本工作目录'))
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0][0]).toEqual({
      id: 'r-old-script',
      name: '旧脚本',
      when: { cron: '0 9 * * *' },
      to: {
        script: {
          ...defaultScript('rt-2'),
          cwd: null,
          timeoutMs: null,
        },
      },
      enabled: true,
    })
  })
})
