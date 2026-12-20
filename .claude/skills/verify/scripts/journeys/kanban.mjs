/** 功能 1/5：看板与任务流转（features/kanban-board.md 的 6 条 sub-feature 逐条走） */
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const TITLE = '验证首张卡'
const EXTRA_WORKFLOW = '对照流程'
const EXTRA_TASK = '对照卡'
const DEFAULT_TASK = '默认卡'

export default async function run({ page, shot, sql, artifacts, api, state }) {
  const steps = []
  const step = async (name, fn) => {
    try {
      const detail = await fn()
      steps.push({ name, ok: true, detail: detail ?? '' })
    } catch (error) {
      steps.push({ name, ok: false, detail: String(error?.message ?? error).split('\n')[0] })
    }
    return steps.at(-1).ok
  }
  const card = (title = TITLE) => page.getByRole('button', { name: `任务：${title}`, exact: true })
  const column = (name) => page.getByRole('group', { name: `阶段：${name}`, exact: true })
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  const workflowSelect = () => page.getByRole('combobox', { name: '选择工作流' })
  const archivedButton = () => page.getByRole('button', { name: '查看归档任务', exact: true })
  const dialog = () => page.getByRole('dialog')
  let extraWorkflowId = null

  await step('入口：顶部 看板 标签', async () => {
    await page.getByRole('navigation', { name: '应用导航' }).getByRole('button', { name: '看板' }).click()
    await heading('验证流程').waitFor({ timeout: 10000 })
    return await heading('验证流程').innerText()
  })

  await step('board-columns 六列按阶段渲染', async () => {
    const seen = []
    for (const name of ['待办', '方案', '实施', '已阻塞', '已完成', '已取消']) {
      await column(name).waitFor({ timeout: 8000 })
      seen.push(name)
    }
    const total = await page.getByRole('group', { name: /^阶段：/ }).count()
    const lines = (await column('方案').innerText()).split('\n').map((line) => line.trim()).filter(Boolean)
    if (lines[0] !== '方案' || !/^\d+$/.test(lines[1] ?? '')) {
      throw new Error(`列头不是「阶段名 + 卡片数」：${JSON.stringify(lines)}`)
    }
    return `列数=${total}；命中=${seen.join('/')}；方案列头=${JSON.stringify(lines.slice(0, 2))}`
  })
  await shot('kanban-board')

  await step('card 在方案列', async () => {
    await column('方案').getByRole('button', { name: `任务：${TITLE}`, exact: true }).waitFor({ timeout: 8000 })
    const inAll = await page.getByRole('group', { name: /^阶段：/ }).getByRole('button', { name: `任务：${TITLE}`, exact: true }).count()
    if (inAll !== 1) throw new Error(`卡片出现 ${inAll} 处，应为 1`)
    return `命中 ${inAll} 处（应为 1）`
  })

  await step('board-scope 项目 × 工作流过滤', async () => {
    const created = await api.dispatch({
      type: 'workflow.create',
      commandId: 'verify-scope-workflow',
      input: {
        name: EXTRA_WORKFLOW,
        stages: [{ name: '对照阶段', entryMode: 'none' }],
      },
    })
    const extraWorkflow = created.value
    extraWorkflowId = extraWorkflow.id
    const extraStage = extraWorkflow.stages.find((stage) => stage.name === '对照阶段')
    await api.dispatch({
      type: 'task.create',
      commandId: 'verify-scope-task',
      input: {
        title: EXTRA_TASK,
        description: '只属于对照流程',
        workflowId: extraWorkflow.id,
        stageId: extraStage.id,
        projectId: state.seeded.projectId,
      },
    })
    await api.dispatch({
      type: 'task.create',
      commandId: 'verify-scope-default-task',
      input: {
        title: DEFAULT_TASK,
        description: '只属于默认目录',
        workflowId: state.seeded.workflowId,
        stageId: state.seeded.stageIds['待办'],
        projectId: null,
      },
    })

    if ((await card(EXTRA_TASK).count()) !== 0) throw new Error('切流程前就看到了对照卡')
    if ((await card(DEFAULT_TASK).count()) !== 0) throw new Error('默认目录任务串进了当前项目')

    await workflowSelect().click()
    await page.getByRole('option', { name: EXTRA_WORKFLOW, exact: true }).click()
    await heading(EXTRA_WORKFLOW).waitFor({ timeout: 10000 })
    await card(EXTRA_TASK).waitFor({ timeout: 10000 })
    if ((await card(TITLE).count()) !== 0) throw new Error('切换工作流后仍看到原工作流的卡片')

    await workflowSelect().click()
    await page.getByRole('option', { name: '验证流程', exact: true }).click()
    await heading('验证流程').waitFor({ timeout: 10000 })
    await card(TITLE).waitFor({ timeout: 10000 })

    await page.getByRole('button', { name: '默认目录', exact: true }).click()
    await card(DEFAULT_TASK).waitFor({ timeout: 10000 })
    if ((await card(TITLE).count()) !== 0 || (await card(EXTRA_TASK).count()) !== 0) {
      throw new Error('默认目录里混入了当前项目的卡片')
    }

    await page.getByRole('button', { name: '工作区：验证项目', exact: true }).click()
    await card(TITLE).waitFor({ timeout: 10000 })
    if ((await card(DEFAULT_TASK).count()) !== 0) throw new Error('切回项目后仍看到默认目录任务')
    await shot('kanban-board-scope')
    return '仅当前项目；换工作流只见对照卡；默认目录只见默认卡'
  })

  await step('card-open 进详情、返回与 Esc 回看板', async () => {
    await card().click()
    const section = page.locator('section[aria-label="任务详情"]')
    await section.waitFor({ timeout: 10000 })
    await section.getByText(TITLE, { exact: true }).first().waitFor({ timeout: 10000 })
    await shot('kanban-task-detail')
    await section.getByRole('button', { name: '返回', exact: true }).click()
    await heading('验证流程').waitFor({ timeout: 10000 })

    await card().click()
    await section.waitFor({ timeout: 10000 })
    await section.getByText(TITLE, { exact: true }).first().waitFor({ timeout: 10000 })
    await page.keyboard.press('Escape')
    await section.waitFor({ state: 'hidden', timeout: 10000 })
    await heading('验证流程').waitFor({ timeout: 10000 })
    return '详情渲染；返回与 Esc 都回到看板标题「验证流程」'
  })

  await step('drag-stage 拖到实施列', async () => {
    await card().dragTo(column('实施'))
    await column('实施').getByRole('button', { name: `任务：${TITLE}`, exact: true }).waitFor({ timeout: 10000 })
    const rows = sql(
      `SELECT s.name AS stage FROM tasks t JOIN workflow_stages s ON s.id = t.current_stage_id WHERE t.title = ?`,
      [TITLE],
    )
    if (rows[0]?.stage !== '实施') throw new Error(`库内阶段=${rows[0]?.stage}`)
    return '界面换列 + 库内 current_stage_id=实施'
  })
  await shot('kanban-after-drag')

  await step('archive-drop 拖进归档区', async () => {
    const button = archivedButton()
    if (!(await button.isDisabled())) throw new Error('归档数为 0 时按钮未禁用')
    await card().dragTo(page.getByRole('group', { name: '归档区', exact: true }))
    await card().waitFor({ state: 'hidden', timeout: 10000 })
    await button.waitFor({ timeout: 10000 })
    const rows = sql('SELECT archived_at, current_stage_id FROM tasks WHERE title = ?', [TITLE])
    if (rows[0]?.archived_at == null) throw new Error('tasks.archived_at 仍为空')
    if (await button.isDisabled()) throw new Error('归档后工具栏按钮仍禁用')
    const text = (await button.innerText()).trim()
    if (!text.includes('1')) throw new Error(`工具栏归档按钮没有计数 1：${JSON.stringify(text)}`)
    return `归档区拖放后工具栏按钮计数=${text}；archived_at=${rows[0].archived_at}`
  })
  await shot('kanban-archived')

  await step('archived-list 打开清单、进详情并取消归档', async () => {
    await archivedButton().click()
    const box = dialog()
    await box.waitFor({ timeout: 8000 })
    await box.getByRole('heading', { name: '归档任务', exact: true }).waitFor({ timeout: 8000 })
    await box.getByText(`工作流「验证流程」已归档 1 个任务`, { exact: true }).waitFor({ timeout: 8000 })
    await box.getByRole('button', { name: `打开归档任务：${TITLE}`, exact: true }).waitFor({ timeout: 8000 })
    await shot('kanban-archived-dialog')

    await box.getByRole('button', { name: `打开归档任务：${TITLE}`, exact: true }).click()
    await box.waitFor({ state: 'hidden', timeout: 8000 })
    const section = page.locator('section[aria-label="任务详情"]')
    await section.waitFor({ timeout: 10000 })
    await section.getByText(TITLE, { exact: true }).first().waitFor({ timeout: 10000 })
    await section.getByRole('button', { name: '取消归档', exact: true }).click()
    await section.getByRole('button', { name: '归档', exact: true }).waitFor({ timeout: 10000 })
    await section.getByRole('button', { name: '返回', exact: true }).click()
    await heading('验证流程').waitFor({ timeout: 10000 })
    await column('实施').getByRole('button', { name: `任务：${TITLE}`, exact: true }).waitFor({ timeout: 10000 })
    if (!(await archivedButton().isDisabled())) throw new Error('恢复归档后归档按钮仍未禁用')

    await card().dragTo(column('方案'))
    await column('方案').getByRole('button', { name: `任务：${TITLE}`, exact: true }).waitFor({ timeout: 10000 })
    const rows = sql('SELECT archived_at, current_stage_id FROM tasks WHERE title = ?', [TITLE])
    if (rows[0]?.archived_at !== null) throw new Error(`恢复后 archived_at=${rows[0]?.archived_at}`)
    if (rows[0]?.current_stage_id !== state.seeded.stageIds['方案']) throw new Error('恢复后未拖回方案列')
    return '清单 → 详情取消归档 → 回原阶段；再拖回方案，卡片与库状态复原'
  })

  await step('清理对照工作流与默认目录探针', async () => {
    if (extraWorkflowId !== null) {
      await api.dispatch({
        type: 'workflow.remove',
        commandId: 'verify-scope-cleanup-workflow',
        id: extraWorkflowId,
      })
    }
    const rows = sql('SELECT id FROM tasks WHERE title = ?', [DEFAULT_TASK])
    for (const [index, row] of rows.entries()) {
      await api.dispatch({
        type: 'task.remove',
        commandId: `verify-scope-cleanup-task-${index}`,
        id: row.id,
      })
    }
    return '对照工作流与默认卡已通过公开命令清理'
  })

  writeFileSync(path.join(artifacts, 'kanban-board.aria.txt'), await page.locator('body').ariaSnapshot(), 'utf8')
  return { feature: 'kanban-board', steps }
}
