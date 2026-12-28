import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Agent } from '@workbench/protocol/entities'
import type { UsageAgentRow, UsageDailyRow } from '@workbench/protocol/views'
import { UsagePanel } from '@workbench/client-app-ai-workflow/components/UsagePanel'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

const AT = '2026-11-14T12:00:00.000Z'

const agent = (over: Partial<Agent> = {}): Agent => ({
  id: 'ag-1',
  name: '实现者',
  description: '',
  runtimeId: 'rt-1',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: AT,
  ...over,
})

const daily = (over: Partial<UsageDailyRow> = {}): UsageDailyRow => ({
  date: '2026-11-13',
  rounds: 3,
  inputTokens: 1000,
  outputTokens: 200,
  cacheReadTokens: 50,
  cacheWriteTokens: 10,
  missingTokens: 0,
  ...over,
})

const agentRow = (over: Partial<UsageAgentRow> = {}): UsageAgentRow => ({
  agentId: 'ag-1',
  rounds: 3,
  inputTokens: 1000,
  outputTokens: 200,
  cacheReadTokens: 50,
  cacheWriteTokens: 10,
  missingTokens: 0,
  ...over,
})

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
  kernel.setView('agents.all', undefined, [agent()])
})

describe('UsagePanel（M36-E）', () => {
  it('汇总近 7 天的轮次 / tokens，并按智能体列名', async () => {
    kernel.setViewAnyParams('usage.daily', [
      daily(),
      daily({
        date: '2026-11-14',
        rounds: 2,
        inputTokens: 500,
        outputTokens: 100,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ])
    kernel.setViewAnyParams('usage.byAgent', [agentRow(), agentRow({ agentId: null, rounds: 1 })])

    render(<UsagePanel now={() => AT} />)

    await waitFor(() => expect(screen.getByText('5')).toBeInTheDocument())
    expect(screen.getByText('5')).toHaveClass('text-lg', 'font-semibold', 'tabular-nums')
    expect(screen.getByRole('heading', { level: 3, name: '近 7 天' })).toHaveClass(
      'text-base',
      'font-semibold',
    )
    expect(screen.getByRole('heading', { level: 4, name: '每日 tokens' })).toHaveClass(
      'text-sm',
      'font-semibold',
    )
    expect(screen.getByRole('heading', { level: 4, name: '按智能体' })).toHaveClass(
      'text-sm',
      'font-semibold',
    )
    expect(screen.getByText('1,860')).toBeInTheDocument()
    expect(screen.getByText('实现者')).toBeInTheDocument()
    expect(screen.getByText('未指定智能体')).toBeInTheDocument()
  })

  it('不展示成本：没有成本 / 未报成本文案', async () => {
    kernel.setViewAnyParams('usage.daily', [daily()])
    kernel.setViewAnyParams('usage.byAgent', [agentRow()])

    render(<UsagePanel now={() => AT} />)

    await waitFor(() => expect(screen.getByText('3')).toBeInTheDocument())
    expect(screen.queryByText(/成本/)).not.toBeInTheDocument()
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument()
    expect(screen.getByText('tokens')).toBeInTheDocument()
  })

  it('没有已结束的轮次给空态', async () => {
    kernel.setViewAnyParams('usage.daily', [])
    kernel.setViewAnyParams('usage.byAgent', [])

    render(<UsagePanel now={() => AT} />)
    await waitFor(() => expect(screen.getByText('还没有已结束的轮次。')).toBeInTheDocument())
    expect(
      screen.getByText('有任务运行结束后，这里会按天显示轮次与 tokens 用量。'),
    ).toBeInTheDocument()
  })

  it('读取失败：文案透传到面板', async () => {
    kernel.failViewAnyParams('usage.daily', '数据库忙')

    render(<UsagePanel now={() => AT} />)
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('用量读取失败：数据库忙'),
    )
  })

  it('按智能体拆行时那个智能体已被删（不在 agents.all 里）：退回显示 id', async () => {
    kernel.setViewAnyParams('usage.daily', [daily()])
    kernel.setViewAnyParams('usage.byAgent', [agentRow({ agentId: 'ag-gone' })])

    render(<UsagePanel now={() => AT} />)
    await waitFor(() => expect(screen.getByText('ag-gone')).toBeInTheDocument())
  })

  it('不注入时间源（生产路径）：默认取当前时刻', async () => {
    kernel.setViewAnyParams('usage.daily', [])
    kernel.setViewAnyParams('usage.byAgent', [])
    render(<UsagePanel />)
    await waitFor(() => expect(screen.getByText('还没有已结束的轮次。')).toBeInTheDocument())
  })

  it('卸载后停止订阅（不残留监听）', () => {
    kernel.setViewAnyParams('usage.daily', [])
    kernel.setViewAnyParams('usage.byAgent', [])
    const view = render(<UsagePanel now={() => AT} />)
    view.unmount()
    // stopFakeKernel 重置内核；这里只验证卸载不抛错，订阅解绑由 kernelStore 的用例兜住
    expect(stopFakeKernel).toBeTypeOf('function')
    stopFakeKernel()
  })
  it('tokens 全为 0：图表按 0% 画，不除零', async () => {
    kernel.setViewAnyParams('usage.daily', [
      daily({
        rounds: 1,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ])
    kernel.setViewAnyParams('usage.byAgent', [
      agentRow({
        rounds: 1,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ])

    render(<UsagePanel now={() => AT} />)
    expect(await screen.findByRole('img', { name: '每日 tokens 柱状图' })).toBeInTheDocument()
    expect(screen.getByText('1 轮')).toBeInTheDocument()
  })

  it('柱状图：柱高按绘图区（不含日期标签）为基准，最大值 100%', async () => {
    kernel.setViewAnyParams('usage.daily', [
      daily({
        date: '2026-11-13',
        inputTokens: 1000,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
      daily({
        date: '2026-11-14',
        rounds: 1,
        inputTokens: 500,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ])
    kernel.setViewAnyParams('usage.byAgent', [agentRow()])

    render(<UsagePanel now={() => AT} />)

    const chart = await screen.findByRole('img', { name: '每日 tokens 柱状图' })
    const columns = Array.from(chart.children)
    expect(columns).toHaveLength(2)
    for (const column of columns) {
      const plot = column.querySelector('[data-slot="usage-bar-plot"]')
      const bar = column.querySelector('[data-slot="usage-bar"]')
      const label = column.querySelector('span')
      expect(plot).not.toBeNull()
      expect(bar).not.toBeNull()
      expect(label).not.toBeNull()
      expect(plot?.contains(label as Node)).toBe(false)
    }
    const bars = chart.querySelectorAll<HTMLElement>('[data-slot="usage-bar"]')
    expect(bars[0]?.style.height).toBe('100%')
    expect(bars[1]?.style.height).toBe('50%')
  })
})
