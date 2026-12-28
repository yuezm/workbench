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
import type { RunRow } from '@workbench/protocol/entities'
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
  const root = mkdtempSync(path.join(tmpdir(), 'aiwf-rules-runs-fixes-'))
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

function seedAgent(store: Store): { runtimeId: string; agentId: string } {
  store.dispatch({
    type: 'runtime.create',
    commandId: 'runs-rt',
    input: { name: '本机 dsh', executorKey: 'dsh', command: 'dsh' },
  })
  const runtime = must(store.query('runtimes.all')[0], '运行时')
  store.dispatch({
    type: 'agent.create',
    commandId: 'runs-ag',
    input: { name: '实现者', runtimeId: runtime.id },
  })
  const agent = must(store.query('agents.all')[0], '智能体')
  return { runtimeId: runtime.id, agentId: agent.id }
}

const agentRule = (agentId: string): AutomationRule => ({
  id: 'rule-agent',
  name: '晚间总结',
  when: { cron: '0 9 * * *' },
  to: { agentId },
  prompt: '总结今天',
  enabled: true,
})

function claimQueued(store: Store, runtimeId: string): RunRow {
  const facts = store.dispatch({ type: 'run.claim', runtimeId, capacity: 1 }).facts
  const claimed = facts.find((fact) => fact.type === 'run.claimed')
  if (claimed === undefined) throw new Error('没有可领取的 run')
  return (claimed.payload as { run: RunRow }).run
}

const settleSucceeded = (
  store: Store,
  run: RunRow,
  over: { output?: string; status?: 'succeeded' | 'failed'; error?: string } = {},
): void => {
  store.dispatch({
    type: 'run.receipt',
    runId: run.id,
    receipt: {
      status: over.status ?? 'succeeded',
      leaseId: run.leaseId ?? '',
      turn: run.turn,
      output: over.output ?? '',
      ...(over.error === undefined ? {} : { error: over.error, errorCode: 'exit_nonzero' }),
    },
  })
}

