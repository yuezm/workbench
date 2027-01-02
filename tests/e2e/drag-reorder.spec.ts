import { expect, test, type Page } from '@playwright/test'
import { launchApp, type LaunchedApp } from './helpers/launch'

let launched: LaunchedApp
let page: Page

test.beforeEach(async () => {
  launched = await launchApp()
  page = launched.page
})

test.afterEach(async () => {
  await launched.close()
})

/** 进设置 → 工作流，建一条只有四个内置阶段的工作流（顺序偏好才有东西可拖） */
async function createWorkflow(name: string): Promise<void> {
  await page.getByRole('button', { name: '新建工作流' }).click()
  await page.getByRole('menuitem', { name: '从空白新建工作流' }).click()
  // 空白草稿默认选中内置待办：按 Esc 取消选中，右侧显示工作流设置
  await page.keyboard.press('Escape')
  await page.getByLabel('工作流名称').fill(name)
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows\/(?!new(?:\?|$))[^/?]+$/)
  await page.getByRole('button', { name: '返回工作流' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows$/)
}

/** 清单当前次序（按行内编辑按钮的无障碍名读，跟视觉顺序一致） */
async function listOrder(): Promise<string[]> {
  return page
    .getByRole('button', { name: /^编辑工作流 / })
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('aria-label')?.replace('编辑工作流 ', '') ?? ''),
    )
}

/** jsdom 只能证明事件接线，拖拽排序须用真实鼠标验证落点与跨刷新持久化。 */
test('设置 → 工作流：整行拖拽调顺序，松手后占位并跨刷新保留', async () => {
  await page.getByRole('button', { name: '看板' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '工作流', exact: true }).click()

  await createWorkflow('甲流')
  await createWorkflow('乙流')
  await expect.poll(listOrder).toEqual(['甲流', '乙流'])

  // 从抓手拖到另一行：抓手在行内，拖拽由整行的 draggable 接管
  await page
    .getByRole('button', { name: '拖动排序：工作流 甲流' })
    .dragTo(page.getByRole('button', { name: '拖动排序：工作流 乙流' }))
  await expect.poll(listOrder).toEqual(['乙流', '甲流'])

  // 顺序是渲染层偏好（localStorage）：刷新仍停在设置 → 工作流，次序仍在
  await page.reload()
  await expect(page).toHaveURL(/\/settings\/workflows$/)
  await expect(page.getByRole('heading', { name: '工作流', exact: true })).toBeVisible()
  await expect.poll(listOrder).toEqual(['乙流', '甲流'])
})
