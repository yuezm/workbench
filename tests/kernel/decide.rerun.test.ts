// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type {
  Agent,
  RunRow,
  Runtime,
  Task,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { ReviewReport } from '@workbench/protocol/review'
import type { Environment, IdKind, Limits, View } from '@workbench/kernel/core/types'
import { decide } from '@workbench/kernel/decide'

const CREATED = '2026-11-01T00:00:00.000Z'
const NOW = '2026-11-05T09:00:00.000Z'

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
  const counters = new Map<IdKind, number>()
  return {
    timezone: 'Asia/Shanghai',
    limits: LIMITS,
    nextId: (kind) => {
      const next = (counters.get(kind) ?? 0) + 1
      counters.set(kind, next)
      return `${kind}-new-${next}`
    },
  }
}

const workflow: Workflow = { id: 'wf-1', name: '研发', description: '', createdAt: CREATED }

const stage = (over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id: 'st-1',
  workflowId: 'wf-1',
  name: '代码评审',
  position: 0,
  entryMode: 'agent',
  agentId: 'ag-1',
  exits: {},
  judge: null,
  handoffs: [],
  ...over,
})

const agent: Agent = {
  id: 'ag-1',
  name: '评审者',
  description: '',
  runtimeId: 'rt-1',
  systemPrompt: '你是评审者',
  // 执行配置在智能体上（运行时只管连接）
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: CREATED,
}

const runtime: Runtime = {
  id: 'rt-1',
  name: '本机 dsh',
  executorKey: 'dsh',
  argsTemplate: '',
  command: 'dsh',
  profile: 'multica',
  enabled: true,
  createdAt: CREATED,
  lastProbe: null,
}

const task = (over: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '评审这版代码',
  description: '看下接口改动',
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
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})

const run = (over: Partial<RunRow> = {}): RunRow => ({
  id: 'run-1',
  purpose: 'stage',
  taskId: 'task-1',
  conversationId: null,
  stageId: 'st-1',
  agentId: 'ag-1',
  runtimeId: 'rt-1',
  ruleId: null,
  rulesVersion: 0,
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
  queueSeq: 1,
  status: 'failed',
  prompt: '',
  output: '',
  error: '执行器失联',
  errorCode: 'executor_lost',
  exitCode: null,
  sessionId: null,
  usage: null,
  durationMs: 1,
  leaseId: null,
  attempt: 1,
  attempts: 1,
  leaseUntil: null,
  notBefore: null,
  deadlineAt: null,
  cancelRequested: false,
  deliverables: null,
  startedAt: CREATED,
  endedAt: CREATED,
  createdAt: CREATED,
  ...over,
})

const thread = (over: Partial<ThreadRow> = {}): ThreadRow => ({
  id: 'th-1',
  source: 'manual',
  externalRef: null,
  title: '评审这版代码',
  status: 'open',
  taskIds: ['task-1'],
  rootTaskIds: ['task-1'],
  concurrency: 1,
  notesVersion: 0,
  notes: [],
  events: [],
  lastActivityAt: CREATED,
  createdAt: CREATED,
  ...over,
})

const view = (
  seed: {
    stages?: WorkflowStage[]
    tasks?: Task[]
    runs?: RunRow[]
    threads?: ThreadRow[]
    active?: string[]
    reviewReports?: ReviewReport[]
  } = {},
): View => ({
  seq: 7,
  workflows: new Map([[workflow.id, workflow]]),
  stages: new Map((seed.stages ?? [stage()]).map((row) => [row.id, row])),
  agents: new Map([[agent.id, agent]]),
  runtimes: new Map([[runtime.id, runtime]]),
  projects: new Map(),
  tasks: new Map((seed.tasks ?? [task()]).map((row) => [row.id, row])),
  runs: new Map((seed.runs ?? [run()]).map((row) => [row.id, row])),
  conversations: new Map(),
  messages: new Map(),
  cards: new Map(),
  activeTaskIds: new Set(seed.active ?? []),
  threads: new Map((seed.threads ?? []).map((row) => [row.id, row])),
  taskComments: new Map(),
  reviewReports: new Map((seed.reviewReports ?? []).map((row) => [row.id, row])),
  events: new Map(),
  ruleSkips: [],
  rules: [],
  rulesVersion: 0,
  ruleSetReplacedAt: null,
  // A1：准入配置；null = 兼容模式
  authority: null,
  ruleFiredAt: new Map(),
  pluginSettings: [],
  pluginSettingsVersion: 0,
})

