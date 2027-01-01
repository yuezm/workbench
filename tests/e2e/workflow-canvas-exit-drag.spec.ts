import { expect, test, type Locator, type Page } from '@playwright/test'
import { DatabaseSync } from 'node:sqlite'
import { launchApp, type LaunchedApp } from './helpers/launch'

let launched: LaunchedApp | undefined
let page: Page

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
})

function workflowCount(dbPath: string, name: string): number {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    const row = db.prepare('SELECT COUNT(*) AS n FROM workflows WHERE name = ?').get(name) as {
      n: number
    }
    return row.n
  } finally {
    db.close()
  }
}

function card(name: string): Locator {
  return page.locator(`[data-stage-card][data-stage-name="${name}"]`)
}

function edge(id: string): Locator {
  return page.locator(`[data-edge-id="${id}"]`)
}

function sourceHandle(stage: string, guard: string): Locator {
  return page.getByLabel(`${stage} ${guard}出口`, { exact: true })
}

async function centerOf(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox()
  if (box === null) throw new Error('target has no bounding box')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function dragExit(
  stage: string,
  guard: string,
  end: { x: number; y: number },
  options: { escape?: boolean } = {},
): Promise<void> {
  const start = await centerOf(sourceHandle(stage, guard))
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + 12, start.y + 6, { steps: 4 })
  await page.mouse.move(end.x, end.y, { steps: 10 })
  if (options.escape === true) await page.keyboard.press('Escape')
  await page.mouse.up()
}

async function blankPoint(): Promise<{ x: number; y: number }> {
  const box = await page.getByRole('region', { name: '阶段画布' }).boundingBox()
  if (box === null) throw new Error('canvas has no bounding box')
  for (const [fx, fy] of [
    [0.5, 0.82],
    [0.15, 0.82],
    [0.85, 0.82],
    [0.5, 0.12],
    [0.1, 0.5],
  ] as const) {
    const x = box.x + box.width * fx
    const y = box.y + box.height * fy
    const ok = (await page.evaluate(`(() => {
      const el = document.elementFromPoint(${x}, ${y})
      return (
        el !== null &&
        el.closest('[data-stage-card],[data-terminal-node]') === null &&
        el.closest('.react-flow__handle') === null &&
        el.closest('[aria-label="阶段画布"]') !== null
      )
    })()`)) as unknown as boolean
    if (ok) return { x, y }
  }
  throw new Error('没有找到画布空白落点')
}

async function zoomOutToShowTerminal(): Promise<void> {
  const canvas = page.getByRole('region', { name: '阶段画布' })
  const canvasBox = await canvas.boundingBox()
  if (canvasBox === null) throw new Error('canvas has no bounding box')
  const terminal = page.locator('[data-terminal-node]')
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const box = await terminal.boundingBox()
    if (
      box !== null &&
      box.x >= canvasBox.x &&
      box.x + box.width <= canvasBox.x + canvasBox.width &&
      box.y >= canvasBox.y &&
      box.y + box.height <= canvasBox.y + canvasBox.height
    ) {
      return
    }
    const point = await blankPoint()
    await page.mouse.move(point.x, point.y)
    await page.mouse.wheel(0, 400)
    await page.waitForTimeout(80)
  }
  throw new Error('滚动缩放后终端仍不在画布可见范围内')
}

async function stageOrder(): Promise<string[]> {
  return (await page.evaluate(
    `Array.from(document.querySelectorAll('[data-stage-card]')).map((node) => node.dataset.stageName || '')`,
  )) as unknown as string[]
}

