import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import { seedRulesBase } from './helpers/seed-rules'

let launched: LaunchedApp | undefined
let page: Page

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
})

/** 真实栈里设置侧栏顺序：只列 11 个一级栏目；连接与 Harness 子页不出现在侧栏。 */
const DEFAULT_SETTINGS_ORDER = [
  '通用',
  '外观',
  '通知',
  '智能体',
  '工作流',
  '定时任务',
  '用量',
  '连接',
  'Harness',
  '依赖',
  '服务',
]

const settingsNav = (target: Page) => target.getByRole('navigation', { name: '设置栏目' })
const main = (target: Page) => target.getByRole('main')

async function navLabels(target: Page): Promise<string[]> {
  return (await settingsNav(target).getByRole('button').allInnerTexts()).map((text) => text.trim())
}

test('设置视图：侧栏贴左、内容紧随侧栏左对齐并铺满宽度', async () => {
  launched = await launchApp()
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  await page.setViewportSize({ width: 1600, height: 900 })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page.getByRole('navigation', { name: '设置栏目' })).toBeVisible()

  const sidebar = await page.locator('#app-sidebar').boundingBox()
  const heading = await page.getByRole('heading', { name: '智能体', exact: true }).boundingBox()
  expect(sidebar).not.toBeNull()
  expect(heading).not.toBeNull()
  // 全宽壳层：侧栏固定在窗口最左
  expect(sidebar!.x).toBe(0)
  expect(sidebar!.width).toBe(256)
  // 内容紧邻侧栏（仅内容容器 px-8 左内边距 32px），铺满剩余宽度不设固定上限
  expect(heading!.x - (sidebar!.x + sidebar!.width)).toBe(32)
  expect(heading!.width).toBe(1280)
  expect(heading!.x + heading!.width).toBe(1600 - 32)
})

