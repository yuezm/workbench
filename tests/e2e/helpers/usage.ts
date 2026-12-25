import type { Page } from '@playwright/test'
import type { UsageAgentRow, UsageDailyRow } from '@workbench/protocol/views'

export const USAGE_DAILY: UsageDailyRow[] = [
  ['2026-11-08', 1200],
  ['2026-11-09', 4800],
  ['2026-11-10', 200],
  ['2026-11-11', 8000],
  ['2026-11-12', 3200],
  ['2026-11-13', 600],
  ['2026-11-14', 4000],
].map(([date, tokens]) => ({
  date: String(date),
  rounds: 1,
  inputTokens: Number(tokens),
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  missingTokens: 0,
}))

/** 智能体清单足够长，覆盖左卡片与右卡片高度不等的场景。 */
export const USAGE_BY_AGENT: UsageAgentRow[] = Array.from({ length: 5 }, (_, index) => ({
  agentId: `agent-${index}`,
  rounds: 2,
  inputTokens: 1000 * (index + 1),
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  missingTokens: 0,
}))

export interface UsageMock {
  daily?: UsageDailyRow[]
  byAgent?: UsageAgentRow[]
}

/** 拦截用量页的两个视图查询，其余请求原样放行。 */
export async function mockUsageViews(page: Page, data: UsageMock = {}): Promise<void> {
  const daily = data.daily ?? USAGE_DAILY
  const byAgent = data.byAgent ?? []
  await page.route('**/api/query', async (route) => {
    const body = route.request().postDataJSON() as { view?: string }
    if (body.view === 'usage.daily') {
      await route.fulfill({ json: { ok: true, value: daily } })
      return
    }
    if (body.view === 'usage.byAgent') {
      await route.fulfill({ json: { ok: true, value: byAgent } })
      return
    }
    await route.continue()
  })
}

export async function openUsagePage(page: Page): Promise<void> {
  await page.goto(new URL('/settings/usage', page.url()).toString())
}
