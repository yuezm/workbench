import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import { createTempUserDataDir, launchApp } from './helpers/launch'
import { seedKanbanScroll } from './helpers/seed-kanban-scroll'

/** 落在看板右缘 52px 处：浏览器原生的拖拽自动滚动只在更贴边的窄带触发 */
const EDGE_INSET = 52

function stageSelector(name: string): string {
  return `[role="group"][aria-label="阶段：${name}"]`
}

interface BoardMetrics {
  scrollLeft: number
  maxScrollLeft: number
  box: { x: number; y: number; width: number; height: number }
}

async function readBoard(page: Page): Promise<BoardMetrics> {
  return page.locator('[data-board-scroller]').evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return {
      scrollLeft: el.scrollLeft,
      maxScrollLeft: el.scrollWidth - el.clientWidth,
      box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    }
  })
}

test('看板：拖动卡片贴近左右边缘时自动横向滚动，待办卡片可直接拖到最右的已取消', async () => {
  const userDataDir = createTempUserDataDir()
  const seed = await seedKanbanScroll(path.join(userDataDir, 'ai-workflow.db'), { tallCount: 1 })
  const launched = await launchApp({ userDataDir })
  try {
    const page = launched.page
    await page.setViewportSize({ width: 1100, height: 720 })
    await expect(page.getByRole('heading', { name: seed.workflowName })).toBeVisible()
    const todoCard = page.getByRole('button', { name: '任务：待办卡片 01' })
    await expect(todoCard).toBeVisible()

    const initial = await readBoard(page)
    expect(initial.scrollLeft).toBe(0)
    expect(initial.maxScrollLeft).toBeGreaterThan(0)
    const cancelledOffscreen = await page
      .locator(stageSelector('已取消'))
      .evaluate(
        (el, boardRight) => el.getBoundingClientRect().left >= boardRight,
        initial.box.x + initial.box.width,
      )
    expect(cancelledOffscreen).toBe(true)

    const cardBox = await todoCard.boundingBox()
    if (cardBox === null) throw new Error('待办卡片不可见')
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(cardBox.x + cardBox.width / 2 + 12, cardBox.y + cardBox.height / 2, {
      steps: 4,
    })
    await expect(page.getByText('松手归档')).toBeVisible()

    // 指针停在右缘内侧但不贴最边，持续按住即可看到看板自动向右滚动
    await page.mouse.move(
      initial.box.x + initial.box.width - EDGE_INSET,
      initial.box.y + initial.box.height / 2,
      { steps: 8 },
    )
    await expect
      .poll(async () => (await readBoard(page)).scrollLeft, { timeout: 10_000 })
      .toBeGreaterThan(0)
    await expect
      .poll(
        async () => {
          const state = await readBoard(page)
          return state.maxScrollLeft - state.scrollLeft
        },
        { timeout: 10_000 },
      )
      .toBeLessThanOrEqual(1)

    const cancelled = page.locator(stageSelector('已取消'))
    await expect(cancelled).toBeVisible()
    const cancelledBox = await cancelled.boundingBox()
    if (cancelledBox === null) throw new Error('已取消阶段列不可见')
    await page.mouse.move(cancelledBox.x + cancelledBox.width / 2, cancelledBox.y + 80, {
      steps: 8,
    })
    await page.mouse.up()
    const movedCancelled = cancelled.getByRole('button', { name: '任务：待办卡片 01' })
    await expect(movedCancelled).toBeVisible()

    // 反向：按住已取消里的卡片贴近左缘，看板自动滚回首列后可直接落回待办
    const movedBox = await movedCancelled.boundingBox()
    if (movedBox === null) throw new Error('已取消里的卡片不可见')
    await page.mouse.move(movedBox.x + movedBox.width / 2, movedBox.y + movedBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(movedBox.x + movedBox.width / 2 - 12, movedBox.y + movedBox.height / 2, {
      steps: 4,
    })
    await expect(page.getByText('松手归档')).toBeVisible()
    const beforeReturn = await readBoard(page)
    await page.mouse.move(
      beforeReturn.box.x + EDGE_INSET,
      beforeReturn.box.y + beforeReturn.box.height / 2,
      {
        steps: 8,
      },
    )
    await expect
      .poll(async () => (await readBoard(page)).scrollLeft, { timeout: 10_000 })
      .toBeLessThanOrEqual(1)
    const todo = page.locator(stageSelector('待办'))
    const todoBox = await todo.boundingBox()
    if (todoBox === null) throw new Error('待办阶段列不可见')
    await page.mouse.move(todoBox.x + todoBox.width / 2, todoBox.y + 80, { steps: 8 })
    await page.mouse.up()
    await expect(todo.getByRole('button', { name: '任务：待办卡片 01' })).toBeVisible()
  } finally {
    await launched.close()
  }
})

test('看板：贴右缘自动滚到位后指针不动直接松手，落入指针下的已取消且高亮已同步', async () => {
  const userDataDir = createTempUserDataDir()
  const seed = await seedKanbanScroll(path.join(userDataDir, 'ai-workflow.db'), { tallCount: 1 })
  const launched = await launchApp({ userDataDir })
  try {
    const page = launched.page
    await page.setViewportSize({ width: 1100, height: 720 })
    await expect(page.getByRole('heading', { name: seed.workflowName })).toBeVisible()
    const todoCard = page.getByRole('button', { name: '任务：待办卡片 01' })
    await expect(todoCard).toBeVisible()

    const initial = await readBoard(page)
    const cardBox = await todoCard.boundingBox()
    if (cardBox === null) throw new Error('待办卡片不可见')
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(cardBox.x + cardBox.width / 2 + 12, cardBox.y + cardBox.height / 2, {
      steps: 4,
    })
    await expect(page.getByText('松手归档')).toBeVisible()

    await page.mouse.move(
      initial.box.x + initial.box.width - EDGE_INSET,
      initial.box.y + initial.box.height / 2,
      { steps: 8 },
    )
    await expect
      .poll(
        async () => {
          const state = await readBoard(page)
          return state.maxScrollLeft - state.scrollLeft
        },
        { timeout: 10_000 },
      )
      .toBeLessThanOrEqual(1)

    // 指针保持不动：落点高亮必须已切到指针当前所在阶段，松手也直接落入该列
    const cancelled = page.locator(stageSelector('已取消'))
    await expect(cancelled).toHaveClass(/border-primary\/50/)
    await page.mouse.up()
    await expect(cancelled.getByRole('button', { name: '任务：待办卡片 01' })).toBeVisible()
  } finally {
    await launched.close()
  }
})
