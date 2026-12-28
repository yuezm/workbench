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

  // 设置入口写入地址（默认落智能体）；浏览器后退 / 前进按地址还原页面
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/agents$/)
  await expect(page.getByRole('heading', { name: '智能体', exact: true })).toBeVisible()

  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/tasks/${seed.taskAId}$`))
  await expect(page.getByRole('region', { name: '任务详情' })).toBeVisible()

  await page.goForward()
  await expect(page).toHaveURL(/\/settings\/agents$/)
  await expect(page.getByRole('heading', { name: '智能体', exact: true })).toBeVisible()

  // 设置栏目同样深链化，刷新保留（规则入口已隐藏，原位置为定时任务）
  await page
    .getByRole('navigation', { name: '设置栏目' })
    .getByRole('button', { name: '定时任务', exact: true })
    .click()
  await expect(page).toHaveURL(/\/settings\/schedules$/)
  await page.reload()
  await expect(page.getByRole('heading', { name: '定时任务', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/settings\/schedules$/)

  // 旧运行时路径客户端重定向到 Harness 总览，保留工作区/工作流上下文
  const origin = new URL(page.url()).origin
  await page.goto(`${origin}/settings/runtimes?project=${seed.projectA.id}`)
  await expect(page).toHaveURL(new RegExp(`/settings/harness\\?project=${seed.projectA.id}$`))
  await expect(page.getByRole('heading', { name: 'Harness', exact: true })).toBeVisible()

  // 工作区上下文随地址恢复：项目乙的任务深链刷新后仍选中项目乙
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

test('失效上下文、畸形深链与删除当前工作区后，地址都回落并归一化', async () => {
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
  const origin = new URL(page.url()).origin
  const currentUrl = (): string => {
    const u = new URL(page.url())
    return u.pathname + u.search
  }

  // 未知的 project / workflow 查询参数：界面回落首项，地址同步归一化为 /
  await page.goto(`${origin}/?project=__missing__&workflow=__missing__`)
  await expect.poll(currentUrl).toBe('/')
  await expect(
    page.getByRole('button', { name: `工作区：${seed.projectA.name}`, exact: true }),
  ).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('button', { name: '任务：甲任务', exact: true })).toBeVisible()

  // 畸形百分号编码深链：服务端交给 SPA，前端解析为看板并归一化为 /
  const malformed = await page.goto(`${origin}/tasks/%E0%A4%A`)
  expect(malformed?.status()).toBe(200)
  await expect.poll(currentUrl).toBe('/')
  await expect(page.getByRole('button', { name: '任务：甲任务', exact: true })).toBeVisible()

  // 选中项目乙后通过界面删除：地址去掉失效的 project 参数，回落选中项目甲
  await page.getByRole('button', { name: `工作区：${seed.projectB.name}`, exact: true }).click()
  await expect.poll(currentUrl).toBe(`/?project=${seed.projectB.id}`)
  const projectB = page.getByRole('button', { name: `工作区：${seed.projectB.name}`, exact: true })
  await projectB.hover()
  await page.getByRole('button', { name: `删除工作区 ${seed.projectB.name}`, exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '删除工作区' })
  await confirm.getByRole('button', { name: '删除', exact: true }).click()
  await expect.poll(currentUrl).toBe('/')
  await expect(
    page.getByRole('button', { name: `工作区：${seed.projectA.name}`, exact: true }),
  ).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('button', { name: '任务：甲任务', exact: true })).toBeVisible()
})