describe('rules.runs 修复：排序、截断与最近触发未执行原因', () => {
  it('conversationIds 按对话创建时间升序，而非 run 创建顺序', () => {
    const { db, store, setNow } = world()
    const { agentId } = seedAgent(store)
    store.dispatch({ type: 'rules.replace', commandId: 'rules-1', rules: [agentRule(agentId)] })

    setNow(CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    const first = must(store.query('conversations.all')[0], '第一个对话')
    setNow('2026-06-01T10:00:00.000Z')
    store.dispatch({ type: 'rule.trigger', commandId: 'trigger-2', ruleId: 'rule-agent' })
    const conversations = store.query('conversations.all')
    const second = must(
      conversations.find((item) => item.id !== first.id),
      '第二个对话',
    )
    const secondRun = must(
      store.query('runs.active-by-conversation', { conversationId: second.id })[0],
      '第二个 run',
    )
    // 第二个对话先建、后跑 run：run 顺序是 first → second，对话创建时间反过来
    db.prepare('UPDATE conversations SET created_at = ? WHERE id = ?').run(
      '2026-06-01T07:00:00.000Z',
      second.id,
    )

    const row = must((store.query('rules.runs') as RuleRuns[])[0], '规则运行摘要')
    expect(row.lastRun.id).toBe(secondRun.id)
    expect(row.conversationIds).toEqual([second.id, first.id])
  })

  it('输出截断按码点计：400 码点（含代理对）原样，401 码点截断加省略号', () => {
    const { store, setNow } = world()
    const { runtimeId, agentId } = seedAgent(store)
    store.dispatch({ type: 'rules.replace', commandId: 'rules-1', rules: [agentRule(agentId)] })

    setNow(CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    const firstRun = claimQueued(store, runtimeId)
    const emoji = '😀'
    const exact = emoji.repeat(400)
    settleSucceeded(store, firstRun, { output: exact })
    expect((store.query('rules.runs') as RuleRuns[])[0]?.lastRun.output).toBe(exact)

    setNow('2026-06-01T10:00:00.000Z')
    store.dispatch({ type: 'rule.trigger', commandId: 'trigger-2', ruleId: 'rule-agent' })
    const secondRun = claimQueued(store, runtimeId)
    settleSucceeded(store, secondRun, { output: `${'x'.repeat(399)}${emoji}y` })
    expect((store.query('rules.runs') as RuleRuns[])[0]?.lastRun.output).toBe(
      `${'x'.repeat(399)}${emoji}…`,
    )

    setNow('2026-06-01T11:00:00.000Z')
    store.dispatch({ type: 'rule.trigger', commandId: 'trigger-3', ruleId: 'rule-agent' })
    const thirdRun = claimQueued(store, runtimeId)
    settleSucceeded(store, thirdRun, { output: `${exact}y` })
    expect((store.query('rules.runs') as RuleRuns[])[0]?.lastRun.output).toBe(`${exact}…`)
  })

  it('error 同样按 400 码点截断', () => {
    const { store, setNow } = world()
    const { runtimeId, agentId } = seedAgent(store)
    store.dispatch({ type: 'rules.replace', commandId: 'rules-1', rules: [agentRule(agentId)] })

    setNow(CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    const run = claimQueued(store, runtimeId)
    settleSucceeded(store, run, { status: 'failed', error: 'e'.repeat(401) })
    expect((store.query('rules.runs') as RuleRuns[])[0]?.lastRun.error).toBe(
      `${'e'.repeat(400)}…`,
    )
  })

  it('运行时停用后到点未执行：rules.runs 暴露最近触发未执行原因', () => {
    const { store, setNow } = world()
    const { runtimeId, agentId } = seedAgent(store)
    store.dispatch({ type: 'rules.replace', commandId: 'rules-1', rules: [agentRule(agentId)] })

    setNow(CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    const run = claimQueued(store, runtimeId)
    settleSucceeded(store, run, { output: '旧成功输出' })

    store.dispatch({
      type: 'runtime.update',
      commandId: 'rt-disable',
      id: runtimeId,
      patch: { enabled: false },
    })
    setNow(NEXT_DAY_CRON_AT)
    store.dispatch({ type: 'clock.tick' })

    const row = must((store.query('rules.runs') as RuleRuns[])[0], '规则运行摘要')
    expect(row.lastRun.id).toBe(run.id)
    expect(row.lastRun.output).toBe('旧成功输出')
    expect(row.lastFireSkippedReason).toBe('目标运行时已停用')
  })

  it('工作流起始阶段失效后到点未执行：rules.runs 暴露未执行原因', () => {
    const { store, setNow } = world()
    const { runtimeId, agentId } = seedAgent(store)
    store.dispatch({
      type: 'workflow.create',
      commandId: 'runs-wf',
      input: { name: '研发', stages: [{ name: '实施', entryMode: 'agent', agentId }] },
    })
    const workflow = must(store.query('workflows.all')[0], '工作流')
    const stage = must(
      workflow.stages.find((item) => item.name === '实施'),
      '阶段',
    )
    store.dispatch({
      type: 'rules.replace',
      commandId: 'rules-wf',
      rules: [
        {
          id: 'rule-wf',
          name: '每日巡检',
          when: { cron: '0 9 * * *' },
          to: { workflowId: workflow.id, stageId: stage.id },
          enabled: true,
        },
      ],
    })

    setNow(CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    const firstRow = must((store.query('rules.runs') as RuleRuns[])[0], '首次运行摘要')
    expect(firstRow.lastRun.taskId).toEqual(expect.any(String))

    // 首轮 run 结束后再改工作流：旧阶段被删除，规则仍指向旧 stageId
    const firstRun = claimQueued(store, runtimeId)
    settleSucceeded(store, firstRun, { output: '完成' })
    store.dispatch({
      type: 'workflow.update',
      commandId: 'wf-update',
      id: workflow.id,
      input: { name: '研发', stages: [{ name: '新阶段', entryMode: 'none' }] },
    })
    setNow(NEXT_DAY_CRON_AT)
    store.dispatch({ type: 'clock.tick' })

    const row = must((store.query('rules.runs') as RuleRuns[])[0], '失效后的运行摘要')
    expect(row.lastRun.id).toBe(firstRow.lastRun.id)
    expect(row.lastFireSkippedReason).toBe('起始阶段不属于目标工作流')
  })
})
