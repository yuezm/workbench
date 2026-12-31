// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Project, RunRow, Runtime, StageScript } from '@workbench/protocol/entities'
import {
  isAgentTarget,
  isScriptTarget,
  isWorkflowTarget,
  type AutomationRule,
  type RuleTarget,
} from '@workbench/protocol/rules'
import type { Environment, View } from '@workbench/kernel/core/types'
import { decide } from '@workbench/kernel/decide'
import {
  eventThreadFacts,
  manualTriggerFacts,
  previewEvent,
  ruleFireSkipReason,
  validateRuleBatch,
} from '@workbench/kernel/scopes/rules'
import { emptyView, testEnv } from '../../support/kernel-view'

const CREATED = '2026-11-20T09:00:00.000Z'
const NOW = '2026-11-24T09:00:00.000Z'

const script: StageScript = {
  runtimeId: 'rt-cmd',
  steps: [{ label: '巡检', args: ['--check'] }],
  cwd: null,
  env: { CI: '1' },
  timeoutMs: 60_000,
  runAll: false,
}

const runtime = (over: Partial<Runtime> = {}): Runtime => ({
  id: 'rt-cmd',
  name: '通用命令',
  executorKey: 'command',
  command: 'echo',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: CREATED,
  lastProbe: null,
  ...over,
})

const project: Project = {
  id: 'pj-1',
  name: '工作台',
  path: 'D:/proj',
  description: '',
  mainBranch: '',
  createdAt: CREATED,
  updatedAt: CREATED,
}

const rule = (over: Partial<AutomationRule> = {}): AutomationRule => ({
  id: 'rule-script',
  name: '脚本任务',
  when: { cron: '0 9 * * *' },
  to: { script, projectId: 'pj-1' },
  enabled: true,
  ...over,
})

const baseView = (over: Partial<View> = {}): View =>
  emptyView({
    runtimes: new Map([['rt-cmd', runtime()]]),
    projects: new Map([['pj-1', project]]),
    ruleSetReplacedAt: CREATED,
    rulesVersion: 0,
    ...over,
  })

const tick = (view: View, env: Environment = testEnv({ timezone: 'UTC' })) =>
  decide(view, { type: 'clock.tick' }, NOW, env)

describe('RuleTarget 类型守卫：非空值判断', () => {
  const malformed = (value: unknown): RuleTarget => value as RuleTarget

  it('值为 null 的互斥分支键不被判成对应目标', () => {
    expect(isScriptTarget(malformed({ workflowId: 'wf-1', script: null }))).toBe(false)
    expect(isAgentTarget(malformed({ script, agentId: null }))).toBe(false)
    expect(isWorkflowTarget(malformed({ workflowId: null }))).toBe(false)
  })
})

