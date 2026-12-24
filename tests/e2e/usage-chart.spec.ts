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

test('用量柱状图：柱高按最大值等比且不被日期标签挤压', async () => {
  launched = await launchApp()
  const { page } = launched
  await page.route('**/api/query', async (route) => {
    const body = route.request().postDataJSON() as { view?: string }
    if (body.view === 'usage.daily') {
      await route.fulfill({ json: { ok: true, value: DAILY } })
      return
    }
    if (body.view === 'usage.byAgent') {
      await route.fulfill({ json: { ok: true, value: [] } })
      return
    }
    await route.continue()
  })
  await page.goto(new URL('/settings/usage', page.url()).toString())

  const chart = page.getByRole('img', { name: '每日 tokens 柱状图' })
  await expect(chart).toBeVisible()

  const chartBox = await chart.boundingBox()
  if (chartBox === null) throw new Error('柱状图没有布局尺寸')
  const boxes = await chart.locator('[data-slot="usage-bar"]').evaluateAll((bars) =>
    bars.map((bar) => {
      const rect = bar.getBoundingClientRect()
      return {
        top: rect.top,
        bottom: rect.bottom,
        height: rect.height,
        percent: Number.parseFloat(bar.style.height),
      }
    }),
  )
  expect(boxes).toHaveLength(DAILY.length)
  const maxBar = Math.max(...boxes.map((box) => box.height))
  expect(maxBar).toBeGreaterThan(0)
  for (const box of boxes) {
    expect(box.height / maxBar).toBeCloseTo(box.percent / 100, 2)
  }
  // 柱底在同一基线，柱顶不超出图表；日期标签在柱子下方
  const bottoms = boxes.map((box) => box.bottom)
  expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThanOrEqual(1)
  expect(Math.min(...boxes.map((box) => box.top))).toBeGreaterThanOrEqual(chartBox.y - 0.5)
  const labelTops = await chart
    .locator('span')
    .evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect().top))
  expect(Math.min(...labelTops)).toBeGreaterThanOrEqual(Math.max(...bottoms) - 0.5)
})
