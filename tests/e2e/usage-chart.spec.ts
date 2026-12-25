import { expect, test } from '@playwright/test'
import { launchApp, type LaunchedApp } from './helpers/launch'
import { mockUsageViews, openUsagePage, USAGE_DAILY } from './helpers/usage'

let launched: LaunchedApp | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
})

test('用量柱状图：柱高按最大值等比且不被日期标签挤压', async () => {
  launched = await launchApp()
  const { page } = launched
  await mockUsageViews(page)
  await openUsagePage(page)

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
  expect(boxes).toHaveLength(USAGE_DAILY.length)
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
