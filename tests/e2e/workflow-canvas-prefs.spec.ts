import { expect, test, type Locator, type Page } from '@playwright/test'
import { launchApp, type LaunchedApp } from './helpers/launch'

let launched: LaunchedApp | undefined
let page: Page

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

interface RectLike {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

interface ElementLike {
  textContent: string | null
  tagName: string
  style: { transform: string }
  getAttribute(name: string): string | null
  getBoundingClientRect(): RectLike
  closest(selector: string): ElementLike | null
}

interface DocumentLike {
  activeElement: ElementLike | null
  querySelector(selector: string): ElementLike | null
  querySelectorAll(selector: string): Iterable<ElementLike>
  elementFromPoint(x: number, y: number): ElementLike | null
}

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
})

async function launchFresh(viewport = { width: 1600, height: 1000 }): Promise<void> {
  launched = await launchApp()
  page = launched.page
  await page.setViewportSize(viewport)
  await expect(page).toHaveTitle('Workbench')
}

async function openWorkflowSettings(): Promise<void> {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '工作流', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/workflows$/)
}

async function openBlankWorkflow(): Promise<void> {
  await openWorkflowSettings()
  await page.getByRole('button', { name: '新建工作流' }).click()
  await page.getByRole('menuitem', { name: '从空白新建工作流' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows\/new$/)
}

/** 从空白新建一条工作流并保存，返回新工作流 id */
async function createWorkflow(name: string, stageNames: readonly string[]): Promise<string> {
  await openBlankWorkflow()
  await page.getByLabel('工作流名称').fill(name)
  const toolbar = page.getByRole('toolbar', { name: '画布工具条' })
  for (let i = 0; i < stageNames.length; i += 1) {
    await toolbar.getByRole('button', { name: '添加阶段' }).click()
    await page.getByLabel(`阶段${i + 2}名称`).fill(stageNames[i])
  }
  await toolbar.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/workflows\/(?!new(?:\?|$))[^/?]+$/)
  return new URL(page.url()).pathname.split('/').pop()!
}

function stageCard(name: string): Locator {
  return page.locator(`[data-stage-card][data-stage-name="${name}"]`)
}

async function cardPosition(name: string): Promise<{ x: number; y: number }> {
  return stageCard(name).evaluate((element) => {
    const node = element.closest('.react-flow__node') as unknown as ElementLike | null
    if (node === null) throw new Error('card is not inside a react-flow node')
    const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(node.style.transform)
    if (match === null) throw new Error('unexpected transform: ' + node.style.transform)
    return { x: Number(match[1]), y: Number(match[2]) }
  })
}

async function cardNodeId(name: string): Promise<string> {
  return stageCard(name).evaluate((element) => {
    const node = element.closest('.react-flow__node') as unknown as {
      dataset: { id?: string }
    } | null
    return node?.dataset.id ?? ''
  })
}

async function dragCardScreen(name: string, dx: number, dy: number): Promise<void> {
  const box = await stageCard(name).boundingBox()
  if (box === null) throw new Error(`card ${name} has no box`)
  const startX = box.x + box.width / 2
  const startY = box.y + box.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + dx / 2, startY + dy / 2, { steps: 4 })
  await page.mouse.move(startX + dx, startY + dy, { steps: 4 })
  await page.mouse.up()
}

async function storedPositions(
  workflowId: string,
): Promise<Record<string, { x: number; y: number }>> {
  return page.evaluate((key) => {
    const raw = (globalThis as unknown as { localStorage: StorageLike }).localStorage.getItem(key)
    return raw === null ? {} : (JSON.parse(raw) as Record<string, { x: number; y: number }>)
  }, `workbench.canvas-positions:${workflowId}`)
}

async function setStoredPositionsRaw(workflowId: string, raw: string): Promise<void> {
  await page.evaluate(
    ([key, value]) =>
      (globalThis as unknown as { localStorage: StorageLike }).localStorage.setItem(key, value),
    [`workbench.canvas-positions:${workflowId}`, raw],
  )
}

function expectClose(actual: { x: number; y: number }, expected: { x: number; y: number }): void {
  expect(Math.abs(actual.x - expected.x)).toBeLessThan(0.01)
  expect(Math.abs(actual.y - expected.y)).toBeLessThan(0.01)
}

async function listStageNames(): Promise<string[]> {
  return page
    .getByRole('list', { name: '阶段列表' })
    .getByRole('button')
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => /^阶段 /.test(node.getAttribute('aria-label') ?? ''))
        .map((node) => node.textContent?.replace(/^\d+/, '').trim() ?? ''),
    )
}

