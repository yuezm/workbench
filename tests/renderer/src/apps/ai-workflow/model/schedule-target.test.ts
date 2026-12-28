import { describe, expect, it } from 'vitest'
import type { Agent, WorkflowStage, WorkflowWithStages } from '@workbench/protocol/entities'
import {
  DANGER_STAGE_ERROR,
  DANGER_STAGE_NOTICE,
  GATE_STAGE_NOTICE,
  NON_EXECUTABLE_STAGE_NOTICE,
  defaultWorkflowStageId,
  effectiveWorkflowStage,
  isDangerAgentStage,
  isExecutableStage,
} from '@workbench/client-app-ai-workflow/model/schedule-target'

const stage = (id: string, over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id,
  workflowId: 'w1',
  name: id,
  position: 0,
  entryMode: 'none',
  agentId: null,
  exits: {},
  judge: null,
  handoffs: [],
  ...over,
})

const workflow: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [
    stage('todo', { builtin: 'todo', position: 0 }),
    stage('agent', { entryMode: 'agent', agentId: 'a1', position: 1 }),
    stage('script', { entryMode: 'script', position: 2 }),
    stage('gate', { entryMode: 'agent', agentId: 'a2', judge: { maxFails: 3 }, position: 3 }),
    stage('user', { entryMode: 'user', position: 4 }),
  ],
}

const agents: Agent[] = [
  {
    id: 'a1',
    name: '实现者',
    description: '',
    runtimeId: 'rt',
    systemPrompt: '',
    model: null,
    reasoningEffort: null,
    maxConcurrent: 1,
    permissionMode: 'workspace-write',
    env: {},
    createdAt: 't',
  },
  {
    id: 'a2',
    name: '全权',
    description: '',
    runtimeId: 'rt',
    systemPrompt: '',
    model: null,
    reasoningEffort: null,
    maxConcurrent: 1,
    permissionMode: 'danger-full-access',
    env: {},
    createdAt: 't',
  },
]

describe('schedule-target 规则目标辅助', () => {
  it('可自动派活阶段：仅非内置且 entryMode 为 agent / script', () => {
    expect(isExecutableStage(stage('todo', { builtin: 'todo' }))).toBe(false)
    expect(isExecutableStage(stage('none'))).toBe(false)
    expect(isExecutableStage(stage('user', { entryMode: 'user' }))).toBe(false)
    expect(isExecutableStage(stage('agent', { entryMode: 'agent' }))).toBe(true)
    expect(isExecutableStage(stage('script', { entryMode: 'script' }))).toBe(true)
  })

  it('默认起点取首个非内置可执行阶段；没有则返回空串', () => {
    expect(defaultWorkflowStageId(workflow)).toBe('agent')
    expect(
      defaultWorkflowStageId({
        ...workflow,
        stages: [stage('todo', { builtin: 'todo' }), stage('user', { entryMode: 'user' })],
      }),
    ).toBe('')
    expect(defaultWorkflowStageId(undefined)).toBe('')
  })

  it('有效阶段：显式 id 查找；空串回落首阶段；管线不存在返回 undefined', () => {
    expect(effectiveWorkflowStage(workflow, 'script')?.id).toBe('script')
    expect(effectiveWorkflowStage(workflow, '')?.id).toBe('todo')
    expect(effectiveWorkflowStage(workflow, 'missing')).toBeUndefined()
    expect(effectiveWorkflowStage(undefined, 'agent')).toBeUndefined()
  })

  it('危险阶段：仅非闸门 agent 阶段绑定 danger-full-access 智能体', () => {
    const dangerStage = stage('danger', { entryMode: 'agent', agentId: 'a2' })
    expect(isDangerAgentStage(dangerStage, agents)).toBe(true)
    expect(isDangerAgentStage(stage('normal', { entryMode: 'agent', agentId: 'a1' }), agents)).toBe(
      false,
    )
    expect(
      isDangerAgentStage(
        stage('gate', { entryMode: 'agent', agentId: 'a2', judge: { maxFails: 1 } }),
        agents,
      ),
    ).toBe(false)
    expect(isDangerAgentStage(stage('none', { entryMode: 'none', agentId: 'a2' }), agents)).toBe(
      false,
    )
    expect(
      isDangerAgentStage(stage('missing', { entryMode: 'agent', agentId: 'a-x' }), agents),
    ).toBe(false)
    expect(isDangerAgentStage(undefined, agents)).toBe(false)
  })

  it('提示文案稳定', () => {
    expect(NON_EXECUTABLE_STAGE_NOTICE).toBe('该阶段不自动派活，只建任务')
    expect(DANGER_STAGE_NOTICE).toBe('该阶段绑定的智能体使用完全访问权限，不能用于定时任务。')
    expect(DANGER_STAGE_ERROR).toBe('该阶段绑定了完全访问权限的智能体，不能用于定时任务')
    expect(GATE_STAGE_NOTICE).toBe('闸门阶段运行使用完全访问权限：请确认该工作流与阶段可信。')
  })
})