test('画布拖线配置出口：跳转/覆盖/等待/归档/自指无效/Esc 取消与下拉双向同步', async () => {
  test.setTimeout(180_000)
  launched = await launchApp()
  page = launched.page
  await page.setViewportSize({ width: 1600, height: 900 })

  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '工作流', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/workflows$/)
  await page.getByRole('button', { name: '新建工作流' }).click()
  await page.getByRole('menuitem', { name: '从空白新建工作流' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows\/new$/)

  await page.getByLabel('工作流名称').fill('出口拖线流程')
  const toolbar = page.getByRole('toolbar', { name: '画布工具条' })
  for (const [name, index] of [
    ['写代码', 2],
    ['评审', 3],
  ] as const) {
    await toolbar.getByRole('button', { name: '添加阶段' }).click()
    await page.getByLabel(`阶段${index}名称`).fill(name)
    await page.getByRole('combobox', { name: `阶段${index}类型` }).click()
    await page.getByRole('option', { name: '智能体', exact: true }).click()
  }
  await expect(card('写代码')).toBeVisible()
  await expect(card('评审')).toBeVisible()
  // 新加阶段会选中最后一张，先切回写代码看属性面板
  await page.getByRole('button', { name: '阶段 写代码，智能体', exact: true }).click()

  const orderBefore = await stageOrder()
  const storageBefore = await page.evaluate(() =>
    JSON.stringify(Object.entries(localStorage).sort()),
  )
  // 初始：写代码完成/出错都是默认虚线
  await expect(edge('stage:1:done')).toContainText('默认：下一阶段')
  await expect(edge('stage:1:done')).toHaveAttribute('data-edge-dashed', 'true')
  await expect(edge('stage:1:errored')).toContainText('默认：已阻塞')
  await expect(page.getByLabel('阶段2名称')).toHaveValue('写代码')
  expect(workflowCount(launched.dbPath, '出口拖线流程')).toBe(0)

  // 拖到评审卡片：设 goto，显式实线替代默认虚线，属性面板同步；松手补发的点击不切走选中
  await dragExit('写代码', '完成', await centerOf(card('评审')))
  await expect(edge('stage:1:done')).toContainText('完成 → 评审')
  await expect(edge('stage:1:done')).toHaveAttribute('data-edge-dashed', 'false')
  await expect(
    page.locator('[data-edge-id="stage:1:done"][data-edge-kind="default-success"]'),
  ).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: '阶段2完成时去向' })).toContainText(
    '进入指定阶段',
  )
  await expect(page.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toContainText('评审')
  await expect(page.getByLabel('阶段2名称')).toHaveValue('写代码')
  await expect(edge('stage:1:errored')).toContainText('默认：已阻塞')

  // 再拖到已完成卡片：覆盖原目标并就地提示
  await dragExit('写代码', '完成', await centerOf(card('已完成')))
  await expect(edge('stage:1:done')).toContainText('完成 → 已完成')
  await expect(card('写代码').getByText('已覆盖原目标「评审」')).toBeVisible()
  await expect(page.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toContainText('已完成')

  // 拖出错到画布空白：设显式等待，不画线，手柄旁出等待标签
  await dragExit('写代码', '出错', await blankPoint())
  await expect(card('写代码').getByText('停在这里等人')).toBeVisible()
  await expect(edge('stage:1:errored')).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: '阶段2出错时去向' })).toContainText(
    '停在这里等人',
  )
  // 不同触发键互不覆盖
  await expect(edge('stage:1:done')).toContainText('完成 → 已完成')

  // 拖评审完成出口到「结束并归档」终端：画到终端的箭头
  await zoomOutToShowTerminal()
  await dragExit('评审', '完成', await centerOf(page.locator('[data-terminal-node]')))
  await expect(edge('stage:2:done')).toContainText('完成 → 结束并归档')
  await expect(edge('stage:2:done')).toHaveAttribute('data-edge-kind', 'close')
  await expect(edge('stage:2:done')).toHaveAttribute('data-edge-dashed', 'false')

  // 拖到本阶段：不生效并就地提示自指无效
  await dragExit('写代码', '完成', await centerOf(card('写代码')))
  await expect(card('写代码').getByText('自指无效：不能把出口指向本阶段')).toBeVisible()
  await expect(edge('stage:1:done')).toContainText('完成 → 已完成')
  await expect(page.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toContainText('已完成')

  // 拖到其他位置（画布外阶段列表）：取消，不改草稿，也不留提示
  await dragExit(
    '写代码',
    '完成',
    await centerOf(
      page.getByRole('complementary', { name: '阶段列表侧栏' }).getByText('阶段', { exact: true }),
    ),
  )
  await expect(edge('stage:1:done')).toContainText('完成 → 已完成')
  await expect(card('写代码').getByText('自指无效：不能把出口指向本阶段')).toHaveCount(0)

  // 拖到卡片途中按 Esc 取消：不改草稿，保持选中
  await dragExit('写代码', '出错', await centerOf(card('评审')), { escape: true })
  await expect(card('写代码').getByText('停在这里等人')).toBeVisible()
  await expect(edge('stage:1:errored')).toHaveCount(0)
  await expect(edge('stage:1:done')).toContainText('完成 → 已完成')
  await expect(page.getByLabel('阶段2名称')).toHaveValue('写代码')

  // 属性面板把完成选回默认：清除显式配置，恢复默认虚线，不影响出错等待
  await page.getByRole('combobox', { name: '阶段2完成时去向' }).click()
  await page.getByRole('option', { name: '默认（下一阶段）' }).click()
  await expect(edge('stage:1:done')).toContainText('默认：下一阶段')
  await expect(edge('stage:1:done')).toHaveAttribute('data-edge-kind', 'default-success')
  await expect(edge('stage:1:done')).toHaveAttribute('data-edge-dashed', 'true')
  await expect(card('写代码').getByText('停在这里等人')).toBeVisible()
  await expect(edge('stage:2:done')).toContainText('完成 → 结束并归档')

  // 出错也选回默认：等待标签消失，恢复默认失败虚线
  await page.getByRole('combobox', { name: '阶段2出错时去向' }).click()
  await page.getByRole('option', { name: '默认（进入已阻塞）' }).click()
  await expect(card('写代码').getByText('停在这里等人')).toHaveCount(0)
  await expect(edge('stage:1:errored')).toContainText('默认：已阻塞')
  await expect(edge('stage:1:errored')).toHaveAttribute('data-edge-dashed', 'true')
  await expect(edge('stage:1:errored')).toHaveAttribute('data-edge-kind', 'default-failure')

  // 全程只改本地草稿：未落库、未写入 localStorage 坐标、阶段顺序不变
  expect(workflowCount(launched.dbPath, '出口拖线流程')).toBe(0)
  expect(await stageOrder()).toEqual(orderBefore)
  expect(await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))).toBe(
    storageBefore,
  )
})
