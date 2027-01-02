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
  const canvas = () => page.getByRole('region', { name: '阶段画布' })
  const stageLabels = async () =>
    (
      await page
        .locator('[data-stage-card]')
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
        const bar = document.querySelector('[role="toolbar"][aria-label="画布工具条"]')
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
    if (toolbarButtons.includes('添加阶段')) {
      throw new Error(`工具条不应再有添加阶段：${JSON.stringify(toolbarButtons)}`)
    }
    const headerLayout = await page.evaluate(() => {
      const rectOf = (el) => (el === null ? null : el.getBoundingClientRect())
      const bar = document.querySelector('[role="toolbar"][aria-label="画布工具条"]')
      const byText = (text) =>
        Array.from(bar?.querySelectorAll('button') ?? []).find(
          (item) => item.textContent?.trim() === text,
        ) ?? null
      const back = rectOf(document.querySelector('button[aria-label="返回工作流"]'))
      const heading = bar?.querySelector('h1') ?? null
      const title = rectOf(heading)
      const save = rectOf(byText('保存'))
      const cancel = rectOf(byText('取消'))
      const toolbar = rectOf(bar)
      if (!back || !title || !save || !cancel || !toolbar) return null
      const centerY = (rect) => rect.top + rect.height / 2
      const centers = [title, save, cancel].map(centerY)
      return {
        sameRow: Math.max(...centers) - Math.min(...centers) < 4,
        backGap: title.top - back.bottom,
        titleText: heading.textContent?.trim() ?? '',
        titleTag: heading.tagName,
        headerInputs: document.querySelectorAll('header input').length,
        inputsInToolbar: bar.querySelectorAll('input').length,
        formToButtonsGap: save.left - title.right,
        buttonsRightInset: toolbar.right - cancel.right,
        stagePanelVisible: document.querySelector('[aria-label="工作流设置"]') === null,
      }
    })
    if (headerLayout === null) throw new Error('页头控件不全')
    if (!headerLayout.sameRow) throw new Error('标题、保存、取消不在同一行')
    if (headerLayout.backGap < 12) {
      throw new Error(`返回工作流与标题之间间距过小：${headerLayout.backGap}`)
    }
    if (headerLayout.titleTag !== 'H1') throw new Error(`顶部工作流名称应为标题，实际 ${headerLayout.titleTag}`)
    if (headerLayout.titleText !== '未命名工作流') {
      throw new Error(`空名草稿顶部标题应为占位名，实际 ${headerLayout.titleText}`)
    }
    if (headerLayout.headerInputs !== 0 || headerLayout.inputsInToolbar !== 0) {
      throw new Error(`顶部不应再有名称/描述编辑控件：header=${headerLayout.headerInputs} toolbar=${headerLayout.inputsInToolbar}`)
    }
    if (headerLayout.formToButtonsGap < 40) {
      throw new Error(`标题与保存/取消之间应留空白，实际 ${headerLayout.formToButtonsGap}`)
    }
    if (headerLayout.buttonsRightInset < -1 || headerLayout.buttonsRightInset > 3) {
      throw new Error(`保存/取消应右对齐工具条，右侧偏移 ${headerLayout.buttonsRightInset}`)
    }
    if (!headerLayout.stagePanelVisible) throw new Error('默认选中阶段时右栏应是阶段设置')
    if ((await page.getByRole('combobox', { name: '阶段1类型' }).count()) !== 1) {
      throw new Error('默认选中待办时应显示阶段设置表单')
    }
    if ((await page.getByRole('region', { name: '阶段指标' }).count()) !== 0) {
      throw new Error('阶段指标应已彻底删除')
    }
    // 按 Esc 取消选中：右栏出现工作流设置（名称/描述），顶部仍只显示标题
    await page.keyboard.press('Escape')
    const settings = page.getByRole('region', { name: '工作流设置' })
    await settings.waitFor({ timeout: 8000 })
    if ((await page.getByLabel('阶段1类型').count()) !== 0) {
      throw new Error('取消选中后仍显示阶段设置')
    }
    const settingsLayout = await page.evaluate(() => {
      const rectOf = (el) => (el === null ? null : el.getBoundingClientRect())
      const aside = document.querySelector('aside[aria-label="属性面板"]')
      const name = rectOf(document.querySelector('input[aria-label="工作流名称"]'))
      const desc = rectOf(document.querySelector('input[aria-label="工作流描述"]'))
      const panel = document.querySelector('[aria-label="工作流设置"]')
      if (!aside || !name || !desc || !panel) return null
      return {
        asideWidth: aside.getBoundingClientRect().width,
        nameWidth: name.width,
        descWidth: desc.width,
        heading: panel.querySelector('h2')?.textContent?.trim() ?? '',
        panelBorderLeftWidth: getComputedStyle(panel).borderLeftWidth,
      }
    })
    if (settingsLayout === null) throw new Error('工作流设置面板控件不全')
    if (settingsLayout.heading !== '工作流设置') throw new Error(`工作流设置标题=${settingsLayout.heading}`)
    if (settingsLayout.asideWidth < 380) throw new Error(`属性面板宽度不足：${settingsLayout.asideWidth}`)
    if (settingsLayout.nameWidth < 300 || settingsLayout.nameWidth > settingsLayout.asideWidth) {
      throw new Error(`名称输入应撑满右栏可用宽度，实际 ${settingsLayout.nameWidth}`)
    }
    if (settingsLayout.descWidth < 300 || settingsLayout.descWidth > settingsLayout.asideWidth) {
      throw new Error(`描述输入应撑满右栏可用宽度，实际 ${settingsLayout.descWidth}`)
    }
    if (settingsLayout.panelBorderLeftWidth !== '0px') {
      throw new Error(`工作流设置不套内层边框卡片，实际 border=${settingsLayout.panelBorderLeftWidth}`)
    }
    const canvasToolbar = canvas().getByRole('toolbar', { name: '画布操作' })
    const addStageButton = canvasToolbar.getByRole('button', { name: '添加阶段', exact: true })
    await addStageButton.waitFor({ timeout: 8000 })
    if ((await addStageButton.innerText()).trim() !== '阶段') {
      throw new Error(`添加按钮文案应为「阶段」，实际「${(await addStageButton.innerText()).trim()}」`)
    }
    if ((await addStageButton.locator('svg').count()) !== 1) throw new Error('添加按钮应带加号图标')
    const zoom = canvas().getByRole('group', { name: '画布缩放' })
    for (const name of ['缩小', '放大']) {
      const button = zoom.getByRole('button', { name, exact: true })
      await button.waitFor({ timeout: 8000 })
      if ((await button.locator('svg').count()) !== 1) throw new Error(`${name} 应为图标按钮`)
    }
    const fitButton = zoom.getByRole('button', { name: '适应画布', exact: true })
    await fitButton.waitFor({ timeout: 8000 })
    if ((await fitButton.locator('svg').count()) !== 1) throw new Error('适应按钮应为图标按钮')
    if ((await fitButton.innerText()).trim() !== '') throw new Error('适应按钮不应带文字')
    if ((await fitButton.getAttribute('title')) !== '适应画布') throw new Error('适应图标按钮应带提示')
    const fitIconClass = (await fitButton.locator('svg').getAttribute('class')) ?? ''
    if (!fitIconClass.includes('lucide-focus')) {
      throw new Error(`适应按钮应使用聚焦语义图标，实际 class=${fitIconClass}`)
    }
    if ((await canvas().getByRole('group', { name: '结束', exact: true }).count()) !== 0) {
      throw new Error('已删除的结束终端不应再出现')
    }
    const vertical = await page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll('[data-stage-card]')).map((node) => {
        const rect = node.getBoundingClientRect()
        return {
          name: node.getAttribute('data-stage-name'),
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
          centerX: rect.left + rect.width / 2,
        }
      })
      return { boxes, hasTerminal: document.querySelector('[data-terminal-node]') !== null }
    })
    if (vertical.hasTerminal) throw new Error('画布不应再有结束终端节点')
    if (vertical.boxes.length !== 4) throw new Error('画布节点数不符')
    const byName = Object.fromEntries(vertical.boxes.map((box) => [box.name, box]))
    if (Math.abs(byName['已完成'].top - byName['已取消'].top) > 2) {
      throw new Error(`已完成与已取消应在同一行：${JSON.stringify(vertical)}`)
    }
    if (!(byName['已完成'].left < byName['已取消'].left) || !(byName['已完成'].right < byName['已取消'].left)) {
      throw new Error('已完成与已取消应左右并排且已完成在左')
    }
    if (!(byName['已完成'].top >= byName['待办'].bottom)) {
      throw new Error('已完成/已取消应在主列最下面一行')
    }
    const groupCenterX = (byName['已完成'].left + byName['已取消'].right) / 2
    if (Math.abs(groupCenterX - byName['待办'].centerX) > 2) {
      throw new Error(`底部终点整组应居中对齐主列：${groupCenterX} vs ${byName['待办'].centerX}`)
    }
    if (!(byName['已阻塞'].left > byName['已取消'].right)) {
      throw new Error('已阻塞应在整个主流程右侧独立放置')
    }
    const mainCenterY =
      (byName['待办'].top +
        Math.max(byName['已完成'].bottom, byName['已取消'].bottom)) /
      2
    const blockedCenterY = (byName['已阻塞'].top + byName['已阻塞'].bottom) / 2
    if (Math.abs(blockedCenterY - mainCenterY) > 2) {
      throw new Error(`已阻塞应与主流程垂直居中：${blockedCenterY} vs ${mainCenterY}`)
    }
    await page.getByLabel('工作流名称').fill('空白验证流')
    const liveTitle = (await toolbar().getByRole('heading').innerText()).trim()
    if (liveTitle !== '空白验证流') throw new Error(`顶部标题未随草稿更新：${liveTitle}`)
    if ((await toolbar().locator('input').count()) !== 0) throw new Error('顶部不应出现名称输入框')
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
    await toolbar().getByRole('heading', { name: '产品发现', exact: true }).waitFor({ timeout: 8000 })
    await page.keyboard.press('Escape')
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

  await step('wf-edge-routing 右侧旁路分区、跨阶段连线走主流程与旁路间通道不穿卡片，正向实线/失败虚线，只有回环带次数标签，拖线预览清晰可见', async () => {
    await openCanvasFromList()
    await page.getByRole('menuitem', { name: '使用模板 研发交付', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows\/new\?template=dev-delivery$/, { timeout: 8000 })
    await page.getByRole('region', { name: '阶段画布' }).waitFor({ timeout: 8000 })
    await page.locator('[data-stage-card][data-stage-name="需求澄清"]').waitFor({ timeout: 8000 })
    await page.waitForTimeout(400)
    const doneText = (await page.getByLabel('阶段2完成时去向').innerText()).trim()
    const errorText = (await page.getByLabel('阶段2出错时去向').innerText()).trim()
    if (doneText !== '下一阶段') throw new Error(`完成时缺省项文案=${doneText}`)
    if (errorText !== '进入已阻塞') throw new Error(`出错时缺省项文案=${errorText}`)
    const labels = await page.evaluate(() =>
      [...document.querySelectorAll('[data-edge-id]')].map((el) => ({
        id: el.getAttribute('data-edge-id') ?? '',
        kind: el.getAttribute('data-edge-kind') ?? '',
        target: el.getAttribute('data-edge-target') ?? '',
        dashed: el.getAttribute('data-edge-dashed') ?? '',
        text: (el.innerText ?? '').trim(),
        marked: el.hasAttribute('data-edge-label'),
      })),
    )
    const marker = (id) => {
      const found = labels.find((item) => item.id === id)
      if (found === undefined) throw new Error(`缺少连线 ${id}：${JSON.stringify(labels)}`)
      return found
    }
    const doneEdge = marker('stage:1:done')
    if (doneEdge.kind !== 'default-success' || doneEdge.dashed !== 'false') {
      throw new Error(`完成默认出口应为实线：${JSON.stringify(doneEdge)}`)
    }
    if (doneEdge.target !== '编码实现') throw new Error(`完成默认出口目标=${doneEdge.target}`)
    const errorEdge = marker('stage:1:errored')
    if (errorEdge.kind !== 'default-failure' || errorEdge.dashed !== 'true') {
      throw new Error(`出错默认出口应为虚线：${JSON.stringify(errorEdge)}`)
    }
    if (errorEdge.target !== '已阻塞') throw new Error(`出错默认出口目标=${errorEdge.target}`)
    const loopEdge = marker('stage:3:failed')
    if (
      loopEdge.kind !== 'loop' ||
      loopEdge.dashed !== 'true' ||
      loopEdge.target !== '编码实现' ||
      loopEdge.text !== '3 次后放行' ||
      !loopEdge.marked
    ) {
      throw new Error(`回环标签/样式不符：${JSON.stringify(loopEdge)}`)
    }
    const inlineLabels = labels.filter((item) => item.text !== '')
    if (inlineLabels.length !== 1) {
      throw new Error(`只有带 maxFails 的回环应有文字标签：${JSON.stringify(inlineLabels)}`)
    }
    const routing = await page.evaluate(() => {
      const inner = (rect) => ({ l: rect.x + 4, t: rect.y + 4, r: rect.right - 4, b: rect.bottom - 4 })
      const cards = [...document.querySelectorAll('[data-stage-card]')].map(
        (node) => ({
          name: node.getAttribute('data-stage-name') ?? '',
          ...inner(node.getBoundingClientRect()),
        }),
      )
      const paths = [...document.querySelectorAll('.react-flow__edge-path')]
      const crossed = []
      let nonScaling = true
      let minWidth = Infinity
      for (const path of paths) {
        const ctm = path.getScreenCTM()
        const length = path.getTotalLength()
        const style = getComputedStyle(path)
        if (style.vectorEffect !== 'non-scaling-stroke') nonScaling = false
        minWidth = Math.min(minWidth, parseFloat(style.strokeWidth))
        const samples = Math.max(2, Math.ceil(length / 4))
        const hits = new Set()
        for (let i = 0; i <= samples; i += 1) {
          const point = path.getPointAtLength((length * i) / samples)
          const x = point.x * ctm.a + point.y * ctm.c + ctm.e
          const y = point.x * ctm.b + point.y * ctm.d + ctm.f
          for (const card of cards) {
            if (x > card.l && x < card.r && y > card.t && y < card.b) hits.add(card.name)
          }
        }
        if (hits.size > 0) {
          crossed.push(
            `${path.closest('.react-flow__edge')?.getAttribute('data-id')}:${[...hits].join('/')}`,
          )
        }
      }
      const lines = [...document.querySelectorAll('.react-flow__edge')].map((edge) => {
        const path = edge.querySelector('.react-flow__edge-path')
        return {
          id: edge.getAttribute('data-id') ?? '',
          dash: path === null ? '' : getComputedStyle(path).strokeDasharray,
        }
      })
      const lane =
        document
          .querySelector('.react-flow__edge[data-id="stage:1:errored"] .react-flow__edge-path')
          ?.getAttribute('d') ?? ''
      const loopLane =
        document
          .querySelector('.react-flow__edge[data-id="stage:3:failed"] .react-flow__edge-path')
          ?.getAttribute('d') ?? ''
      const rectOfCard = (selector) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect()
        return rect === undefined
          ? null
          : {
              x: rect.x,
              y: rect.y,
              right: rect.right,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height,
            }
      }
      const layout = {
        todo: rectOfCard('[data-stage-card][data-stage-name="待办"]'),
        done: rectOfCard('[data-stage-card][data-stage-name="已完成"]'),
        blocked: rectOfCard('[data-stage-card][data-stage-name="已阻塞"]'),
        cancelled: rectOfCard('[data-stage-card][data-stage-name="已取消"]'),
        hasTerminal: document.querySelector('[data-terminal-node]') !== null,
      }
      return {
        count: paths.length,
        crossed,
        nonScaling,
        minWidth,
        lines,
        lane,
        loopLane,
        layout,
        dragClassNodes: document.querySelectorAll('.react-flow__node.draggable').length,
        zoom: document.querySelector('[data-zoom-value]')?.textContent ?? '',
      }
    })
    if (routing.count !== 9) throw new Error(`模板连线条数=${routing.count}`)
    if (routing.crossed.length > 0) {
      throw new Error(`连线穿过卡片：${JSON.stringify(routing.crossed)}`)
    }
    if (!routing.nonScaling || routing.minWidth < 1.4) {
      throw new Error(`连线描边未保持屏幕宽度：${JSON.stringify(routing)}`)
    }
    for (const line of routing.lines) {
      const positive = line.id.endsWith(':done') || line.id.endsWith(':passed')
      const failure = line.id.endsWith(':errored') || line.id.endsWith(':failed')
      if (positive && line.dash !== 'none') {
        throw new Error(`正向连线应为实线：${JSON.stringify(line)}`)
      }
      if (failure && (line.dash === 'none' || line.dash === '')) {
        throw new Error(`出错连线应为虚线：${JSON.stringify(line)}`)
      }
    }
    if (routing.dragClassNodes !== 0) {
      throw new Error(`模板画布仍有可拖动节点：${routing.dragClassNodes}`)
    }
    if (!routing.lane.includes('Q 398,')) {
      throw new Error(`失败线未走主流程与旁路之间的通道：${routing.lane}`)
    }
    if (!routing.loopLane.includes('Q 440,')) {
      throw new Error(`回环连线未走主流程与旁路之间的通道：${routing.loopLane}`)
    }
    const layout = routing.layout
    if (layout.hasTerminal) throw new Error('画布不应再有结束终端节点')
    if (layout.todo === null || layout.done === null || layout.blocked === null || layout.cancelled === null) {
      throw new Error(`画布布局缺少卡片：${JSON.stringify(layout)}`)
    }
    if (Math.abs(layout.done.y - layout.cancelled.y) > 2) {
      throw new Error(`已完成与已取消应在同一行：${JSON.stringify(layout)}`)
    }
    if (!(layout.done.right < layout.cancelled.x)) {
      throw new Error('已完成与已取消应左右并排且已完成在左')
    }
    const groupCenterX = (layout.done.x + layout.cancelled.right) / 2
    const todoCenterX = layout.todo.x + layout.todo.width / 2
    if (Math.abs(groupCenterX - todoCenterX) > 2) {
      throw new Error(`底部终点整组应居中对齐主列：${groupCenterX} vs ${todoCenterX}`)
    }
    if (!(layout.blocked.x > layout.cancelled.right)) {
      throw new Error('已阻塞应在整个主流程右侧独立放置')
    }
    const mainCenterY =
      (layout.todo.y + Math.max(layout.done.bottom, layout.cancelled.bottom)) / 2
    const blockedCenterY = layout.blocked.y + layout.blocked.height / 2
    if (Math.abs(blockedCenterY - mainCenterY) > 2) {
      throw new Error(`已阻塞应与主流程垂直居中：${blockedCenterY} vs ${mainCenterY}`)
    }
    const handle = page.getByLabel('需求澄清 完成出口', { exact: true })
    const handleBox = await handle.boundingBox()
    if (handleBox === null) throw new Error('需求澄清 完成出口手柄不可见')
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(handleBox.x + 30, handleBox.y + 70, { steps: 6 })
    await page.waitForTimeout(120)
    const pull = await page.evaluate(() => {
      const path = document.querySelector('.react-flow__connection-path')
      if (path === null) return null
      const style = getComputedStyle(path)
      return {
        stroke: style.stroke,
        width: parseFloat(style.strokeWidth),
        vectorEffect: style.vectorEffect,
      }
    })
    await shot('workflow-edge-lanes')
    await page.mouse.up()
    if (pull === null) throw new Error('拖线时没有预览连线')
    if (pull.vectorEffect !== 'non-scaling-stroke' || pull.width < 2) {
      throw new Error(`拖线预览线不可见：${JSON.stringify(pull)}`)
    }
    await toolbar().getByRole('button', { name: '取消', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows$/, { timeout: 8000 })
    return `缺省项=「${doneText}」/「${errorText}」；连线不叠文字，仅回环「${loopEdge.text}」；完成实线/出错虚线；${routing.count} 条连线均不穿卡片（缩放 ${routing.zoom}，描边 ${routing.minWidth}px 不随缩放变细）；已完成/已取消在底部并排居中，已阻塞在右侧垂直居中；失败线与回环走主流程与旁路间通道且卡片不可拖；拖线预览 ${pull.width}px ${pull.stroke}`
  })

  await step('wf-edit 改名、加阶段、阶段名必填拦截后保存', async () => {
    await page.getByRole('button', { name: '编辑工作流 空白验证流', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows\/[^/?]+$/, { timeout: 8000 })
    await page.getByRole('complementary', { name: '属性面板' }).waitFor({ timeout: 8000 })
    if ((await page.getByRole('complementary', { name: '阶段列表侧栏' }).count()) !== 0) {
      throw new Error('左侧阶段列表应该已经移除')
    }
    // 默认选中第一个自建阶段：Esc 取消选中切到右侧工作流设置改名称
    await page.keyboard.press('Escape')
    await page.getByRole('region', { name: '工作流设置' }).waitFor({ timeout: 8000 })
    await page.getByLabel('工作流名称').fill('空白验证流-改名')
    await canvas().getByRole('button', { name: '添加阶段', exact: true }).click()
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
    await page.locator('[data-stage-card][data-stage-name="执行阶段"]').waitFor({ timeout: 8000 })
    const cardUp = page.getByRole('button', { name: '上移阶段 执行阶段', exact: true })
    await cardUp.waitFor({ timeout: 8000 })
    const cardDown = page.getByRole('button', { name: '下移阶段 执行阶段', exact: true })
    const cardDelete = page.getByRole('button', { name: '删除阶段 执行阶段', exact: true })
    await cardDelete.waitFor({ timeout: 8000 })
    if (!(await cardUp.isDisabled()) || !(await cardDown.isDisabled())) {
      throw new Error('唯一自建阶段的卡片上移/下移按钮应禁用')
    }
    return `空阶段名被拦「${alertText}」；改名并加阶段后库内=${JSON.stringify(db[0])}；画布阶段=${JSON.stringify(labelsAfterAdd)}`
  })

  await step('wf-leave 选中阶段、未保存离开确认、取消丢弃草稿', async () => {
    const stageButton = page.getByRole('button', { name: '阶段 执行阶段，不交接', exact: true })
    await stageButton.click()
    const current = await stageButton.getAttribute('aria-current')
    if (current !== 'true') throw new Error(`选中卡片 aria-current=${current}`)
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

  await step('wf-add-after 选中阶段后用 +阶段 在它后面插入并选中', async () => {
    await page.getByRole('button', { name: '编辑工作流 验证流程', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows\/[^/?]+$/, { timeout: 8000 })
    await canvas().waitFor({ timeout: 8000 })
    const stageOrder = () =>
      page
        .locator('[data-stage-card]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-stage-name')))
    const add = () => canvas().getByRole('button', { name: '添加阶段', exact: true })
    // 默认选中首个自建阶段「方案」：新阶段插在它后面
    await page.getByLabel('阶段2名称', { exact: true }).waitFor({ timeout: 8000 })
    if ((await page.getByLabel('阶段2名称', { exact: true }).inputValue()) !== '方案') {
      throw new Error('默认选中阶段不是方案')
    }
    await add().click()
    await page.locator('[data-stage-card][data-stage-name="阶段3"]').waitFor({ timeout: 8000 })
    const afterPlan = await stageOrder()
    if (JSON.stringify(afterPlan) !== JSON.stringify(['待办', '方案', '阶段3', '实施', '已阻塞', '已完成', '已取消'])) {
      throw new Error(`选中方案后插入位置=${JSON.stringify(afterPlan)}`)
    }
    if ((await page.getByLabel('阶段3名称', { exact: true }).inputValue()) !== '阶段3') {
      throw new Error('新阶段未选中或未自动展开')
    }
    // 选中「待办」：插在自建区块开头
    await page.getByRole('button', { name: '阶段 待办，不交接，内置', exact: true }).click()
    await add().click()
    await page.locator('[data-stage-card][data-stage-name="阶段4"]').waitFor({ timeout: 8000 })
    const afterTodo = await stageOrder()
    if (JSON.stringify(afterTodo) !== JSON.stringify(['待办', '阶段4', '方案', '阶段3', '实施', '已阻塞', '已完成', '已取消'])) {
      throw new Error(`选中待办后插入位置=${JSON.stringify(afterTodo)}`)
    }
    // 选中尾部内置「已阻塞」：无法插到它后面，落在自建区块末尾
    await page.getByRole('button', { name: '阶段 已阻塞，不交接，内置', exact: true }).click()
    await add().click()
    await page.locator('[data-stage-card][data-stage-name="阶段5"]').waitFor({ timeout: 8000 })
    const afterBlocked = await stageOrder()
    if (JSON.stringify(afterBlocked) !== JSON.stringify(['待办', '阶段4', '方案', '阶段3', '实施', '阶段5', '已阻塞', '已完成', '已取消'])) {
      throw new Error(`选中已阻塞后插入位置=${JSON.stringify(afterBlocked)}`)
    }
    if ((await page.getByLabel('阶段6名称', { exact: true }).inputValue()) !== '阶段5') {
      throw new Error('尾部内置阶段后插入的新阶段未选中')
    }
    // 选中卡片右侧操作条「+」：在 阶段5 下方插入新阶段并选中
    await page.getByRole('button', { name: '在 阶段5 下方插入阶段', exact: true }).click()
    await page.locator('[data-stage-card][data-stage-name="阶段6"]').waitFor({ timeout: 8000 })
    const afterCardPlus = await stageOrder()
    if (JSON.stringify(afterCardPlus) !== JSON.stringify(['待办', '阶段4', '方案', '阶段3', '实施', '阶段5', '阶段6', '已阻塞', '已完成', '已取消'])) {
      throw new Error(`卡片操作条 + 插入位置=${JSON.stringify(afterCardPlus)}`)
    }
    if ((await page.getByLabel('阶段7名称', { exact: true }).inputValue()) !== '阶段6') {
      throw new Error('卡片操作条 + 插入的新阶段未选中或未自动展开')
    }
    await shot('workflow-add-after-selected')
    // 取消丢弃草稿回清单，不落库
    await toolbar().getByRole('button', { name: '取消', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows$/, { timeout: 8000 })
    const rows = sql(
      `SELECT s.name AS name FROM workflow_stages s JOIN workflows w ON w.id = s.workflow_id
       WHERE w.name = ? ORDER BY s.position`,
      ['验证流程'],
    ).map((row) => row.name)
    if (rows.some((name) => ['阶段3', '阶段4', '阶段5', '阶段6'].includes(String(name)))) {
      throw new Error(`取消后草稿竟然落库：${JSON.stringify(rows)}`)
    }
    return `选中方案后=${JSON.stringify(afterPlan)}；选中待办后=${JSON.stringify(afterTodo)}；选中已阻塞后=${JSON.stringify(afterBlocked)}；卡片+后=${JSON.stringify(afterCardPlus)}；取消不落库，库内=${JSON.stringify(rows)}`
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

  await step('wf-canvas-actions 所有卡片不可拖动（按住不移动也不平移画布），卡片右侧操作条插入/上移/下移/删除真实可点', async () => {
    await page.getByRole('button', { name: '编辑工作流 验证流程', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows\/[^/?]+$/, { timeout: 8000 })
    await canvas().waitFor({ timeout: 8000 })
    const stageOrder = () =>
      page
        .locator('[data-stage-card]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-stage-name')))
    const before = await stageOrder()
    const card = page.locator('[data-stage-card][data-stage-name="方案"]')
    const box = await card.boundingBox()
    if (box === null) throw new Error('方案卡片不可见')
    const node = page.locator('.react-flow__node').filter({ has: card })
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    const upButton = page.getByRole('button', { name: '上移阶段 方案', exact: true })
    const downButton = page.getByRole('button', { name: '下移阶段 方案', exact: true })
    const deleteButton = page.getByRole('button', { name: '删除阶段 方案', exact: true })
    await downButton.waitFor({ timeout: 8000 })
    const draggableCount = await page.locator('.react-flow__node.draggable').count()
    if (draggableCount !== 0) throw new Error(`仍有可拖动节点：${draggableCount}`)
    if (!(await upButton.isDisabled())) throw new Error('首自建阶段上移按钮应禁用')
    const upBox = await upButton.boundingBox()
    if (upBox === null || upBox.width < 24 || upBox.height < 24) {
      throw new Error(`自动缩放后卡片操作图标点击区过小：${JSON.stringify(upBox)}`)
    }
    const plusButton = page.getByRole('button', { name: '在 方案 下方插入阶段', exact: true })
    await plusButton.waitFor({ timeout: 8000 })
    const plusBox = await plusButton.boundingBox()
    if (plusBox === null || plusBox.width < 24 || plusBox.height < 24) {
      throw new Error(`自动缩放后卡片「+」图标点击区过小：${JSON.stringify(plusBox)}`)
    }
    const delBox = await deleteButton.boundingBox()
    if (delBox === null) throw new Error('删除按钮不可见')
    const barCenterY = (plusBox.y + delBox.y + delBox.height) / 2
    const cardCenterY = box.y + box.height / 2
    if (plusBox.x < box.x + box.width - 1) {
      throw new Error(`操作条未在卡片右侧：按钮左=${plusBox.x} 卡片右=${box.x + box.width}`)
    }
    if (Math.abs(barCenterY - cardCenterY) > 4) {
      throw new Error(`操作条未与卡片垂直居中：条中心=${barCenterY} 卡片中心=${cardCenterY}`)
    }
    await shot('workflow-card-toolbar')

    // 按住卡片拖动：卡片位置与画布视口都不动，也不写任何 localStorage 坐标
    const transformBefore = await node.evaluate((el) => el.style.transform)
    const viewportBefore = await page.locator('.react-flow__viewport').evaluate((el) => el.style.transform)
    const startX = box.x + box.width / 2
    const startY = box.y + box.height / 2
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX + 36, startY + 20, { steps: 5 })
    await page.waitForTimeout(120)
    const transformDuring = await node.evaluate((el) => el.style.transform)
    if (transformDuring !== transformBefore) {
      throw new Error(`卡片被拖动了：${transformBefore} → ${transformDuring}`)
    }
    await page.mouse.up()
    await page.waitForTimeout(200)
    const viewportAfter = await page.locator('.react-flow__viewport').evaluate((el) => el.style.transform)
    if (viewportAfter !== viewportBefore) {
      throw new Error(`按住卡片拖动导致画布平移：${viewportBefore} → ${viewportAfter}`)
    }
    const savedRaw = await page.evaluate(() =>
      Object.keys(window.localStorage).find((key) => key.startsWith('workbench.canvas-positions:')),
    )
    if (savedRaw !== undefined) throw new Error(`拖动后仍写入了画布坐标：${savedRaw}`)
    if (JSON.stringify(await stageOrder()) !== JSON.stringify(before)) throw new Error('拖动改变了阶段顺序')
    await shot('workflow-card-not-dragged')

    // 下移：固定自动布局立即重排，卡片在视觉上换位
    await downButton.click()
    await page.waitForTimeout(200)
    const afterDown = await stageOrder()
    if (JSON.stringify(afterDown) !== JSON.stringify(['待办', '实施', '方案', '已阻塞', '已完成', '已取消'])) {
      throw new Error(`下移后阶段顺序=${JSON.stringify(afterDown)}`)
    }
    const tops = await page.evaluate(() => {
      const top = (name) =>
        document.querySelector(`[data-stage-card][data-stage-name="${name}"]`)?.getBoundingClientRect().top ?? -1
      const left = (name) =>
        document.querySelector(`[data-stage-card][data-stage-name="${name}"]`)?.getBoundingClientRect().left ?? -1
      return {
        t: top('实施'),
        f: top('方案'),
        doneX: left('已完成'),
        cancelledX: left('已取消'),
        blockedX: left('已阻塞'),
      }
    })
    if (!(tops.t < tops.f)) throw new Error(`排序后卡片未换位：${JSON.stringify(tops)}`)
    if (!(tops.blockedX > tops.cancelledX)) throw new Error(`已阻塞未在主流程右侧：${JSON.stringify(tops)}`)

    // 上移回原位、删除打开确认后取消
    await page.getByRole('button', { name: '上移阶段 方案', exact: true }).click()
    await page.waitForTimeout(200)
    if (JSON.stringify(await stageOrder()) !== JSON.stringify(before)) throw new Error('上移未恢复顺序')
    await deleteButton.click()
    const confirm = dialog()
    await confirm.getByRole('heading', { name: '删除阶段', exact: true }).waitFor({ timeout: 8000 })
    await confirm.getByRole('button', { name: '取消', exact: true }).click()
    await confirm.waitFor({ state: 'hidden', timeout: 8000 })
    await shot('workflow-card-delete-confirm-cancelled')
    await toolbar().getByRole('button', { name: '取消', exact: true }).click()
    await page.waitForURL(/\/settings\/workflows$/, { timeout: 8000 })
    await dialog().waitFor({ state: 'hidden', timeout: 8000 })
    return `节点不可拖（transform 保持 ${transformBefore}、视口不动、无坐标存储）；下移后 ${JSON.stringify(afterDown)} 且已阻塞旁路在右；上移恢复、删除确认可取消`
  })

  writeFileSync(path.join(artifacts, 'workflow-editor.aria.txt'), await page.locator('body').ariaSnapshot(), 'utf8')
  return { feature: 'workflow-editor', steps }
}
