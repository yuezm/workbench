import { expect, test } from '@playwright/test'
import { launchApp, type LaunchedApp } from './helpers/launch'

let launched: LaunchedApp | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
})

const DAILY = [
  ['2026-11-08', 1200],
  ['2026-11-09', 4800],
  ['2026-11-10', 200],
  ['2026-11-11', 8000],
  ['2026-11-12', 3200],
  ['2026-11-13', 600],
  ['2026-11-14', 4000],
].map(([date, tokens]) => ({
  date,
  rounds: 1,
  inputTokens: tokens,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  missingTokens: 0,
}))

/** 右侧列表足够长，旧的两栏布局会把左侧卡片拉伸出一大片空白。 */
const BY_AGENT = Array.from({ length: 5 }, (_, index) => ({
  agentId: `agent-${index}`,
  rounds: 2,
  inputTokens: 1000 * (index + 1),
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  missingTokens: 0,
}))

test('用量布局：柱状图独占整行居中，在 KPI 下方、按智能体上方且贴合内容', async () => {
  launched = await launchApp()
  const { page } = launched
  await page.route('**/api/query', async (route) => {
    const body = route.request().postDataJSON() as { view?: string }
    if (body.view === 'usage.daily') {
      await route.fulfill({ json: { ok: true, value: DAILY } })
      return
    }
    if (body.view === 'usage.byAgent') {
      await route.fulfill({ json: { ok: true, value: BY_AGENT } })
      return
    }
    await route.continue()
  })
  await page.goto(new URL('/settings/usage', page.url()).toString())

  const chart = page.getByRole('img', { name: '每日 tokens 柱状图' })
  await expect(chart).toBeVisible()
  const chartSection = page.locator('section[aria-label="每日 tokens"]')
  const agentSection = page.locator('section[aria-label="按智能体"]')
  const kpiRow = page.getByText('已结束的轮次', { exact: true }).locator('xpath=../..')

  const [sectionBox, agentBox, chartBox, kpiBox] = await Promise.all([
    chartSection.boundingBox(),
    agentSection.boundingBox(),
    chart.boundingBox(),
    kpiRow.boundingBox(),
  ])
  if (sectionBox === null || agentBox === null || chartBox === null || kpiBox === null) {
    throw new Error('用量区域缺少布局尺寸')
  }

  // 独占整行：与 KPI 行、按智能体区域同宽
  expect(Math.abs(sectionBox.width - kpiBox.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(sectionBox.width - agentBox.width)).toBeLessThanOrEqual(1)
  // 纵向顺序：KPI → 每日 tokens → 按智能体
  expect(sectionBox.y).toBeGreaterThanOrEqual(kpiBox.y + kpiBox.height)
  expect(agentBox.y).toBeGreaterThanOrEqual(sectionBox.y + sectionBox.height)
  // 柱状图在卡片内水平居中
  const sectionCenter = sectionBox.x + sectionBox.width / 2
  const chartCenter = chartBox.x + chartBox.width / 2
  expect(Math.abs(chartCenter - sectionCenter)).toBeLessThanOrEqual(1)

  // 每根柱子与对应日期标签同轴居中
  const bars = await chart.locator('[data-slot="usage-bar"]').evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect()
      return rect.left + rect.width / 2
    }),
  )
  const labels = await chart
    .locator('span')
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()))
  expect(bars).toHaveLength(DAILY.length)
  expect(labels).toHaveLength(DAILY.length)
  for (const [index, barCenter] of bars.entries()) {
    const label = labels[index]
    if (label === undefined) throw new Error(`缺少第 ${index + 1} 个日期标签`)
    expect(Math.abs(barCenter - (label.left + label.width / 2))).toBeLessThanOrEqual(1)
  }

  // 卡片贴合图表内容：日期标签下方不留大片空白
  const sectionBottom = sectionBox.y + sectionBox.height
  const maxLabelBottom = Math.max(...labels.map((label) => label.bottom))
  expect(sectionBottom - maxLabelBottom).toBeLessThanOrEqual(32)
})