describe('规则独立脚本目标：校验、定时触发、手动触发与跳过原因', () => {
  it('validateRuleBatch 接受有效脚本目标，拒绝事件规则与缺失引用', () => {
    const accepted = validateRuleBatch(baseView(), [rule()])
    expect('error' in accepted).toBe(false)
    expect('rules' in accepted && accepted.rules[0]?.to).toEqual({ script, projectId: 'pj-1' })

    expect(
      validateRuleBatch(baseView(), [
        rule({ when: { source: 'github', types: ['issues.opened'] } }),
      ]),
    ).toEqual({ error: '规则「脚本任务」: 事件规则只能指向工作流' })

    expect(validateRuleBatch(baseView({ runtimes: new Map() }), [rule()])).toEqual({
      error: '规则「脚本任务」: 运行时不存在: rt-cmd',
    })

    expect(validateRuleBatch(baseView({ projects: new Map() }), [rule()])).toEqual({
      error: '规则「脚本任务」: 工作区不存在: pj-1',
    })
  })

  it('到点只产独立脚本 run 与 rule.fired，不建任务、对话或工作流流转', () => {
    const decision = tick(baseView({ rules: [rule()] }))
    expect(decision.reject).toBeUndefined()
    const types = decision.facts.map((fact) => fact.type)
    expect(types).toEqual(['run.queued', 'rule.fired'])
    const run = (decision.facts[0]?.payload as { run: RunRow }).run
    expect(run).toMatchObject({
      purpose: 'stage',
      taskId: null,
      conversationId: null,
      stageId: null,
      agentId: null,
      script,
      runtimeId: 'rt-cmd',
      executorKey: 'command',
      ruleId: 'rule-script',
      rulesVersion: 0,
      cwd: 'D:/proj',
      access: 'full',
      prompt: '',
      status: 'queued',
    })
    const fire = (decision.facts[1]?.payload as { fire: { taskId: string | null } }).fire
    expect(fire.taskId).toBeNull()
  })

  it('脚本自带 cwd 优先于工作区；运行时停用 / 缺失时只记 rule.fired', () => {
    const custom = rule({
      id: 'rule-cwd',
      to: { script: { ...script, cwd: 'D:/custom' } },
    })
    const customRun = (
      tick(baseView({ rules: [custom] })).facts.find((fact) => fact.type === 'run.queued')
        ?.payload as { run: RunRow }
    ).run
    expect(customRun.cwd).toBe('D:/custom')

    for (const runtimes of [
      new Map([['rt-cmd', runtime({ enabled: false })]]),
      new Map<string, Runtime>(),
    ]) {
      const skipped = tick(baseView({ runtimes, rules: [rule()] }))
      expect(skipped.facts.map((fact) => fact.type)).toEqual(['rule.fired'])
      expect(
        (skipped.facts[0]?.payload as { fire: { taskId: string | null } }).fire.taskId,
      ).toBeNull()
    }
  })

  it('rule.trigger 走同一脚本 run 产出路径，不写 rule.fired / task.created', () => {
    const env = testEnv({ timezone: 'UTC' })
    const decision = manualTriggerFacts(baseView({ rules: [rule()] }), 'rule-script', NOW, env)
    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual(['run.queued'])
    expect((decision.facts[0]?.payload as { run: RunRow }).run).toMatchObject({
      purpose: 'stage',
      taskId: null,
      ruleId: 'rule-script',
      script,
    })

    const missing = manualTriggerFacts(
      baseView({ rules: [rule()], runtimes: new Map() }),
      'rule-script',
      NOW,
      env,
    )
    expect(missing.reject).toEqual({
      code: 'conflict',
      message: '规则目标脚本或运行时不可用: 脚本任务',
    })
    const disabled = manualTriggerFacts(
      baseView({
        rules: [rule()],
        runtimes: new Map([['rt-cmd', runtime({ enabled: false })]]),
      }),
      'rule-script',
      NOW,
      env,
    )
    expect(disabled.reject?.code).toBe('conflict')
  })

  it('ruleFireSkipReason 覆盖脚本目标各分支', () => {
    const ran = { firedAt: NOW, taskId: null, ran: true }
    const notRan = { firedAt: NOW, taskId: null, ran: false }
    expect(ruleFireSkipReason(baseView(), rule(), ran)).toBeNull()
    expect(ruleFireSkipReason(baseView({ runtimes: new Map() }), rule(), notRan)).toBe(
      '目标运行时不存在',
    )
    expect(
      ruleFireSkipReason(
        baseView({ runtimes: new Map([['rt-cmd', runtime({ enabled: false })]]) }),
        rule(),
        notRan,
      ),
    ).toBe('目标运行时已停用')
    expect(ruleFireSkipReason(baseView(), rule(), notRan)).toBe('目标脚本不可用')
  })

  it('事件匹配 / 预演忽略非法指向脚本目标的事件规则', () => {
    const malformed = rule({
      when: { source: 'github', types: ['issues.opened'] },
    })
    const event = {
      eventId: 'evt-1',
      source: 'github',
      type: 'issues.opened',
      subject: 'issue 1',
      summary: '',
      detailRef: null,
      link: null,
      hops: 1,
      originRunId: null,
      dedupeKey: null,
    }
    expect(
      eventThreadFacts(
        baseView({ rules: [malformed] }),
        event,
        1,
        NOW,
        testEnv({ timezone: 'UTC' }),
      ),
    ).toEqual([])
    expect(
      previewEvent(baseView({ rules: [malformed] }), {
        source: 'github',
        type: 'issues.opened',
        subject: 'issue 1',
      }).matches,
    ).toEqual([])
  })
})
