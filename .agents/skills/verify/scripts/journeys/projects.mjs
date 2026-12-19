/** 功能 3/5：工作区（features/projects.md） */
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const TEMP_NAME = '验收项目'
const TEMP_RENAMED = '验收项目-改名'
const UNASSIGNED_TASK = '验收：无项目任务'

export default async function run({ page, shot, sql, state, artifacts, api }) {
  const steps = []
  const step = async (name, fn) => {
    try {
      steps.push({ name, ok: true, detail: (await fn()) ?? '' })
    } catch (error) {
      steps.push({ name, ok: false, detail: String(error?.message ?? error).split('\n')[0] })
    }
    return steps.at(-1).ok
  }
  const row = (name) => page.getByRole('button', { name: `工作区：${name}`, exact: true })
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  const dialog = () => page.getByRole('dialog')
  const currentOf = async (locator) => await locator.getAttribute('aria-current')
  const hoverAndClick = async (name, action) => {
    await row(name).hover()
    await page.getByRole('button', { name: action, exact: true }).click()
  }

  await step('入口：看板 + 侧栏工作区列表', async () => {
    await page.getByRole('navigation', { name: '应用导航' }).getByRole('button', { name: '看板' }).click()
    await heading('验证流程').waitFor({ timeout: 10000 })
    await page.getByRole('region', { name: '工作区列表' }).waitFor({ timeout: 8000 })
    await row('验证项目').waitFor({ timeout: 8000 })
    if ((await page.getByText(state.dataDir, { exact: true }).count()) !== 0) {
      throw new Error('工作区列表不应展示文件夹路径')
    }
    const list = (await page.getByRole('button', { name: /^工作区：/ }).allInnerTexts()).map((t) => t.replaceAll('\n', ' '))
    return `已有工作区=${JSON.stringify(list)}；默认目录可见=${await page.getByRole('button', { name: '默认目录', exact: true }).isVisible()}`
  })

  await step('project-add 添加工作区并校验必填', async () => {
    await page.getByRole('button', { name: '添加工作区', exact: true }).click()
    const box = dialog()
    await box.waitFor({ timeout: 8000 })
    await box.getByRole('heading', { name: '新建工作区', exact: true }).waitFor({ timeout: 8000 })
    const save = box.getByRole('button', { name: '保存', exact: true })
    if (!(await save.isDisabled())) throw new Error('空表单保存未禁用')
    const hint = await box.getByText('名称与文件夹路径都必填。', { exact: true }).isVisible()
    if (!hint) throw new Error('缺少必填提示')
    await box.getByLabel('工作区名称').fill(TEMP_NAME)
    await box.getByLabel('文件夹路径').fill(state.dataDir)
    await shot('project-dialog')
    await save.click()
    await box.waitFor({ state: 'hidden', timeout: 10000 })
    await row(TEMP_NAME).waitFor({ timeout: 10000 })
    const current = await currentOf(row(TEMP_NAME))
    if (current !== 'page') throw new Error(`新建后当前项 aria-current=${current}`)
    const db = sql('SELECT name, path FROM projects ORDER BY created_at')
    await shot('project-created')
    return `新建即选中；库内=${JSON.stringify(db)}`
  })

  await step('project-switch 切换工作区', async () => {
    await row('验证项目').click()
    const current = await currentOf(row('验证项目'))
    const other = await currentOf(row(TEMP_NAME))
    if (current !== 'page') throw new Error(`验证项目 aria-current=${current}`)
    if (other === 'page') throw new Error('两个工作区同时是当前项')
    return `验证项目 aria-current=page；${TEMP_NAME}=${other}`
  })

  await step('project-edit 非当前行悬停出编辑，改名不改选中项', async () => {
    await hoverAndClick(TEMP_NAME, `编辑工作区 ${TEMP_NAME}`)
    const box = dialog()
    await box.waitFor({ timeout: 8000 })
    await box.getByRole('heading', { name: '编辑工作区', exact: true }).waitFor({ timeout: 8000 })
    if ((await box.getByRole('button', { name: /删除工作区/ }).count()) !== 0) {
      throw new Error('编辑弹窗内不应再有删除入口')
    }
    await box.getByLabel('工作区名称').fill(TEMP_RENAMED)
    await box.getByRole('button', { name: '保存', exact: true }).click()
    await box.waitFor({ state: 'hidden', timeout: 10000 })
    await row(TEMP_RENAMED).waitFor({ timeout: 10000 })
    const db = sql('SELECT name FROM projects WHERE name = ?', [TEMP_RENAMED])
    if (db.length !== 1) throw new Error(`改名未落库：${JSON.stringify(db)}`)
    if ((await currentOf(row('验证项目'))) !== 'page') throw new Error('编辑非当前项后选中项被改变')
    await shot('project-renamed')
    return `行名与 projects.name 同步为 ${TEMP_RENAMED}；仍选中验证项目`
  })

  await step('project-remove 行内删除 → 二次确认 → 当前项回落', async () => {
    await row(TEMP_RENAMED).click()
    if ((await currentOf(row(TEMP_RENAMED))) !== 'page') throw new Error('删除前未能选中临时工作区')
    await hoverAndClick(TEMP_RENAMED, `删除工作区 ${TEMP_RENAMED}`)
    const box = dialog()
    await box.waitFor({ timeout: 8000 })
    await box.getByRole('heading', { name: '删除工作区', exact: true }).waitFor({ timeout: 8000 })
    const desc = await box.innerText()
    if (!desc.includes('归到默认目录') || !desc.includes('不可撤销')) throw new Error(`确认文案=${desc}`)
    const before = sql('SELECT name FROM projects WHERE name = ?', [TEMP_RENAMED])
    if (before.length !== 1) throw new Error('确认框出现时项目已不在库里')
    await shot('project-delete-confirm')
    await box.getByRole('button', { name: '删除', exact: true }).click()
    await box.waitFor({ state: 'hidden', timeout: 10000 })
    await row(TEMP_RENAMED).waitFor({ state: 'hidden', timeout: 10000 })
    const db = sql("SELECT name FROM projects WHERE name LIKE '验收项目%'")
    if (db.length > 0) throw new Error(`库里还有：${JSON.stringify(db)}`)
    if ((await currentOf(row('验证项目'))) !== 'page') throw new Error('删当前项后未回落到剩余首项')
    await shot('project-removed')
    return '确认前库里仍有项目、确认后行消失且库内已删；当前项回落到验证项目'
  })

  await step('default-dir 默认目录显示无工作区任务，切回项目后隐藏', async () => {
    await page.getByRole('button', { name: '默认目录', exact: true }).click()
    const current = await currentOf(page.getByRole('button', { name: '默认目录', exact: true }))
    if (current !== 'page') throw new Error(`默认目录 aria-current=${current}`)
    const defaultItem = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: '默认目录', exact: true }) })
    const actionCount = await defaultItem.getByRole('button', { name: /^(编辑|删除)工作区 / }).count()
    if (actionCount !== 0) throw new Error(`默认目录不应有编辑/删除入口，命中 ${actionCount}`)

    await api.dispatch({
      type: 'task.create',
      commandId: 'verify-unassigned-task',
      input: {
        title: UNASSIGNED_TASK,
        workflowId: state.seeded.workflowId,
        stageId: state.seeded.stageIds['待办'],
        projectId: null,
      },
    })
    await page.getByRole('button', { name: `任务：${UNASSIGNED_TASK}`, exact: true }).waitFor({ timeout: 10000 })
    await shot('project-default-dir')
    const rows = sql('SELECT project_id FROM tasks WHERE title = ?', [UNASSIGNED_TASK])
    if (rows[0]?.project_id !== null) throw new Error(`默认目录任务 project_id=${rows[0]?.project_id}`)

    await row('验证项目').click()
    await page.getByRole('button', { name: `任务：${UNASSIGNED_TASK}`, exact: true }).waitFor({ state: 'hidden', timeout: 10000 })
    return '默认目录无行内操作、只显示无项目任务；切回验证项目后该任务隐藏'
  })

  await step('清理默认目录探针任务', async () => {
    const rows = sql('SELECT id FROM tasks WHERE title = ?', [UNASSIGNED_TASK])
    for (const [index, row] of rows.entries()) {
      await api.dispatch({ type: 'task.remove', commandId: `verify-projects-clean-${index}`, id: row.id })
    }
    return `已删 ${rows.length} 条无项目任务`
  })

  writeFileSync(path.join(artifacts, 'projects.aria.txt'), await page.locator('body').ariaSnapshot(), 'utf8')
  return { feature: 'projects', steps }
}
