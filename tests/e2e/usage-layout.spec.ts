import { expect, test, type Page } from '@playwright/test'
import { launchApp, type LaunchedApp } from './helpers/launch'
import { mockUsageViews, openUsagePage, USAGE_BY_AGENT, USAGE_DAILY } from './helpers/usage'

let launched: LaunchedApp | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
})

interface Box {
  x: number
  y: number
  width: number
  height: number
}

interface Edge {
  left: number
  right: number
  center: number
}

interface LayoutSnapshot {
  section: Box
  agent: Box
  kpi: Box
  chart: Box
  content: { left: number; right: number }
  bars: Edge[]
  labels: (Edge & { bottom: number })[]
}

const CONTENT_BOX_SCRIPT = String.raw`
(() => {
  const el = document.querySelector('section[aria-label="每日 tokens"]')
  if (!el) return null
  const rect = el.getBoundingClientRect()
  const style = getComputedStyle(el)
  const insetLeft =
    (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.paddingLeft) || 0)
  const insetRight =
    (parseFloat(style.borderRightWidth) || 0) + (parseFloat(style.paddingRight) || 0)
  return { left: rect.left + insetLeft, right: rect.right - insetRight }
})()
`

async function measureLayout(page: Page): Promise<LayoutSnapshot> {
  const chart = page.getByRole('img', { name: '每日 tokens 柱状图' })
  await expect(chart).toBeVisible()
  const chartSection = page.locator('section[aria-label="每日 tokens"]')
  const agentSection = page.locator('section[aria-label="按智能体"]')
  const kpiRow = page.getByText('已结束的轮次', { exact: true }).locator('xpath=../..')

  const [section, agent, kpi, chartBox] = await Promise.all([
    chartSection.boundingBox(),
    agentSection.boundingBox(),
    kpiRow.boundingBox(),
    chart.boundingBox(),
  ])
  if (section === null || agent === null || kpi === null || chartBox === null) {
    throw new Error('用量区域缺少布局尺寸')
  }

  const content = (await page.evaluate(CONTENT_BOX_SCRIPT)) as {
    left: number
    right: number
  } | null
  if (content === null) throw new Error('每日 tokens 卡片缺少内容区尺寸')

  const bars = await chart.locator('[data-slot="usage-bar"]').evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right, center: rect.left + rect.width / 2 }
    }),
  )
  const labels = await chart.locator('span').evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect()
      return {
        left: rect.left,
        right: rect.right,
        center: rect.left + rect.width / 2,
        bottom: rect.bottom,
      }
    }),
  )
  expect(bars).toHaveLength(USAGE_DAILY.length)
  expect(labels).toHaveLength(USAGE_DAILY.length)

  return { section, agent, kpi, chart: chartBox, content, bars, labels }
}

/** 柱子与日期标签同轴，柱群首末到卡片内容区左右边距对称，图区铺满卡片内容宽度。 */
function expectChartCentered(layout: LayoutSnapshot): void {
  const contentWidth = layout.content.right - layout.content.left
  expect(Math.abs(layout.chart.width - contentWidth)).toBeLessThanOrEqual(1)
  expect(
    Math.abs(layout.chart.x + layout.chart.width / 2 - (layout.content.left + contentWidth / 2)),
  ).toBeLessThanOrEqual(1)
  // 图表高度保持 h-36，不随布局改动加高
  expect(Math.abs(layout.chart.height - 144)).toBeLessThanOrEqual(1)
  // 柱群视觉居中：首根柱左缘与末根柱右缘到卡片内容区边距对称
  const first = layout.bars[0]
  const last = layout.bars.at(-1)
  if (first === undefined || last === undefined) throw new Error('缺少柱体')
  const leftMargin = first.left - layout.content.left
  const rightMargin = layout.content.right - last.right
  expect(leftMargin).toBeGreaterThan(0)
  expect(rightMargin).toBeGreaterThan(0)
  expect(Math.abs(leftMargin - rightMargin)).toBeLessThanOrEqual(2)

  // 每根柱子与对应日期标签同轴居中
  for (const [index, bar] of layout.bars.entries()) {
    const label = layout.labels[index]
    if (label === undefined) throw new Error(`缺少第 ${index + 1} 个日期标签`)
    expect(Math.abs(bar.center - label.center)).toBeLessThanOrEqual(1)
  }
}

test('用量布局（宽屏 1100px）：两栏并排、卡片贴合内容且柱群居中', async () => {
  launched = await launchApp()
  const { page } = launched
  await mockUsageViews(page, { byAgent: USAGE_BY_AGENT })
  await openUsagePage(page)

  const layout = await measureLayout(page)
  // 保留两栏：每日 tokens 在左、按智能体在右，两栏等宽且顶对齐
  expect(layout.agent.x).toBeGreaterThanOrEqual(layout.section.x + layout.section.width)
  expect(Math.abs(layout.section.width - layout.agent.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(layout.section.y - layout.agent.y)).toBeLessThanOrEqual(1)
  // KPI 行在卡片行上方，宽度占满内容区
  expect(layout.section.y).toBeGreaterThanOrEqual(layout.kpi.y + layout.kpi.height)
  expect(layout.kpi.width).toBeGreaterThan(layout.section.width)
  // 左卡片不随右侧长清单拉伸，高度贴合自身内容
  expect(layout.section.height).toBeLessThan(layout.agent.height)
  const maxLabelBottom = Math.max(...layout.labels.map((label) => label.bottom))
  expect(layout.section.y + layout.section.height - maxLabelBottom).toBeLessThanOrEqual(32)

  expectChartCentered(layout)
})

test('用量布局（窄屏 900px）：单列上下排，图表仍贴满卡片且柱群居中', async () => {
  launched = await launchApp()
  const { page } = launched
  await page.setViewportSize({ width: 900, height: 720 })
  await mockUsageViews(page, { byAgent: USAGE_BY_AGENT })
  await openUsagePage(page)

  const layout = await measureLayout(page)
  // 窄屏上下排：每日 tokens 在按智能体上方，两者占满内容宽度且等宽
  expect(layout.agent.y).toBeGreaterThanOrEqual(layout.section.y + layout.section.height)
  expect(Math.abs(layout.section.width - layout.kpi.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(layout.section.width - layout.agent.width)).toBeLessThanOrEqual(1)
  // 卡片同样贴合自身内容
  const maxLabelBottom = Math.max(...layout.labels.map((label) => label.bottom))
  expect(layout.section.y + layout.section.height - maxLabelBottom).toBeLessThanOrEqual(32)

  expectChartCentered(layout)
})
