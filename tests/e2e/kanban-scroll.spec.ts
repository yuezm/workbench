import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import { createTempUserDataDir, launchApp } from './helpers/launch'
import { seedKanbanScroll } from './helpers/seed-kanban-scroll'

interface Box {
  x: number
  width: number
  height: number
}

interface Measure {
  board: { clientHeight: number; scrollHeight: number; overflowY: string }
  tall: { scrollTop: number; scrollHeight: number; clientHeight: number; column: Box; card: Box }
  short: { scrollTop: number; scrollHeight: number; clientHeight: number; column: Box; card: Box }
}

function stageSelector(name: string): string {
  return `[role="group"][aria-label="阶段：${name}"]`
}

const MEASURE_SCRIPT = String.raw`
([tallName, shortName]) => {
  const box = (el) => {
    const rect = el.getBoundingClientRect()
    return { x: rect.x, width: rect.width, height: rect.height }
  }
  const read = (name) => {
    const column = document.querySelector('[role="group"][aria-label="阶段：' + name + '"]')
    if (column === null) throw new Error('找不到阶段列：' + name)
    const header = column.firstElementChild
    const scrollArea = column.lastElementChild
    if (header === null || scrollArea === null) throw new Error('阶段列结构异常：' + name)
    const card = scrollArea.querySelector('article')
    if (card === null) throw new Error('阶段列缺少卡片：' + name)
    return {
      scrollTop: scrollArea.scrollTop,
      scrollHeight: scrollArea.scrollHeight,
      clientHeight: scrollArea.clientHeight,
      column: box(column),
      card: box(card),
    }
  }
  const tallColumn = document.querySelector('[role="group"][aria-label="阶段：' + tallName + '"]')
  const board = tallColumn === null ? null : tallColumn.parentElement
  if (board === null) throw new Error('找不到看板滚动容器')
  return {
    board: {
      clientHeight: board.clientHeight,
      scrollHeight: board.scrollHeight,
      overflowY: getComputedStyle(board).overflowY,
    },
    tall: read(tallName),
    short: read(shortName),
  }
}
`

/** 读看板几何：页面滚动容器、两列各自的滚动区与卡片盒子。 */
async function measure(page: Page, tallStage: string, shortStage: string): Promise<Measure> {
  const script = `(${MEASURE_SCRIPT})(${JSON.stringify([tallStage, shortStage])})`
  return (await page.evaluate(script)) as Measure
}

test('看板：阶段列各自纵向滚动，滚动条不压缩列宽与卡片宽度', async () => {
  const userDataDir = createTempUserDataDir()
  const seed = await seedKanbanScroll(path.join(userDataDir, 'ai-workflow.db'))
  const launched = await launchApp({ userDataDir })
  try {
    const page = launched.page
    await page.setViewportSize({ width: 1100, height: 720 })
    await expect(page.getByRole('heading', { name: seed.workflowName })).toBeVisible()
    await expect(page.locator(`${stageSelector(seed.tallStage)} article`).first()).toBeVisible()

    const before = await measure(page, seed.tallStage, seed.shortStage)
    // 看板整体不再纵向滚动：只有堆高的那一列自己可滚
    expect(before.board.overflowY).toBe('hidden')
    expect(before.board.scrollHeight).toBeLessThanOrEqual(before.board.clientHeight + 1)
    expect(before.tall.scrollHeight).toBeGreaterThan(before.tall.clientHeight + 1)
    expect(before.short.scrollHeight).toBeLessThanOrEqual(before.short.clientHeight + 1)
    expect(before.tall.column.width).toBe(before.short.column.width)
    expect(before.tall.card.width).toBe(before.short.card.width)

    // 真实滚轮：移到长列上滚动，只动这一列
    const columnBox = await page.locator(stageSelector(seed.tallStage)).boundingBox()
    if (columnBox === null) throw new Error('长列不可见')
    await page.mouse.move(columnBox.x + columnBox.width / 2, columnBox.y + columnBox.height / 2)
    await page.mouse.wheel(0, 600)
    await expect
      .poll(async () => (await measure(page, seed.tallStage, seed.shortStage)).tall.scrollTop)
      .toBeGreaterThan(0)

    const after = await measure(page, seed.tallStage, seed.shortStage)
    expect(after.short.scrollTop).toBe(0)
    expect(after.board.scrollHeight).toBeLessThanOrEqual(after.board.clientHeight + 1)
    // 有滚动条和没有滚动条的列、滚动前后，列宽与卡片宽度都不变
    expect(after.tall.column.width).toBe(before.tall.column.width)
    expect(after.tall.card.width).toBe(before.tall.card.width)
    expect(after.tall.card.x).toBe(before.tall.card.x)
    expect(after.tall.card.width).toBe(after.short.card.width)
  } finally {
    await launched.close()
  }
})
