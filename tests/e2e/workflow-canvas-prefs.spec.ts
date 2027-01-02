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
  await page.keyboard.press('Escape')
  await page.getByLabel('工作流名称').fill(name)
  const canvas = page.getByRole('region', { name: '阶段画布' })
  for (let i = 0; i < stageNames.length; i += 1) {
    await canvas.getByRole('button', { name: '添加阶段' }).click()
    await page.getByLabel(`阶段${i + 2}名称`).fill(stageNames[i])
  }
  await page
    .getByRole('toolbar', { name: '画布工具条' })
    .getByRole('button', { name: '保存', exact: true })
    .click()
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

async function setStoredPositionsRaw(workflowId: string, raw: string): Promise<void> {
  await page.evaluate(
    ([key, value]) =>
      (globalThis as unknown as { localStorage: StorageLike }).localStorage.setItem(key, value),
    [`workbench.canvas-positions:${workflowId}`, raw],
  )
}

async function listStageNames(): Promise<string[]> {
  return page
    .locator('[data-stage-card]')
    .evaluateAll((nodes) =>
      nodes.map(
        (node) => (node as unknown as { dataset: { stageName?: string } }).dataset.stageName ?? '',
      ),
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

test('所有阶段固定自动布局不可拖动；旧手工坐标键被忽略；保存定义不受影响', async () => {
  test.setTimeout(120_000)
  await launchFresh()
  const workflowId = await createWorkflow('布局流程', ['实现', '评审'])

  // 主列自上而下：待办 → 实现 → 评审；底部并排已完成/已取消且整组居中；已阻塞在右侧与主流程垂直居中
  expect(await cardPosition('待办')).toEqual({ x: 0, y: 0 })
  expect(await cardPosition('实现')).toEqual({ x: 0, y: 160 })
  expect(await cardPosition('评审')).toEqual({ x: 0, y: 320 })
  expect(await cardPosition('已完成')).toEqual({ x: -136, y: 480 })
  expect(await cardPosition('已取消')).toEqual({ x: 136, y: 480 })
  expect(await cardPosition('已阻塞')).toEqual({ x: 456, y: 240 })
  await expect(page.locator('.react-flow__node.draggable')).toHaveCount(0)

  // 拖动自建阶段卡片：位置不动、不写 localStorage，也不改阶段顺序
  await dragCardScreen('实现', 90, 60)
  expect(await cardPosition('实现')).toEqual({ x: 0, y: 160 })
  expect(await listStageNames()).toEqual(['待办', '实现', '评审', '已阻塞', '已完成', '已取消'])
  const positionKeys = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith('workbench.canvas-positions:')),
  )
  expect(positionKeys).toEqual([])

  // 旧版本留下的手工坐标键刷新后被忽略，卡片仍回固定自动布局
  await setStoredPositionsRaw(
    workflowId,
    JSON.stringify({ [await cardNodeId('实现')]: { x: 420, y: 90 } }),
  )
  await page.reload()
  await expect(page.getByRole('button', { name: '返回工作流' })).toBeVisible()
  expect(await cardPosition('实现')).toEqual({ x: 0, y: 160 })
  expect(await cardPosition('已阻塞')).toEqual({ x: 456, y: 240 })
  await dragCardScreen('实现', 90, 60)
  expect(await cardPosition('实现')).toEqual({ x: 0, y: 160 })

  // 不标脏：返回工作流不弹离开确认；保存后定义顺序与布局不变
  await page.getByRole('button', { name: '返回工作流' }).click()
  await expect(page).toHaveURL(/\/settings\/workflows$/)
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.getByRole('button', { name: '编辑工作流 布局流程' }).click()
  await expect(page).toHaveURL(new RegExp(`/settings/workflows/${workflowId}$`))
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  await page.reload()
  await expect(page.getByRole('button', { name: '返回工作流' })).toBeVisible()
  expect(await cardPosition('实现')).toEqual({ x: 0, y: 160 })
  expect(await cardPosition('评审')).toEqual({ x: 0, y: 320 })
  expect(await listStageNames()).toEqual(['待办', '实现', '评审', '已阻塞', '已完成', '已取消'])
})

