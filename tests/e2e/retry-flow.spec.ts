/** 显式原地等待时，重跑须原地再排一轮，不能把失败任务拖到别的列。 */
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { WorkbenchApi } from '@workbench/contract-api'
import { FLAKY_FAIL_MARKER, FLAKY_OK_MARKER, writeFlakyAgent } from './helpers/flaky-agent'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import { readAgentState, seedAgentBase, type AgentSeed } from './helpers/seed-agent'

let launched: LaunchedApp | undefined
let page: Page
let seed: AgentSeed | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  seed = undefined
})

test('显式原地等待 → 原地重跑 → 闸门通过：任务停在原阶段等重跑，成功后推进到下一阶段', async () => {
  test.setTimeout(240_000)

  const userDataDir = createTempUserDataDir()
  const workDir = path.join(userDataDir, 'work')
  mkdirSync(workDir, { recursive: true })

  // 第 1 轮失败、第 2 轮成功；成功轮带回闸门判定
  const command = writeFlakyAgent(userDataDir, {
    failTimes: 1,
    receiptBlock: { verdict: 'pass', checks: [{ cmd: 'pnpm test', exitCode: 0 }] },
  })

  seed = await seedAgentBase(path.join(userDataDir, 'ai-workflow.db'), {
    command,
    projectPath: workDir,
    stages: [
      {
        name: '干活',
        entryMode: 'agent',
        gate: { maxFails: 2, onPassIndex: 1 },
        // 自建阶段失败缺省进「已阻塞」；本用例验证的是显式原地等待下的重跑
        exits: [{ on: 'errored', do: 'await' }],
      },
      { name: '收尾', entryMode: 'none' },
    ],
  })
  const seeded = seed
  const workflowId = seeded.workflowId
  if (workflowId === null) throw new Error('重跑种子：工作流没建出来')
  expect(seeded.stageIds).toHaveLength(2)

  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  const taskTitle = 'e2e 失败重跑任务'
  await page.evaluate(
    (input) => {
      const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
      return bridge.dispatch({ type: 'task.create', commandId: 'e2e-retry-task', input })
    },
    { title: taskTitle, workflowId, projectId: seeded.projectId, stageId: seeded.stageIds[0] },
  )

  // 1) 第 1 轮：真 spawn → 退出码 1 → run 终态 failed；显式 await 让任务留在「干活」
  await expect.poll(() => readAgentState(seeded.dbPath).runs.length, { timeout: 90_000 }).toBe(1)
  await expect
    .poll(
      () => {
        const state = readAgentState(seeded.dbPath)
        return {
          status: state.runs[0]?.status ?? null,
          stage: state.tasks[0]?.currentStageId ?? null,
        }
      },
      { timeout: 90_000 },
    )
    .toEqual({ status: 'failed', stage: seeded.stageIds[0] })

  const failedState = readAgentState(seeded.dbPath)
  expect(failedState.runs[0]?.output).toContain(FLAKY_FAIL_MARKER)
  expect(failedState.runs[0]?.error ?? '').not.toBe('')
  // 失败不是业务上没过：闸门预算没消耗、任务没被标成降级
  expect(failedState.tasks[0]?.gateFailsByStage).toEqual({})
  expect(failedState.tasks[0]?.labels).not.toContain('gate:degraded')
  expect(readFileSync(path.join(userDataDir, 'attempts.txt'), 'utf8').trim()).toBe('1')

  // 2) 原地重跑（run 失败收口后的正规入口，不是把卡片拖走再拖回）
  const taskId = failedState.tasks[0]?.id as string
  await page.evaluate((id) => {
    const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
    return bridge.dispatch({ type: 'task.rerun', commandId: 'e2e-retry-rerun', id })
  }, taskId)

  // 3) 第 2 轮：成功 + 回执块 → 闸门通过 → 任务进「收尾」
  await expect
    .poll(
      () => {
        const state = readAgentState(seeded.dbPath)
        return {
          runs: state.runs.length,
          last: state.runs[state.runs.length - 1]?.status ?? null,
          stage: state.tasks[0]?.currentStageId ?? null,
        }
      },
      { timeout: 120_000 },
    )
    .toEqual({ runs: 2, last: 'succeeded', stage: seeded.stageIds[1] })

  const settled = readAgentState(seeded.dbPath)
  expect(settled.runs[1]?.output).toContain(FLAKY_OK_MARKER)
  expect(settled.runs[1]?.error ?? null).toBeNull()
  expect(readFileSync(path.join(userDataDir, 'attempts.txt'), 'utf8').trim()).toBe('2')

  // 看板同步：切到本条工作流后，卡片真的在「收尾」列
  await page.getByRole('button', { name: '看板' }).click()
  // 应用可能停在任务详情（上一轮点开过）：先退回看板
  const back = page.getByRole('button', { name: '返回', exact: true })
  if (await back.isVisible().catch(() => false)) await back.click()
  const switcher = page.getByRole('combobox', { name: '选择工作流' })
  await switcher.click()
  await page.getByRole('option', { name: 'e2e 执行流程' }).click()
  const stageGroup = page.getByRole('group', { name: '阶段：收尾' })
  await expect(stageGroup.getByRole('button', { name: `任务：${taskTitle}` })).toBeVisible({
    timeout: 30_000,
  })

  // 经桥复查：看板读到的任务确实在收尾阶段（不只是库里改了行）
  const tasks = await page.evaluate((projectId) => {
    const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
    return bridge.query('tasks.byProject', { projectId })
  }, seeded.projectId)
  expect(tasks).toHaveLength(1)
  expect(tasks[0]?.currentStageId).toBe(seeded.stageIds[1])
})
