/** 回归：删任务后 cards.open 必须失效；经桥发命令避免切页卸载掩盖通知条未刷新。 */
import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import type { WorkbenchApi } from '@workbench/contract-api'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import { countCards, seedStallState, type StallSeed } from './helpers/seed-stall'

let launched: LaunchedApp | undefined
let page: Page
let seed: StallSeed | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  seed = undefined
})

test('删任务：停机卡的行从通知条消失（库里同样没有残留）', async () => {
  test.setTimeout(120_000)

  const userDataDir = createTempUserDataDir()
  seed = await seedStallState(path.join(userDataDir, 'ai-workflow.db'))
  const seeded = seed
  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  // 种子里静默哨兵已经开了卡：通知条列出来
  const bar = page.getByRole('region', { name: '待审批' })
  await expect(bar.getByRole('button', { name: /任务停机待接手：e2e 停机任务/ })).toBeVisible()

  // 删任务（它名下那一轮已落终态，不会先走取消流程再关卡）
  await page.evaluate(async (taskId) => {
    const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
    await bridge.dispatch({ type: 'task.remove', commandId: 'e2e-stall-remove', id: taskId })
  }, seeded.taskId)

  // 通知条整块消失：留着一张点不动的条目就是这个 bug
  await expect(page.getByRole('region', { name: '待审批' })).toHaveCount(0)

  // 库里也一样：卡片行随 run 级联删掉（证明不是「界面刷新了但数据还在」）
  await expect.poll(() => countCards(seeded.dbPath), { timeout: 15_000 }).toBe(0)
})
