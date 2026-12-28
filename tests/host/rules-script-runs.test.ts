// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { decide } from '@workbench/kernel/decide'
import { project } from '@workbench/kernel/scopes/project'
import type { Iso, KernelPort } from '@workbench/kernel/core/types'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import type { AutomationRule, RuleRuns } from '@workbench/protocol/rules'
import type { RunRow, StageScript } from '@workbench/protocol/entities'
import { openDatabase } from '@workbench/host-store/db'
import { createStore, type Store } from '@workbench/host-store/index'

const TZ = 'UTC'
const AT = '2026-06-01T08:00:00.000Z'
const CRON_AT = '2026-06-01T09:00:10.000Z'
const NEXT_DAY_CRON_AT = '2026-06-02T09:00:10.000Z'

const kernel: KernelPort = { decide, project, viewSpec }

let openDbs: DatabaseSync[] = []
let roots: string[] = []

afterEach(() => {
  for (const db of openDbs) db.close()
  openDbs = []
  for (const root of roots) rmSync(root, { recursive: true, force: true })
  roots = []
})

interface World {
  db: DatabaseSync
  store: Store
  setNow: (at: Iso) => void
}

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'aiwf-rules-script-'))
  roots.push(root)
  const db = openDatabase(path.join(root, 'ai-workflow.db'))
  openDbs.push(db)
  let now = AT
  const store = createStore({ db, kernel, now: () => now, timezone: TZ })
  store.ensureProjection()
  return {
    db,
    store,
    setNow: (at) => {
      now = at
    },
  }
}

function must<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`缺少${label}`)
  return value
}

const script: StageScript = {
  runtimeId: '',
  steps: [{ label: '检查', args: ['--check'] }],
  cwd: null,
  env: { CI: '1' },
  timeoutMs: 60_000,
  runAll: false,
}

function seedScript(store: Store): {
  runtimeId: string
  rule: AutomationRule
} {
  store.dispatch({
    type: 'runtime.create',
    commandId: 'script-rt',
    input: { name: '通用命令', executorKey: 'command', command: 'echo' },
  })
  const runtime = must(store.query('runtimes.all')[0], '运行时')
  store.dispatch({
    type: 'project.create',
    commandId: 'script-pj',
    input: { name: '工作台', path: 'D:/proj' },
  })
  const project = must(store.query('projects.all')[0], '项目')
  return {
    runtimeId: runtime.id,
    rule: {
      id: 'rule-script',
      name: '定时脚本',
      when: { cron: '0 9 * * *' },
      to: { script: { ...script, runtimeId: runtime.id }, projectId: project.id },
      enabled: true,
    },
  }
}

describe('独立脚本目标：真实 SQLite 触发、领取、回执与 rules.runs', () => {
  it('到点产独立脚本 run；不建任务 / 对话；rules.runs 可展示并随回执更新', () => {
    const { db, store, setNow } = world()
    const { runtimeId, rule } = seedScript(store)
    store.dispatch({ type: 'rules.replace', commandId: 'script-rules', rules: [rule] })

    setNow(CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    expect((db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n).toBe(0)
    expect(store.query('conversations.all')).toEqual([])
    const queuedRow = must(store.query('rules.runs')[0], '规则运行摘要')
    expect(queuedRow).toEqual({
      ruleId: 'rule-script',
      lastRun: {
        id: queuedRow.lastRun.id,
        status: 'queued',
        taskId: null,
        conversationId: null,
        output: '',
        error: null,
        createdAt: CRON_AT,
        startedAt: null,
        endedAt: null,
      },
      conversationIds: [],
    })

    const claim = store.dispatch({ type: 'run.claim', runtimeId, capacity: 1 })
    const claimed = (
      claim.facts.find((fact) => fact.type === 'run.claimed')?.payload as { run: RunRow }
    ).run
    expect(claimed).toMatchObject({
      id: queuedRow.lastRun.id,
      purpose: 'stage',
      taskId: null,
      stageId: null,
      agentId: null,
      conversationId: null,
      access: 'full',
      prompt: '',
      cwd: 'D:/proj',
      script: { ...script, runtimeId },
      ruleId: 'rule-script',
    })

    setNow('2026-06-01T09:01:00.000Z')
    store.dispatch({
      type: 'run.receipt',
      runId: claimed.id,
      receipt: {
        status: 'succeeded',
        leaseId: claimed.leaseId ?? '',
        turn: claimed.turn,
        output: 'SCRIPT_OK',
      },
    })
    const done = must((store.query('rules.runs') as RuleRuns[])[0], '规则运行摘要')
    expect(done.lastRun).toMatchObject({
      id: claimed.id,
      status: 'succeeded',
      taskId: null,
      conversationId: null,
      output: 'SCRIPT_OK',
    })
    expect(done.lastFireSkippedReason).toBeUndefined()

    // 运行时停用后下一次到点只记 rule.fired；rules.runs 显示该次未执行原因
    store.dispatch({
      type: 'runtime.update',
      commandId: 'script-rt-disable',
      id: runtimeId,
      patch: { enabled: false },
    })
    setNow(NEXT_DAY_CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    expect((db.prepare('SELECT COUNT(*) AS n FROM runs').get() as { n: number }).n).toBe(1)
    const skipped = must((store.query('rules.runs') as RuleRuns[])[0], '规则运行摘要')
    expect(skipped.lastRun.id).toBe(claimed.id)
    expect(skipped.lastFireSkippedReason).toBe('目标运行时已停用')
  })

  it('rule.trigger 脚本目标只入队 run，不建任务', () => {
    const { db, store } = world()
    const { rule } = seedScript(store)
    store.dispatch({ type: 'rules.replace', commandId: 'script-rules', rules: [rule] })
    const result = store.dispatch({
      type: 'rule.trigger',
      commandId: 'script-trigger',
      ruleId: 'rule-script',
    })
    expect(result.facts.map((fact) => fact.type)).toEqual(['run.queued'])
    expect((db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n).toBe(0)
    expect((db.prepare('SELECT COUNT(*) AS n FROM rule_fires').get() as { n: number }).n).toBe(0)
  })
})