const rerun = (v: View, id = 'task-1'): ReturnType<typeof decide> =>
  decide(v, { type: 'task.rerun', commandId: 'c1', id }, NOW, env())

describe('kernel/decide task.rerun', () => {
  it('失败收口后原地再排一轮：run.queued 带当前阶段 / 智能体 / 运行时，轮次 +1', () => {
    const decision = rerun(view())

    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual(['run.queued'])
    const queued = decision.facts[0]?.payload as { run: RunRow }
    expect(queued.run).toMatchObject({
      purpose: 'stage',
      taskId: 'task-1',
      stageId: 'st-1',
      agentId: 'ag-1',
      runtimeId: 'rt-1',
      status: 'queued',
      turn: 2,
      cwd: '',
      access: 'edit',
    })
    expect(decision.facts[0]?.actor).toEqual({ kind: 'owner', via: 'ui' })
  })

  it('挂在有历史的线程上：续接同智能体会话，提示词带线程上下文', () => {
    const decision = rerun(
      view({
        tasks: [task({ threadId: 'th-1' })],
        runs: [run({ threadId: 'th-1', sessionId: 'sess-9' })],
        threads: [
          thread({ notes: [{ id: 'n-1', author: 'owner', text: '先说性能', at: CREATED }] }),
        ],
      }),
    )

    const queued = decision.facts[0]?.payload as { run: RunRow }
    expect(queued.run.threadId).toBe('th-1')
    expect(queued.run.resumeSessionId).toBe('sess-9')
    expect(queued.run.prompt).toContain('# 线程上下文')
    expect(queued.run.prompt).toContain('先说性能')
  })

  it('任务不存在 → not_found，不产事实', () => {
    const decision = rerun(view(), 'task-x')
    expect(decision.reject?.code).toBe('not_found')
    expect(decision.facts).toEqual([])
  })

  it('已完成的任务 → conflict；执行中 → conflict（先停止再重排）', () => {
    const completed = rerun(
      view({
        stages: [
          stage(),
          stage({ id: 'st-done', position: 9, builtin: 'done', entryMode: 'none', agentId: null }),
        ],
        tasks: [task({ currentStageId: 'st-done' })],
      }),
    )
    expect(completed.reject?.code).toBe('conflict')
    expect(completed.reject?.message).toContain('已结束')
    expect(completed.facts).toEqual([])

    const executing = rerun(view({ active: ['task-1'] }))
    expect(executing.reject?.code).toBe('conflict')
    expect(executing.reject?.message).toContain('正在执行')
    expect(executing.facts).toEqual([])
  })

  it('当前阶段不派活（user / none）→ conflict，不静默零事实', () => {
    const user = rerun(view({ stages: [stage({ entryMode: 'user', agentId: null })] }))
    expect(user.reject?.code).toBe('conflict')
    expect(user.reject?.message).toContain('不派活')

    const none = rerun(view({ stages: [stage({ entryMode: 'none', agentId: null })] }))
    expect(none.reject?.code).toBe('conflict')
    expect(none.facts).toEqual([])
  })

  it('停在已阻塞 → 重跑不受理，恢复只能人工拖回', () => {
    const blocked = stage({
      id: 'st-blocked',
      name: '已阻塞',
      position: 2,
      builtin: 'blocked',
      entryMode: 'none',
      agentId: null,
    })
    const decision = rerun(
      view({
        stages: [stage(), blocked],
        tasks: [task({ currentStageId: 'st-blocked' })],
      }),
    )
    expect(decision.reject?.code).toBe('conflict')
    expect(decision.reject?.message).toContain('不派活')
    expect(decision.facts).toEqual([])
  })

  it('阶段无效 / 没有绑定智能体 / 运行时缺失 → conflict', () => {
    const staleStage = rerun(view({ tasks: [task({ currentStageId: 'st-gone' })] }))
    expect(staleStage.reject?.code).toBe('conflict')
    expect(staleStage.reject?.message).toContain('当前阶段无效')

    const noAgent = rerun(view({ stages: [stage({ agentId: null })] }))
    expect(noAgent.reject?.code).toBe('conflict')
    expect(noAgent.reject?.message).toContain('没有可用')

    const empty = view()
    empty.runtimes.clear()
    const noRuntime = rerun(empty)
    expect(noRuntime.reject?.code).toBe('conflict')
    expect(noRuntime.reject?.message).toContain('没有可用')
    expect(noRuntime.facts).toEqual([])
  })

  it('其他工作流的阶段挂到任务上 → conflict（阶段与任务必须同工作流）', () => {
    const decision = rerun(view({ stages: [stage({ workflowId: 'wf-2' })] }))
    expect(decision.reject?.code).toBe('conflict')
    expect(decision.reject?.message).toContain('当前阶段无效')
  })

  it('任务没有当前阶段（工作流还没配阶段就建了任务）→ conflict，不猜阶段', () => {
    const decision = rerun(view({ tasks: [task({ currentStageId: null })] }))
    expect(decision.reject?.code).toBe('conflict')
    expect(decision.reject?.message).toContain('当前阶段无效')
    expect(decision.facts).toEqual([])
  })
})

