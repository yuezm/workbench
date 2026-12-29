/** 功能 4/5：设置与服务信息（features/settings.md） */
import { writeFileSync } from 'node:fs'
import path from 'node:path'

/** 设置侧栏顺序：只列 11 个一级栏目；连接与 Harness 子页不出现在侧栏 */
const NAV_ORDER = [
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

export default async function run({ page, shot, artifacts, state, sql }) {
  const steps = []
  const step = async (name, fn) => {
    try {
      steps.push({ name, ok: true, detail: (await fn()) ?? '' })
    } catch (error) {
      steps.push({ name, ok: false, detail: String(error?.message ?? error).split('\n')[0] })
    }
    return steps.at(-1).ok
  }
  const nav = () => page.getByRole('navigation', { name: '设置栏目' })
  const main = () => page.locator('main')
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const assert = (condition, message) => {
    if (!condition) throw new Error(message)
  }
  const waitPath = (pathname) =>
    page.waitForFunction((expected) => window.location.pathname === expected, pathname, {
      timeout: 10000,
    })
  const waitHtmlClass = (name) =>
    page.waitForFunction((cls) => document.documentElement.classList.contains(cls), name, {
      timeout: 5000,
    })
  const clickNav = async (name, pathname) => {
    await nav().getByRole('button', { name, exact: true }).click()
    await waitPath(pathname)
  }

  await step('settings-enter 从工作台进设置默认落智能体', async () => {
    await page.getByRole('navigation', { name: '应用导航' }).getByRole('button', { name: '看板' }).click()
    await heading('验证流程').waitFor({ timeout: 10000 })
    await button('设置').click()
    await nav().waitFor({ timeout: 10000 })
    await waitPath('/settings/agents')
    await heading('智能体').waitFor()
    const current = await nav().getByRole('button', { name: '智能体', exact: true }).getAttribute('aria-current')
    assert(current === 'page', `首次进入默认栏目 aria-current=${current}`)
    return '设置栏目导航可见，首次默认落 /settings/agents（智能体）'
  })

  await step('settings-nav 11 个一级项且连接 / Harness 子项不进侧栏', async () => {
    await nav().getByRole('button', { name: '连接', exact: true }).waitFor({ timeout: 10000 })
    const items = (await nav().getByRole('button').allInnerTexts()).map((text) => text.trim())
    assert(JSON.stringify(items) === JSON.stringify(NAV_ORDER), `栏目不符：实际=${JSON.stringify(items)}`)
    for (const child of ['GitHub', '飞书', 'Webhook 通道', 'Webhook 来源', 'DeepSeek Harness', 'Claude Code']) {
      assert(
        (await nav().getByRole('button', { name: child, exact: true }).count()) === 0,
        `侧栏不应再列出子项「${child}」`,
      )
    }
    assert((await nav().getByRole('button', { name: '插件', exact: true }).count()) === 0, '不应再有独立插件入口')
    assert((await nav().getByRole('button', { name: '运行时', exact: true }).count()) === 0, '不应再有独立运行时入口')
    for (const groupName of ['偏好', '运行', '集成与系统']) {
      await nav().getByText(groupName, { exact: true }).waitFor({ timeout: 8000 })
    }
    await shot('settings-nav')
    return JSON.stringify(items)
  })

  await step('settings-routes 默认落点、旧路由重定向保留上下文与回看板', async () => {
    const origin = new URL(page.url()).origin
    const seeded = state.seeded ?? {}
    const projectId = seeded.projectId ?? 'default'
    const workflowId = seeded.workflowId
    const query = `project=${encodeURIComponent(projectId)}${
      workflowId === undefined ? '' : `&workflow=${encodeURIComponent(workflowId)}`
    }`
    const waitContext = (pathname) =>
      page.waitForFunction(
        ({ expectedPath, expectedProject, expectedWorkflow }) => {
          const url = new URL(window.location.href)
          return (
            url.pathname === expectedPath &&
            url.searchParams.get('project') === expectedProject &&
            (expectedWorkflow === undefined || url.searchParams.get('workflow') === expectedWorkflow)
          )
        },
        { expectedPath: pathname, expectedProject: projectId, expectedWorkflow: workflowId },
        { timeout: 10000 },
      )

    await page.goto(`${origin}/settings`)
    await waitPath('/settings/agents')
    await heading('智能体').waitFor()

    await page.goto(`${origin}/settings/plugins?${query}`)
    await waitContext('/settings/connections')
    await heading('连接').waitFor()
    await page.reload()
    await waitContext('/settings/connections')
    await heading('连接').waitFor()

    await page.goto(`${origin}/settings/runtimes?${query}`)
    await waitContext('/settings/harness')
    await heading('Harness').waitFor()

    await page.goto(`${origin}/settings/rules`)
    await waitPath('/')
    await nav().waitFor({ state: 'hidden' })
    await page.getByRole('region', { name: '工作区列表' }).waitFor()

    await page.goto(`${origin}/settings/unknown-section`)
    await waitPath('/')
    await nav().waitFor({ state: 'hidden' })

    await page.goto(`${origin}/settings/agents`)
    await waitPath('/settings/agents')
    await nav().waitFor()
    await heading('智能体').waitFor()
    return `旧路由保留 project/workflow；/settings 与 /settings/rules 归一完成`
  })

  await step('appearance-settings 主题切换、持久化与顶栏无切换器', async () => {
    const topbarSwitchers = await page
      .getByRole('banner')
      .getByRole('button', { name: /主题|亮色|暗色|跟随系统/ })
      .count()
    assert(topbarSwitchers === 0, `顶栏仍出现主题切换器：${topbarSwitchers}`)
    await clickNav('外观', '/settings/appearance')
    await heading('外观').waitFor()
    const group = page.getByRole('group', { name: '主题' })
    assert((await group.getByRole('button').count()) === 3, '主题按钮不是三档')
    const dark = group.getByRole('button', { name: '暗色', exact: true })
    await dark.click()
    await waitHtmlClass('dark')
    assert((await page.evaluate(() => localStorage.getItem('workbench.theme'))) === 'dark', '未写入 dark 偏好')
    await page.reload()
    await heading('外观').waitFor()
    await waitHtmlClass('dark')
    assert((await dark.getAttribute('aria-pressed')) === 'true', '刷新后暗色未选中')
    await group.getByRole('button', { name: '亮色', exact: true }).click()
    await waitHtmlClass('light')
    await group.getByRole('button', { name: '跟随系统', exact: true }).click()
    assert((await page.evaluate(() => localStorage.getItem('workbench.theme'))) === 'system', '未写入 system 偏好')
    await shot('settings-appearance')
    return '暗色/亮色/跟随系统可切换且刷新保持；顶栏无主题切换器'
  })

  await step('notifications-settings 通知卡片与配置授权弹窗', async () => {
    await clickNav('通知', '/settings/notifications')
    await heading('通知').waitFor()
    assert((await main().getByRole('switch').count()) === 2, '通知页开关数不是两个')
    await page.getByRole('switch', { name: '启用插件 桌面通知' }).waitFor()
    await page.getByRole('switch', { name: '启用插件 应用内' }).waitFor()
    await button('配置与授权：桌面通知').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: '编辑插件', exact: true }).waitFor()
    await dialog.getByRole('checkbox', { name: '桌面通知 授权 notify' }).waitFor()
    await shot('settings-notification-dialog')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    return '两张通知卡片与两个开关；配置与授权弹窗可开可关'
  })

  await step('agents-settings 智能体页列表与新建立即取消', async () => {
    await clickNav('智能体', '/settings/agents')
    await heading('智能体').waitFor()
    await main().getByRole('heading', { name: '已配置智能体', exact: true }).waitFor({ timeout: 8000 })
    await main().getByRole('button', { name: '新建智能体', exact: true }).waitFor({ timeout: 8000 })
    await main().getByText('还没有智能体', { exact: true }).waitFor({ timeout: 8000 })
    await button('新建智能体').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: '新建智能体', exact: true }).waitFor({ timeout: 8000 })
    await dialog.getByLabel('智能体名称').waitFor()
    await dialog.getByLabel('智能体运行时').waitFor()
    await dialog.getByLabel('智能体访问权限').waitFor()
    await page.waitForTimeout(250)
    await shot('settings-agents')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 8000 })
    return '已配置智能体空态与新建按钮可见；新建弹窗字段齐全，取消关闭'
  })

  await step('schedules-settings + schedule-editor 定时任务新建、编辑与删除', async () => {
    await clickNav('定时任务', '/settings/schedules')
    await heading('定时任务').waitFor()
    await page.getByText('暂无定时任务', { exact: true }).waitFor({ timeout: 8000 })
    await button('创建第一条定时任务').waitFor()
    await shot('settings-schedules-empty')

    await button('新建定时任务').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: '新建定时任务', exact: true }).waitFor({ timeout: 8000 })
    await dialog.getByLabel('定时任务名称').fill('验收定时')
    await dialog.getByRole('combobox', { name: '重复方式' }).waitFor()
    await dialog.getByLabel('执行时间').waitFor()
    for (const tab of ['工作流', '智能体', '脚本']) {
      await dialog.getByRole('tab', { name: tab, exact: true }).waitFor({ timeout: 8000 })
    }
    await page.waitForTimeout(250)
    await shot('settings-schedule-dialog')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 10000 })

    await page.getByRole('checkbox', { name: '启用定时任务 验收定时' }).waitFor({ timeout: 8000 })
    await button('立即运行 验收定时').waitFor()
    await button('编辑定时任务 验收定时').waitFor()
    await button('删除定时任务 验收定时').waitFor()
    await page.getByText('共 1 条', { exact: true }).waitFor({ timeout: 8000 })
    const rows = sql("SELECT rules_json FROM rule_sets WHERE id = 'current'")
    const rules = JSON.parse(rows[0]?.rules_json ?? '[]')
    if (!rules.some((rule) => rule.name === '验收定时')) {
      throw new Error(`库内没有验收定时：${JSON.stringify(rules)}`)
    }
    await shot('settings-schedule-created')

    await button('编辑定时任务 验收定时').click()
    const editDialog = page.getByRole('dialog')
    await editDialog.getByRole('heading', { name: '编辑定时任务', exact: true }).waitFor({ timeout: 8000 })
    await editDialog.getByRole('tab', { name: '脚本', exact: true }).click()
    await editDialog.getByLabel('脚本运行时').waitFor({ timeout: 8000 })
    await editDialog.getByLabel('脚本跑法').waitFor()
    await editDialog.getByLabel('脚本超时').waitFor()
    await page.waitForTimeout(250)
    await shot('settings-schedule-edit-script')
    await editDialog.getByRole('button', { name: '取消', exact: true }).click()
    await editDialog.waitFor({ state: 'hidden', timeout: 8000 })

    await button('删除定时任务 验收定时').click()
    const confirm = page.getByRole('dialog')
    await confirm.getByRole('heading', { name: '删除定时任务', exact: true }).waitFor({ timeout: 8000 })
    await page.waitForTimeout(250)
    await shot('settings-schedule-delete-confirm')
    await confirm.getByRole('button', { name: '删除', exact: true }).click()
    await confirm.waitFor({ state: 'hidden', timeout: 10000 })
    await page.getByRole('checkbox', { name: '启用定时任务 验收定时' }).waitFor({ state: 'hidden', timeout: 10000 })
    const after = sql("SELECT rules_json FROM rule_sets WHERE id = 'current'")
    const leftover = JSON.parse(after[0]?.rules_json ?? '[]').filter((rule) => rule.name === '验收定时')
    if (leftover.length !== 0) throw new Error(`删除后库内仍有：${JSON.stringify(leftover)}`)
    return '空态 → 新建（默认每天 09:00、工作流目标）→ 行操作齐全且 rules_json 落库 → 编辑弹窗脚本字段可见 → 删除确认后行消失、库内清空'
  })

  await step('usage-settings 用量只读面板', async () => {
    await clickNav('用量', '/settings/usage')
    await heading('用量').waitFor()
    await main().getByRole('heading', { name: '近 7 天', exact: true }).waitFor({ timeout: 8000 })
    await main().getByText('还没有已结束的轮次。', { exact: true }).waitFor({ timeout: 8000 })
    assert((await main().getByRole('textbox').count()) === 0, '用量页不应有输入框')
    assert((await main().getByRole('button', { name: /保存/ }).count()) === 0, '用量页不应有保存按钮')
    await shot('settings-usage')
    return '近 7 天标题与空态可见；无输入框与保存按钮'
  })

  await step('connections-settings 连接总览与 GitHub / 飞书 / Webhook 子页', async () => {
    await clickNav('连接', '/settings/connections')
    await heading('连接').waitFor()
    for (const label of ['打开连接 GitHub', '打开连接 飞书', '打开连接 Webhook 通道', '打开连接 Webhook 来源']) {
      await button(label).waitFor()
    }
    await shot('settings-connections')
    const backToConnections = async () => {
      await button('返回连接').click()
      await waitPath('/settings/connections')
      await heading('连接').waitFor()
    }

    await button('打开连接 GitHub').click()
    await waitPath('/settings/connections/github')
    await heading('GitHub').waitFor()
    await heading('连接状态').waitFor()
    await main().getByText('GitHub CLI', { exact: true }).waitFor({ timeout: 10000 })
    await button('重新检查 GitHub 连接').waitFor()
    assert((await main().getByRole('switch').count()) === 0, 'GitHub 子页不应有开关')
    assert((await main().getByRole('button', { name: /保存/ }).count()) === 0, 'GitHub 子页不应有保存按钮')
    assert(
      (await nav().getByRole('button', { name: '连接', exact: true }).getAttribute('aria-current')) === 'page',
      '连接子页侧栏父栏目未标记 aria-current=page',
    )
    await button('返回连接').waitFor()
    await shot('settings-connection-github')
    await backToConnections()

    await button('打开连接 飞书').click()
    await waitPath('/settings/connections/feishu')
    await heading('飞书').waitFor()
    await heading('飞书连接').waitFor()
    await button('添加连接').waitFor()
    await button('管理本机应用').waitFor()
    await page.getByRole('checkbox', { name: '飞书 授权 spawn' }).waitFor()
    await shot('settings-connection-feishu')
    await backToConnections()

    await button('打开连接 Webhook 来源').click()
    await waitPath('/settings/connections/webhook')
    await heading('Webhook 来源').waitFor()
    assert((await page.getByLabel('Webhook 来源 监听端口').inputValue()) === '47615', '监听端口默认值不符')
    assert((await page.getByLabel('Webhook 来源 请求路径').inputValue()) === '/webhook', '请求路径默认值不符')
    assert((await page.getByLabel('Webhook 来源 时间窗（秒）').inputValue()) === '300', '时间窗默认值不符')
    const secret = page.getByLabel('Webhook 来源 签名密钥')
    assert((await secret.getAttribute('type')) === 'password', '签名密钥不是 password 输入框')
    assert((await secret.inputValue()) === '', '签名密钥不应回显值')
    assert((await secret.getAttribute('placeholder')) === '未设置', '签名密钥未设置占位不符')
    await page.getByRole('checkbox', { name: 'Webhook 来源 授权 net' }).waitFor()
    await shot('settings-connection-webhook')
    await backToConnections()

    await button('打开连接 Webhook 通道').click()
    await waitPath('/settings/connections/webhook-channel')
    await heading('Webhook 通道').waitFor()
    await page.getByLabel('Webhook 通道 投递地址').waitFor()
    assert(
      (await page.getByLabel('Webhook 通道 访问令牌').getAttribute('type')) === 'password',
      '访问令牌不是 password 输入框',
    )
    await backToConnections()
    return '连接总览四张卡；子页经卡片进入并可返回总览；GitHub 只读、飞书面板、Webhook 配置表单与只写 secret 均可见'
  })

  await step('harness 总览与执行器子页（含新建运行时固定执行器）', async () => {
    await clickNav('Harness', '/settings/harness')
    await heading('Harness').waitFor()
    await main().getByRole('heading', { name: '执行器插件', exact: true }).waitFor()
    for (const name of ['DeepSeek Harness', 'Claude Code', 'Hermes Agent', '通用命令', '远端 Worker']) {
      await main().getByRole('button', { name: new RegExp(`^${name} `) }).waitFor()
    }
    await shot('settings-harness')

    await main()
      .getByRole('region', { name: '执行器插件' })
      .getByRole('button', { name: /^Claude Code / })
      .click()
    await waitPath('/settings/harness/claude')
    await main().getByRole('heading', { name: '执行器插件', exact: true }).waitFor()
    assert(
      (await nav().getByRole('button', { name: 'Harness', exact: true }).getAttribute('aria-current')) === 'page',
      'Harness 子页侧栏父栏目未标记 aria-current=page',
    )
    await button('返回 Harness').waitFor()
    assert((await page.getByLabel('Claude Code 命令').inputValue()) === 'claude', 'Claude Code 命令默认值不符')
    await page.getByRole('checkbox', { name: 'Claude Code 授权 spawn' }).waitFor()
    const removedFields =
      (await main().getByText('权限模式', { exact: true }).count()) +
      (await main().getByText('推理强度', { exact: true }).count())
    assert(removedFields === 0, '执行器子页仍展示已删除的无效字段')

    await page.getByRole('button', { name: '新建运行时', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: '新建运行时', exact: true }).waitFor()
    await page.waitForFunction(
      () => {
        const scope = document.querySelector('[role="dialog"]')
        const trigger = scope?.querySelector('[aria-label="运行时执行器"]')
        const input = scope?.querySelector('input[aria-label="运行时命令"]')
        return (
          trigger?.textContent?.includes('Claude Code') === true &&
          input instanceof HTMLInputElement &&
          input.value === 'claude'
        )
      },
      undefined,
      { timeout: 8000 },
    )
    assert((await dialog.getByLabel('运行时执行器').isDisabled()) === true, '新建运行时的执行器应锁定')
    await shot('settings-harness-new-runtime')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })

    await button('返回 Harness').click()
    await waitPath('/settings/harness')
    await heading('Harness').waitFor()
    await main().getByRole('heading', { name: '执行器插件', exact: true }).waitFor()
    return '五张执行器卡片；经卡片进入 Claude Code 子页且可返回 Harness；命令预填且无无效字段；新建运行时锁定 Claude Code'
  })

  await step('dependencies-panel 依赖页只显示 Node.js 与 Git', async () => {
    await clickNav('依赖', '/settings/dependencies')
    await heading('依赖').waitFor()
    await main().getByRole('heading', { name: '检测结果', exact: true }).waitFor()
    await main().getByText('Node.js', { exact: true }).waitFor({ timeout: 10000 })
    await main().getByText('Git', { exact: true }).waitFor({ timeout: 10000 })
    assert((await main().getByText('GitHub CLI', { exact: true }).count()) === 0, '依赖页不应再出现 GitHub CLI')
    await button('重新检查系统依赖').waitFor()
    await shot('settings-dependencies')
    return '检测结果只有 Node.js 与 Git，无 GitHub CLI'
  })

  await step('service-panel 服务栏七行与当前实例一致', async () => {
    await clickNav('服务', '/settings/service')
    await heading('服务').waitFor()
    if ((await nav().getByRole('button', { name: '服务', exact: true }).getAttribute('aria-current')) !== 'page') {
      throw new Error('服务项未标记 aria-current=page')
    }
    const payload = await page.evaluate(async () => await (await fetch('/api/info')).json())
    const info = payload.value
    const origin = new URL(page.url()).origin
    if (origin !== state.url) throw new Error(`页面 origin=${origin}，state.url=${state.url}`)
    if (info.pid !== state.pid || info.dataDir !== state.dataDir) throw new Error('/api/info 与 state 不一致')
    const started = await page.evaluate((iso) => {
      const parts = new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date(iso))
      const pick = (type) => parts.find((part) => part.type === type)?.value ?? ''
      return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
    }, info.startedAt)
    for (const label of ['地址', '服务版本', '内核版本', '数据目录', '默认工作目录', '启动时间', '进程号']) {
      await main().getByText(label, { exact: true }).waitFor({ timeout: 8000 })
    }
    for (const value of [origin, info.version, info.kernelVersion, info.dataDir, info.defaultWorkdir, started, String(info.pid)]) {
      await main().getByText(value, { exact: true }).waitFor({ timeout: 8000 })
    }
    await page.getByText('只读 · 改配置走环境变量', { exact: true }).waitFor({ timeout: 8000 })
    await shot('settings-service')
    return `origin=${origin}；version=${info.version}；kernel=${info.kernelVersion}；pid=${info.pid}；startedAt=${started}`
  })

  await step('只读：服务面板无输入框与保存按钮', async () => {
    const inputs = await main().getByRole('textbox').count()
    const save = await main().getByRole('button', { name: /保存/ }).count()
    if (inputs !== 0 || save !== 0) throw new Error(`textbox=${inputs}；保存按钮=${save}`)
    return `textbox=${inputs}；保存按钮=${save}`
  })

  await step('general-settings 通用空态且无假开关、无通用插件子项', async () => {
    await clickNav('通用', '/settings/general')
    await heading('通用').waitFor()
    await page.getByText('语言、开机启动等通用设置将在后续提供', { exact: true }).waitFor()
    for (const role of ['switch', 'checkbox', 'textbox']) {
      const count = await main().getByRole(role).count()
      assert(count === 0, `通用页不应有 ${role}，实际 ${count}`)
    }
    assert(
      (await nav().getByRole('button', { name: '插件', exact: true }).count()) === 0,
      '无通用插件时不应显示插件子项',
    )
    await shot('settings-general')
    return '空态说明可见，无开关/复选框/输入框；侧栏无插件子项'
  })

  await step('settings-command-palette 命令面板设置入口', async () => {
    await page.keyboard.press('ControlOrMeta+k')
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: '搜索命令' }).waitFor({ timeout: 8000 })
    await dialog.getByRole('combobox', { name: '搜索命令' }).fill('设置：定时任务')
    await dialog.getByRole('option', { name: /设置：定时任务/ }).click()
    await waitPath('/settings/schedules')
    await heading('定时任务').waitFor({ timeout: 8000 })
    return '命令面板搜「设置：定时任务」跳到 /settings/schedules'
  })

  await step('回到工作台', async () => {
    await button('返回工作台').click()
    await nav().waitFor({ state: 'hidden', timeout: 10000 })
    await heading('验证流程').waitFor({ timeout: 10000 })
    await button('设置').waitFor({ timeout: 8000 })
    return '设置导航隐藏，看板标题验证流程与设置入口重新可见'
  })

  writeFileSync(path.join(artifacts, 'settings.aria.txt'), await page.locator('body').ariaSnapshot(), 'utf8')
  return { feature: 'settings', steps }
}
