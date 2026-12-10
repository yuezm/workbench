// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Agent, Task } from '@workbench/protocol/entities'
import { taskPrompt } from '@workbench/kernel/scopes/prompt'
import type { PromptStage } from '@workbench/kernel/scopes/prompt'

const AT = '2026-01-01T00:00:00.000Z'

const agent = (): Agent => ({
  id: 'ag-1',
  name: '助手',
  description: '',
  runtimeId: 'rt-1',
  systemPrompt: '你是助手。',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  workdir: null,
  env: {},
  createdAt: AT,
})

const task = (over: Partial<Task> = {}): Task => ({
  id: 't-1',
  title: 'T',
  description: 'd',
  workflowId: 'wf-1',
  projectId: null,
  currentStageId: 'st-1',
  archivedAt: null,
  origin: 'manual',
  ruleId: null,
  externalRef: null,
  labels: [],
  threadId: null,
  parentTaskId: null,
  spawnedByRunId: null,
  batchNo: null,
  spawnKey: null,
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  createdAt: AT,
  updatedAt: AT,
  ...over,
})

const stage = (over: Partial<PromptStage> = {}): PromptStage => ({ name: '实现', ...over })

describe('kernel/prompt 本轮档位段（M58）', () => {
  it('档位不生效时整段消失：任务 quick + 阶段 quick = 与没有档位时逐字一致', () => {
    const text = taskPrompt(agent(), task(), stage())
    expect(text).not.toContain('本轮档位')
  })

  it('任务被抬档后出现，写清当前档与本阶段要求', () => {
    const text = taskPrompt(agent(), task({ tier: 'standard' }), stage())
    expect(text).toContain('### 本轮档位')
    expect(text).toContain('本单档位：`standard`（本阶段要求 `quick`）')
  })

  it('阶段要求高于任务档位时也出现（说明为什么这单要走得重）', () => {
    const text = taskPrompt(agent(), task(), stage({ minTier: 'full' }))
    expect(text).toContain('本单档位：`quick`（本阶段要求 `full`）')
  })

  it('文案要求智能体别自己当质检，并给出升档的正确出口', () => {
    const text = taskPrompt(agent(), task({ tier: 'full' }), stage())
    expect(text).toContain('别自己当质检')
    expect(text).toContain('`key: "tier"`')
  })

  it('段位置在阶段容器内、要做什么之前（先说明手续，再交代活）', () => {
    const text = taskPrompt(agent(), task({ tier: 'standard' }), stage({ instructions: '写代码' }))
    const tierAt = text.indexOf('### 本轮档位')
    const workAt = text.indexOf('写代码')
    expect(tierAt).toBeGreaterThan(-1)
    expect(workAt).toBeGreaterThan(tierAt)
  })
})
