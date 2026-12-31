// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type {
  Agent,
  Conversation,
  Message,
  Project,
  RunRow,
  Runtime,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { Receipt } from '@workbench/protocol/inputs'
import type { AutomationRule } from '@workbench/protocol/rules'
import type { Environment, Limits, View } from '@workbench/kernel/core/types'
import { decide } from '@workbench/kernel/decide'
import {
  UNATTENDED_DERIVED_SOURCE_PREFIX,
  ruleFireSkipReason,
  validateRuleBatch,
} from '@workbench/kernel/scopes/rules'

const NOW = '2026-11-05T09:00:00.000Z'
const LATER = '2026-11-05T10:00:00.000Z'
const CREATED = '2026-11-04T00:00:00.000Z'
const LIMITS: Limits = {
  maxStagesPerWorkflow: 50,
  maxArrayLength: 500,
  maxHops: 8,
  leaseMs: 120_000,
  heartbeatMs: 30_000,
  maxAttempts: 3,
  backoffBaseMs: 300_000,
  backoffCapMs: 3_600_000,
  runTimeoutMs: 1_800_000,
  cancelGraceMs: 3_000,
  killAfterMs: 2_000,
  maxFramesPerBatch: 500,
}

const env = (): Environment => {
  const counters = new Map<string, number>()
  return {
    timezone: 'UTC',
    limits: LIMITS,
    nextId: (kind) => {
      const next = (counters.get(kind) ?? 0) + 1
      counters.set(kind, next)
      return `${kind}-${next}`
    },
  }
}

const agent = (over: Partial<Agent> = {}): Agent => ({
  id: 'ag-1',
  name: '实现者',
  description: '',
  runtimeId: 'rt-1',
  systemPrompt: 'sys',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: CREATED,
  ...over,
})

const runtime = (over: Partial<Runtime> = {}): Runtime => ({
  id: 'rt-1',
  name: 'dsh',
  executorKey: 'dsh',
  command: 'dsh',
  profile: 'multica',
  argsTemplate: '',
  enabled: true,
  createdAt: CREATED,
  lastProbe: null,
  ...over,
})

const project: Project = {
  id: 'p-1',
  name: '工作台',
  path: 'D:\\proj',
  description: '',
  mainBranch: '',
  createdAt: CREATED,
  updatedAt: CREATED,
}

const workflow: Workflow = { id: 'wf-1', name: '研发', description: '', createdAt: CREATED }

const stage: WorkflowStage = {
  id: 'st-1',
  workflowId: 'wf-1',
  name: '实现',
  position: 0,
  entryMode: 'agent',
  agentId: 'ag-1',
  exits: {},
  judge: null,
  handoffs: [],
}

const conversation: Conversation = {
  id: 'cv-1',
  title: '早报',
  agentId: 'ag-1',
  projectId: null,
  threadId: null,
  sessionId: null,
  createdAt: NOW,
  updatedAt: NOW,
}

const userMessage: Message = {
  id: 'msg-1',
  conversationId: 'cv-1',
  role: 'user',
  content: '汇总昨日进展',
  error: null,
  createdAt: NOW,
}

const agentRule = (over: Partial<AutomationRule> = {}): AutomationRule => ({
  id: 'rule-1',
  name: '早报',
  when: { cron: '0 9 * * *' },
  to: { agentId: 'ag-1', projectId: 'p-1' },
  prompt: '汇总昨日进展',
  enabled: true,
  ...over,
})

const eventRule = (over: Partial<AutomationRule> = {}): AutomationRule => ({
  id: 'rule-event',
  name: 'Issue 进研发',
  when: { source: 'github', types: ['issues.opened'] },
  to: { workflowId: 'wf-1' },
  enabled: true,
  ...over,
})

