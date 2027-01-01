/** 功能 5/5：工作流编辑器（阶段画布，features/workflow-editor.md） */
import { writeFileSync } from 'node:fs'
import path from 'node:path'

export default async function run({ page, shot, sql, artifacts }) {
  const steps = []
  const step = async (name, fn) => {
    try {
      steps.push({ name, ok: true, detail: (await fn()) ?? '' })
    } catch (error) {
      steps.push({ name, ok: false, detail: String(error?.message ?? error).split('\n')[0] })
    }
    return steps.at(-1).ok
  }
  const dialog = () => page.getByRole('dialog')
  const toolbar = () => page.getByRole('toolbar', { name: '画布工具条' })
  const stageList = () => page.getByRole('list', { name: '阶段列表' })
  const stageLabels = async () =>
    (
      await stageList()
        .getByRole('button')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
    ).filter((label) => typeof label === 'string' && label.startsWith('阶段 '))
  const order = async () =>
    (
      await page
        .getByRole('button', { name: /^编辑工作流 / })
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
    ).map((label) => String(label).replace('编辑工作流 ', ''))
  const openEditor = async () => {
    await page.getByRole('navigation', { name: '应用导航' }).getByRole('button', { name: '看板' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('navigation', { name: '设置栏目' }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: '工作流', exact: true }).click()
    await page.getByRole('button', { name: '新建工作流', exact: true }).waitFor({ timeout: 10000 })
  }
  const openCanvasFromList = async () => {
    await page.getByRole('button', { name: '新建工作流', exact: true }).click()
  }
  /** 等命令落库后工具条的「保存」重新可用（saving 状态已清） */
  const waitSaveReady = async () => {
    await page.waitForFunction(
      () => {
        const bar = document.querySelector('header[role="toolbar"][aria-label="画布工具条"]')
        if (bar === null) return false
        const button = Array.from(bar.querySelectorAll('button')).find(
          (item) => item.textContent?.trim() === '保存',
        )
        return button !== undefined && !button.disabled
      },
      undefined,
      { timeout: 10000 },
    )
  }
  const waitForDb = async (label, fn) => {
    const started = Date.now()
    while (Date.now() - started < 12000) {
      const rows = fn()
      if (rows.length > 0) return rows
      await page.waitForTimeout(100)
    }
    throw new Error(`等待落库超时：${label}`)
  }

  await step('入口：设置 → 工作流', async () => {
    await openEditor()
    const names = await order()
    await page.getByLabel('阶段链：验证流程').waitFor({ timeout: 8000 })
    return `现有=${JSON.stringify(names)}`
  })

  await step('wf-new-blank 从空白新建（四个内置阶段，保存后替换地址并落库）', async () => {
    await openCanvasFromList()
    await page.getByRole('menuitem', { name: '从空白新建工作流', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows\/new$/, { timeout: 8000 })
    await page.getByRole('region', { name: '阶段画布' }).waitFor({ timeout: 8000 })
    const toolbarButtons = (
      await toolbar().getByRole('button').allInnerTexts()
    ).map((text) => text.replace(/\s+/g, ' ').trim())
    const labels = await stageLabels()
    const expected = [
      '阶段 待办，不交接，内置',
      '阶段 已阻塞，不交接，内置',
      '阶段 已完成，不交接，内置',
      '阶段 已取消，不交接，内置',
    ]
    if (JSON.stringify(labels) !== JSON.stringify(expected)) {
      throw new Error(`内置阶段不符：${JSON.stringify(labels)}`)
    }
    if (!toolbarButtons.includes('保存') || !toolbarButtons.includes('取消')) {
      throw new Error(`工具条按钮不符：${JSON.stringify(toolbarButtons)}`)
    }
    await page.getByLabel('工作流名称').fill('空白验证流')
    await shot('workflow-blank-canvas')
    const beforeSave = sql("SELECT name FROM workflows WHERE name = '空白验证流'")
    if (beforeSave.length !== 0) throw new Error('保存前草稿竟然已落库')
    await toolbar().getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows\/(?!new(?:\?|$))[^/?]+$/, { timeout: 10000 })
    await waitSaveReady()
    const rows = await waitForDb('空白验证流落库', () =>
      sql("SELECT name FROM workflows WHERE name = '空白验证流'"),
    )
    await page.getByRole('button', { name: '返回工作流', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows$/, { timeout: 8000 })
    await page.getByRole('button', { name: '编辑工作流 空白验证流', exact: true }).waitFor({ timeout: 10000 })
    await page.getByLabel('阶段链：空白验证流').waitFor({ timeout: 8000 })
    return `草稿阶段=${JSON.stringify(labels)}；工具条=${JSON.stringify(toolbarButtons)}；库内=${JSON.stringify(rows.map((r) => r.name))}`
  })

  await step('wf-new-template SOP 模板预填 10 阶段，未绑智能体保存被拒', async () => {
    await openCanvasFromList()
    await page.getByRole('menuitem', { name: '使用模板 产品发现', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows\/new\?template=product-discovery$/, { timeout: 8000 })
    await page.getByRole('region', { name: '阶段画布' }).waitFor({ timeout: 8000 })
    const name = await page.getByLabel('工作流名称').inputValue()
    const labels = await stageLabels()
    await shot('workflow-template-canvas')
    await toolbar().getByRole('button', { name: '保存', exact: true }).click()
    const alert = page.getByRole('alert').filter({ hasText: '必须选择智能体' }).first()
    await alert.waitFor({ timeout: 8000 })
    const alertText = await alert.innerText()
    await shot('workflow-template-rejected')
    if (labels.length !== 10) throw new Error(`模板阶段数=${labels.length}，应为 10`)
    if (!labels.includes('阶段 机会识别，智能体')) throw new Error(`模板阶段不符：${JSON.stringify(labels)}`)
    if (!labels.includes('阶段 立项评审，交给用户')) throw new Error(`模板阶段不符：${JSON.stringify(labels)}`)
    if (!alertText.includes('机会识别')) throw new Error(`拒绝文案=${alertText}`)
    const db = sql("SELECT name FROM workflows WHERE name = '产品发现'")
    if (db.length !== 0) throw new Error('被拒的定义竟然落库了')
    await page.getByRole('button', { name: '返回工作流', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows$/, { timeout: 8000 })
    await dialog().waitFor({ state: 'hidden', timeout: 8000 })
    return `名称=${name}；阶段=${JSON.stringify(labels)}；保存被拒文案=「${alertText}」`
  })

  await step('wf-edit 改名、加阶段、阶段名必填拦截后保存', async () => {
    await page.getByRole('button', { name: '编辑工作流 空白验证流', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows\/[^/?]+$/, { timeout: 8000 })
    await page.getByRole('complementary', { name: '属性面板' }).waitFor({ timeout: 8000 })
    await page.getByRole('complementary', { name: '阶段列表侧栏' }).waitFor({ timeout: 8000 })
    await page.getByLabel('工作流名称').fill('空白验证流-改名')
    await toolbar().getByRole('button', { name: '添加阶段', exact: true }).click()
    const labelsAfterAdd = await stageLabels()
    if (labelsAfterAdd.length !== 5) throw new Error(`添加阶段后不是 5 项：${JSON.stringify(labelsAfterAdd)}`)
    const stageName = page.getByLabel('阶段2名称', { exact: true })
    if ((await stageName.inputValue()) !== '阶段1') throw new Error(`新阶段默认名=${await stageName.inputValue()}`)
    await stageName.fill('')
    await toolbar().getByRole('button', { name: '保存', exact: true }).click()
    const alert = page.getByRole('alert').filter({ hasText: '阶段名称必填' }).first()
    await alert.waitFor({ timeout: 8000 })
    const alertText = await alert.innerText()
    if ((await page.getByRole('button', { name: '编辑工作流 空白验证流-改名', exact: true }).count()) !== 0) {
      throw new Error('非法定义已落库')
    }
    await stageName.fill('执行阶段')
    await toolbar().getByRole('button', { name: '保存', exact: true }).click()
    const db = await waitForDb('改名并加阶段落库', () => {
      const rows = sql(
        `SELECT w.name AS name, COUNT(*) AS stages FROM workflows w JOIN workflow_stages s ON s.workflow_id=w.id
         WHERE w.name = ? GROUP BY w.id`,
        ['空白验证流-改名'],
      )
      return rows.length === 1 && rows[0].stages === 5 ? rows : []
    })
    await waitSaveReady()
    await page.getByRole('button', { name: '阶段 执行阶段，不交接', exact: true }).waitFor({ timeout: 8000 })
    await page.getByRole('group', { name: '阶段 执行阶段，不交接', exact: true }).waitFor({ timeout: 8000 })
    return `空阶段名被拦「${alertText}」；改名并加阶段后库内=${JSON.stringify(db[0])}；画布阶段=${JSON.stringify(labelsAfterAdd)}`
  })

  await step('wf-leave 选中阶段、未保存离开确认、取消丢弃草稿', async () => {
    const stageButton = page.getByRole('button', { name: '阶段 执行阶段，不交接', exact: true })
    await stageButton.click()
    const current = await stageButton.getAttribute('aria-current')
    if (current !== 'true') throw new Error(`选中列表项 aria-current=${current}`)
    const nameInput = page.getByLabel('阶段2名称', { exact: true })
    if ((await nameInput.inputValue()) !== '执行阶段') throw new Error(`属性面板阶段名=${await nameInput.inputValue()}`)
    await nameInput.fill('改一半')
    await page.getByRole('button', { name: '返回工作流', exact: true }).click()
    const leaveDialog = dialog()
    await leaveDialog.waitFor({ timeout: 8000 })
    await leaveDialog.getByRole('heading', { name: '放弃未保存的改动？', exact: true }).waitFor({ timeout: 8000 })
    await shot('workflow-leave-confirm')
    await leaveDialog.getByRole('button', { name: '继续编辑', exact: true }).click()
    await leaveDialog.waitFor({ state: 'hidden', timeout: 8000 })
    if (!/\/settings\/workflows\/[^/?]+$/.test(page.url()) || page.url().endsWith('/new')) {
      throw new Error(`继续编辑后地址=${page.url()}`)
    }
    if ((await nameInput.inputValue()) !== '改一半') throw new Error('继续编辑后草稿被丢了')
    await toolbar().getByRole('button', { name: '取消', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows$/, { timeout: 8000 })
    await dialog().waitFor({ state: 'hidden', timeout: 8000 })
    const rows = sql(
      `SELECT s.name AS name FROM workflow_stages s JOIN workflows w ON w.id = s.workflow_id
       WHERE w.name = ? ORDER BY s.position`,
      ['空白验证流-改名'],
    )
    if (rows.some((row) => row.name === '改一半')) throw new Error('取消后草稿竟然落库')
    if (!rows.some((row) => row.name === '执行阶段')) throw new Error(`库内阶段=${JSON.stringify(rows)}`)
    return `离开确认「放弃未保存的改动？」→ 继续编辑保留草稿 → 取消丢弃；库内阶段=${JSON.stringify(rows.map((r) => r.name))}`
  })

  await step('wf-reorder 拖拽排序，刷新后仍在', async () => {
    const before = await order()
    await page
      .getByRole('button', { name: '拖动排序：工作流 空白验证流-改名', exact: true })
      .dragTo(page.getByRole('button', { name: '拖动排序：工作流 验证流程', exact: true }))
    await page.waitForTimeout(400)
    const after = await order()
    await page.reload()
    await page.getByRole('button', { name: '新建工作流', exact: true }).waitFor({ timeout: 10000 })
    const reloaded = await order()
    await shot('workflow-reordered')
    if (JSON.stringify(after) === JSON.stringify(before)) throw new Error(`拖动后顺序没变：${JSON.stringify(after)}`)
    if (JSON.stringify(reloaded) !== JSON.stringify(after)) throw new Error(`刷新后顺序变了：${JSON.stringify(reloaded)}`)
    return `前=${JSON.stringify(before)} → 拖后=${JSON.stringify(after)} → 刷新后=${JSON.stringify(reloaded)}`
  })

  await step('wf-remove 删除先弹确认，取消保留、确认后级联删除', async () => {
    const target = page.getByRole('button', { name: '删除工作流 空白验证流-改名', exact: true })
    await target.click()
    let box = dialog()
    await box.waitFor({ timeout: 8000 })
    await box.getByRole('heading', { name: '删除工作流', exact: true }).waitFor({ timeout: 8000 })
    const desc = await box.innerText()
    if (!desc.includes('不可撤销') || !desc.includes('执行记录')) throw new Error(`确认文案=${desc}`)
    const before = sql('SELECT name FROM workflows WHERE name = ?', ['空白验证流-改名'])
    if (before.length !== 1) throw new Error('确认框出现时工作流已不在库里')
    await shot('workflow-delete-confirm')
    await box.getByRole('button', { name: '取消', exact: true }).click()
    await box.waitFor({ state: 'hidden', timeout: 8000 })
    if (!(await page.getByRole('button', { name: '编辑工作流 空白验证流-改名', exact: true }).isVisible())) {
      throw new Error('取消确认后工作流行却消失了')
    }
    await target.click()
    box = dialog()
    await box.getByRole('heading', { name: '删除工作流', exact: true }).waitFor({ timeout: 8000 })
    await box.getByRole('button', { name: '删除', exact: true }).click()
    await box.waitFor({ state: 'hidden', timeout: 10000 })
    await page
      .getByRole('button', { name: '编辑工作流 空白验证流-改名', exact: true })
      .waitFor({ state: 'hidden', timeout: 10000 })
    const db = sql("SELECT name FROM workflows WHERE name LIKE '空白验证流%'")
    if (db.length > 0) throw new Error(`库里还有：${JSON.stringify(db)}`)
    await shot('workflow-deleted')
    return `确认框出现时库内仍在；取消后行恢复可见；确认删除后行消失，剩余=${JSON.stringify(sql('SELECT name FROM workflows').map((r) => r.name))}`
  })

  writeFileSync(path.join(artifacts, 'workflow-editor.aria.txt'), await page.locator('body').ariaSnapshot(), 'utf8')
  return { feature: 'workflow-editor', steps }
}
