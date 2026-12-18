import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import type { WorkbenchApi } from '@workbench/contract-api'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import { readSpawnState, seedSpawnBase, type SpawnSeed } from './helpers/seed-spawn'

let launched: LaunchedApp | undefined
let page: Page
let seed: SpawnSeed | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  seed = undefined
})

test('任务派生：人工挂子任务继承父线程，子任务完成后父任务收到 rollup 通知', async () => {
  test.setTimeout(120_000)

  const userDataDir = createTempUserDataDir()
  seed = await seedSpawnBase(path.join(userDataDir, 'ai-workflow.db'))
  const seeded = seed
  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')
  await page.getByRole('button', { name: '看板' }).click()

  // 1) 人工挂子任务
  await page.evaluate(
    ({ workflowId, parentTaskId, projectId }) => {
      const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
      return bridge.dispatch({
        type: 'task.create',
        commandId: 'e2e-spawn-child',
        input: {
          title: 'e2e 子任务',
          workflowId,
          projectId,
          parentTaskId,
        },
      })
    },
    {
      workflowId: seeded.workflowId,
      parentTaskId: seeded.parentTaskId,
      projectId: seeded.projectId,
    },
  )

  await expect
    .poll(() => readSpawnState(seeded.dbPath, seeded), { timeout: 15_000 })
    .toMatchObject({
      childCount: 1,
      childParentId: seeded.parentTaskId,
      childThreadId: seeded.parentThreadId,
      childOrigin: 'manual',
    })

  // 2) tasks.byParent 视图能取到子任务
  const child = await page.evaluate(
    async ({ parentTaskId }) => {
      const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
      const children = await bridge.query('tasks.byParent', { taskId: parentTaskId })
      return children[0] ?? null
    },
    { parentTaskId: seeded.parentTaskId },
  )
  expect(child).not.toBeNull()

  // 3) 把子任务移到内置「已完成」→ 父任务 rollup 通知（评论）
  await page.evaluate(
    ({ childId, doneStageId }) => {
      const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
      return bridge.dispatch({
        type: 'task.move',
        commandId: 'e2e-spawn-done',
        id: childId,
        stageId: doneStageId,
      })
    },
    { childId: child?.id as string, doneStageId: seeded.doneStageId },
  )

  await expect
    .poll(() => readSpawnState(seeded.dbPath, seeded), { timeout: 15_000 })
    .toMatchObject({ childCount: 1 })
  const state = readSpawnState(seeded.dbPath, seeded)
  expect(state.parentComment).toContain('子任务已全部结束')
})