test('设置：默认落智能体、侧栏顺序与外观主题（顶栏无切换器）', async () => {
  launched = await launchApp()
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  // 主题入口唯一在 设置 → 外观：工作台顶栏没有任何主题切换器
  const banner = page.getByRole('banner')
  await expect(banner).toBeVisible()
  await expect(banner.getByRole('button', { name: /主题|亮色|暗色|跟随系统/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '亮色', exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/agents$/)
  await expect(page.getByRole('heading', { name: '智能体', exact: true })).toBeVisible()

  const nav = settingsNav(page)
  await expect(nav.getByRole('button', { name: 'Claude Code', exact: true })).toHaveCount(0)
  await expect(nav.getByRole('button', { name: 'GitHub', exact: true })).toHaveCount(0)
  await expect.poll(() => navLabels(page)).toEqual(DEFAULT_SETTINGS_ORDER)
  await expect(nav.getByRole('button', { name: '智能体', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  // 过渡期独立「插件」「运行时」一级入口不再存在
  await expect(nav.getByRole('button', { name: '插件', exact: true })).toHaveCount(0)
  await expect(nav.getByRole('button', { name: '运行时', exact: true })).toHaveCount(0)

  await nav.getByRole('button', { name: '外观', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(page.getByRole('heading', { name: '外观', exact: true })).toBeVisible()
  const themeGroup = page.getByRole('group', { name: '主题' })
  await expect(themeGroup.getByRole('button')).toHaveCount(3)
  const darkButton = themeGroup.getByRole('button', { name: '暗色', exact: true })
  const lightButton = themeGroup.getByRole('button', { name: '亮色', exact: true })
  const systemButton = themeGroup.getByRole('button', { name: '跟随系统', exact: true })

  await darkButton.click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(darkButton).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => localStorage.getItem('workbench.theme'))).toBe('dark')

  // 刷新后偏好仍在且先应用主题，不闪回系统主题
  await page.reload()
  await expect(page.getByRole('heading', { name: '外观', exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(
    page.getByRole('group', { name: '主题' }).getByRole('button', { name: '暗色', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')

  await lightButton.click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  expect(await page.evaluate(() => localStorage.getItem('workbench.theme'))).toBe('light')

  // 跟随系统：随系统明暗实时切换
  await systemButton.click()
  await expect(systemButton).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => localStorage.getItem('workbench.theme'))).toBe('system')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveClass(/light/)
})

test('设置路由：默认落点、旧路由重定向保留上下文、刷新与前进后退、未知路径回看板', async () => {
  test.setTimeout(120_000)
  const userDataDir = createTempUserDataDir()
  const seed = await seedRulesBase(path.join(userDataDir, 'ai-workflow.db'))
  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  const origin = new URL(page.url()).origin
  const currentUrl = (): string => {
    const u = new URL(page.url())
    return u.pathname + u.search
  }
  const query = `project=default&workflow=${encodeURIComponent(seed.workflowId)}`

  // /settings 与 /settings/ 都归一到默认栏目智能体
  await page.goto(`${origin}/settings`)
  await expect.poll(currentUrl).toBe('/settings/agents')
  await expect(page.getByRole('heading', { name: '智能体', exact: true })).toBeVisible()

  await page.goto(`${origin}/settings/`)
  await expect.poll(currentUrl).toBe('/settings/agents')

  // 旧 /settings/plugins → 连接总览，保留 project/workflow；刷新仍停在原处
  await page.goto(`${origin}/settings/plugins?${query}`)
  await expect.poll(currentUrl).toBe(`/settings/connections?${query}`)
  await expect(page.getByRole('heading', { name: '连接', exact: true })).toBeVisible()
  await page.reload()
  await expect.poll(currentUrl).toBe(`/settings/connections?${query}`)
  await expect(page.getByRole('heading', { name: '连接', exact: true })).toBeVisible()

  // 旧 /settings/runtimes → Harness 总览，保留上下文
  await page.goto(`${origin}/settings/runtimes?${query}`)
  await expect.poll(currentUrl).toBe(`/settings/harness?${query}`)
  await expect(page.getByRole('heading', { name: 'Harness', exact: true })).toBeVisible()

  // /settings/rules 与未知路径回看板
  await page.goto(`${origin}/settings/rules`)
  await expect.poll(currentUrl).toBe('/')
  await expect(settingsNav(page)).toBeHidden()
  await expect(page.getByRole('region', { name: '工作区列表' })).toBeVisible()

  await page.goto(`${origin}/settings/unknown-section`)
  await expect.poll(currentUrl).toBe('/')
  await expect(settingsNav(page)).toBeHidden()

  await page.goto(`${origin}/settings/general/unknown-item`)
  await expect.poll(currentUrl).toBe('/')
  await expect(settingsNav(page)).toBeHidden()

  // 设置栏目深链：刷新保持，浏览器后退/前进按地址还原页面
  await page.goto(`${origin}/settings/agents`)
  await expect(page.getByRole('heading', { name: '智能体', exact: true })).toBeVisible()
  const nav = settingsNav(page)
  await nav.getByRole('button', { name: '外观', exact: true }).click()
  await expect.poll(currentUrl).toBe('/settings/appearance')
  await nav.getByRole('button', { name: '通知', exact: true }).click()
  await expect.poll(currentUrl).toBe('/settings/notifications')
  await expect(page.getByRole('heading', { name: '通知', exact: true })).toBeVisible()

  await page.reload()
  await expect.poll(currentUrl).toBe('/settings/notifications')
  await expect(page.getByRole('heading', { name: '通知', exact: true })).toBeVisible()

  await page.goBack()
  await expect.poll(currentUrl).toBe('/settings/appearance')
  await expect(page.getByRole('heading', { name: '外观', exact: true })).toBeVisible()
  await page.goBack()
  await expect.poll(currentUrl).toBe('/settings/agents')
  await expect(page.getByRole('heading', { name: '智能体', exact: true })).toBeVisible()
  await page.goForward()
  await expect.poll(currentUrl).toBe('/settings/appearance')
  await expect(page.getByRole('heading', { name: '外观', exact: true })).toBeVisible()
  await page.goForward()
  await expect.poll(currentUrl).toBe('/settings/notifications')
  await expect(page.getByRole('heading', { name: '通知', exact: true })).toBeVisible()
})

test('设置页面：通用空态、通知卡片、连接总览与子页、依赖仅 Node.js/Git、服务只读', async () => {
  test.setTimeout(120_000)
  launched = await launchApp()
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  await page.getByRole('button', { name: '设置', exact: true }).click()
  const nav = settingsNav(page)
  await expect(nav.getByRole('button', { name: 'Claude Code', exact: true })).toHaveCount(0)

  // 通用：只有空态说明，不放假开关；无通用插件时不显示「插件」子项
  await nav.getByRole('button', { name: '通用', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/general$/)
  await expect(page.getByRole('heading', { name: '通用', exact: true })).toBeVisible()
  await expect(
    page.getByText('语言、开机启动等通用设置将在后续提供', { exact: true }),
  ).toBeVisible()
  await expect(main(page).getByRole('switch')).toHaveCount(0)
  await expect(main(page).getByRole('checkbox')).toHaveCount(0)
  await expect(main(page).getByRole('textbox')).toHaveCount(0)
  await expect(nav.getByRole('button', { name: '插件', exact: true })).toHaveCount(0)

  // 通知：单页卡片（桌面通知、应用内），配置与授权弹窗
  await nav.getByRole('button', { name: '通知', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/notifications$/)
  await expect(page.getByRole('heading', { name: '通知', exact: true })).toBeVisible()
  await expect(main(page).getByRole('switch')).toHaveCount(2)
  await expect(page.getByRole('switch', { name: '启用插件 桌面通知' })).toBeVisible()
  await expect(page.getByRole('switch', { name: '启用插件 应用内' })).toBeVisible()
  await page.getByRole('button', { name: '配置与授权：桌面通知' }).click()
  const notifyDialog = page.getByRole('dialog')
  await expect(notifyDialog.getByRole('heading', { name: '编辑插件', exact: true })).toBeVisible()
  await expect(notifyDialog.getByRole('checkbox', { name: '桌面通知 授权 notify' })).toBeVisible()
  await notifyDialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(notifyDialog).toBeHidden()

  // 连接总览：GitHub 内置条目 + 连接类插件卡片
  await nav.getByRole('button', { name: '连接', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connections$/)
  await expect(page.getByRole('heading', { name: '连接', exact: true })).toBeVisible()
  for (const label of [
    '打开连接 GitHub',
    '打开连接 飞书',
    '打开连接 Webhook 通道',
    '打开连接 Webhook 来源',
  ]) {
    await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible()
  }

  // GitHub 子页：只读展示 gh 检测，无启停/授权/保存；子页可返回连接总览
  await page.getByRole('button', { name: '打开连接 GitHub', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connections\/github$/)
  await expect(page.getByRole('heading', { name: 'GitHub', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '连接状态', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '重新检查 GitHub 连接' })).toBeVisible()
  await expect(main(page).getByText('GitHub CLI', { exact: true })).toBeVisible()
  await expect(main(page).getByRole('switch')).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: /保存/ })).toHaveCount(0)
  await expect(main(page).getByRole('checkbox')).toHaveCount(0)
  await expect(nav.getByRole('button', { name: '连接', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await main(page).getByRole('button', { name: '返回连接', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connections$/)
  await expect(page.getByRole('heading', { name: '连接', exact: true })).toBeVisible()

  // 飞书子页：插件启停/授权 + 飞书专属连接面板
  await page.getByRole('button', { name: '打开连接 飞书', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connections\/feishu$/)
  await expect(page.getByRole('heading', { name: '飞书', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '飞书连接', exact: true })).toBeVisible()
  await expect(page.getByRole('switch', { name: '启用插件 飞书' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '飞书 授权 spawn' })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加连接', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '管理本机应用', exact: true })).toBeVisible()
  await main(page).getByRole('button', { name: '返回连接', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connections$/)

  // Webhook 来源子页：通用配置表单，secret 只写不回显
  await page.getByRole('button', { name: '打开连接 Webhook 来源', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connections\/webhook$/)
  await expect(page.getByRole('heading', { name: 'Webhook 来源', exact: true })).toBeVisible()
  await expect(page.getByLabel('Webhook 来源 监听端口')).toHaveValue('47615')
  await expect(page.getByLabel('Webhook 来源 请求路径')).toHaveValue('/webhook')
  await expect(page.getByLabel('Webhook 来源 时间窗（秒）')).toHaveValue('300')
  const secretInput = page.getByLabel('Webhook 来源 签名密钥')
  await expect(secretInput).toHaveAttribute('type', 'password')
  await expect(secretInput).toHaveAttribute('placeholder', '未设置')
  await expect(secretInput).toHaveValue('')
  await expect(page.getByRole('checkbox', { name: 'Webhook 来源 授权 net' })).toBeVisible()
  await expect(page.getByRole('button', { name: '保存插件 Webhook 来源' })).toBeVisible()
  await main(page).getByRole('button', { name: '返回连接', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connections$/)

  // Webhook 通道子页：通用配置表单与 secret 只写
  await page.getByRole('button', { name: '打开连接 Webhook 通道', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/connections\/webhook-channel$/)
  await expect(page.getByRole('heading', { name: 'Webhook 通道', exact: true })).toBeVisible()
  await expect(page.getByLabel('Webhook 通道 投递地址')).toBeVisible()
  await expect(page.getByLabel('Webhook 通道 访问令牌')).toHaveAttribute('type', 'password')

  // 依赖：只显示 Node.js 与 Git，不再重复 GitHub CLI
  await nav.getByRole('button', { name: '依赖', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/dependencies$/)
  await expect(page.getByRole('heading', { name: '依赖', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '检测结果', exact: true })).toBeVisible()
  await expect(main(page).getByText('Node.js', { exact: true })).toBeVisible()
  await expect(main(page).getByText('Git', { exact: true })).toBeVisible()
  await expect(main(page).getByText('GitHub CLI', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '重新检查系统依赖' })).toBeVisible()

  // 服务：只读面板
  await nav.getByRole('button', { name: '服务', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/service$/)
  await expect(page.getByRole('heading', { name: '服务', exact: true })).toBeVisible()
  await expect(page.getByText('只读 · 改配置走环境变量', { exact: true })).toBeVisible()
})

test('Harness：总览列出执行器插件，子页按执行器管理插件与运行时', async () => {
  test.setTimeout(120_000)
  launched = await launchApp()
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  await page.getByRole('button', { name: '设置', exact: true }).click()
  const nav = settingsNav(page)
  await expect(nav.getByRole('button', { name: 'Claude Code', exact: true })).toHaveCount(0)

  await nav.getByRole('button', { name: 'Harness', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/harness$/)
  await expect(page.getByRole('heading', { name: 'Harness', exact: true })).toBeVisible()
  await expect(main(page).getByRole('heading', { name: '执行器插件', exact: true })).toBeVisible()
  for (const name of [
    'DeepSeek Harness',
    'Claude Code',
    'Hermes Agent',
    '通用命令',
    '远端 Worker',
  ]) {
    await expect(main(page).getByRole('button', { name: new RegExp(`^${name} `) })).toBeVisible()
  }

  await main(page)
    .getByRole('region', { name: '执行器插件' })
    .getByRole('button', { name: /^Claude Code / })
    .click()
  await expect(page).toHaveURL(/\/settings\/harness\/claude$/)
  await expect(page.getByRole('heading', { name: 'Harness', exact: true })).toBeVisible()
  await expect(nav.getByRole('button', { name: 'Harness', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(main(page).getByRole('button', { name: '返回 Harness', exact: true })).toBeVisible()
  await expect(main(page).getByRole('heading', { name: '执行器插件', exact: true })).toBeVisible()
  await expect(page.getByLabel('Claude Code 命令')).toHaveValue('claude')
  await expect(page.getByLabel('Claude Code Profile')).toHaveValue('')
  await expect(page.getByRole('checkbox', { name: 'Claude Code 授权 spawn' })).toBeChecked()
  await expect(page.getByRole('button', { name: '保存插件 Claude Code' })).toBeVisible()
  // 执行器 manifest 不再展示属于智能体的无效字段
  await expect(main(page).getByText('权限模式', { exact: true })).toHaveCount(0)
  await expect(main(page).getByText('推理强度', { exact: true })).toHaveCount(0)

  // 新建运行时：执行器固定当前 harness，命令按 manifest 默认值预填
  await page.getByRole('button', { name: '新建运行时' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: '新建运行时', exact: true })).toBeVisible()
  await expect(dialog.getByLabel('运行时名称')).toHaveValue('')
  const executorSelect = dialog.getByLabel('运行时执行器')
  await expect(executorSelect).toBeDisabled()
  await expect(executorSelect).toContainText('Claude Code')
  await expect(dialog.getByLabel('运行时命令')).toHaveValue('claude')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toBeHidden()

  // 返回 Harness 总览
  await main(page).getByRole('button', { name: '返回 Harness', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/harness$/)
  await expect(main(page).getByRole('heading', { name: '执行器插件', exact: true })).toBeVisible()
})

test('通用插件子项按存在性显示：外部通用插件可编辑，app 插件不出现', async () => {
  test.setTimeout(120_000)
  const userDataDir = createTempUserDataDir()
  const pluginDir = path.join(userDataDir, 'plugins', 'source', 'general-note')
  mkdirSync(pluginDir, { recursive: true })
  writeFileSync(
    path.join(pluginDir, 'manifest.json'),
    JSON.stringify({
      id: 'general-note',
      kind: 'source',
      category: 'general',
      name: '通用便签',
      version: '1.0.0',
      description: '只属于通用分类的示例插件',
      capabilities: ['net'],
      config: [
        { key: 'title', label: '便签标题', type: 'text', default: 'hello' },
        { key: 'token', label: '访问密钥', type: 'secret', advanced: true },
        { key: 'extra', label: '高级项', type: 'text', advanced: true, default: 'x' },
      ],
    }),
    'utf8',
  )
  writeFileSync(
    path.join(pluginDir, 'plugin.mjs'),
    [
      "process.stdout.write(JSON.stringify({ v: 1, type: 'hello', id: 'general-note',",
      "  kind: 'source', version: '1.0.0', capabilities: ['net'] }) + '\\n')",
      'process.stdin.resume()',
      '',
    ].join('\n'),
    'utf8',
  )

  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  await page.getByRole('button', { name: '设置', exact: true }).click()
  const nav = settingsNav(page)
  // 通用类非 app 插件存在时，通用分组下才出现「插件」子项
  await expect(nav.getByRole('button', { name: '插件', exact: true })).toBeVisible()
  await expect(nav.getByRole('button', { name: /AI 工作流|ai-workflow/ })).toHaveCount(0)

  await nav.getByRole('button', { name: '插件', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/general\/plugins$/)
  await expect(page.getByRole('heading', { name: '插件', exact: true })).toBeVisible()
  await expect(main(page).getByText('通用便签', { exact: true })).toBeVisible()
  await expect(main(page).getByText('外部', { exact: true })).toBeVisible()
  await expect(main(page).getByText('AI 工作流')).toHaveCount(0)

  await page.getByRole('button', { name: '编辑插件 通用便签' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: '编辑插件', exact: true })).toBeVisible()
  await expect(dialog.getByText('通用便签', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: '通用便签 授权 net' })).toBeVisible()
  await expect(dialog.getByLabel('通用便签 便签标题')).toHaveValue('hello')
  // advanced 默认折叠，展开后才出现；secret 用 password 且不回显
  const advanced = dialog.getByRole('button', { name: '通用便签 高级设置' })
  await expect(advanced).toHaveAttribute('aria-expanded', 'false')
  await expect(dialog.getByLabel('通用便签 访问密钥')).toHaveCount(0)
  await advanced.click()
  await expect(advanced).toHaveAttribute('aria-expanded', 'true')
  const token = dialog.getByLabel('通用便签 访问密钥')
  await expect(token).toHaveAttribute('type', 'password')
  await expect(token).toHaveValue('')
  await expect(dialog.getByLabel('通用便签 高级项')).toHaveValue('x')
  // 「通用 → 插件」弹窗不再嵌入飞书专属面板
  await expect(dialog.getByText('飞书连接', { exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toBeHidden()
})
