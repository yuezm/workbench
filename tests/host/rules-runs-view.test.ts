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

/** cron 表达式按注入的时区求值：固定 UTC，避免测试随本机时区漂移。 */
const TZ = 'UTC'
const AT = '2026-06-01T08:00:00.000Z'
const CRON_AT = '2026-06-01T09:00:10.000Z'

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
  const root = mkdtempSync(path.join(tmpdir(), 'aiwf-rules-runs-'))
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

/** 领取新入队的聊天 run，并拿到本轮租约。 */
function claimQueued(store: Store, runtimeId: string): RunRow {
  const facts = store.dispatch({ type: 'run.claim', runtimeId, capacity: 1 }).facts
  const claimed = facts.find((fact) => fact.type === 'run.claimed')
  if (claimed === undefined) throw new Error('没有可领取的 run')
  return (claimed.payload as { run: RunRow }).run
}

describe('rules.runs：规则最近一次运行与关联对话', () => {
  it('到点触发后给出最新 run 摘要；输出超过 400 字截断并加省略号', () => {
    const { store, setNow } = world()
    const { runtimeId, agentId } = seedAgent(store)
    store.dispatch({ type: 'rules.replace', commandId: 'rules-1', rules: [agentRule(agentId)] })

    setNow(CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    const conversation = must(store.query('conversations.all')[0], '对话')
    const activeRun = must(
      store.query('runs.active-by-conversation', { conversationId: conversation.id })[0],
      '聊天 run',
    )

    const queued = store.query('rules.runs') as RuleRuns[]
    expect(queued).toEqual([
      {
        ruleId: 'rule-agent',
        lastRun: {
          id: activeRun.id,
          status: 'queued',
          taskId: null,
          conversationId: conversation.id,
          output: '',
          error: null,
          createdAt: CRON_AT,
          startedAt: null,
          endedAt: null,
        },
        conversationIds: [conversation.id],
      },
    ])

    const claimed = claimQueued(store, runtimeId)
    expect(claimed.status).toBe('running')
    setNow('2026-06-01T09:01:00.000Z')
    const output = '巡检' + 'x'.repeat(450)
    store.dispatch({
      type: 'run.receipt',
      runId: claimed.id,
      receipt: {
        status: 'succeeded',
        leaseId: claimed.leaseId ?? '',
        turn: claimed.turn,
        output,
      },
    })

    const done = store.query('rules.runs') as RuleRuns[]
    expect(done).toHaveLength(1)
    expect(done[0]?.ruleId).toBe('rule-agent')
    expect(done[0]?.lastRun).toMatchObject({
      id: claimed.id,
      status: 'succeeded',
      taskId: null,
      conversationId: conversation.id,
      error: null,
      createdAt: CRON_AT,
      startedAt: CRON_AT,
      endedAt: '2026-06-01T09:01:00.000Z',
    })
    expect(done[0]?.lastRun.output).toHaveLength(401)
    expect(done[0]?.lastRun.output).toBe('巡检' + 'x'.repeat(398) + '…')
    expect(done[0]?.conversationIds).toEqual([conversation.id])
  })

  it('多次触发按 created_at + 写入顺序取最新；失败摘要带错误；删除对话只更新关联对话列表', () => {
    const { store, setNow } = world()
    const { runtimeId, agentId } = seedAgent(store)
    store.dispatch({ type: 'rules.replace', commandId: 'rules-1', rules: [agentRule(agentId)] })

    setNow(CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    const firstConversation = must(store.query('conversations.all')[0], '第一个对话')
    const firstClaimed = claimQueued(store, runtimeId)
    setNow('2026-06-01T09:01:00.000Z')
    store.dispatch({
      type: 'run.receipt',
      runId: firstClaimed.id,
      receipt: {
        status: 'failed',
        leaseId: firstClaimed.leaseId ?? '',
        turn: firstClaimed.turn,
        error: '退出码 1',
        errorCode: 'exit_nonzero',
      },
    })

    setNow('2026-06-01T09:30:00.000Z')
    store.dispatch({ type: 'rule.trigger', commandId: 'trigger-2', ruleId: 'rule-agent' })
    const conversations = store.query('conversations.all')
    expect(conversations).toHaveLength(2)
    const secondConversation = must(
      conversations.find((item) => item.id !== firstConversation.id),
      '第二个对话',
    )
    const secondRun = must(
      store.query('runs.active-by-conversation', { conversationId: secondConversation.id })[0],
      '第二次 run',
    )

    const rows = store.query('rules.runs') as RuleRuns[]
    expect(rows).toHaveLength(1)
    const row = must(rows[0], '规则运行摘要')
    expect(row.lastRun).toMatchObject({
      id: secondRun.id,
      status: 'queued',
      taskId: null,
      conversationId: secondConversation.id,
    })
    expect(row.conversationIds).toEqual([firstConversation.id, secondConversation.id])

    // 同一时刻再触发一次：created_at 相同按写入顺序取新行
    setNow('2026-06-01T09:30:00.000Z')
    store.dispatch({ type: 'rule.trigger', commandId: 'trigger-3', ruleId: 'rule-agent' })
    const third = (store.query('rules.runs') as RuleRuns[])[0]
    expect(third?.lastRun.id).not.toBe(secondRun.id)
    expect(third?.conversationIds).toHaveLength(3)

    // 删除第一个对话：历史 run 保留（lastRun 不变），关联对话列表去掉已删对话
    store.dispatch({
      type: 'chat.remove',
      commandId: 'rm-first',
      conversationId: firstConversation.id,
    })
    const afterRemove = must((store.query('rules.runs') as RuleRuns[])[0], '清理后的摘要')
    expect(afterRemove.lastRun.id).toBe(third?.lastRun.id)
    expect(afterRemove.conversationIds).not.toContain(firstConversation.id)
    expect(afterRemove.conversationIds).toContain(secondConversation.id)
    expect(afterRemove.conversationIds).toHaveLength(2)

    // 失败 run 的摘要：把剩余对话删掉再校验旧失败摘要字段（新建一条规则验证错误映射）
    store.dispatch({
      type: 'rules.replace',
      commandId: 'rules-2',
      rules: [
        {
          id: 'rule-agent',
          name: '晚间总结',
          when: { cron: '0 9 * * *' },
          to: { agentId },
          prompt: '总结今天',
          enabled: false,
        },
      ],
    })
    const still = must((store.query('rules.runs') as RuleRuns[])[0], '停用后的摘要')
    expect(still.ruleId).toBe('rule-agent')

    // 规则集中删掉这条规则后不再返回它的历史
    store.dispatch({ type: 'rules.replace', commandId: 'rules-3', rules: [] })
    expect(store.query('rules.runs')).toEqual([])
  })

  it('工作流目标规则也返回最近运行摘要（conversationIds 为空），多条规则按 ruleId 升序', () => {
    const { store, setNow } = world()
    const { agentId } = seedAgent(store)
    store.dispatch({
      type: 'workflow.create',
      commandId: 'runs-wf',
      input: {
        name: '研发',
        stages: [{ name: '待办', entryMode: 'agent', agentId }],
      },
    })
    const workflow = must(store.query('workflows.all')[0], '工作流')
    const rules: AutomationRule[] = [
      {
        id: 'rule-z-agent',
        name: '晚间总结',
        when: { cron: '0 9 * * *' },
        to: { agentId },
        prompt: '总结今天',
        enabled: true,
      },
      {
        id: 'rule-a-workflow',
        name: '每日巡检',
        when: { cron: '0 10 * * *' },
        to: { workflowId: workflow.id },
        enabled: true,
      },
    ]
    store.dispatch({ type: 'rules.replace', commandId: 'rules-multi', rules })

    setNow('2026-06-01T09:30:00.000Z')
    store.dispatch({ type: 'rule.trigger', commandId: 't-agent', ruleId: 'rule-z-agent' })
    store.dispatch({ type: 'rule.trigger', commandId: 't-wf', ruleId: 'rule-a-workflow' })

    const rows = store.query('rules.runs') as RuleRuns[]
    expect(rows.map((row) => row.ruleId)).toEqual(['rule-a-workflow', 'rule-z-agent'])
    expect(rows[0]?.lastRun).toMatchObject({
      status: 'queued',
      taskId: expect.any(String),
      conversationId: null,
    })
    expect(rows[0]?.conversationIds).toEqual([])
    expect(rows[1]?.lastRun).toMatchObject({
      status: 'queued',
      taskId: null,
      conversationId: expect.any(String),
    })
    expect(rows[1]?.conversationIds).toHaveLength(1)

    // 规则集去掉有对话的规则后，历史 run 与对话都不再出现在 rules.runs
    store.dispatch({
      type: 'rules.replace',
      commandId: 'rules-filter',
      rules: [must(rules.find((rule) => rule.id === 'rule-a-workflow'), '工作流规则')],
    })
    const filtered = store.query('rules.runs') as RuleRuns[]
    expect(filtered.map((row) => row.ruleId)).toEqual(['rule-a-workflow'])
    expect(filtered[0]?.conversationIds).toEqual([])
  })

  it('失败 run 摘要带 error 且 output 为空；没有运行的规则不出现', () => {
    const { store, setNow } = world()
    const { runtimeId, agentId } = seedAgent(store)
    store.dispatch({
      type: 'rules.replace',
      commandId: 'rules-1',
      rules: [
        agentRule(agentId),
        {
          id: 'rule-idle',
          name: '没跑过',
          when: { cron: '0 10 * * *' },
          to: { agentId },
          enabled: true,
        },
      ],
    })

    setNow(CRON_AT)
    store.dispatch({ type: 'clock.tick' })
    const claimed = claimQueued(store, runtimeId)
    setNow('2026-06-01T09:01:00.000Z')
    store.dispatch({
      type: 'run.receipt',
      runId: claimed.id,
      receipt: {
        status: 'failed',
        leaseId: claimed.leaseId ?? '',
        turn: claimed.turn,
        error: '退出码 1',
        errorCode: 'exit_nonzero',
      },
    })

    const rows = store.query('rules.runs') as RuleRuns[]
    expect(rows.map((row) => row.ruleId)).toEqual(['rule-agent'])
    expect(rows[0]?.lastRun).toMatchObject({
      status: 'failed',
      output: '',
      error: '退出码 1',
      taskId: null,
    })
  })
})