async function viewportTransform(): Promise<{ x: number; y: number; scale: number }> {
  const transform = await page
    .locator('.react-flow__viewport')
    .evaluate((element) => (element as unknown as ElementLike).style.transform)
  const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*scale\(([\d.]+)\)/.exec(transform)
  if (match === null) throw new Error(`unexpected viewport transform: ${transform}`)
  return { x: Number(match[1]), y: Number(match[2]), scale: Number(match[3]) }
}

/** 键盘在 Radix Select 里先打开，再按给定方向键移动并回车确认 */
async function chooseOption(label: string, keys: readonly string[]): Promise<void> {
  const trigger = page.getByRole('combobox', { name: label })
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('listbox')).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const active = (globalThis as unknown as { document: DocumentLike }).document.activeElement
        return active !== null && active.closest('[role="listbox"]') !== null
      }),
    )
    .toBe(true)
  for (const key of keys) {
    const before = await page.evaluate(() => {
      const doc = (globalThis as unknown as { document: DocumentLike }).document
      return doc.activeElement?.textContent ?? null
    })
    await page.keyboard.press(key)
    // Radix 在 setTimeout 里移动高亮项；等焦点落到新选项再按下一个键
    await expect
      .poll(() =>
        page.evaluate(() => {
          const doc = (globalThis as unknown as { document: DocumentLike }).document
          return doc.activeElement?.textContent ?? null
        }),
      )
      .not.toBe(before)
  }
  await page.keyboard.press('Enter')
  await expect(page.getByRole('listbox')).toBeHidden()
}

