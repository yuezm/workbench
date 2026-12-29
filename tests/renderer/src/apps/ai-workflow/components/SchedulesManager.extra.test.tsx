import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SchedulesManager } from '@workbench/client-app-ai-workflow/components/SchedulesManager'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

describe('SchedulesManager 覆盖分支', () => {
  it('没有工作流也没有智能体时仍可打开新建弹窗并显示目标校验', async () => {
    kernel.setView('rules.all', undefined, { version: 0, rules: [] })
    kernel.setView('workflows.all', undefined, [])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('projects.all', undefined, [])
    kernel.setViewAnyParams('rules.next', [])
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('暂无定时任务')

    await user.click(screen.getByRole('button', { name: '新建定时任务' }))
    expect(
      await screen.findByText('先建工作流或智能体：定时任务需要一个执行目标。'),
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText('定时任务名称'), '无目标')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('请选择目标智能体')).toBeInTheDocument()
  })

  it('非 Error 的拒绝按字符串展示', async () => {
    kernel.onDispatch(() => Promise.reject('桥接断开'))
    kernel.setView('rules.all', undefined, {
      version: 1,
      rules: [
        {
          id: 'r1',
          name: '巡检',
          when: { cron: '0 9 * * *' },
          to: { workflowId: 'w1' },
          enabled: true,
        },
      ],
    })
    kernel.setView('workflows.all', undefined, [])
    kernel.setView('agents.all', undefined, [])
    kernel.setView('projects.all', undefined, [])
    kernel.setViewAnyParams('rules.next', [])
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('巡检')

    await user.click(screen.getByLabelText('启用定时任务 巡检'))
    expect(await screen.findByRole('alert')).toHaveTextContent('桥接断开')
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
  })
})
