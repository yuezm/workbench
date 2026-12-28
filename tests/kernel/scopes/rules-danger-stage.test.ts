// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Agent, Workflow, WorkflowStage } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import type { View } from '@workbench/kernel/core/types'
import { decide } from '@workbench/kernel/decide'
import {
  manualTriggerFacts,
  ruleFireSkipReason,
  validateRuleBatch,
} from '@workbench/kernel/scopes/rules'
import { emptyView, testEnv } from '../../support/kernel-view'

const CREATED = '2026-11-20T09:00:00.000Z'
const NOW = '2026-11-24T09:00:00.000Z'

const runtime = {
  id: 'rt-1',
  name: 'dsh',
  executorKey: 'dsh',
  command: 'dsh',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: CREATED,
  lastProbe: null,
}

const agent = (id: string, permissionMode: Agent['permissionMode']): Agent => ({
  id,
  name: id,
  description: '',
  runtimeId: 'rt-1',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode,
  env: {},
  createdAt: CREATED,
})

const workflow = (id = 'wf-1', name = '研发'): Workflow => ({
  id,
  name,
  description: '',
  createdAt: CREATED,
})

const stage = (over: Partial<WorkflowStage> & { id: string; position: number }): WorkflowStage => ({
  workflowId: 'wf-1',
  name: over.id,
  entryMode: 'none',
  agentId: null,
  exits: {},
  judge: null,
  handoffs: [],
  ...over,
})

const stages = [
  stage({ id: 'st-todo', name: '待办', position: 0, builtin: 'todo' }),
  stage({
    id: 'st-normal',
    name: '实现',
    position: 1,
    entryMode: 'agent',
    agentId: 'ag-normal',
  }),
  stage({
    id: 'st-danger',
    name: '危险',
    position: 2,
    entryMode: 'agent',
    agentId: 'ag-danger',
  }),
  stage({
    id: 'st-gate',
    name: '闸门',
    position: 3,
    entryMode: 'agent',
    agentId: 'ag-danger',
    judge: { maxFails: 3 },
  }),
]

const dangerFirst = workflow('wf-danger-first', '危险优先')
const dangerFirstStage = stage({
  id: 'st-first-danger',
  workflowId: 'wf-danger-first',
  name: '首阶段危险',
  position: 0,
  entryMode: 'agent',
  agentId: 'ag-danger',
})

const rule = (to: AutomationRule['to'], over: Partial<AutomationRule> = {}): AutomationRule => ({
  id: 'rule-1',
  name: '危险阶段任务',
  when: { cron: '0 9 * * *' },
  to,
  enabled: true,
  ...over,
})

const baseView = (over: Partial<View> = {}): View =>
  emptyView({
    workflows: new Map([
      ['wf-1', workflow()],
      ['wf-danger-first', dangerFirst],
    ]),
    stages: new Map([
      ...stages.map((row) => [row.id, row] as const),
      [dangerFirstStage.id, dangerFirstStage] as const,
    ]),
    agents: new Map([
      ['ag-normal', agent('ag-normal', 'workspace-write')],
      ['ag-danger', agent('ag-danger', 'danger-full-access')],
    ]),
    runtimes: new Map([['rt-1', runtime]]),
    rulesVersion: 0,
    ruleSetReplacedAt: CREATED,
    ...over,
  })

const DANGER_ERROR =
  '规则「危险阶段任务」: 定时任务不能经非闸门阶段绑定 danger-full-access 权限的智能体'
const DANGER_REASON = '目标阶段绑定的智能体使用完全访问权限，不能由定时任务执行'

describe('定时任务禁止经工作流非闸门阶段绑定 danger-full-access 智能体', () => {
  it('validateRuleBatch 拒绝非闸门危险阶段（显式与默认首阶段），放行闸门 / 普通阶段与事件规则', () => {
    expect(
      validateRuleBatch(baseView(), [rule({ workflowId: 'wf-1', stageId: 'st-danger' })]),
    ).toEqual({
      error: DANGER_ERROR,
    })
    expect(validateRuleBatch(baseView(), [rule({ workflowId: 'wf-danger-first' })])).toEqual({
      error: DANGER_ERROR,
    })

    expect(
      validateRuleBatch(baseView(), [rule({ workflowId: 'wf-1', stageId: 'st-gate' })]),
    ).not.toHaveProperty('error')
    expect(
      validateRuleBatch(baseView(), [rule({ workflowId: 'wf-1', stageId: 'st-normal' })]),
    ).not.toHaveProperty('error')
    expect(
      validateRuleBatch(baseView(), [
        rule(
          { workflowId: 'wf-1', stageId: 'st-danger' },
          { when: { source: 'github', types: ['issues.opened'] } },
        ),
      ]),
    ).not.toHaveProperty('error')
  })

  it('clock.tick 跳过危险阶段：只记 rule.fired{taskId:null}，不建任务 / run', () => {
    const decision = decide(
      baseView({ rules: [rule({ workflowId: 'wf-1', stageId: 'st-danger' })] }),
      { type: 'clock.tick' },
      NOW,
      testEnv({ timezone: 'UTC' }),
    )
    expect(decision.facts.map((fact) => fact.type)).toEqual(['rule.fired'])
    expect(
      (decision.facts[0]?.payload as { fire: { taskId: string | null } }).fire.taskId,
    ).toBeNull()
  })

  it('rule.trigger 拒绝危险阶段冲突', () => {
    const decision = manualTriggerFacts(
      baseView({ rules: [rule({ workflowId: 'wf-1', stageId: 'st-danger' })] }),
      'rule-1',
      NOW,
      testEnv({ timezone: 'UTC' }),
    )
    expect(decision.facts).toEqual([])
    expect(decision.reject).toEqual({
      code: 'conflict',
      message: '规则目标阶段绑定了完全访问权限的智能体，不能由定时任务执行: 危险阶段任务',
    })
  })

  it('ruleFireSkipReason 说明危险阶段未执行原因，闸门阶段仍视为已执行', () => {
    const dangerRule = rule({ workflowId: 'wf-1', stageId: 'st-danger' })
    expect(
      ruleFireSkipReason(baseView(), dangerRule, { firedAt: NOW, taskId: null, ran: false }),
    ).toBe(DANGER_REASON)
    const defaultDanger = rule({ workflowId: 'wf-danger-first' })
    expect(
      ruleFireSkipReason(baseView(), defaultDanger, { firedAt: NOW, taskId: null, ran: false }),
    ).toBe(DANGER_REASON)
    const gateRule = rule({ workflowId: 'wf-1', stageId: 'st-gate' })
    expect(
      ruleFireSkipReason(baseView(), gateRule, { firedAt: NOW, taskId: 'task-1', ran: true }),
    ).toBeNull()
  })
})
