// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Agent, Message, Project, RunRow, Runtime } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import type { Environment, Limits, View } from '@workbench/kernel/core/types'
import { decide } from '@workbench/kernel/decide'
import { chatPrompt } from '@workbench/kernel/scopes/prompt'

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

const agent: Agent = {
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
}

const runtime: Runtime = {
  id: 'rt-1',
  name: 'dsh',
  executorKey: 'dsh',
  command: 'dsh',
  profile: 'multica',
  argsTemplate: '',
  enabled: true,
  createdAt: CREATED,
  lastProbe: null,
}

const project: Project = {
  id: 'p-1',
  name: '工作台',
  path: 'D:\\proj',
  description: '',
  mainBranch: '',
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

const view = (seed: { rules: AutomationRule[]; rulesVersion?: number }): View => ({
  seq: 10,
  workflows: new Map(),
  stages: new Map(),
  agents: new Map([[agent.id, agent]]),
  runtimes: new Map([[runtime.id, runtime]]),
  projects: new Map([[project.id, project]]),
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
  rules: seed.rules,
  rulesVersion: seed.rulesVersion ?? 0,
  ruleSetReplacedAt: CREATED,
  authority: null,
  ruleFiredAt: new Map(),
  pluginSettings: [],
  pluginSettingsVersion: 0,
})

const runOf = (facts: Array<{ type: string; payload: unknown }>): RunRow => {
  const fact = facts.find((item) => item.type === 'run.queued')
  if (fact === undefined) throw new Error('缺少 run.queued')
  return (fact.payload as { run: RunRow }).run
}

describe('定时智能体调度的提示词边界', () => {
  it('clock.tick 与 rule.trigger 产生的聊天 run 都带无人值守边界：直接给结果、不向人提问', () => {
    const tick = decide(
      view({ rules: [agentRule()], rulesVersion: 2 }),
      { type: 'clock.tick' },
      NOW,
      env(),
    )
    expect(tick.reject).toBeUndefined()
    const tickRun = runOf(tick.facts)
    expect(tickRun.prompt).toContain('# 本轮对话')
    expect(tickRun.prompt).toContain('汇总昨日进展')
    expect(tickRun.prompt).toContain('### 无人值守边界')
    expect(tickRun.prompt).toContain('不要向人提问')
    expect(tickRun.prompt).toContain('直接完成并给出最终结果')
    expect(tickRun.promptRef).toBeNull()

    const manual = decide(
      view({ rules: [agentRule()], rulesVersion: 2 }),
      { type: 'rule.trigger', commandId: 'c1', ruleId: 'rule-1' },
      NOW,
      env(),
    )
    expect(manual.reject).toBeUndefined()
    const manualRun = runOf(manual.facts)
    expect(manualRun.prompt).toContain('### 无人值守边界')
    expect(manualRun.prompt).toContain('不要向人提问')
  })

  it('普通聊天提示词不带无人值守边界', () => {
    const message: Message = {
      id: 'm-1',
      conversationId: 'cv-1',
      role: 'user',
      content: '你好',
      error: null,
      createdAt: NOW,
    }
    const prompt = chatPrompt(agent, [message])
    expect(prompt).toContain('# 本轮对话')
    expect(prompt).not.toContain('无人值守')
  })
})
