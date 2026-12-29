/** 设置十一个栏目与连接 / Harness 子页逐个打开（features/settings.md 的 settings-nav 之外的补充抽查：每页都要有内容） */
const TOP_LEVEL = ['通用', '外观', '通知', '智能体', '工作流', '定时任务', '用量', '连接', 'Harness', '依赖', '服务']
const GROUPS = [
  {
    name: '连接',
    overviewPath: '/settings/connections',
    backLabel: '返回连接',
    cards: [
      { name: 'GitHub', button: '打开连接 GitHub' },
      { name: '飞书', button: '打开连接 飞书' },
      { name: 'Webhook 通道', button: '打开连接 Webhook 通道' },
      { name: 'Webhook 来源', button: '打开连接 Webhook 来源' },
    ],
  },
  {
    name: 'Harness',
    overviewPath: '/settings/harness',
    backLabel: '返回 Harness',
    cards: [
      { name: 'DeepSeek Harness', button: /^DeepSeek Harness / },
      { name: 'Claude Code', button: /^Claude Code / },
      { name: 'Hermes Agent', button: /^Hermes Agent / },
      { name: '通用命令', button: /^通用命令 / },
      { name: '远端 Worker', button: /^远端 Worker / },
    ],
  },
]

export default async function run({ page, shot }) {
  const panels = []
  const nav = () => page.getByRole('navigation', { name: '设置栏目' })
  const main = () => page.locator('main')
  const snapshot = async () =>
    (await main().innerText().catch(() => page.locator('body').innerText())).replace(/\s+/g, ' ').trim()

  await page.getByRole('navigation', { name: '应用导航' }).getByRole('button', { name: '看板' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await nav().waitFor()
  await nav().getByRole('button', { name: '连接', exact: true }).waitFor({ timeout: 10000 })

  for (const name of TOP_LEVEL) {
    await nav().getByRole('button', { name, exact: true }).click()
    await page.getByRole('heading', { name, exact: true }).waitFor({ timeout: 8000 })
    await page.waitForTimeout(150)
    const text = await snapshot()
    const current = await nav().getByRole('button', { name, exact: true }).getAttribute('aria-current')
    await shot(`settings-${encodeURIComponent(name)}`)
    panels.push({ name, current, chars: text.length, head: text.slice(0, 160) })
  }

  for (const group of GROUPS) {
    await nav().getByRole('button', { name: group.name, exact: true }).click()
    await page.waitForFunction((expected) => window.location.pathname === expected, group.overviewPath, {
      timeout: 8000,
    })
    await page.getByRole('heading', { name: group.name, exact: true }).waitFor()
    const cardScope =
      group.name === 'Harness' ? main().getByRole('region', { name: '执行器插件' }) : main()
    for (const card of group.cards) {
      await cardScope.getByRole('button', { name: card.button }).click()
      await page.waitForFunction((previous) => window.location.pathname !== previous, group.overviewPath, {
        timeout: 8000,
      })
      await page.waitForTimeout(150)
      const text = await snapshot()
      const current = await nav()
        .getByRole('button', { name: group.name, exact: true })
        .getAttribute('aria-current')
      const label = `${group.name}/${card.name}`
      await shot(`settings-${encodeURIComponent(group.name)}-${encodeURIComponent(card.name)}`)
      panels.push({ name: label, current, chars: text.length, head: text.slice(0, 160) })
      await page.getByRole('button', { name: group.backLabel, exact: true }).click()
      await page.waitForFunction((expected) => window.location.pathname === expected, group.overviewPath, {
        timeout: 8000,
      })
      await page.getByRole('heading', { name: group.name, exact: true }).waitFor()
    }
  }

  return { panels }
}
