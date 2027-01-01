// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Agent, RunRow, Task, WorkflowStage } from '@workbench/protocol/entities'
import type { ReviewReport } from '@workbench/protocol/review'
import type { ThreadRow } from '@workbench/protocol/thread'
import {
  CONFIRM_MERGE_STAGE_INSTRUCTIONS,
  CONFIRM_MERGE_STAGE_NAME,
} from '@workbench/host-code-host/confirm-merge'
import type { View } from '@workbench/kernel/core/types'
import { taskPrompt } from '@workbench/kernel/scopes/prompt'
import { threadContextText } from '@workbench/kernel/scopes/thread-context'
import { emptyView } from '../support/kernel-view'

const CREATED = '2026-11-01T00:00:00.000Z'
const NOW = '2026-11-05T09:00:00.000Z'

const agent = (): Agent => ({
  id: 'ag-1',
  name: '实现者',
  description: '',
  runtimeId: 'rt-1',
  systemPrompt: '你是实现者。',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: CREATED,
})

const task = (over: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '接入确认合并阶段',
  description: '在合并前发不过期的确认卡',
  workflowId: 'wf-1',
  projectId: null,
  currentStageId: 'st-confirm',
  archivedAt: null,
  origin: 'manual',
  ruleId: null,
  externalRef: null,
  labels: [],
  threadId: 'th-1',
  parentTaskId: null,
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  gateFailsByStage: {},
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})

const stage = (over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id: 'st-accept',
  workflowId: 'wf-1',
  name: '跑验收',
  position: 0,
  entryMode: 'agent',
  agentId: 'ag-1',
  script: null,
  exits: {},
  handoffs: [],
  subtaskStageId: null,
  onChildrenSettled: null,
  spawnPolicy: null,
  instructions: '',
  acceptance: [],
  runTimeoutMs: null,
  judge: null,
  builtin: null,
  ...over,
})

const run = (over: Partial<RunRow> = {}): RunRow => ({
  id: 'run-accept',
  purpose: 'stage',
  taskId: 'task-1',
  conversationId: null,
  stageId: 'st-accept',
  agentId: 'ag-1',
  runtimeId: 'rt-1',
  ruleId: null,
  rulesVersion: 0,
  executorKey: 'dsh',
  threadId: 'th-1',
  cwd: '',
  access: 'edit',
  skill: null,
  promptRef: null,
  eventIds: [],
  hops: 0,
  turn: 1,
  resumeSessionId: null,
  threadContextRef: null,
  queueSeq: 1,
  status: 'succeeded',
  prompt: '',
  output: '验收结论：通过。pnpm gate:edit 退出码 0，全部检查绿灯。',
  error: null,
  errorCode: null,
  exitCode: 0,
  sessionId: 'sess-1',
  usage: null,
  durationMs: 1,
  leaseId: null,
  attempt: 1,
  attempts: 0,
  leaseUntil: null,
  notBefore: null,
  deadlineAt: null,
  cancelRequested: false,
  deliverables: null,
  startedAt: CREATED,
  endedAt: NOW,
  createdAt: CREATED,
  ...over,
})

const report = (over: Partial<ReviewReport> = {}): ReviewReport => ({
  id: 'run-review:1',
  taskId: 'task-1',
  stageId: 'st-review',
  runId: 'run-review',
  threadId: 'th-1',
  rev: 1,
  verdict: 'pass',
  checks: [],
  findings: [],
  artifact: null,
  createdAt: CREATED,
  updatedAt: NOW,
  ...over,
})

const thread = (over: Partial<ThreadRow> = {}): ThreadRow => ({
  id: 'th-1',
  source: 'github',
  externalRef: 'issue-12',
  title: 'Issue 12',
  status: 'open',
  taskIds: ['task-1'],
  rootTaskIds: ['task-1'],
  concurrency: 1,
  notesVersion: 0,
  notes: [],
  events: [],
  lastActivityAt: NOW,
  createdAt: CREATED,
  ...over,
})

const view = (over: Partial<View> = {}): View =>
  emptyView({
    artifactsRoot: 'C:/data/artifacts',
    stages: new Map([
      ['st-accept', stage()],
      ['st-review', stage({ id: 'st-review', name: '审代码', position: 1 })],
      ['st-confirm', stage({ id: 'st-confirm', name: CONFIRM_MERGE_STAGE_NAME, position: 2 })],
    ]),
    tasks: new Map([['task-1', task()]]),
    runs: new Map([['run-accept', run()]]),
    threads: new Map([['th-1', thread()]]),
    reviewReports: new Map([['run-review:1', report()]]),
    ...over,
  })

describe('kernel/prompt 确认合并阶段说明与上下文同步', () => {
  it('阶段说明（instructions）拼进任务提示词的「要做什么」段，关键要素齐全', () => {
    const text = taskPrompt(agent(), task(), {
      name: CONFIRM_MERGE_STAGE_NAME,
      instructions: CONFIRM_MERGE_STAGE_INSTRUCTIONS,
    })
    expect(text).toContain('### 要做什么')
    // 读取任务与评审/验收上下文
    expect(text).toContain('代码评审结论')
    expect(text).toContain('验收结论')
    // 调用连接器 merge-status
    expect(text).toContain('merge-status')
    expect(text).toContain('mergeable')
    expect(text).toContain('reasons')
    expect(text).toContain('mergeableState')
    // 按结果发卡：可合并发确认卡、不可合并发不可合并卡
    expect(text).toContain('ask_user')
    expect(text).toContain('确认合并（推荐）')
    expect(text).toContain('不可合并')
    expect(text).toContain('merge-blocked')
    // 不自行合并、不改历史
    expect(text).toContain('不自行合并')
    expect(text).toContain('不改写历史')
  })

  it('线程上下文已内联评审结论与最近一轮验收产出，确认合并轮无需改内核即可读到', () => {
    const seeded = view()
    const context = threadContextText(seeded, thread(), 'task-1')
    expect(context).toContain('### 待修复清单')
    expect(context).toContain('报告 rev 1，pass')
    expect(context).toContain('### 最近一轮产出')
    expect(context).toContain('验收结论：通过')
    expect(context).toContain('阶段：跑验收')
    expect(context).toContain('C:/data/artifacts/threads/th-1/runs/run-accept/output.md')

    const text = taskPrompt(
      agent(),
      task(),
      { name: CONFIRM_MERGE_STAGE_NAME, instructions: CONFIRM_MERGE_STAGE_INSTRUCTIONS },
      context,
    )
    expect(text).toContain('报告 rev 1，pass')
    expect(text).toContain('验收结论：通过')
  })
})
