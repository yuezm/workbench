import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { writeFakeAgent } from './helpers/fake-agent'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import { seedProjectDimension, type ProjectSeed } from './helpers/seed-agent'

let launched: LaunchedApp | undefined
let page: Page
let seed: ProjectSeed | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  seed = undefined
})

test('项目维度：切项目 → 看板任务换回本项目的', async () => {
  test.setTimeout(180_000)

  const userDataDir = createTempUserDataDir()
  const dirA = path.join(userDataDir, 'a')
  const dirB = path.join(userDataDir, 'b')
  mkdirSync(dirA, { recursive: true })
  mkdirSync(dirB, { recursive: true })
  const command = writeFakeAgent(userDataDir)

  seed = await seedProjectDimension(path.join(userDataDir, 'ai-workflow.db'), {
    command,
    dirA,
    dirB,
  })
  const seeded = seed

  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  await page.getByRole('button', { name: '看板' }).click()
  await expect(page.getByRole('button', { name: '看板' })).toHaveAttribute('aria-current', 'page')

  // 项目切换器常驻侧栏顶部
  await expect(page.getByRole('region', { name: '工作区列表' })).toBeVisible()

  // 切到项目乙：看板是乙的任务
  await page.getByRole('button', { name: `工作区：${seeded.projectB.name}` }).click()
  await expect(page.getByText('乙任务')).toBeVisible()
  await expect(page.getByText('甲任务')).toHaveCount(0)

  // 切到项目甲：看板换成甲的任务
  await page.getByRole('button', { name: `工作区：${seeded.projectA.name}` }).click()
  await expect(page.getByText('甲任务')).toBeVisible()
  await expect(page.getByText('乙任务')).toHaveCount(0)

  // 切回默认目录：两个项目的任务都不在（默认目录 = 没有项目文件夹）
  await page.getByRole('button', { name: '默认目录' }).click()
  await expect(page.getByText('甲任务')).toHaveCount(0)
  await expect(page.getByText('乙任务')).toHaveCount(0)
})

test('工作区行：编辑与删除图标只在 hover 或键盘聚焦时显露，鼠标点击后移开不残留', async () => {
  test.setTimeout(180_000)

  const userDataDir = createTempUserDataDir()
  const dirA = path.join(userDataDir, 'a')
  const dirB = path.join(userDataDir, 'b')
  mkdirSync(dirA, { recursive: true })
  mkdirSync(dirB, { recursive: true })
  const command = writeFakeAgent(userDataDir)

  seed = await seedProjectDimension(path.join(userDataDir, 'ai-workflow.db'), {
    command,
    dirA,
    dirB,
  })
  const seeded = seed

  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')
  await page.getByRole('button', { name: '看板' }).click()

  const row = page.getByRole('button', { name: `工作区：${seeded.projectA.name}` })
  const defaultRow = page.getByRole('button', { name: '默认目录' })
  const actions = page
    .getByRole('button', { name: `编辑工作区 ${seeded.projectA.name}` })
    .locator('..')

  await expect(actions).toHaveCSS('opacity', '0')
  await expect(actions).toHaveCSS('pointer-events', 'none')

  await row.hover()
  await expect(actions).toHaveCSS('opacity', '1')
  await expect(actions).toHaveCSS('pointer-events', 'auto')

  await defaultRow.hover()
  await expect(actions).toHaveCSS('opacity', '0')
  await expect(actions).toHaveCSS('pointer-events', 'none')

  await page.getByRole('button', { name: '添加工作区' }).focus()
  await page.keyboard.press('Tab')
  await expect(row).toBeFocused()
  await expect(actions).toHaveCSS('opacity', '1')
  await expect(actions).toHaveCSS('pointer-events', 'auto')

  await row.click()
  await expect(row).toHaveAttribute('aria-current', 'page')
  await expect(row).toBeFocused()
  await defaultRow.hover()
  await expect(actions).toHaveCSS('opacity', '0')
  await expect(actions).toHaveCSS('pointer-events', 'none')
})