/** 补回执须同阶段新开一轮 run，复用会让终态归档覆盖上一轮 output.md。 */
describe('kernel/decide task.reask', () => {
  const gateStage = (over: Partial<WorkflowStage> = {}): WorkflowStage =>
    stage({ judge: { maxFails: 2 }, acceptance: ['无 Required 问题'], ...over })

  const settledRun = (over: Partial<RunRow> = {}): RunRow =>
    run({
      status: 'succeeded',
      error: null,
      errorCode: null,
      exitCode: 0,
      sessionId: 'sess-9',
      output: '评审完了，但没写回执',
      ...over,
    })

  const gateView = (
    over: { stages?: WorkflowStage[]; runs?: RunRow[]; active?: string[] } = {},
  ): View =>
    view({
      stages: over.stages ?? [gateStage()],
      runs: over.runs ?? [settledRun()],
      active: over.active,
    })

  const reask = (v: View): ReturnType<typeof decide> =>
    decide(v, { type: 'task.reask', commandId: 'c1', id: 'task-1' }, NOW, env())

  it('停在闸门且只跑过一轮：续接同会话排一轮补回执，提示词只讲补回执', () => {
    const decision = reask(gateView())

    expect(decision.reject).toBeUndefined()
    expect(decision.facts.map((fact) => fact.type)).toEqual(['run.queued'])
    const queued = decision.facts[0]?.payload as { run: RunRow }
    expect(queued.run).toMatchObject({
      purpose: 'stage',
      taskId: 'task-1',
      stageId: 'st-1',
      agentId: 'ag-1',
      status: 'queued',
      turn: 2,
      resumeSessionId: 'sess-9',
    })
    // 提示词是专用短文本：不重发整份任务提示词，也不重新评审
    expect(queued.run.prompt).toContain('补回执')
    expect(queued.run.prompt).toContain('pass_gate')
    expect(queued.run.prompt).not.toContain('本轮任务提示词')
  })

  it('非闸门阶段 / 脚本闸门：reject（脚本结论来自退出码，补回执无意义）', () => {
    expect(reask(gateView({ stages: [stage()] })).reject?.code).toBe('conflict')
    const scriptGate = gateView({
      stages: [
        gateStage({
          entryMode: 'script',
          agentId: null,
          script: {
            runtimeId: 'rt-1',
            steps: [{ label: '', args: ['run', 'check'] }],
            cwd: null,
            env: {},
            timeoutMs: 600000,
            runAll: false,
          },
        }),
      ],
    })
    expect(reask(scriptGate).reject?.code).toBe('conflict')
  })

  it('已经补过一轮（该阶段两轮 run）：reject，交给人处理', () => {
    const twice = gateView({ runs: [settledRun(), settledRun({ id: 'run-2', turn: 2 })] })
    expect(reask(twice).reject?.code).toBe('conflict')
  })

  it('有活跃 run / 任务不是进行中：reject', () => {
    expect(reask(gateView({ active: ['task-1'] })).reject?.code).toBe('conflict')
    expect(
      reask(
        view({
          stages: [
            gateStage(),
            stage({
              id: 'st-done',
              position: 9,
              builtin: 'done',
              entryMode: 'none',
              agentId: null,
            }),
          ],
          tasks: [task({ currentStageId: 'st-done' })],
        }),
      ).reject?.code,
    ).toBe('conflict')
  })
})