test('拖动卡片只改坐标并跨刷新恢复；内置不可拖；损坏坐标回退自动布局；保存定义不受影响', async () => {
  test.setTimeout(120_000)
  await launchFresh()
  const workflowId = await createWorkflow('坐标流程', ['实现', '评审'])

  // 自动布局：主行待办、实现、评审、已完成、已取消；已阻塞旁路行
  expect(await cardPosition('待办')).toEqual({ x: 0, y: 0 })
  expect(await cardPosition('实现')).toEqual({ x: 300, y: 0 })
  expect(await cardPosition('评审')).toEqual({ x: 600, y: 0 })
  expect(await cardPosition('已完成')).toEqual({ x: 900, y: 0 })
  expect(await cardPosition('已取消')).toEqual({ x: 1200, y: 0 })
  expect(await cardPosition('已阻塞')).toEqual({ x: 600, y: 232 })

  // 拖动自建阶段卡片：位置变化并写入 localStorage（按工作流 + 阶段 id）
  await dragCardScreen('实现', 90, 60)
  const moved = await cardPosition('实现')
  expect(moved).not.toEqual({ x: 300, y: 0 })
  const movedId = await cardNodeId('实现')
  const storedAfterDrag = await storedPositions(workflowId)
  expect(Object.keys(storedAfterDrag)).toEqual([movedId])
  expectClose(storedAfterDrag[movedId], moved)

  // 阶段顺序不变；不标脏（返回工作流不弹离开确认）
  expect(await listStageNames()).toEqual(['待办', '实现', '评审', '已阻塞', '已完成', '已取消'])
  await page.getByRole('button', { name: '返回工作流' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows$/)
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.getByRole('button', { name: '编辑工作流 坐标流程' }).click()
  await expect(page).toHaveURL(new RegExp(`/settings/workflows/${workflowId}$`))
  expectClose(await cardPosition('实现'), moved)

  // 刷新后恢复坐标；未拖过的阶段仍按自动布局
  await page.reload()
  await expect(page.getByRole('button', { name: '返回工作流' })).toBeVisible()
  expectClose(await cardPosition('实现'), moved)
  expect(await cardPosition('评审')).toEqual({ x: 600, y: 0 })
  expect(await cardPosition('已阻塞')).toEqual({ x: 600, y: 232 })

  // 内置阶段不可拖：位置不动也不写坐标
  await dragCardScreen('待办', 90, 60)
  expect(await cardPosition('待办')).toEqual({ x: 0, y: 0 })
  const storedAfterBuiltin = await storedPositions(workflowId)
  expect(Object.keys(storedAfterBuiltin)).toEqual([movedId])
  expectClose(storedAfterBuiltin[movedId], moved)

  // 保存后真实定义仍是阶段顺序与名称，坐标偏好不进实体
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  await page.reload()
  await expect(page.getByRole('button', { name: '返回工作流' })).toBeVisible()
  expectClose(await cardPosition('实现'), moved)
  expect(await listStageNames()).toEqual(['待办', '实现', '评审', '已阻塞', '已完成', '已取消'])

  // 损坏坐标 JSON：回退自动布局
  await setStoredPositionsRaw(workflowId, '{broken')
  await page.reload()
  await expect(page.getByRole('button', { name: '返回工作流' })).toBeVisible()
  expect(await cardPosition('实现')).toEqual({ x: 300, y: 0 })
  expect(await cardPosition('评审')).toEqual({ x: 600, y: 0 })

  // 单项非法坐标被忽略，其它合法项继续生效
  const reviewId = await cardNodeId('评审')
  await setStoredPositionsRaw(
    workflowId,
    JSON.stringify({ [reviewId]: { x: 'oops', y: 0 }, [movedId]: { x: 420, y: 90 } }),
  )
  await page.reload()
  await expect(page.getByRole('button', { name: '返回工作流' })).toBeVisible()
  expect(await cardPosition('评审')).toEqual({ x: 600, y: 0 })
  expectClose(await cardPosition('实现'), { x: 420, y: 90 })
})

test('宽视口三区并排；窄视口画布可横向滚动与缩放平移且卡片和出口标签不被裁切，列表与属性面板堆叠在画布下方', async () => {
  test.setTimeout(120_000)
  await launchFresh({ width: 1440, height: 900 })
  await createWorkflow('布局流程', ['实现', '评审'])
  // 给实现加智能体类型，画出默认出口连线与标签（检查出口标签不被裁切）
  await page.getByRole('button', { name: '阶段 实现，不交接', exact: true }).click()
  await chooseOption('阶段2类型', ['ArrowDown'])
  await expect(page.locator('[data-edge-id]')).toHaveCount(2)

  const sidebar = page.getByRole('complementary', { name: '阶段列表侧栏' })
  const panel = page.getByRole('complementary', { name: '属性面板' })
  const canvas = page.getByRole('region', { name: '阶段画布' })

  // 宽视口（≥1024）：列表、画布、属性面板三区并排
  const wideSidebar = (await sidebar.boundingBox())!
  const wideCanvas = (await canvas.boundingBox())!
  const widePanel = (await panel.boundingBox())!
  expect(wideSidebar.x + wideSidebar.width).toBeLessThanOrEqual(wideCanvas.x + 1)
  expect(wideCanvas.x + wideCanvas.width).toBeLessThanOrEqual(widePanel.x + 1)
  expect(Math.abs(wideSidebar.y - wideCanvas.y)).toBeLessThan(2)
  expect(Math.abs(wideCanvas.y - widePanel.y)).toBeLessThan(2)
  expect(wideCanvas.width).toBeGreaterThan(300)

  // 窄视口（<1024）：画布在最上，列表、属性面板依次堆叠在画布下方
  await page.setViewportSize({ width: 900, height: 700 })
  await expect
    .poll(async () => {
      const box = await canvas.boundingBox()
      return box === null ? 0 : box.width
    })
    .toBeGreaterThan(500)
  const narrowCanvas = (await canvas.boundingBox())!
  const narrowSidebar = (await sidebar.boundingBox())!
  const narrowPanel = (await panel.boundingBox())!
  expect(narrowCanvas.y).toBeLessThan(narrowSidebar.y)
  expect(narrowCanvas.y + narrowCanvas.height).toBeLessThanOrEqual(narrowSidebar.y + 2)
  expect(narrowSidebar.y + narrowSidebar.height).toBeLessThanOrEqual(narrowPanel.y + 2)
  expect(narrowSidebar.width).toBeGreaterThan(500)
  expect(narrowPanel.width).toBeGreaterThan(500)
  expect(Math.abs(narrowCanvas.height - 420)).toBeLessThan(2)

  // 画布可横向滚动；流区域保持最小可读尺寸，不把卡片或出口标签裁出流边界
  const scrollMetrics = await canvas.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollLeft: element.scrollLeft,
  }))
  expect(scrollMetrics.scrollWidth).toBeGreaterThan(scrollMetrics.clientWidth)
  expect(scrollMetrics.scrollLeft).toBe(0)
  await canvas.evaluate((element) => {
    element.scrollLeft = 120
  })
  expect(await canvas.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  await canvas.evaluate((element) => {
    element.scrollLeft = 0
  })

  await expect.poll(async () => (await viewportTransform()).scale).toBeGreaterThan(0)
  const fitCheck = await page.evaluate(() => {
    const doc = (globalThis as unknown as { document: DocumentLike }).document
    const flow = doc.querySelector('.react-flow')
    if (flow === null) throw new Error('missing react-flow')
    const flowRect = flow.getBoundingClientRect()
    const items = Array.from(
      doc.querySelectorAll(
        '[data-stage-card], [data-terminal-node], [data-edge-id], [data-edge-label]',
      ),
    ).map((element) => {
      const rect = element.getBoundingClientRect()
      return {
        label:
          element.getAttribute('data-edge-id') ??
          element.getAttribute('data-stage-name') ??
          element.getAttribute('aria-label') ??
          element.tagName,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      }
    })
    return {
      flow: {
        left: flowRect.left,
        top: flowRect.top,
        right: flowRect.right,
        bottom: flowRect.bottom,
      },
      items,
    }
  })
  expect(fitCheck.flow.right - fitCheck.flow.left).toBeGreaterThanOrEqual(719)
  expect(fitCheck.items.length).toBeGreaterThan(8)
  for (const item of fitCheck.items) {
    expect(item.width, `${item.label} width`).toBeGreaterThan(0)
    expect(item.height, `${item.label} height`).toBeGreaterThan(0)
    expect(item.left, `${item.label} left`).toBeGreaterThanOrEqual(fitCheck.flow.left - 1)
    expect(item.top, `${item.label} top`).toBeGreaterThanOrEqual(fitCheck.flow.top - 1)
    expect(item.right, `${item.label} right`).toBeLessThanOrEqual(fitCheck.flow.right + 1)
    expect(item.bottom, `${item.label} bottom`).toBeLessThanOrEqual(fitCheck.flow.bottom + 1)
  }

  // 滚轮缩放与空白处拖动平移都改变视口变换
  const initial = await viewportTransform()
  const canvasBox = (await canvas.boundingBox())!
  await page.mouse.move(canvasBox.x + canvasBox.width - 20, canvasBox.y + canvasBox.height - 20)
  await page.mouse.wheel(0, -240)
  await expect.poll(async () => (await viewportTransform()).scale).toBeGreaterThan(initial.scale)

  const zoomed = await viewportTransform()
  // 找画布内一个没有卡片/标签遮挡的空白点拖动平移
  const blank = await page.evaluate(
    (box) => {
      const doc = (globalThis as unknown as { document: DocumentLike }).document
      for (let y = box.top + 12; y < box.bottom - 12; y += 12) {
        for (let x = box.left + 12; x < box.right - 12; x += 12) {
          const hit = doc.elementFromPoint(x, y)
          if (
            hit !== null &&
            hit.closest('[data-stage-card],[data-terminal-node],[data-edge-id]') === null
          ) {
            return { x, y, insidePane: hit.closest('.react-flow__pane') !== null }
          }
        }
      }
      return null
    },
    {
      left: canvasBox.x,
      top: canvasBox.y,
      right: canvasBox.x + canvasBox.width,
      bottom: canvasBox.y + canvasBox.height,
    },
  )
  expect(blank).not.toBeNull()
  expect(blank!.insidePane).toBe(true)
  await page.mouse.move(blank!.x, blank!.y)
  await page.mouse.down()
  await page.mouse.move(blank!.x + 40, blank!.y + 30, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await viewportTransform()).x).not.toBe(zoomed.x)
})