const scheduledRun = (over: Partial<RunRow> = {}): RunRow => ({
  id: 'run-1',
  purpose: 'chat',
  taskId: null,
  conversationId: 'cv-1',
  stageId: null,
  agentId: 'ag-1',
  runtimeId: 'rt-1',
  ruleId: 'rule-1',
  rulesVersion: 1,
  executorKey: 'dsh',
  threadId: null,
  cwd: '',
  access: 'edit',
  skill: null,
  promptRef: null,
  eventIds: [],
  hops: 0,
  turn: 1,
  resumeSessionId: null,
  threadContextRef: null,
  queueSeq: 0,
  status: 'running',
  prompt: 'prompt',
  output: '',
  error: null,
  errorCode: null,
  exitCode: null,
  sessionId: null,
  usage: null,
  durationMs: null,
  leaseId: 'lease-1',
  attempt: 1,
  attempts: 1,
  leaseUntil: null,
  notBefore: null,
  deadlineAt: null,
  cancelRequested: false,
  deliverables: null,
  startedAt: NOW,
  endedAt: null,
  createdAt: NOW,
  ...over,
})

interface Seed {
  rules?: AutomationRule[]
  runs?: RunRow[]
  agents?: Agent[]
  runtimes?: Runtime[]
  workflows?: Workflow[]
  stages?: WorkflowStage[]
  conversations?: Conversation[]
}

const view = (seed: Seed = {}): View => ({
  seq: 10,
  workflows: new Map((seed.workflows ?? [workflow]).map((row) => [row.id, row])),
  stages: new Map((seed.stages ?? [stage]).map((row) => [row.id, row])),
  agents: new Map((seed.agents ?? [agent()]).map((row) => [row.id, row])),
  runtimes: new Map((seed.runtimes ?? [runtime()]).map((row) => [row.id, row])),
  projects: new Map([[project.id, project]]),
  tasks: new Map(),
  runs: new Map((seed.runs ?? []).map((row) => [row.id, row])),
  conversations: new Map((seed.conversations ?? [conversation]).map((row) => [row.id, row])),
  messages: new Map([[userMessage.id, userMessage]]),
  cards: new Map(),
  activeTaskIds: new Set(),
  threads: new Map(),
  taskComments: new Map(),
  reviewReports: new Map(),
  events: new Map(),
  ruleSkips: [],
  rules: seed.rules ?? [],
  rulesVersion: 1,
  ruleSetReplacedAt: CREATED,
  authority: null,
  ruleFiredAt: new Map(),
  pluginSettings: [],
  pluginSettingsVersion: 0,
})

const receiptOf = (over: Partial<Receipt> = {}): Receipt => ({
  status: 'succeeded',
  leaseId: 'lease-1',
  turn: 1,
  output: '完成',
  ...over,
})

