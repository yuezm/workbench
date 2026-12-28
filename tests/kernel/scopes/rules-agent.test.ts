// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type {
  Agent,
  Conversation,
  Project,
  RunRow,
  Runtime,
  Task,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { AutomationRule, RuleNextFire } from '@workbench/protocol/rules'
import type { Environment, Limits, View } from '@workbench/kernel/core/types'
import { decide } from '@workbench/kernel/decide'
import {
  eventThreadFacts,
  manualTriggerFacts,
  nextRuleFires,
  previewEvent,
  validateRuleBatch,
} from '@workbench/kernel/scopes/rules'

const NOW = '2026-11-05T09:00:00.000Z'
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
  createdAt: CREATED,
  updatedAt: CREATED,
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

interface Seed {
  rules?: AutomationRule[]
  rulesVersion?: number
  replacedAt?: string | null
  firedAt?: Array<[string, string]>
  agents?: Agent[]
  runtimes?: Runtime[]
  projects?: Project[]
}

const view = (seed: Seed = {}): View => ({
  seq: 10,
  workflows: new Map([[workflow.id, workflow]]),
  stages: new Map([[stage.id, stage]]),
  agents: new Map((seed.agents ?? [agent()]).map((row) => [row.id, row])),
  runtimes: new Map((seed.runtimes ?? [runtime()]).map((row) => [row.id, row])),
  projects: new Map((seed.projects ?? [project]).map((row) => [row.id, row])),
  tasks: new Map(),
  runs: new Map(),
  conversations: new Map(),
  messages: new Map(),
  cards: new Map(),
  activeTaskIds: new Set(),
  threads: new Map(),
  taskComments: new Map(),
  reviewReports: new Map(),
  events: new Map(),
  ruleSkips: [],
  rules: seed.rules ?? [],
  rulesVersion: seed.rulesVersion ?? 0,
  ruleSetReplacedAt: seed.replacedAt === undefined ? CREATED : seed.replacedAt,
  authority: null,
  ruleFiredAt: new Map(seed.firedAt ?? []),
  pluginSettings: [],
  pluginSettingsVersion: 0,
})

const types = (facts: Array<{ type: string }>): string[] => facts.map((fact) => fact.type)

describe('validateRuleBatch：智能体目标', () => {
  it('cron 规则指向存在的智能体与工作区：通过并版本 +1', () => {
    const result = validateRuleBatch(view({ rulesVersion: 3 }), [agentRule()])
    expect(result).toEqual({
      rules: [agentRule()],
      version: 4,
    })
  })

  it('事件规则不能指向智能体', () => {
    const result = validateRuleBatch(view(), [
      eventRule({ to: { agentId: 'ag-1' } }),
    ])
    expect(result).toEqual({ error: '规则「Issue 进研发」: 事件规则只能指向工作流' })
  })

  it('智能体不存在或工作区不存在都整批拒绝', () => {
    expect(validateRuleBatch(view(), [agentRule({ to: { agentId: 'ag-x' } })])).toEqual({
      error: '规则「早报」: 智能体不存在: ag-x',
    })
    expect(
      validateRuleBatch(view(), [agentRule({ to: { agentId: 'ag-1', projectId: 'p-x' } })]),
    ).toEqual({ error: '规则「早报」: 工作区不存在: p-x' })
  })
})

describe('decide clock.tick：智能体目标定时规则', () => {
  it('到点新建对话、追加用户消息、入队聊天运行并记 rule.fired', () => {
    const decision = decide(
      view({ rules: [agentRule()], rulesVersion: 4, replacedAt: CREATED }),
      { type: 'clock.tick' },
      NOW,
      env(),
    )
    expect(decision.reject).toBeUndefined()
    expect(types(decision.facts)).toEqual([
      'conversation.created',
      'message.appended',
      'run.queued',
      'rule.fired',
    ])

    const conversation = (
      decision.facts[0]?.payload as { conversation: Conversation }
    ).conversation
    expect(conversation).toMatchObject({
      id: 'conversation-1',
      title: '早报',
      agentId: 'ag-1',
      projectId: 'p-1',
      threadId: null,
      sessionId: null,
    })
    expect(decision.facts[0]?.actor).toEqual({ kind: 'kernel' })

    const message = decision.facts[1]?.payload as {
      conversationId: string
      messageId: string
      role: string
      content: string
      runId: string
    }
    expect(message).toEqual({
      conversationId: 'conversation-1',
      messageId: 'message-1',
      role: 'user',
      content: '汇总昨日进展',
      runId: 'run-1',
    })

    const run = (decision.facts[2]?.payload as { run: RunRow }).run
    expect(run).toMatchObject({
      id: 'run-1',
      purpose: 'chat',
      taskId: null,
      conversationId: 'conversation-1',
      agentId: 'ag-1',
      runtimeId: 'rt-1',
      ruleId: 'rule-1',
      rulesVersion: 4,
      executorKey: 'dsh',
      cwd: 'D:\\proj',
      access: 'edit',
      turn: 1,
      resumeSessionId: null,
      status: 'queued',
    })
    expect(run.prompt).toContain('# 本轮对话')
    expect(run.prompt).toContain('汇总昨日进展')
    expect(decision.facts.some((fact) => fact.type === 'task.created')).toBe(false)

    expect(decision.facts[3]?.payload).toMatchObject({
      fire: {
        ruleId: 'rule-1',
        version: 4,
        scheduledFor: NOW,
        firedAt: NOW,
        taskId: null,
      },
    })
  })

  it('已触发过的到点时刻不重复', () => {
    const decision = decide(
      view({
        rules: [agentRule()],
        rulesVersion: 4,
        replacedAt: CREATED,
        firedAt: [['rule-1', NOW]],
      }),
      { type: 'clock.tick' },
      NOW,
      env(),
    )
    expect(decision.facts).toEqual([])
  })

  it('智能体不存在 / 运行时不存在 / 运行时停用：只记 rule.fired，不投 run', () => {
    const missingAgent = decide(
      view({ rules: [agentRule()], agents: [] }),
      { type: 'clock.tick' },
      NOW,
      env(),
    )
    expect(types(missingAgent.facts)).toEqual(['rule.fired'])
    expect(
      (missingAgent.facts[0]?.payload as { fire: { taskId: string | null } }).fire.taskId,
    ).toBeNull()

    const missingRuntime = decide(
      view({ rules: [agentRule()], runtimes: [] }),
      { type: 'clock.tick' },
      NOW,
      env(),
    )
    expect(types(missingRuntime.facts)).toEqual(['rule.fired'])

    const disabledRuntime = decide(
      view({ rules: [agentRule()], runtimes: [runtime({ enabled: false })] }),
      { type: 'clock.tick' },
      NOW,
      env(),
    )
    expect(types(disabledRuntime.facts)).toEqual(['rule.fired'])
  })

  it('规则提示词为空时用规则名作为消息内容', () => {
    const decision = decide(
      view({ rules: [agentRule({ prompt: undefined, name: '巡检' })] }),
      { type: 'clock.tick' },
      NOW,
      env(),
    )
    const message = decision.facts[1]?.payload as { content: string }
    expect(message.content).toBe('巡检')
  })
})

