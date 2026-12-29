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

test('看板：顶部标签可进入，侧栏是工作区 + 工作流且无应用标题，设置里各配置页且新建才弹表单', async () => {
  await page.getByRole('button', { name: '看板' }).click()
  await expect(page.getByRole('button', { name: '看板' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: 'AI 工作流' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '工作区' })).toHaveCount(0)

  // 工作台只有任务一栏：侧栏顶部是项目切换器 + 工作流切换器；没有栏目切换条与消息输入
  await expect(page.getByRole('region', { name: '工作区列表' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '选择工作流' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '工作台栏目' })).toBeHidden()
  await expect(page.getByLabel('消息输入')).toBeHidden()
  await expect(page.getByRole('navigation', { name: '设置栏目' })).toBeHidden()

  // 侧栏底部切到设置：设置栏目；出口（返回工作台）在侧栏顶部，带文字，不再藏在左下角图标里
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page.getByRole('navigation', { name: '设置栏目' })).toBeVisible()
  await expect(page.getByRole('button', { name: '返回工作台' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '智能体', exact: true })).toBeVisible()

  const nav = page.getByRole('navigation', { name: '设置栏目' })
  await expect(nav.getByRole('button', { name: '通用', exact: true })).toBeVisible()
  await expect(nav.getByRole('button', { name: '外观', exact: true })).toBeVisible()
  await expect(nav.getByRole('button', { name: '通知', exact: true })).toBeVisible()
  await nav.getByRole('button', { name: '通知', exact: true }).click()
  await expect(page.getByRole('heading', { name: '通知', exact: true })).toBeVisible()
  await expect(page.getByText('桌面通知', { exact: true })).toBeVisible()
  await expect(page.getByText('应用内', { exact: true })).toBeVisible()
  // 连接分组与 Harness 分组均在；独立「插件」「运行时」栏目已退役
  await expect(nav.getByRole('button', { name: '连接', exact: true })).toBeVisible()
  await expect(nav.getByRole('button', { name: 'Harness', exact: true })).toBeVisible()
  await expect(nav.getByRole('button', { name: '插件', exact: true })).toHaveCount(0)
  await expect(nav.getByRole('button', { name: '运行时', exact: true })).toHaveCount(0)

  // 连接总览含内置 GitHub，可深入子页且刷新保持；侧栏父项标记当前栏目
  await nav.getByRole('button', { name: '连接', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connections$/)
  await expect(page.getByRole('heading', { name: '连接', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '打开连接 GitHub' }).click()
  await expect(page).toHaveURL(/\/settings\/connections\/github$/)
  await expect(page.getByRole('heading', { name: 'GitHub', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'GitHub', exact: true })).toBeVisible()
  await expect(
    page
      .getByRole('navigation', { name: '设置栏目' })
      .getByRole('button', { name: '连接', exact: true }),
  ).toHaveAttribute('aria-current', 'page')

  await nav.getByRole('button', { name: 'Harness', exact: true }).click()

  // Harness 总览：执行器插件卡片，点卡片进入子页（侧栏不再列执行器子项）
  await expect(page.getByRole('heading', { name: 'Harness', exact: true })).toBeVisible()
  await page
    .getByRole('region', { name: '执行器插件' })
    .getByRole('button', { name: /^Claude Code / })
    .click()

  // 子页：插件配置与运行时清单
  await expect(page.getByRole('heading', { name: '执行器插件', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '新建运行时' })).toBeVisible()
  await expect(page.getByLabel('运行时名称')).toBeHidden()

  // 点「新建运行时」才弹出表单
  await page.getByRole('button', { name: '新建运行时' }).click()
  await expect(page.getByLabel('运行时名称')).toBeVisible()
  await expect(page.getByRole('button', { name: '添加' })).toBeVisible()
  await page.getByRole('button', { name: '取消' }).click()
  await expect(page.getByLabel('运行时名称')).toBeHidden()

  // 智能体配置
  await page.getByRole('button', { name: '智能体', exact: true }).click()
  await expect(page.getByRole('heading', { name: '智能体', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Harness' })).toBeHidden()

  // 工作流配置
  await page.getByRole('button', { name: '工作流', exact: true }).click()
  // exact：栏目标题「工作流」与其它含「工作流」的文案区分开
  await expect(page.getByRole('heading', { name: '工作流', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '智能体' })).toBeHidden()
})
