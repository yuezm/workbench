/** 派单默认继承源任务话题，完成不归档，同一 commandId 重放不重复建单。 */
import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import type { WorkbenchApi } from '@workbench/contract-api'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import { readHandoffState, seedHandoffBase, type HandoffSeed } from './helpers/seed-handoff'

let launched: LaunchedApp | undefined
let page: Page
let seed: HandoffSeed | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  seed = undefined
})

test('跨工作流派单：完成阶段在目标工作流建关联工单（同话题），同一命令重放不重复建', async () => {
  test.setTimeout(120_000)

  const userDataDir = createTempUserDataDir()
  seed = await seedHandoffBase(path.join(userDataDir, 'ai-workflow.db'))
  const seeded = seed
  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')
  await page.getByRole('button', { name: '看板' }).click()

  // 1) 源任务当前在 A 的首阶段：把它移到内置「已完成」→ 触发派单
  await page.evaluate(
    ({ taskId, doneStageId }) => {
      const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
      return bridge.dispatch({
        type: 'task.move',
        commandId: 'e2e-handoff-1',
        id: taskId,
        stageId: doneStageId,
      })
    },
    { taskId: seeded.sourceTaskId, doneStageId: seeded.sourceDoneStageId },
  )

  await expect
    .poll(() => readHandoffState(seeded.dbPath, seeded), { timeout: 15_000 })
    .toMatchObject({
      targetTaskCount: 1,
      origin: 'handoff',
      handoffFromTaskId: seeded.sourceTaskId,
      handoffFromStageId: seeded.sourceStageId,
      handoffFromRunId: null,
      stageFails: 0,
      title: seeded.sourceTitle,
      threadId: seeded.sourceThreadId,
      threadSource: 'manual',
      threadTaskCount: 2,
      sourceStageId: seeded.sourceDoneStageId,
      sourceArchived: false,
      taskCreatedFacts: 2,
    })

  // 2) 同一 commandId 重放（连点「移到已完成」/ 请求重试）：命令幂等，不重复建工单
  await page.evaluate(
    ({ taskId, doneStageId }) => {
      const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
      return bridge.dispatch({
        type: 'task.move',
        commandId: 'e2e-handoff-1',
        id: taskId,
        stageId: doneStageId,
      })
    },
    { taskId: seeded.sourceTaskId, doneStageId: seeded.sourceDoneStageId },
  )

  expect(readHandoffState(seeded.dbPath, seeded)).toMatchObject({
    targetTaskCount: 1,
    taskCreatedFacts: 2,
  })
})

test('派单显式 thread=new：另开 source=handoff 的话题（独立事项口径保留）', async () => {
  test.setTimeout(120_000)

  const userDataDir = createTempUserDataDir()
  seed = await seedHandoffBase(path.join(userDataDir, 'ai-workflow.db'), { thread: 'new' })
  const seeded = seed
  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')
  await page.getByRole('button', { name: '看板' }).click()

  await page.evaluate(
    ({ taskId, doneStageId }) => {
      const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
      return bridge.dispatch({
        type: 'task.move',
        commandId: 'e2e-handoff-new',
        id: taskId,
        stageId: doneStageId,
      })
    },
    { taskId: seeded.sourceTaskId, doneStageId: seeded.sourceDoneStageId },
  )

  await expect
    .poll(() => readHandoffState(seeded.dbPath, seeded), { timeout: 15_000 })
    .toMatchObject({
      targetTaskCount: 1,
      origin: 'handoff',
      threadSource: 'handoff',
      threadTaskCount: 1,
      sourceStageId: seeded.sourceDoneStageId,
      sourceArchived: false,
    })

  const state = readHandoffState(seeded.dbPath, seeded)
  expect(state.threadId).not.toBe(seeded.sourceThreadId)
})