test('仅用键盘完成添加、选中、出口配置、排序、删除与取消选中；可访问名与选中态可识别', async () => {
  test.setTimeout(120_000)
  await launchFresh()
  await openBlankWorkflow()
  const workflowUrl = page.url()

  // 从命名开始只用键盘：名称、添加两个阶段
  await page.getByLabel('工作流名称').focus()
  await page.keyboard.type('键盘流程')
  const toolbarAdd = page
    .getByRole('toolbar', { name: '画布工具条' })
    .getByRole('button', { name: '添加阶段' })
  await toolbarAdd.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('阶段2名称')).toBeVisible()
  await page.getByLabel('阶段2名称').focus()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('实现')
  await toolbarAdd.focus()
  await page.keyboard.press('Enter')
  const stage3NameInput = page.getByLabel('阶段3名称')
  await stage3NameInput.focus()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('评审')

  // 阶段列表项读屏：可访问名本身含阶段名与类别，内置另标
  const stage2 = page.getByRole('button', { name: '阶段 实现，不交接', exact: true })
  const stage3 = page.getByRole('button', { name: '阶段 评审，不交接', exact: true })
  await expect(stage2).toBeVisible()
  await expect(stage3).toBeVisible()
  await expect(
    page.getByRole('button', { name: '阶段 待办，不交接，内置', exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('group', { name: '阶段 实现，不交接' })).toBeVisible()
  await expect(page.getByRole('group', { name: '阶段 待办，不交接，内置' })).toBeVisible()
  await expect(page.getByRole('group', { name: '结束并归档' })).toBeVisible()
  await expect(page.getByRole('button', { name: '拖动排序：阶段2' })).toBeVisible()
  await expect(page.getByRole('button', { name: '拖动排序：阶段1' })).toHaveCount(0)

  // 键盘在列表选中阶段：按钮回车即选中，读屏能识别选中态
  await stage2.focus()
  await page.keyboard.press('Enter')
  await expect(stage2).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('group', { name: '阶段 实现，不交接' })).toHaveAttribute(
    'aria-current',
    'true',
  )
  await expect(page.getByLabel('阶段2名称')).toHaveValue('实现')

  // 键盘把阶段类型切到智能体，出现完成/出错出口手柄与配置项
  await chooseOption('阶段2类型', ['ArrowDown'])
  await expect(page.getByRole('group', { name: '阶段 实现，智能体' })).toBeVisible()
  await expect(page.getByRole('button', { name: '阶段 实现，智能体', exact: true })).toBeVisible()
  await expect(page.getByLabel('实现 完成出口')).toHaveCount(1)
  await expect(page.getByLabel('实现 出错出口')).toHaveCount(1)
  await expect(page.getByRole('combobox', { name: '阶段2完成时去向' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '阶段2出错时去向' })).toBeVisible()

  // 完成时 → 跳转到评审（不依赖拖线）
  await chooseOption('阶段2完成时去向', ['ArrowDown'])
  await expect(page.getByRole('combobox', { name: '阶段2完成时去向' })).toContainText(
    '进入指定阶段',
  )
  await expect(page.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toBeVisible()
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveCount(0)
  await chooseOption('阶段2完成时目标阶段', ['ArrowDown', 'ArrowDown'])
  await expect(page.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toContainText('评审')
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveText('完成 → 评审')

  // 出错时 → 原地等待
  await chooseOption('阶段2出错时去向', ['ArrowDown', 'ArrowDown'])
  await expect(page.locator('[data-edge-id][data-guard="errored"]')).toHaveCount(0)
  await expect(stageCard('实现')).toContainText('停在这里等人')

  // 完成时 → 结束并归档
  await chooseOption('阶段2完成时去向', ['End'])
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveText('完成 → 结束并归档')

  // 完成时 → 恢复默认（下一阶段）
  await chooseOption('阶段2完成时去向', ['Home'])
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveText('默认：下一阶段')
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveAttribute(
    'data-edge-kind',
    'default-success',
  )

  // 键盘排序：抓手 ArrowDown 把实现移到评审之后，选中跟随
  const handle2 = page.getByRole('button', { name: '拖动排序：阶段2' })
  await handle2.focus()
  await page.keyboard.press('ArrowDown')
  expect(await listStageNames()).toEqual(['待办', '评审', '实现', '已阻塞', '已完成', '已取消'])
  await expect(
    page.getByRole('button', { name: '阶段 实现，智能体', exact: true }),
  ).toHaveAttribute('aria-current', 'true')
  await expect(page.getByLabel('阶段3名称')).toHaveValue('实现')

  // 键盘删除自建阶段：列表选中评审 → 属性面板删除 → 对话框回车确认
  const reviewButton = page.getByRole('button', { name: '阶段 评审，不交接', exact: true })
  await reviewButton.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('阶段2名称')).toHaveValue('评审')
  const deleteButton = page.getByRole('button', { name: '删除', exact: true })
  await deleteButton.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: '删除阶段' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '删除', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  expect(await listStageNames()).toEqual(['待办', '实现', '已阻塞', '已完成', '已取消'])
  await expect(stageCard('评审')).toHaveCount(0)
  await expect(page.getByRole('group', { name: '阶段 实现，智能体' })).toBeVisible()

  // Esc 取消画布选中：属性面板回到指标，不关闭页面也不弹离开确认
  const keepButton = page.getByRole('button', { name: '阶段 实现，智能体', exact: true })
  await keepButton.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('阶段2名称')).toHaveValue('实现')
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('阶段2名称')).toHaveCount(0)
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(workflowUrl)
  await expect(page.getByRole('toolbar', { name: '画布工具条' })).toBeVisible()
  await expect(page.getByRole('region', { name: '阶段画布' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(workflowUrl)
  await expect(page.getByRole('region', { name: '阶段画布' })).toBeVisible()
})
