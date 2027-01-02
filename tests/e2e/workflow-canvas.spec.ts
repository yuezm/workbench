import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { writeFakeAgent } from './helpers/fake-agent'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import { seedAgentBase } from './helpers/seed-agent'

let launched: LaunchedApp | undefined
let page: Page

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
})

async function launchFresh(): Promise<void> {
  launched = await launchApp()
  page = launched.page
}

async function openWorkflowSettings(): Promise<void> {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '工作流', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/workflows$/)
}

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

test('从清单进入阶段画布：添加阶段、保存后刷新仍生效', async () => {
  test.setTimeout(120_000)
  await launchFresh()
  await openWorkflowSettings()

  await page.getByRole('button', { name: '新建工作流' }).click()
  await page.getByRole('menuitem', { name: '从空白新建工作流' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows\/new$/)
  await page.keyboard.press('Escape')
  await page.getByLabel('工作流名称').fill('画布流程')
  await page
    .getByRole('region', { name: '阶段画布' })
    .getByRole('button', { name: '添加阶段' })
    .click()
  await page.getByLabel('阶段2名称').fill('实现')
  await page.getByRole('button', { name: '保存' }).click()

  // 新建保存后留在画布，地址替换为新工作流地址
  await expect(page).toHaveURL(/\/settings\/workflows\/(?!new(?:\?|$))[^/?]+$/)
  await expect(page.getByRole('button', { name: '保存' })).toBeEnabled()
  const workflowUrl = page.url()
  expect(workflowCount(launched!.dbPath, '画布流程')).toBe(1)

  // 回清单，再从行主体进入同一工作流的画布
  await page.getByRole('button', { name: '返回工作流' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows$/)
  const row = page.getByRole('button', { name: '编辑工作流 画布流程' })
  await expect(row).toBeVisible()
  await row.click()
  await expect(page).toHaveURL(workflowUrl)
  await expect(page.getByRole('button', { name: '阶段 实现，不交接', exact: true })).toContainText(
    '实现',
  )
  await expect(page.getByLabel('阶段2名称')).toHaveValue('实现')

  // 改阶段名后保存，刷新页面仍停在画布且改动生效
  await page.getByLabel('阶段2名称').fill('开发')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('button', { name: '保存' })).toBeEnabled()
  await expect(page).toHaveURL(workflowUrl)
  await page.reload()
  await expect(page.getByLabel('阶段2名称')).toHaveValue('开发')
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('工作流名称')).toHaveValue('画布流程')
  await expect(page.getByRole('button', { name: '阶段 开发，不交接', exact: true })).toContainText(
    '开发',
  )

  // 回清单也看到改名后的阶段链
  await page.getByRole('button', { name: '返回工作流' }).click()
  await expect(page.getByLabel('阶段链：画布流程')).toContainText('开发')
})

test('从模板新建进入空白草稿：保存前不落库，保存后替换地址并保留模板阶段', async () => {
  test.setTimeout(120_000)
  const userDataDir = createTempUserDataDir()
  const workDir = path.join(userDataDir, 'work')
  mkdirSync(workDir, { recursive: true })
  const command = writeFakeAgent(userDataDir)
  await seedAgentBase(path.join(userDataDir, 'ai-workflow.db'), {
    command,
    projectPath: workDir,
  })
  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')
  await openWorkflowSettings()

  await page.getByRole('button', { name: '新建工作流' }).click()
  await page.getByRole('menuitem', { name: '使用模板 事故复盘' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows\/new\?template=incident-postmortem$/)
  await expect(
    page.getByRole('toolbar', { name: '画布工具条' }).getByRole('heading', { name: '事故复盘' }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('工作流名称')).toHaveValue('事故复盘')
  const templateStages = [
    ['事故响应', '不交接'],
    ['恢复确认', '交给用户'],
    ['时间线梳理', '智能体'],
    ['根因分析', '智能体'],
    ['复盘评审', '交给用户'],
    ['改进跟踪', '智能体'],
  ] as const
  for (const [name, category] of templateStages) {
    await expect(
      page.getByRole('button', { name: `阶段 ${name}，${category}`, exact: true }),
    ).toContainText(name)
  }

  // 模板只是草稿预填：保存前不落库；智能体按模板约定由用户逐个选择
  await page.getByLabel('工作流名称').fill('模板流程')
  for (const [number, name] of [
    [4, '时间线梳理'],
    [5, '根因分析'],
    [7, '改进跟踪'],
  ] as const) {
    await page.getByRole('button', { name: `阶段 ${name}，智能体`, exact: true }).click()
    await page.getByRole('combobox', { name: `阶段${number}智能体` }).click()
    await page.getByRole('option', { name: 'e2e 假智能体' }).click()
  }
  expect(workflowCount(launched.dbPath, '模板流程')).toBe(0)
  expect(workflowCount(launched.dbPath, '事故复盘')).toBe(0)

  await page.getByRole('button', { name: '保存' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows\/(?!new(?:\?|$))[^/?]+$/)
  expect(page.url()).not.toContain('template=')
  expect(workflowCount(launched.dbPath, '模板流程')).toBe(1)
  await expect(page.getByRole('button', { name: '保存' })).toBeEnabled()

  await page.reload()
  await expect(page.getByLabel('阶段2名称')).toHaveValue('事故响应')
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('工作流名称')).toHaveValue('模板流程')
  for (const [name, category] of templateStages) {
    await expect(
      page.getByRole('button', { name: `阶段 ${name}，${category}`, exact: true }),
    ).toContainText(name)
  }
  await page.getByRole('button', { name: '阶段 时间线梳理，智能体', exact: true }).click()
  await expect(page.getByRole('combobox', { name: '阶段4智能体' })).toContainText('e2e 假智能体')
})