describe('kernel/decide task.reask：修复阶段补评审回执', () => {
  const reviewStage = (): WorkflowStage =>
    stage({
      id: 'st-review',
      name: '评审',
      position: 0,
      exits: { errored: { do: 'goto', stageId: 'st-fix' } },
    })
  const fixStage = (): WorkflowStage =>
    stage({ id: 'st-fix', name: '修复', position: 1, exits: {} })

  const finding = (
    over: Partial<ReviewReport['findings'][number]> = {},
  ): ReviewReport['findings'][number] => ({
    id: 'run-review:1#R1',
    key: 'R1',
    severity: 'high',
    location: 'src/a.ts:64',
    claim: 'BOM 文件被判非法 JSON',
    evidence: null,
    requiredAction: '改成 utf-8-sig 后复跑',
    status: 'open',
    note: null,
    addressedByRunId: null,
    updatedAt: CREATED,
    ...over,
  })

  const report = (findings: ReviewReport['findings'] = [finding()]): ReviewReport => ({
    id: 'run-review:1',
    taskId: 'task-1',
    stageId: 'st-review',
    runId: 'run-review',
    threadId: null,
    rev: 1,
    verdict: 'fail',
    checks: [],
    findings,
    artifact: null,
    createdAt: CREATED,
    updatedAt: CREATED,
  })

  const settledFix = (over: Partial<RunRow> = {}): RunRow =>
    run({
      id: 'run-fix',
      stageId: 'st-fix',
      status: 'succeeded',
      sessionId: 'sess-9',
      error: null,
      errorCode: null,
      exitCode: 0,
      endedAt: NOW,
      ...over,
    })

  const fixView = (
    findings: ReviewReport['findings'] | null = [finding()],
    runs: RunRow[] = [settledFix()],
  ): View =>
    view({
      stages: [reviewStage(), fixStage()],
      tasks: [task({ currentStageId: 'st-fix' })],
      runs,
      reviewReports: findings === null ? [] : [report(findings)],
    })

  const reask = (v: View): ReturnType<typeof decide> =>
    decide(v, { type: 'task.reask', commandId: 'c1', id: 'task-1' }, NOW, env())

  it('有阻断项没处置：续接会话排一轮补 addresses，提示词内联清单与 finding id', () => {
    const decision = reask(fixView())

    expect(decision.reject).toBeUndefined()
    const queued = decision.facts[0]?.payload as { run: RunRow }
    expect(queued.run).toMatchObject({
      stageId: 'st-fix',
      taskId: 'task-1',
      status: 'queued',
      turn: 2,
      resumeSessionId: 'sess-9',
    })
    expect(queued.run.prompt).toContain('补回执')
    expect(queued.run.prompt).toContain('run-review:1#R1')
    expect(queued.run.prompt).toContain('checkRef')
    expect(queued.run.prompt).not.toContain('本轮任务提示词')
  })

  it('没有报告 / 只剩建议项：conflict，不猜要补什么', () => {
    expect(reask(fixView(null)).reject?.code).toBe('conflict')
    expect(reask(fixView([finding({ severity: 'medium' })])).reject?.code).toBe('conflict')
  })

  it('已经补过两轮（本阶段三份终态 run）：conflict，交人处理', () => {
    const thrice = [
      settledFix({ id: 'run-fix-0' }),
      settledFix({ id: 'run-fix-1' }),
      settledFix({ id: 'run-fix-2' }),
    ]
    expect(reask(fixView([finding()], thrice)).reject?.code).toBe('conflict')
  })

  it('评审阶段重跑：命中的报告不是本阶段的目标 → 不塞清单、不给 addresses', () => {
    const onReview = view({
      stages: [reviewStage(), fixStage()],
      tasks: [task({ currentStageId: 'st-review' })],
      runs: [settledFix({ id: 'run-review', stageId: 'st-review' })],
      reviewReports: [report([finding()])],
    })
    const decision = decide(
      onReview,
      { type: 'task.rerun', commandId: 'c1', id: 'task-1' },
      NOW,
      env(),
    )
    expect(decision.reject).toBeUndefined()
    const queued = decision.facts[0]?.payload as { run: RunRow }
    expect(queued.run.prompt).toContain('本轮任务提示词')
    expect(queued.run.prompt).not.toContain('待修复清单')
    // addresses 只可能在「上限」那句里被提到，键条目与「必须」标题都不该出现
    expect(queued.run.prompt).not.toContain('- `addresses`')
    expect(queued.run.prompt).not.toContain('必须给 addresses')
  })
})
