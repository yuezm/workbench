import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, WorkflowWithStages } from '@workbench/protocol/entities'
import type { AutomationRule, RuleRuns } from '@workbench/protocol/rules'
import { SchedulesManager } from '@workbench/client-app-ai-workflow/components/SchedulesManager'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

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

const workflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [],
}

const workflowCron: AutomationRule = {
  id: 'r-wf',
  name: '每日巡检',
  when: { cron: '0 9 * * *' },
  to: { workflowId: 'w1' },
  prompt: '巡检一下',
  enabled: true,
}

const agentCron: AutomationRule = {
  id: 'r-agent',
  name: '晚间总结',
  when: { cron: '0 18 * * *' },
  to: { agentId: 'a1' },
  prompt: '总结今天',
  enabled: true,
}

const lastRun = (over: Partial<RuleRuns['lastRun']> = {}): RuleRuns['lastRun'] => ({
  id: 'run-1',
  status: 'succeeded',
  taskId: null,
  conversationId: 'cv-1',
  output: '巡检正常',
  error: null,
  createdAt: '2026-12-29T01:00:00.000Z',
  startedAt: '2026-12-29T01:00:00.000Z',
  endedAt: '2026-12-29T01:01:00.000Z',
  ...over,
})

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

function seed(rules: AutomationRule[] = [workflowCron, agentCron], runs: RuleRuns[] = []): void {
  kernel.setView('rules.all', undefined, { version: 3, rules })
  kernel.setView('workflows.all', undefined, [workflow])
  kernel.setView('agents.all', undefined, [agent])
  kernel.setView('projects.all', undefined, [])
  kernel.setViewAnyParams('rules.next', [])
  kernel.setView('rules.runs', undefined, runs)
}

