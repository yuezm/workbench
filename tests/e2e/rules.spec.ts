import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import type { RuleSetView } from '@workbench/protocol/rules'
import type { WorkbenchApi } from '@workbench/contract-api'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import { seedRulesBase, type RulesSeed } from './helpers/seed-rules'

let launched: LaunchedApp | undefined
let page: Page
let seed: RulesSeed | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  seed = undefined
})

test('定时任务页：UI 保存定时任务 → rules.all 版本递增且内容是刚建的那条', async () => {
  test.setTimeout(120_000)

  const userDataDir = createTempUserDataDir()
  seed = await seedRulesBase(path.join(userDataDir, 'ai-workflow.db'))
  const seeded = seed
  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  // 1) 设置 → 定时任务（规则入口隐藏）→ 新建定时任务
  await page.getByRole('button', { name: '看板' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const nav = page.getByRole('navigation', { name: '设置栏目' })
  await expect(nav.getByRole('button', { name: '规则', exact: true })).toHaveCount(0)
  await nav.getByRole('button', { name: '定时任务', exact: true }).click()
  await page.getByRole('button', { name: '新建定时任务' }).click()

  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByLabel('定时任务名称').fill('e2e 定时巡检')
  await page.getByRole('combobox', { name: '执行时间（小时）' }).click()
  await page.getByRole('option', { name: '08', exact: true }).click()
  await page.getByRole('combobox', { name: '执行时间（分钟）' }).click()
  await page.getByRole('option', { name: '30', exact: true }).click()
  await page.getByRole('combobox', { name: '执行目标工作流' }).click()
  await page.getByRole('option', { name: seeded.workflowName }).click()
  await page.getByRole('combobox', { name: '执行起始阶段' }).click()
  await page.getByRole('option', { name: '执行' }).click()
  await page.getByLabel('定时任务提示词').fill('巡检昨日产出')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByLabel('定时任务名称')).toBeHidden()

  // 2) rules.all：版本 1，且保存的是本条 cron 规则（证明走 rules.replace 落事实/投影）
  const ruleSet = (await page.evaluate(() => {
    const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
    return bridge.query('rules.all')
  })) as RuleSetView
  expect(ruleSet.version).toBe(1)
  expect(ruleSet.rules).toHaveLength(1)
  expect(ruleSet.rules[0]).toMatchObject({
    name: 'e2e 定时巡检',
    enabled: true,
    when: { cron: '30 8 * * *' },
    to: { workflowId: seeded.workflowId },
    prompt: '巡检昨日产出',
  })

  // 3) 库里确实落了这条规则（事实 → 投影同源，不是只在界面上显示）
  const reloaded = (await page.evaluate(() => {
    const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
    return bridge.query('rules.all')
  })) as RuleSetView
  expect(reloaded.rules.map((rule) => rule.id)).toEqual(ruleSet.rules.map((rule) => rule.id))

  // 4) 回到工作台：工作流切换器仍在，定时任务不该影响看板可用性
  await page.getByRole('button', { name: '返回工作台' }).click()
  await expect(page.getByRole('combobox', { name: '选择工作流' })).toBeVisible()
})