describe('定时聊天 run：回执人工交互字段被忽略', () => {
  it('ask / later / notices / resolves / spawn 剥离后按 status 落终态并写 output', () => {
    const decision = decide(
      view({ rules: [], runs: [scheduledRun()] }),
      {
        type: 'run.receipt',
        runId: 'run-1',
        receipt: receiptOf({
          ask: [{ title: '确认', options: ['好'] }],
          later: LATER,
          notices: ['提示'],
          resolves: ['card-x'],
          spawn: [{ subject: '子任务' }],
        }),
      },
      NOW,
      env(),
    )
    expect(decision.reject).toBeUndefined()
    const types = decision.facts.map((fact) => fact.type)
    expect(types).toContain('run.succeeded')
    expect(types).toContain('message.appended')
    for (const banned of ['card.opened', 'run.waiting', 'run.queued', 'task.created']) {
      expect(types).not.toContain(banned)
    }
    const settled = decision.facts.find((fact) => fact.type === 'run.succeeded')
    expect((settled?.payload as { run: RunRow }).run).toMatchObject({
      status: 'succeeded',
      output: '完成',
      error: null,
    })
    const message = decision.facts.find((fact) => fact.type === 'message.appended')
    expect((message?.payload as { content: string }).content).toBe('完成')
  })

  it('无人工交互字段的失败回执按 failed 落终态（不挂起也不重排）', () => {
    const decision = decide(
      view({ rules: [], runs: [scheduledRun()] }),
      {
        type: 'run.receipt',
        runId: 'run-1',
        receipt: receiptOf({ status: 'failed', error: '退出码 1', errorCode: 'exit_nonzero' }),
      },
      NOW,
      env(),
    )
    const settled = decision.facts.find((fact) => fact.type === 'run.failed')
    expect((settled?.payload as { run: RunRow }).run).toMatchObject({
      status: 'failed',
      error: '退出码 1',
    })
    expect(decision.facts.some((fact) => fact.type === 'run.queued')).toBe(false)
  })

  it('普通聊天 run（ruleId=null）的 ask 仍建卡并等待回答', () => {
    const decision = decide(
      view({ rules: [], runs: [scheduledRun({ ruleId: null })] }),
      {
        type: 'run.receipt',
        runId: 'run-1',
        receipt: receiptOf({ ask: [{ title: '确认', options: ['好'] }] }),
      },
      NOW,
      env(),
    )
    const types = decision.facts.map((fact) => fact.type)
    expect(types).toContain('card.opened')
    expect(types).toContain('run.waiting')
  })

  it('定时任务提示词明确要求不要输出 ask / later 回执字段', () => {
    const decision = decide(view({ rules: [agentRule()] }), { type: 'clock.tick' }, NOW, env())
    const run = (
      decision.facts.find((fact) => fact.type === 'run.queued')?.payload as { run: RunRow }
    ).run
    expect(run.prompt).toContain('不要向人提问')
    expect(run.prompt).toContain('ask')
    expect(run.prompt).toContain('later')
  })
})

describe('定时聊天 run 派生事件：source 命名空间隔离', () => {
  it('外部来源规则不命中，只有显式匹配 derived 前缀的规则命中', () => {
    const derivedRule = eventRule({
      id: 'rule-derived',
      name: '派生事件',
      when: { source: `${UNATTENDED_DERIVED_SOURCE_PREFIX}github`, types: ['issues.opened'] },
    })
    const decision = decide(
      view({ rules: [eventRule(), derivedRule], runs: [scheduledRun()] }),
      {
        type: 'run.receipt',
        runId: 'run-1',
        receipt: receiptOf({
          events: [{ source: 'github', type: 'issues.opened', subject: 'issue-1' }],
        }),
      },
      NOW,
      env(),
    )
    const received = decision.facts.find((fact) => fact.type === 'event.received')
    expect((received?.payload as { source: string }).source).toBe(
      `${UNATTENDED_DERIVED_SOURCE_PREFIX}github`,
    )
    const created = decision.facts.filter((fact) => fact.type === 'task.created')
    expect(created).toHaveLength(1)
    expect((created[0]?.payload as { task: { ruleId: string } }).task.ruleId).toBe('rule-derived')
  })

  it('when.source="*" 兜底规则不命中派生事件（启用不建任务，停用也不记跳过）', () => {
    const wildcardRule = eventRule({
      id: 'rule-wildcard',
      name: '全部事件',
      when: { source: '*', types: ['*'] },
    })
    const receive = (rules: AutomationRule[]) =>
      decide(
        view({ rules, runs: [scheduledRun()] }),
        {
          type: 'run.receipt',
          runId: 'run-1',
          receipt: receiptOf({
            events: [{ source: 'github', type: 'issues.opened', subject: 'issue-1' }],
          }),
        },
        NOW,
        env(),
      )
    const enabled = receive([wildcardRule])
    expect(enabled.facts.some((fact) => fact.type === 'task.created')).toBe(false)
    const disabled = receive([{ ...wildcardRule, enabled: false }])
    expect(disabled.facts.some((fact) => fact.type === 'event.skipped')).toBe(false)
  })
})

