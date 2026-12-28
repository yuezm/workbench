/** 设置十一个栏目与分组子页逐个打开（features/settings.md 的 settings-nav 之外的补充抽查：每页都要有内容） */
const TOP_LEVEL = ['通用', '外观', '通知', '智能体', '工作流', '定时任务', '用量', '连接', 'Harness', '依赖', '服务']
const GROUPS = ['连接', 'Harness']

export default async function run({ page, shot }) {
  const panels = []
  const nav = () => page.getByRole('navigation', { name: '设置栏目' })
  const main = () => page.locator('main')
  const snapshot = async () =>
    (await main().innerText().catch(() => page.locator('body').innerText())).replace(/\s+/g, ' ').trim()

  await page.getByRole('navigation', { name: '应用导航' }).getByRole('button', { name: '看板' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await nav().waitFor()
  await nav().getByRole('button', { name: 'Claude Code', exact: true }).waitFor({ timeout: 10000 })

  for (const name of TOP_LEVEL) {
    await nav().getByRole('button', { name, exact: true }).click()
    await page.getByRole('heading', { name, exact: true }).waitFor({ timeout: 8000 })
    await page.waitForTimeout(150)
    const text = await snapshot()
    const current = await nav().getByRole('button', { name, exact: true }).getAttribute('aria-current')
    await shot(`settings-${encodeURIComponent(name)}`)
    panels.push({ name, current, chars: text.length, head: text.slice(0, 160) })
  }

  for (const groupName of GROUPS) {
    const childButtons = nav().getByRole('group', { name: groupName }).getByRole('button')
    const names = (await childButtons.allInnerTexts()).map((text) => text.trim())
    for (const name of names) {
      const before = new URL(page.url()).pathname
      await nav().getByRole('group', { name: groupName }).getByRole('button', { name, exact: true }).click()
      await page.waitForFunction((previous) => window.location.pathname !== previous, before, {
        timeout: 8000,
      })
      await page.waitForTimeout(150)
      const text = await snapshot()
      const current = await nav()
        .getByRole('group', { name: groupName })
        .getByRole('button', { name, exact: true })
        .getAttribute('aria-current')
      const label = `${groupName}/${name}`
      await shot(`settings-${encodeURIComponent(groupName)}-${encodeURIComponent(name)}`)
      panels.push({ name: label, current, chars: text.length, head: text.slice(0, 160) })
    }
  }

  return { panels }
}