test('宽视口画布与属性面板并排、无左侧阶段列表；窄视口画布可横向滚动与缩放平移且卡片不被裁切，属性面板堆叠在画布下方', async () => {
  test.setTimeout(120_000)
  await launchFresh({ width: 1440, height: 900 })
  await createWorkflow('布局流程', ['实现', '评审'])
  // 给实现加智能体类型，画出默认出口连线（实线完成、虚线出错，不叠文字）
  await page.getByRole('button', { name: '阶段 实现，不交接', exact: true }).click()
  await chooseOption('阶段2类型', ['ArrowDown'])
  await expect(page.locator('[data-edge-id]')).toHaveCount(2)

  await expect(page.getByRole('complementary', { name: '阶段列表侧栏' })).toHaveCount(0)
  const panel = page.getByRole('complementary', { name: '属性面板' })
  const canvas = page.getByRole('region', { name: '阶段画布' })

  // 宽视口（≥1024）：画布与属性面板两区并排
  const wideCanvas = (await canvas.boundingBox())!
  const widePanel = (await panel.boundingBox())!
  expect(wideCanvas.x + wideCanvas.width).toBeLessThanOrEqual(widePanel.x + 1)
  expect(Math.abs(wideCanvas.y - widePanel.y)).toBeLessThan(2)
  expect(wideCanvas.width).toBeGreaterThan(300)
  expect(widePanel.width).toBeGreaterThanOrEqual(380)

  // 窄视口（<1024）：画布在最上，属性面板堆叠在画布下方；重载后 fitView 按窄视口重新框住整张图
  await page.setViewportSize({ width: 900, height: 700 })
  await page.reload()
  await page.getByRole('region', { name: '阶段画布' }).waitFor({ timeout: 8000 })
  // 重载丢掉了未保存的类型草稿；重新把实现设为智能体，恢复默认出口连线再检查不裁切
  await page.getByRole('button', { name: '阶段 实现，不交接', exact: true }).click()
  await chooseOption('阶段2类型', ['ArrowDown'])
  await expect(page.locator('[data-edge-id]')).toHaveCount(2)
  await expect
    .poll(async () => {
      const box = await canvas.boundingBox()
      return box === null ? 0 : box.width
    })
    .toBeGreaterThan(500)
  const narrowCanvas = (await canvas.boundingBox())!
  const narrowPanel = (await panel.boundingBox())!
  expect(narrowCanvas.y).toBeLessThan(narrowPanel.y)
  expect(narrowCanvas.y + narrowCanvas.height).toBeLessThanOrEqual(narrowPanel.y + 2)
  expect(narrowPanel.width).toBeGreaterThan(500)
  expect(Math.abs(narrowCanvas.height - 420)).toBeLessThan(2)

  // 画布可横向滚动；流区域保持最小可读尺寸，不把卡片与文字标签裁出流边界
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
    const items = Array.from(doc.querySelectorAll('[data-stage-card], [data-edge-label]')).map(
      (element) => {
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
      },
    )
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
  // 6 张卡片（默认出口连线不叠文字，没有 data-edge-label）
  expect(fitCheck.items.length).toBeGreaterThanOrEqual(6)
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
  /** 找画布内一个没有卡片 / 标签 / 悬浮工具条遮挡的空白点 */
  const findBlankPoint = async (): Promise<{ x: number; y: number; insidePane: boolean }> => {
    const point = await page.evaluate(
      (box) => {
        const doc = (globalThis as unknown as { document: DocumentLike }).document
        for (let y = box.top + 12; y < box.bottom - 12; y += 12) {
          for (let x = box.left + 12; x < box.right - 12; x += 12) {
            const hit = doc.elementFromPoint(x, y)
            if (
              hit !== null &&
              hit.closest(
                '[data-stage-card],[data-edge-id],[data-edge-label],button,[role="button"],[role="group"],[role="toolbar"]',
              ) === null &&
              hit.closest('.react-flow__pane') !== null
            ) {
              return { x, y, insidePane: true }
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
    expect(point).not.toBeNull()
    expect(point!.insidePane).toBe(true)
    return point!
  }
  const blank = await findBlankPoint()
  await page.mouse.move(blank.x, blank.y)
  await page.mouse.wheel(0, -240)
  await expect.poll(async () => (await viewportTransform()).scale).toBeGreaterThan(initial.scale)

  const zoomed = await viewportTransform()
  const panPoint = await findBlankPoint()
  await page.mouse.move(panPoint.x, panPoint.y)
  await page.mouse.down()
  await page.mouse.move(panPoint.x + 40, panPoint.y + 30, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await viewportTransform()).x).not.toBe(zoomed.x)
})

test('仅用键盘完成添加、选中、出口配置、排序、删除与取消选中；可访问名与选中态可识别', async () => {
  test.setTimeout(120_000)
  await launchFresh()
  await openBlankWorkflow()
  const workflowUrl = page.url()

  // 从命名开始只用键盘：Esc 取消默认选中的待办，切到右侧工作流设置填名称
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: '工作流设置' })).toBeVisible()
  await page.getByLabel('工作流名称').focus()
  await page.keyboard.type('键盘流程')
  const canvasAdd = page
    .getByRole('region', { name: '阶段画布' })
    .getByRole('button', { name: '添加阶段' })
  await canvasAdd.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('阶段2名称')).toBeVisible()
  await page.getByLabel('阶段2名称').focus()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('实现')
  await canvasAdd.focus()
  await page.keyboard.press('Enter')
  const stage3NameInput = page.getByLabel('阶段3名称')
  await stage3NameInput.focus()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('评审')

  // 卡片即按钮：可访问名本身含阶段名与类别，内置另标；没有左侧列表与拖动排序手柄
  const stage2 = page.getByRole('button', { name: '阶段 实现，不交接', exact: true })
  const stage3 = page.getByRole('button', { name: '阶段 评审，不交接', exact: true })
  await expect(stage2).toBeVisible()
  await expect(stage3).toBeVisible()
  await expect(
    page.getByRole('button', { name: '阶段 待办，不交接，内置', exact: true }),
  ).toBeVisible()
  await expect(page.locator('[data-terminal-node]')).toHaveCount(0)
  await expect(page.getByRole('group', { name: '结束' })).toHaveCount(0)
  await expect(page.getByRole('list', { name: '阶段列表' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^拖动排序：阶段/ })).toHaveCount(0)

  // 键盘在卡片上选中阶段：回车即选中，读屏能识别选中态
  await stage2.focus()
  await page.keyboard.press('Enter')
  await expect(stage2).toHaveAttribute('aria-current', 'true')
  await expect(page.getByLabel('阶段2名称')).toHaveValue('实现')
  await expect(page.getByRole('button', { name: '上移阶段 实现', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '下移阶段 实现', exact: true })).toBeEnabled()
  await expect(page.getByText('顺序')).toHaveCount(0)

  // 键盘把阶段类型切到智能体，出现完成/出错出口手柄与配置项
  await chooseOption('阶段2类型', ['ArrowDown'])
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
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveAttribute(
    'data-edge-target',
    '评审',
  )
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveText('')

  // 出错时 → 原地等待
  await chooseOption('阶段2出错时去向', ['ArrowDown', 'ArrowDown'])
  await expect(page.locator('[data-edge-id][data-guard="errored"]')).toHaveCount(0)
  await expect(stageCard('实现')).toContainText('停在这里等人')

  // 完成时 → 停在这里等人（选项末尾不再是「结束」）
  await chooseOption('阶段2完成时去向', ['End'])
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveCount(0)
  await expect(stageCard('实现')).toContainText('停在这里等人')

  // 完成时 → 恢复默认（下一阶段）
  await chooseOption('阶段2完成时去向', ['Home'])
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveAttribute(
    'data-edge-kind',
    'default-success',
  )
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveAttribute(
    'data-edge-target',
    '评审',
  )
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveAttribute(
    'data-edge-dashed',
    'false',
  )
  await expect(page.locator('[data-edge-id][data-guard="done"]')).toHaveText('')

  // 键盘排序：卡片右侧操作条「下移」回车把实现移到评审之后，选中跟随
  const moveDown = page.getByRole('button', { name: '下移阶段 实现', exact: true })
  await moveDown.focus()
  await page.keyboard.press('Enter')
  expect(await listStageNames()).toEqual(['待办', '评审', '实现', '已阻塞', '已完成', '已取消'])
  await expect(
    page.getByRole('button', { name: '阶段 实现，智能体', exact: true }),
  ).toHaveAttribute('aria-current', 'true')
  await expect(page.getByLabel('阶段3名称')).toHaveValue('实现')
  await expect(page.getByRole('button', { name: '下移阶段 实现', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '上移阶段 实现', exact: true })).toBeEnabled()

  // 键盘删除自建阶段：卡片选中评审 → 属性面板删除 → 对话框回车确认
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
  await expect(page.getByRole('button', { name: '阶段 实现，智能体', exact: true })).toBeVisible()

  // Esc 取消画布选中：属性面板回到工作流设置，不关闭页面也不弹离开确认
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
