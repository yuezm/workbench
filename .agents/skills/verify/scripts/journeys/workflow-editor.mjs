/** 功能 5/5：工作流编辑器（features/workflow-editor.md） */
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
  const stageChips = () => dialog().getByLabel(/^阶段\d+$/)
  const row = (name) => page.getByRole('listitem').filter({ has: page.getByRole('button', { name: `选择工作流 ${name}`, exact: true }) })
  const openEditor = async () => {
    await page.getByRole('navigation', { name: '应用导航' }).getByRole('button', { name: '看板' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('navigation', { name: '设置栏目' }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: '工作流', exact: true }).click()
    await page.getByRole('button', { name: '新建工作流', exact: true }).waitFor({ timeout: 10000 })
  }
  const order = async () =>
    (
      await page
        .getByRole('button', { name: /^选择工作流 / })
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
    ).map((label) => String(label).replace('选择工作流 ', ''))

  await step('入口：设置 → 工作流', async () => {
    await openEditor()
    return `现有=${JSON.stringify(await order())}`
  })

  await step('wf-new-blank 从空白创建（四个内置阶段）', async () => {
    await page.getByRole('button', { name: '新建工作流', exact: true }).click()
    await page.getByRole('menuitem', { name: '从空白创建工作流', exact: true }).click()
    await dialog().waitFor({ timeout: 8000 })
    await dialog().getByText('工作流定义', { exact: true }).first().waitFor({ timeout: 8000 })
    const chips = await stageChips().count()
    const names = (await stageChips().allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())
    await dialog().getByLabel('工作流名称').fill('空白验证流')
    await shot('workflow-blank-dialog')
    if (chips !== 4) throw new Error(`草稿阶段数=${chips}，应为 4`)
    if (!names.some((name) => name.includes('待办')) || !names.some((name) => name.includes('已取消'))) {
      throw new Error(`内置阶段不符：${JSON.stringify(names)}`)
    }
    await dialog().getByRole('button', { name: '保存', exact: true }).click()
    await dialog().waitFor({ state: 'hidden', timeout: 10000 })
    await page.getByRole('button', { name: '选择工作流 空白验证流', exact: true }).waitFor({ timeout: 10000 })
    const db = sql('SELECT name FROM workflows')
    if (!db.some((item) => item.name === '空白验证流')) throw new Error('空白验证流未落库')
    return `草稿阶段=${JSON.stringify(names)}；库内=${JSON.stringify(db.map((r) => r.name))}`
  })

  await step('wf-new-template SOP 模板预填 10 阶段，未绑智能体保存被拒', async () => {
    await page.getByRole('button', { name: '新建工作流', exact: true }).click()
    await page.getByRole('menuitem', { name: '使用模板 产品发现', exact: true }).click()
    await dialog().waitFor({ timeout: 8000 })
    const name = await dialog().getByLabel('工作流名称').inputValue()
    const chips = await stageChips().count()
    const names = (await stageChips().allInnerTexts()).map((n) => n.replace(/\s+/g, ' ').trim())
    await shot('workflow-template-dialog')
    await dialog().getByRole('button', { name: '保存', exact: true }).click()
    const alert = dialog().getByRole('alert').first()
    await alert.waitFor({ timeout: 8000 })
    const alertText = await alert.innerText()
    await shot('workflow-template-rejected')
    if (chips !== 10) throw new Error(`模板阶段数=${chips}，应为 10`)
    if (!alertText.includes('机会识别')) throw new Error(`拒绝文案=${alertText}`)
    const db = sql("SELECT name FROM workflows WHERE name = '产品发现'")
    if (db.length !== 0) throw new Error('被拒的定义竟然落库了')
    await page.keyboard.press('Escape')
    await dialog().waitFor({ state: 'hidden', timeout: 8000 })
    return `名称=${name}；阶段=${JSON.stringify(names)}；保存被拒文案=「${alertText}」`
  })

  await step('wf-edit 改名、加阶段、阶段名必填拦截后保存', async () => {
    await row('空白验证流').getByRole('button', { name: '编辑', exact: true }).click()
    await dialog().waitFor({ timeout: 8000 })
    await dialog().getByLabel('工作流名称').fill('空白验证流-改名')
    await dialog().getByRole('button', { name: '添加阶段', exact: true }).click()
    if ((await stageChips().count()) !== 5) throw new Error('添加阶段后不是 5 项')
    const stageName = dialog().getByLabel('阶段2名称', { exact: true })
    if ((await stageName.inputValue()) !== '阶段1') throw new Error(`新阶段默认名=${await stageName.inputValue()}`)
    await stageName.fill('')
    await dialog().getByRole('button', { name: '保存', exact: true }).click()
    const alert = dialog().getByRole('alert').first()
    await alert.waitFor({ timeout: 8000 })
    const alertText = await alert.innerText()
    if (!alertText.includes('阶段名称必填')) throw new Error(`空阶段名文案=${alertText}`)
    if ((await page.getByRole('button', { name: '选择工作流 空白验证流-改名', exact: true }).count()) !== 0) {
      throw new Error('非法定义已落库')
    }
    await stageName.fill('执行阶段')
    await dialog().getByRole('button', { name: '保存', exact: true }).click()
    await dialog().waitFor({ state: 'hidden', timeout: 10000 })
    await page.getByRole('button', { name: '选择工作流 空白验证流-改名', exact: true }).waitFor({ timeout: 10000 })
    const db = sql(
      `SELECT w.name AS name, COUNT(*) AS stages FROM workflows w JOIN workflow_stages s ON s.workflow_id=w.id
       WHERE w.name = ? GROUP BY w.id`,
      ['空白验证流-改名'],
    )
    if (db.length !== 1 || db[0].stages !== 5) throw new Error(`库内=${JSON.stringify(db)}`)
    return `空阶段名被拦「${alertText}」；改名并加阶段后库内=${JSON.stringify(db[0])}`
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
    if (!(await page.getByRole('button', { name: '选择工作流 空白验证流-改名', exact: true }).isVisible())) {
      throw new Error('取消确认后工作流行却消失了')
    }
    await target.click()
    box = dialog()
    await box.getByRole('heading', { name: '删除工作流', exact: true }).waitFor({ timeout: 8000 })
    await box.getByRole('button', { name: '删除', exact: true }).click()
    await box.waitFor({ state: 'hidden', timeout: 10000 })
    await page.getByRole('button', { name: '选择工作流 空白验证流-改名', exact: true }).waitFor({ state: 'hidden', timeout: 10000 })
    const db = sql("SELECT name FROM workflows WHERE name LIKE '空白验证流%'")
    if (db.length > 0) throw new Error(`库里还有：${JSON.stringify(db)}`)
    await shot('workflow-deleted')
    return `确认框出现时库内仍在；取消后行恢复可见；确认删除后行消失，剩余=${JSON.stringify(sql('SELECT name FROM workflows').map((r) => r.name))}`
  })

  writeFileSync(path.join(artifacts, 'workflow-editor.aria.txt'), await page.locator('body').ariaSnapshot(), 'utf8')
  return { feature: 'workflow-editor', steps }
}