describe('SchedulesManager 最近运行与对话清理', () => {
  it('展示每条定时规则的最近运行状态、时间、输出摘要与错误', async () => {
    seed(
      [workflowCron, agentCron],
      [
        {
          ruleId: 'r-wf',
          lastRun: lastRun({
            id: 'run-wf',
            status: 'failed',
            taskId: 'tk-1',
            conversationId: null,
            output: '',
            error: '退出码 1',
            createdAt: '2026-12-29T00:00:00.000Z',
          }),
          conversationIds: [],
        },
        {
          ruleId: 'r-agent',
          lastRun: lastRun({ id: 'run-ag', output: '巡检正常' }),
          conversationIds: ['cv-1'],
        },
      ],
    )
    render(<SchedulesManager />)

    expect(await screen.findByText('每日巡检')).toBeInTheDocument()
    expect(screen.getByText(/最近运行 失败 · \d{2}-\d{2} \d{2}:\d{2}/)).toBeInTheDocument()
    expect(screen.getByText('错误：退出码 1')).toBeInTheDocument()
    expect(screen.getByText(/最近运行 成功 · \d{2}-\d{2} \d{2}:\d{2}/)).toBeInTheDocument()
    expect(screen.getByText('输出：巡检正常')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '清理执行对话 晚间总结' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '清理执行对话 每日巡检' })).not.toBeInTheDocument()
  })

  it('清理执行对话：先确认，取消不发命令，确认后逐个 chat.remove', async () => {
    seed(
      [workflowCron, agentCron],
      [
        {
          ruleId: 'r-agent',
          lastRun: lastRun(),
          conversationIds: ['cv-1', 'cv-2'],
        },
      ],
    )
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('晚间总结')

    await user.click(screen.getByRole('button', { name: '清理执行对话 晚间总结' }))
    const confirm = screen.getByRole('dialog', { name: '清理执行对话' })
    expect(confirm).toHaveTextContent('2 个执行对话')
    expect(kernel.dispatched).toHaveLength(0)
    await user.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(kernel.dispatched).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: '清理执行对话 晚间总结' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '清理执行对话' })).getByRole('button', {
        name: '删除',
      }),
    )
    await waitFor(() => expect(kernel.dispatched).toHaveLength(2))
    expect(kernel.dispatched).toMatchObject([
      { type: 'chat.remove', conversationId: 'cv-1' },
      { type: 'chat.remove', conversationId: 'cv-2' },
    ])
  })

  it('清理失败展示原因并停止后续清理', async () => {
    kernel.onDispatch((command) =>
      command.type === 'chat.remove'
        ? Promise.reject(new Error('对话删除失败'))
        : ({ facts: [], value: null } as never),
    )
    seed(
      [agentCron],
      [{ ruleId: 'r-agent', lastRun: lastRun(), conversationIds: ['cv-1', 'cv-2'] }],
    )
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('晚间总结')

    await user.click(screen.getByRole('button', { name: '清理执行对话 晚间总结' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '清理执行对话' })).getByRole('button', {
        name: '删除',
      }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('对话删除失败')
    expect(kernel.dispatched).toHaveLength(1)
  })

  it('删除定时任务时一并清理它的执行对话（先清对话再写回规则）', async () => {
    seed(
      [workflowCron, agentCron],
      [{ ruleId: 'r-agent', lastRun: lastRun(), conversationIds: ['cv-1', 'cv-2'] }],
    )
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('晚间总结')

    await user.click(screen.getByRole('button', { name: '删除定时任务 晚间总结' }))
    const confirm = screen.getByRole('dialog', { name: '删除定时任务' })
    expect(confirm).toHaveTextContent('定时任务「晚间总结」删除后不可撤销')
    expect(confirm).toHaveTextContent('2 个执行对话')
    await user.click(within(confirm).getByRole('button', { name: '删除' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(3))
    expect(kernel.dispatched).toMatchObject([
      { type: 'chat.remove', conversationId: 'cv-1' },
      { type: 'chat.remove', conversationId: 'cv-2' },
      { type: 'rules.replace', rules: [workflowCron] },
    ])
  })

  it('删除任务时清理对话失败：展示原因且不写回规则', async () => {
    kernel.onDispatch((command) =>
      command.type === 'chat.remove'
        ? Promise.reject(new Error('清理失败'))
        : ({ facts: [], value: null } as never),
    )
    seed(
      [agentCron],
      [{ ruleId: 'r-agent', lastRun: lastRun(), conversationIds: ['cv-1', 'cv-2'] }],
    )
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('晚间总结')

    await user.click(screen.getByRole('button', { name: '删除定时任务 晚间总结' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除定时任务' })).getByRole('button', {
        name: '删除',
      }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('清理失败')
    expect(kernel.dispatched).toHaveLength(1)
    expect(screen.getByRole('button', { name: '编辑定时任务 晚间总结' })).toBeInTheDocument()
  })

  it('下次触发每分钟刷新 now 参数并重取；rule.fired 失效后也重取', async () => {
    vi.useFakeTimers()
    try {
      seed([workflowCron], [])
      render(<SchedulesManager />)
      await act(async () => {
        await Promise.resolve()
      })
      const nextQueries = (): Array<{ view: string; params: unknown }> =>
        kernel.queries.filter((entry) => entry.view === 'rules.next')
      expect(nextQueries().length).toBeGreaterThan(0)
      const firstNow = (nextQueries().at(-1)?.params as { now: string }).now

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000)
      })
      expect(nextQueries().length).toBeGreaterThan(1)
      const secondNow = (nextQueries().at(-1)?.params as { now: string }).now
      expect(secondNow > firstNow).toBe(true)

      const beforeFired = nextQueries().length
      await act(async () => {
        kernel.pushFacts(['rule.fired'])
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(nextQueries().length).toBeGreaterThan(beforeFired)
    } finally {
      vi.useRealTimers()
    }
  })

  it('立即运行完成后刷新 now 并重查 rules.next', async () => {
    seed([workflowCron], [])
    const user = userEvent.setup()
    render(<SchedulesManager />)
    await screen.findByText('每日巡检')
    const before = kernel.queries.filter((entry) => entry.view === 'rules.next').length

    await user.click(screen.getByRole('button', { name: '立即运行 每日巡检' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({ type: 'rule.trigger', ruleId: 'r-wf' })
    await waitFor(() =>
      expect(kernel.queries.filter((entry) => entry.view === 'rules.next').length).toBeGreaterThan(
        before,
      ),
    )
  })
})