describe('manualTriggerFacts / rule.trigger：智能体目标', () => {
  it('立即执行新建对话与聊天运行，不写 rule.fired 也不建任务', () => {
    const decision = decide(
      view({ rules: [agentRule()], rulesVersion: 2 }),
      { type: 'rule.trigger', commandId: 'c1', ruleId: 'rule-1' },
      NOW,
      env(),
    )
    expect(decision.reject).toBeUndefined()
    expect(types(decision.facts)).toEqual(['conversation.created', 'message.appended', 'run.queued'])
    expect(decision.facts[0]?.actor).toEqual({ kind: 'owner', via: 'ui' })
    const run = (decision.facts[2]?.payload as { run: RunRow }).run
    expect(run).toMatchObject({ purpose: 'chat', ruleId: 'rule-1', rulesVersion: 2, taskId: null })
  })

  it('未配项目或项目已删时工作目录为空串（由宿主回落默认目录）', () => {
    const noProject = manualTriggerFacts(
      view({ rules: [agentRule({ to: { agentId: 'ag-1' } })] }),
      'rule-1',
      NOW,
      env(),
    )
    expect(
      (noProject.facts.find((fact) => fact.type === 'run.queued')?.payload as { run: RunRow }).run
        .cwd,
    ).toBe('')

    const vanishedProject = manualTriggerFacts(
      view({ rules: [agentRule()], projects: [] }),
      'rule-1',
      NOW,
      env(),
    )
    expect(
      (
        vanishedProject.facts.find((fact) => fact.type === 'run.queued')?.payload as {
          run: RunRow
        }
      ).run.cwd,
    ).toBe('')
  })

  it('目标智能体不存在或运行时停用：reject conflict 且零事实', () => {
    const missing = manualTriggerFacts(
      view({ rules: [agentRule()], agents: [] }),
      'rule-1',
      NOW,
      env(),
    )
    expect(missing.facts).toEqual([])
    expect(missing.reject).toMatchObject({ code: 'conflict' })

    const disabled = manualTriggerFacts(
      view({ rules: [agentRule()], runtimes: [runtime({ enabled: false })] }),
      'rule-1',
      NOW,
      env(),
    )
    expect(disabled.facts).toEqual([])
    expect(disabled.reject).toMatchObject({ code: 'conflict' })
  })
})

describe('事件路径与预演跳过智能体目标', () => {
  it('eventThreadFacts 与 previewEvent 都不把智能体目标当事件落点', () => {
    const event = {
      eventId: 'event-1',
      source: 'github',
      type: 'issues.opened',
      subject: 'issue-1',
      summary: '摘要',
      detailRef: null,
      link: null,
      hops: 1,
      originRunId: null,
      dedupeKey: null,
    }
    const seeded = view({ rules: [eventRule({ to: { agentId: 'ag-1' } })] })
    expect(eventThreadFacts(seeded, event, 1, NOW, env())).toEqual([])
    expect(previewEvent(seeded, event)).toEqual({ matches: [], wouldCreate: false })
  })

  it('nextRuleFires 给智能体目标的 cron 规则也算出下一次触发', () => {
    const rows: RuleNextFire[] = nextRuleFires(
      view({ rules: [agentRule()] }),
      NOW,
      'UTC',
    )
    expect(rows[0]?.nextAt).toBe('2026-11-06T09:00:00.000Z')
  })
})

describe('rule.trigger 工作流目标仍建任务', () => {
  it('智能体目标分支不影响工作流目标', () => {
    const decision = manualTriggerFacts(
      view({ rules: [eventRule()] }),
      'rule-event',
      NOW,
      env(),
    )
    expect(decision.facts.some((fact) => fact.type === 'task.created')).toBe(true)
    const task = decision.facts.find((fact) => fact.type === 'task.created')?.payload as {
      task: Task
    }
    expect(task.task.workflowId).toBe('wf-1')
  })
})