describe('定时任务禁止 danger-full-access 智能体目标', () => {
  it('validateRuleBatch 整批拒绝完全访问权限的智能体', () => {
    const danger = agent({ permissionMode: 'danger-full-access' })
    expect(validateRuleBatch(view({ agents: [danger] }), [agentRule()])).toEqual({
      error: '规则「早报」: 定时任务不能绑定 danger-full-access 权限的智能体',
    })
  })

  it('clock.tick 不投 run 只记 rule.fired；rule.trigger 拒绝冲突', () => {
    const danger = agent({ permissionMode: 'danger-full-access' })
    const tick = decide(
      view({ rules: [agentRule()], agents: [danger] }),
      { type: 'clock.tick' },
      NOW,
      env(),
    )
    expect(tick.facts.map((fact) => fact.type)).toEqual(['rule.fired'])
    expect((tick.facts[0]?.payload as { fire: { taskId: string | null } }).fire.taskId).toBeNull()

    const trigger = decide(
      view({ rules: [agentRule()], agents: [danger] }),
      { type: 'rule.trigger', commandId: 'c1', ruleId: 'rule-1' },
      NOW,
      env(),
    )
    expect(trigger.facts).toEqual([])
    expect(trigger.reject).toMatchObject({ code: 'conflict' })
  })
})

describe('ruleFireSkipReason：最近一次触发未执行原因', () => {
  const ran = { firedAt: NOW, taskId: null, ran: true }
  const notRan = { firedAt: NOW, taskId: null, ran: false }

  it('智能体目标：已执行返回 null，其余给出具体原因', () => {
    const rule = agentRule()
    expect(ruleFireSkipReason(view(), rule, ran)).toBeNull()
    expect(ruleFireSkipReason(view({ agents: [] }), rule, notRan)).toBe('目标智能体不存在')
    expect(
      ruleFireSkipReason(
        view({ agents: [agent({ permissionMode: 'danger-full-access' })] }),
        rule,
        notRan,
      ),
    ).toBe('目标智能体使用完全访问权限，不能由定时任务执行')
    expect(ruleFireSkipReason(view({ runtimes: [] }), rule, notRan)).toBe('目标运行时不存在')
    expect(
      ruleFireSkipReason(view({ runtimes: [runtime({ enabled: false })] }), rule, notRan),
    ).toBe('目标运行时已停用')
    expect(ruleFireSkipReason(view(), rule, notRan)).toBe('目标智能体不可用')
  })

  it('工作流目标：已建任务返回 null，其余给出具体原因', () => {
    const wfRule = eventRule({ when: { cron: '0 9 * * *' } })
    const fired = { firedAt: NOW, taskId: 'task-1', ran: true }
    expect(ruleFireSkipReason(view(), wfRule, fired)).toBeNull()
    expect(ruleFireSkipReason(view({ workflows: [] }), wfRule, notRan)).toBe('目标工作流不存在')
    expect(
      ruleFireSkipReason(
        view({ workflows: [workflow], stages: [] }),
        { ...wfRule, to: { workflowId: 'wf-1', stageId: 'st-1' } },
        notRan,
      ),
    ).toBe('起始阶段不属于目标工作流')
    const otherStage: WorkflowStage = { ...stage, id: 'st-2', workflowId: 'wf-other' }
    expect(
      ruleFireSkipReason(
        view({ workflows: [workflow], stages: [otherStage] }),
        { ...wfRule, to: { workflowId: 'wf-1', stageId: 'st-2' } },
        notRan,
      ),
    ).toBe('起始阶段不属于目标工作流')
    expect(ruleFireSkipReason(view(), wfRule, notRan)).toBe('目标工作流不可用')
    expect(
      ruleFireSkipReason(
        view(),
        { ...wfRule, to: { workflowId: 'wf-1', stageId: 'st-1' } },
        notRan,
      ),
    ).toBe('目标工作流不可用')
  })
})
