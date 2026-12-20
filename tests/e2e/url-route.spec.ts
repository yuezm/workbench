import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { writeFakeAgent } from './helpers/fake-agent'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import { seedProjectDimension } from './helpers/seed-agent'

let launched: LaunchedApp | undefined
let page: Page

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
})

test('任务详情、设置与工作区上下文在刷新和浏览器前进后退后保持', async () => {
  test.setTimeout(120_000)

  const userDataDir = createTempUserDataDir()
  const projectDirA = path.join(userDataDir, 'project-a')
  const projectDirB = path.join(userDataDir, 'project-b')
  mkdirSync(projectDirA, { recursive: true })
  mkdirSync(projectDirB, { recursive: true })
  const seed = await seedProjectDimension(path.join(userDataDir, 'ai-workflow.db'), {
    command: writeFakeAgent(userDataDir),
    dirA: projectDirA,
    dirB: projectDirB,
  })

  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  await page.getByRole('button', { name: '任务：甲任务', exact: true }).click()
  await expect(page.getByRole('region', { name: '任务详情' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/tasks/${seed.taskAId}$`))

  // 刷新后仍停在任务详情，不回到看板
  await page.reload()
  await expect(page.getByRole('region', { name: '任务详情' })).toBeVisible()
  await expect(page.getByRole('region', { name: '任务详情' })).toContainText('甲任务')
  await expect(page).toHaveURL(new RegExp(`/tasks/${seed.taskAId}$`))

  // 设置入口写入地址；浏览器后退 / 前进按地址还原页面
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/runtimes$/)
  await expect(page.getByRole('heading', { name: '运行时', exact: true })).toBeVisible()

  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/tasks/${seed.taskAId}$`))
  await expect(page.getByRole('region', { name: '任务详情' })).toBeVisible()

  await page.goForward()
  await expect(page).toHaveURL(/\/settings\/runtimes$/)
  await expect(page.getByRole('heading', { name: '运行时', exact: true })).toBeVisible()

  // 设置栏目同样深链化，刷新保留
  await page
    .getByRole('navigation', { name: '设置栏目' })
    .getByRole('button', { name: '规则', exact: true })
    .click()
  await expect(page).toHaveURL(/\/settings\/rules$/)
  await page.reload()
  await expect(page.getByRole('heading', { name: '规则', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/settings\/rules$/)

  // 工作区上下文随地址恢复：项目乙的任务深链刷新后仍选中项目乙
  const origin = new URL(page.url()).origin
  await page.goto(`${origin}/tasks/${seed.taskBId}?project=${seed.projectB.id}`)
  await expect(page.getByRole('region', { name: '任务详情' })).toContainText('乙任务')
  await expect(page.getByRole('button', { name: `工作区：${seed.projectB.name}` })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await page.reload()
  await expect(page.getByRole('region', { name: '任务详情' })).toContainText('乙任务')
  await expect(page.getByRole('button', { name: `工作区：${seed.projectB.name}` })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(page).toHaveURL(new RegExp(`/tasks/${seed.taskBId}\\?project=${seed.projectB.id}$`))
})
