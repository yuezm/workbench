import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { writeFakeAgent } from './helpers/fake-agent'
import { createTempUserDataDir, launchApp } from './helpers/launch'
import { seedProjectDimension } from './helpers/seed-agent'

const LONG_FILENAME = `${'a'.repeat(200)}.ts`
const THINKING = `检查文件 ${LONG_FILENAME} 的内容`

test('任务详情：思考过程的超长文件名在卡片内换行，不产生横向溢出', async () => {
  const userDataDir = createTempUserDataDir()
  const dirA = path.join(userDataDir, 'a')
  const dirB = path.join(userDataDir, 'b')
  mkdirSync(dirA, { recursive: true })
  mkdirSync(dirB, { recursive: true })
  const dbPath = path.join(userDataDir, 'ai-workflow.db')
  const seed = await seedProjectDimension(dbPath, {
    command: writeFakeAgent(userDataDir),
    dirA,
    dirB,
  })
  const db = new DatabaseSync(dbPath)
  try {
    db.prepare(
      `INSERT INTO runs
         (id, task_id, status, prompt, output, exit_code, cwd, started_at, ended_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'run-long-thinking',
      seed.taskAId,
      'succeeded',
      'p',
      '',
      0,
      dirA,
      '2026-11-03T00:00:00.000Z',
      '2026-11-03T00:01:00.000Z',
      '2026-11-03T00:00:00.000Z',
    )
    db.prepare(
      'INSERT INTO run_events (run_id, seq, type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(
      'run-long-thinking',
      1,
      'thinking',
      JSON.stringify({ text: THINKING }),
      '2026-11-03T00:00:10.000Z',
    )
  } finally {
    db.close()
  }

  const launched = await launchApp({ userDataDir })
  try {
    const page = launched.page
    await page.setViewportSize({ width: 900, height: 640 })
    await page.getByRole('button', { name: '任务：甲任务' }).click()
    const summary = page.getByText(/过程 · 1 条/)
    await expect(summary).toBeVisible()
    await summary.click()
    const thinking = page.getByText(THINKING)
    await expect(thinking).toBeVisible()

    const metrics = await thinking.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    expect(metrics.clientWidth).toBeGreaterThan(0)
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
    const pageOverflow = (await page.evaluate(
      'document.documentElement.scrollWidth - window.innerWidth',
    )) as unknown as number
    expect(pageOverflow).toBeLessThanOrEqual(1)
  } finally {
    await launched.close()
  }
})
