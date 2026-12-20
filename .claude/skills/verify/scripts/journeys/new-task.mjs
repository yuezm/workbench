/** 功能 2/5：新建任务（features/new-task.md） */
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const EXTRA_WORKFLOW = '验收并行流'

export default async function run({ page, shot, sql, artifacts, api }) {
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
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  const titleInput = () => dialog().getByLabel('任务标题')
  const create = () => dialog().getByRole('button', { name: '创建', exact: true })
  const selectWorkflow = async (name) => {
    await dialog().getByRole('combobox', { name: '所属工作流' }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  const selectStage = async (name) => {
    await dialog().getByRole('combobox', { name: '起始阶段' }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  const reopenSeedWorkflow = async () => {
    await page.getByRole('combobox', { name: '选择工作流' }).click()
    await page.getByRole('option', { name: '验证流程', exact: true }).click()
    await heading('验证流程').waitFor({ timeout: 10000 })
  }

  await step('入口：看板', async () => {
    await page.getByRole('navigation', { name: '应用导航' }).getByRole('button', { name: '看板' }).click()
    await heading('验证流程').waitFor({ timeout: 10000 })
    return await heading('验证流程').innerText()
  })

  await step('new-dialog 打开弹窗，默认读数是当前工作流 + 待办 + 只读工作区名', async () => {
    await page.getByRole('button', { name: '新建任务', exact: true }).click()
    await dialog().waitFor({ timeout: 8000 })
    const box = dialog()
    const workflowText = await box.getByRole('combobox', { name: '所属工作流' }).innerText()
    const stageText = await box.getByRole('combobox', { name: '起始阶段' }).innerText()
    const workspaceText = (await box.getByLabel('所属工作区').innerText()).trim()
    if (!workflowText.includes('验证流程')) throw new Error(`所属工作流=${workflowText}`)
    if (!stageText.includes('待办')) throw new Error(`起始阶段=${stageText}`)
    if (workspaceText !== '验证项目') throw new Error(`所属工作区=${workspaceText}`)
    if ((await titleInput().getAttribute('maxlength')) !== '200') throw new Error('标题 maxLength 不是 200')
    if ((await box.getByLabel('任务描述').getAttribute('maxlength')) !== '2000') throw new Error('描述 maxLength 不是 2000')
    if ((await box.getByRole('tab', { name: '自由文本', exact: true }).getAttribute('aria-selected')) !== 'true') {
      throw new Error('默认模式不是自由文本')
    }
    const text = (await box.innerText()).replaceAll('\n', ' | ')
    await shot('new-task-dialog')
    return `工作区=${workspaceText}；${workflowText.replaceAll('\n', ' ')}；${stageText.replaceAll('\n', ' ')}；${text.slice(0, 180)}`
  })

  await step('title-required 空标题被拦，提示并回焦标题框', async () => {
    await create().click()
    const alert = dialog().getByRole('alert')
    await alert.first().waitFor({ timeout: 8000 })
    const text = await alert.first().innerText()
    const stillOpen = await dialog().isVisible()
    const focused = await titleInput().evaluate((el) => el === document.activeElement)
    if (!text.includes('任务标题必填')) throw new Error(`alert 文案=${text}`)
    if (!stillOpen) throw new Error('弹窗被关掉了')
    if (!focused) throw new Error('焦点没有回到标题框')
    await shot('new-task-title-required')
    return `alert「${text}」，弹窗仍开，焦点回标题框`
  })

  await step('created-lands 自由文本创建，卡片落待办且库内同步', async () => {
    await titleInput().fill('验收：新建任务')
    await dialog().getByLabel('任务描述').fill('由 verify harness 新建')
    await create().click()
    await dialog().waitFor({ state: 'hidden', timeout: 10000 })
    const card = page.getByRole('group', { name: '阶段：待办', exact: true }).getByRole('button', { name: '任务：验收：新建任务', exact: true })
    await card.waitFor({ timeout: 10000 })
    const rows = sql(
      `SELECT w.name AS workflow, s.name AS stage, t.description AS description
       FROM tasks t JOIN workflows w ON w.id = t.workflow_id JOIN workflow_stages s ON s.id = t.current_stage_id
       WHERE t.title = ?`,
      ['验收：新建任务'],
    )
    if (rows.length !== 1) throw new Error(`命中 ${rows.length} 行`)
    const row = rows[0]
    if (row.workflow !== '验证流程' || row.stage !== '待办' || row.description !== '由 verify harness 新建') {
      throw new Error(JSON.stringify(row))
    }
    await shot('new-task-created')
    return JSON.stringify(row)
  })

  await step('choose-workflow + choose-stage 换流程后阶段候选整批换掉并落库', async () => {
    const created = await api.dispatch({
      type: 'workflow.create',
      commandId: 'verify-new-task-extra-workflow',
      input: {
        name: EXTRA_WORKFLOW,
        stages: [
          { name: '备选一', entryMode: 'none' },
          { name: '备选二', entryMode: 'none' },
        ],
      },
    })
    if (created.value.name !== EXTRA_WORKFLOW) throw new Error('第二工作流未创建')

    await page.getByRole('button', { name: '新建任务', exact: true }).click()
    await dialog().waitFor()
    await titleInput().fill('验收：选流程与阶段')
    await selectWorkflow(EXTRA_WORKFLOW)
    const workflowText = await dialog().getByRole('combobox', { name: '所属工作流' }).innerText()
    const firstStage = await dialog().getByRole('combobox', { name: '起始阶段' }).innerText()
    if (!workflowText.includes(EXTRA_WORKFLOW)) throw new Error(`所属工作流=${workflowText}`)
    if (!firstStage.includes('待办')) throw new Error(`换流程后首阶段=${firstStage}`)
    await dialog().getByRole('combobox', { name: '起始阶段' }).click()
    await page.getByRole('option', { name: '备选一', exact: true }).waitFor({ timeout: 8000 })
    await page.getByRole('option', { name: '备选二', exact: true }).waitFor({ timeout: 8000 })
    if ((await page.getByRole('option', { name: '实施', exact: true }).count()) !== 0) {
      throw new Error('换流程后仍残留旧流程的「实施」阶段')
    }
    await page.getByRole('option', { name: '备选二', exact: true }).click()
    await shot('new-task-workflow-picked')
    await create().click()
    await dialog().waitFor({ state: 'hidden', timeout: 10000 })
    const sidebarWorkflow = await page.getByRole('combobox', { name: '选择工作流' }).innerText()
    if (!sidebarWorkflow.includes(EXTRA_WORKFLOW)) throw new Error(`侧栏未切到新流程：${sidebarWorkflow}`)
    await page
      .getByRole('group', { name: '阶段：备选二', exact: true })
      .getByRole('button', { name: '任务：验收：选流程与阶段', exact: true })
      .waitFor({ timeout: 10000 })
    const rows = sql(
      `SELECT w.name AS workflow, s.name AS stage FROM tasks t
       JOIN workflows w ON w.id = t.workflow_id JOIN workflow_stages s ON s.id = t.current_stage_id
       WHERE t.title = ?`,
      ['验收：选流程与阶段'],
    )
    if (rows[0]?.workflow !== EXTRA_WORKFLOW || rows[0]?.stage !== '备选二') throw new Error(JSON.stringify(rows))
    await reopenSeedWorkflow()
    return `换流程后默认首阶段=待办、候选已整批换为含备选一二且无实施；改选备选二；侧栏切到${EXTRA_WORKFLOW}；库内=${JSON.stringify(rows[0])}`
  })

  await step('choose-stage 换起始阶段到实施', async () => {
    await page.getByRole('button', { name: '新建任务', exact: true }).click()
    await dialog().waitFor()
    await selectStage('实施')
    await titleInput().fill('验收：从实施开始')
    await create().click()
    await dialog().waitFor({ state: 'hidden', timeout: 10000 })
    const card = page
      .getByRole('group', { name: '阶段：实施', exact: true })
      .getByRole('button', { name: '任务：验收：从实施开始', exact: true })
    await card.waitFor({ timeout: 10000 })
    await shot('new-task-stage-picked')
    const rows = sql(
      `SELECT s.name AS stage FROM tasks t JOIN workflow_stages s ON s.id=t.current_stage_id WHERE t.title=?`,
      ['验收：从实施开始'],
    )
    if (rows[0]?.stage !== '实施') throw new Error(`库内 stage=${rows[0]?.stage}`)
    return `界面在实施列；库内 stage=${rows[0]?.stage}`
  })

  await step('brief-modes 需求模式按字段序列化', async () => {
    await page.getByRole('button', { name: '新建任务', exact: true }).click()
    await dialog().waitFor()
    await titleInput().fill('验收：需求模式')
    await dialog().getByRole('tab', { name: '需求', exact: true }).click()
    await dialog().getByLabel('需求描述').fill('做导出')
    await dialog().getByLabel('目标').fill('可下载')
    await dialog().getByLabel('不做什么').fill('不改权限')
    await dialog().getByLabel('参考').fill('# 链接')
    await shot('new-task-brief-requirement')
    await create().click()
    await dialog().waitFor({ state: 'hidden', timeout: 10000 })
    await page.getByRole('button', { name: '任务：验收：需求模式', exact: true }).waitFor({ timeout: 10000 })
    const expected = '## 需求描述\n做导出\n\n## 目标\n可下载\n\n## 不做什么\n不改权限\n\n## 参考\n＃ 链接'
    const rows = sql('SELECT description FROM tasks WHERE title = ?', ['验收：需求模式'])
    if (rows[0]?.description !== expected) {
      throw new Error(`需求正文不符：${JSON.stringify(rows[0]?.description)}`)
    }
    return `description=${JSON.stringify(rows[0].description)}`
  })

  await step('brief-modes BUG 模式只提交当前模式非空字段', async () => {
    await page.getByRole('button', { name: '新建任务', exact: true }).click()
    await dialog().waitFor()
    await titleInput().fill('验收：BUG模式')
    await dialog().getByRole('tab', { name: 'BUG', exact: true }).click()
    await dialog().getByLabel('现象').fill('点击导出白屏')
    await dialog().getByLabel('期望行为').fill('正常下载')
    await dialog().getByLabel('复现步骤').fill('1. 打开任务')
    await shot('new-task-brief-bug')
    await create().click()
    await dialog().waitFor({ state: 'hidden', timeout: 10000 })
    await page.getByRole('button', { name: '任务：验收：BUG模式', exact: true }).waitFor({ timeout: 10000 })
    const expected = '## 现象\n点击导出白屏\n\n## 期望行为\n正常下载\n\n## 复现步骤\n1. 打开任务'
    const rows = sql('SELECT description FROM tasks WHERE title = ?', ['验收：BUG模式'])
    if (rows[0]?.description !== expected) {
      throw new Error(`BUG 正文不符：${JSON.stringify(rows[0]?.description)}`)
    }
    return `description=${JSON.stringify(rows[0].description)}`
  })

  await step('清理本 journey 创建的任务与并行流程', async () => {
    if (await dialog().isVisible().catch(() => false)) await page.keyboard.press('Escape')
    const tasks = sql("SELECT id, title FROM tasks WHERE title LIKE '验收：%' ORDER BY title")
    for (const [index, row] of tasks.entries()) {
      await api.dispatch({ type: 'task.remove', commandId: `verify-new-task-clean-${index}`, id: row.id })
    }
    const workflows = sql('SELECT id FROM workflows WHERE name = ?', [EXTRA_WORKFLOW])
    for (const [index, row] of workflows.entries()) {
      await api.dispatch({ type: 'workflow.remove', commandId: `verify-new-task-wf-clean-${index}`, id: row.id })
    }
    await heading('验证流程').waitFor({ timeout: 10000 })
    return `已删任务=${tasks.map((r) => r.title).join('/')}；已删并行流程=${workflows.length}`
  })

  writeFileSync(path.join(artifacts, 'new-task.aria.txt'), await page.locator('body').ariaSnapshot(), 'utf8')
  return { feature: 'new-task', steps }
}
