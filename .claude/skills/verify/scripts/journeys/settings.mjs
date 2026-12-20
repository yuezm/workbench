/** 功能 4/5：设置与服务信息（features/settings.md） */
import { writeFileSync } from 'node:fs'
import path from 'node:path'

export default async function run({ page, shot, artifacts, state }) {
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

  await step('settings-enter 从工作台进设置', async () => {
    await page.getByRole('navigation', { name: '应用导航' }).getByRole('button', { name: '看板' }).click()
    await page.getByRole('heading', { name: '验证流程', exact: true }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await nav().waitFor({ timeout: 10000 })
    const current = await nav().getByRole('button', { name: '运行时', exact: true }).getAttribute('aria-current')
    if (current !== 'page') throw new Error(`首次进入默认栏目 aria-current=${current}`)
    return '设置栏目导航可见，首次默认运行时'
  })

  await step('settings-nav 七个栏目及顺序', async () => {
    const items = (await nav().getByRole('button').allInnerTexts()).map((t) => t.trim())
    const want = ['运行时', '智能体', '工作流', '规则', '用量', '插件', '服务']
    if (JSON.stringify(items) !== JSON.stringify(want)) {
      throw new Error(`栏目不符：实际=${JSON.stringify(items)}`)
    }
    await shot('settings-nav')
    return JSON.stringify(items)
  })

  await step('service-panel 服务栏七行与当前实例一致', async () => {
    await page.getByRole('button', { name: '服务', exact: true }).click()
    await page.getByRole('heading', { name: '服务', exact: true }).waitFor({ timeout: 10000 })
    if ((await page.getByRole('button', { name: '服务', exact: true }).getAttribute('aria-current')) !== 'page') {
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

  await step('回到工作台', async () => {
    await page.getByRole('button', { name: '返回工作台', exact: true }).click()
    await nav().waitFor({ state: 'hidden', timeout: 10000 })
    await page.getByRole('heading', { name: '验证流程', exact: true }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: '设置', exact: true }).waitFor({ timeout: 8000 })
    return '设置导航隐藏，看板标题验证流程与设置入口重新可见'
  })

  writeFileSync(path.join(artifacts, 'settings.aria.txt'), await page.locator('body').ariaSnapshot(), 'utf8')
  return { feature: 'settings', steps }
}
