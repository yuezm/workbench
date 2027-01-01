// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Command } from '@workbench/protocol/commands'
import type { Input } from '@workbench/protocol/inputs'
import type {
  Agent,
  BuiltinStageKey,
  Conversation,
  Project,
  RunRow,
  Runtime,
  RuntimeProbe,
  StageInput,
  Card,
  Task,
  Workflow,
  WorkflowInput,
  WorkflowStage,
} from '@workbench/protocol/entities'
import { BUILTIN_STAGE_NAMES } from '@workbench/protocol/entities'
import type { FactPayload, FactType } from '@workbench/protocol/facts'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { HostInput } from '@workbench/protocol/inputs'
import { decide } from '@workbench/kernel/decide'
import { DEFAULT_LIMITS } from '@workbench/kernel/core/limits'
import { naturalStageLabel } from '@workbench/kernel/scopes/commands/task'
import { indexTarget, sameInstructions } from '@workbench/kernel/scopes/commands/workflow'
import {
  interruptRuleText,
  reproduceRuleText,
  outputContractText,
  taskPrompt,
} from '@workbench/kernel/scopes/prompt'
import type { Environment, FactDraft, Id, IdKind, Limits, View } from '@workbench/kernel/core/types'

const CREATED = '2026-01-01T00:00:00.000Z'
const LATER = '2026-01-02T00:00:00.000Z'
const NOW = '2026-11-04T12:00:00.000Z'
const ACTOR = { kind: 'owner', via: 'ui' } as const
const INTERRUPT = interruptRuleText(3)
const REPRODUCE = reproduceRuleText(3)
const CONTRACT = outputContractText(3)

const workflow = (over: Partial<Workflow> = {}): Workflow => ({
  id: 'wf-1',
  name: '研发',
  description: '',
  defaultTier: 'quick',
  createdAt: CREATED,
  ...over,
})

const stage = (over: Partial<WorkflowStage> = {}): WorkflowStage => ({
  id: 'st-1',
  workflowId: 'wf-1',
  name: '待办',
  position: 0,
  entryMode: 'none',
  builtin: null,
  agentId: null,
  exits: {},
  judge: null,
  handoffs: [],
  subtaskStageId: null,
  onChildrenSettled: null,
  spawnPolicy: null,
  instructions: '',
  acceptance: [],
  runTimeoutMs: null,
  notifyOnPark: false,
  minTier: 'quick',
  script: null,
  ...over,
})

const builtinStage = (
  key: BuiltinStageKey,
  position: number,
  over: Partial<WorkflowStage> = {},
): WorkflowStage =>
  stage({
    id: `bs-${key}`,
    name: BUILTIN_STAGE_NAMES[key],
    builtin: key,
    position,
    ...over,
  })

const builtinStages = (): WorkflowStage[] => [
  builtinStage('todo', 0),
  builtinStage('blocked', 1),
  builtinStage('done', 2),
  builtinStage('cancelled', 3),
]

const project = (over: Partial<Project> = {}): Project => ({
  id: 'pj-1',
  name: '工作台',
  path: 'D:/work',
  description: '',
  mainBranch: '',
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})

const agent = (over: Partial<Agent> = {}): Agent => ({
  id: 'ag-1',
  name: '实现者',
  description: '',
  runtimeId: 'rt-1',
  systemPrompt: 'sys',
  // 执行配置在智能体上（运行时只管连接）
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: CREATED,
  ...over,
})

/** 对话行（`conversations.agent_id` 是 ON DELETE RESTRICT：智能体被对话引用时不允许删） */
const conversation = (over: Partial<Conversation> = {}): Conversation => ({
  id: 'cv-1',
  title: '对话',
  agentId: 'ag-1',
  projectId: null,
  sessionId: null,
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})

const probe: RuntimeProbe = {
  state: 'ready',
  path: 'C:/bin/dsh.cmd',
  cliVersion: '1.0.0',
  protocolVersion: 1,
  pluginVersion: null,
  error: null,
  output: '',
  elapsedMs: 5,
  checkedAt: NOW,
}

const runtime = (over: Partial<Runtime> = {}): Runtime => ({
  id: 'rt-1',
  name: '本机 dsh',
  executorKey: 'dsh',
  argsTemplate: '',
  command: 'dsh',
  profile: 'multica',
  enabled: true,
  createdAt: CREATED,
  lastProbe: null,
  ...over,
})

const task = (over: Partial<Task> = {}): Task => ({
  id: 't-1',
  title: '任务',
  description: '',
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
  gateFailsByStage: {},
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})

/** 领取中的 run 行（回执链条用例的种子）。 */
const runRow = (over: Partial<RunRow> = {}): RunRow => ({
  id: 'run-1',
  purpose: 'stage',
  taskId: 't-1',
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
  status: 'running',
  prompt: 'p',
  output: '',
  error: null,
  errorCode: null,
  exitCode: null,
  sessionId: null,
  usage: null,
  durationMs: null,
  leaseId: 'run-1:1',
  attempt: 1,
  attempts: 0,
  leaseUntil: LATER,
  notBefore: null,
  deadlineAt: LATER,
  cancelRequested: false,
  deliverables: null,
  startedAt: NOW,
  endedAt: null,
  createdAt: CREATED,
  ...over,
})

/** 卡片行（卡片随运行/任务结束自动收起的用例） */
const card = (over: Partial<Card> = {}): Card => ({
  id: 'card-1',
  runId: 'run-1',
  taskId: 't-1',
  conversationId: null,
  title: '知会',
  text: '',
  kind: 'notice',
  options: [],
  key: null,
  version: 1,
  status: 'open',
  delivery: 'pending',
  deliveryRef: null,
  deliveryAttempts: 0,
  nextDeliveryAt: null,
  deliveryGivenUp: false,
  deliveryRefs: {},
  answeredByRef: null,
  optionIndex: null,
  answeredBy: null,
  answeredAt: null,
  createdAt: CREATED,
  updatedAt: CREATED,
  ...over,
})
const at = <T extends FactType>(type: T, payload: FactPayload<T>): FactDraft<T> => ({
  type,
  actor: ACTOR,
  at: NOW,
  payload,
})

interface Seed {
  workflows?: Workflow[]
  stages?: WorkflowStage[]
  agents?: Agent[]
  runtimes?: Runtime[]
  projects?: Project[]
  tasks?: Task[]
  runs?: RunRow[]
  cards?: Card[]
  threads?: ThreadRow[]
  /** 对话（删智能体时按 agentId 查引用） */
  conversations?: Conversation[]
  active?: Id[]
}

const view = (seed: Seed = {}): View => ({
  seq: 7,
  workflows: new Map((seed.workflows ?? []).map((row) => [row.id, row])),
  stages: new Map((seed.stages ?? []).map((row) => [row.id, row])),
  agents: new Map((seed.agents ?? []).map((row) => [row.id, row])),
  runtimes: new Map((seed.runtimes ?? []).map((row) => [row.id, row])),
  projects: new Map(((seed.projects ?? [project()]) as Project[]).map((row) => [row.id, row])),
  tasks: new Map((seed.tasks ?? []).map((row) => [row.id, row])),
  runs: new Map((seed.runs ?? []).map((row) => [row.id, row])),
  conversations: new Map((seed.conversations ?? []).map((row) => [row.id, row])),
  messages: new Map(),
  cards: new Map((seed.cards ?? []).map((row) => [row.id, row])),
  activeTaskIds: new Set(seed.active ?? []),
  threads: new Map((seed.threads ?? []).map((row) => [row.id, row])),
  taskComments: new Map(),
  reviewReports: new Map(),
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

/** 限制取内核契约的默认值：不 import 宿主实现，也不抄数字（抄的会漂）。 */
const LIMITS: Limits = DEFAULT_LIMITS

/** 确定性 id 生成器：每类实体独立计数，测试可断言具体 id。 */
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

/** 命令字面量入口：幂等键统一由测试补，各分支按 `type` 保留完整字段。 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type CommandDraft = DistributiveOmit<Command, 'commandId'>
const command = (base: CommandDraft): Command => ({ commandId: 'cmd-1', ...base }) as Command
/** 宿主内部输入字面量入口（回执 / 帧 / 领取等，不经 IPC）。 */
const host = (input: HostInput): Input => input

describe('kernel/decide 运行时', () => {
  it('runtime.create：契约要求执行器键与命令已确定，事实携带完整行（含 lastProbe: null）', () => {
    expect(
      decide(
        view(),
        command({
          type: 'runtime.create',
          input: { name: ' 本机 ', executorKey: 'dsh', command: ' dsh ' },
        }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [
        at('runtime.created', {
          runtime: runtime({
            id: 'runtime-new-1',
            name: '本机',
            profile: '',
            createdAt: NOW,
          }),
        }),
      ],
    })
  })

  it('runtime.create：只落连接字段；执行配置字段不属于运行时（传了也不进行）', () => {
    const decision = decide(
      view(),
      command({
        type: 'runtime.create',
        input: {
          name: 'fast',
          executorKey: 'dsh',
          command: ' dsh2 ',
          profile: ' p2 ',
          argsTemplate: '["--print"]',
          enabled: false,
          // 老契约残留 / 表单误传：运行时不再接收执行配置，落行时必须消失
          permissionMode: 'danger-full-access',
          model: 'm',
          reasoningEffort: 'high',
          env: { FOO: 'bar' },
        } as never,
      }),
      NOW,
      env(),
    )

    expect(decision).toEqual({
      facts: [
        at('runtime.created', {
          runtime: runtime({
            id: 'runtime-new-1',
            name: 'fast',
            argsTemplate: '["--print"]',
            command: 'dsh2',
            profile: 'p2',
            enabled: false,
            createdAt: NOW,
          }),
        }),
      ],
    })
    // 运行时行上不再有这些列（执行配置的归属层是智能体）
    const created = (decision.facts[0]?.payload as { runtime: Runtime }).runtime
    for (const key of ['permissionMode', 'model', 'reasoningEffort', 'env']) {
      expect(created).not.toHaveProperty(key)
    }
  })

  it('runtime.create：非法输入 reject，不抛', () => {
    const run = (input: Record<string, unknown>): unknown =>
      decide(
        view({ runtimes: [runtime()] }),
        command({
          type: 'runtime.create',
          input: { executorKey: 'dsh', command: 'dsh', ...input } as unknown as { name: string },
        }),
        NOW,
        env(),
      )

    expect(run({ name: '  ' })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '运行时名称必填' },
    })
    expect(run({ name: 'x', executorKey: '  ' })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '运行时缺少执行器键（executorKey）' },
    })
    expect(run({ name: 'x', command: '  ' })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '运行时缺少启动命令（command）' },
    })
    expect(run({ name: '本机 dsh' })).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '运行时名称已存在: 本机 dsh' },
    })
  })

  it('runtime.create：宿主未补齐 executorKey / command（字段缺省）时内核拒收', () => {
    // `RuntimeInput.executorKey/command` 是可选字段：缺省值由宿主按执行器 manifest 补齐，
    // 内核只认「已确定」，所以字段缺省必须与空串同样拒绝（不静默落一行无效配置）。
    expect(
      decide(view(), command({ type: 'runtime.create', input: { name: 'x' } }), NOW, env()),
    ).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '运行时缺少执行器键（executorKey）' },
    })
    expect(
      decide(
        view(),
        command({ type: 'runtime.create', input: { name: 'x', executorKey: 'dsh' } }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '运行时缺少启动命令（command）' },
    })
  })

  it('runtime.update：保留 createdAt 与 lastProbe，按 patch 覆盖连接字段', () => {
    const decision = decide(
      view({ runtimes: [runtime({ lastProbe: probe })] }),
      command({
        type: 'runtime.update',
        id: 'rt-1',
        patch: {
          name: ' 改名 ',
          executorKey: 'dsh',
          argsTemplate: '',
          command: ' dsh2 ',
          profile: ' p3 ',
          enabled: false,
        },
      }),
      NOW,
      env(),
    )

    expect(decision).toEqual({
      facts: [
        at('runtime.updated', {
          runtime: runtime({
            name: '改名',
            command: 'dsh2',
            profile: 'p3',
            enabled: false,
            lastProbe: probe,
          }),
        }),
      ],
    })
  })

  it('runtime.update：空名字/未给字段沿用旧值；改名撞名 reject', () => {
    const seeded = view({ runtimes: [runtime(), runtime({ id: 'rt-2', name: '另一个' })] })

    expect(
      decide(seeded, command({ type: 'runtime.update', id: 'rt-1', patch: {} }), NOW, env()),
    ).toEqual({ facts: [at('runtime.updated', { runtime: runtime() })] })

    expect(
      decide(
        seeded,
        command({ type: 'runtime.update', id: 'rt-1', patch: { name: '   ' } }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [at('runtime.updated', { runtime: runtime() })] })

    expect(
      decide(
        seeded,
        command({ type: 'runtime.update', id: 'rt-1', patch: { name: '另一个' } }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [], reject: { code: 'conflict', message: '运行时名称已存在: 另一个' } })
  })

  it('runtime.update：patch.profile 显式给出时裁剪并覆盖', () => {
    expect(
      decide(
        view({ runtimes: [runtime({ profile: 'old' })] }),
        command({ type: 'runtime.update', id: 'rt-1', patch: { profile: '  p2  ' } }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [at('runtime.updated', { runtime: runtime({ profile: 'p2' }) })] })
  })

  it('runtime.update：目标不存在与执行器键非法都 reject', () => {
    const seeded = view({ runtimes: [runtime()] })
    const run = (patch: Record<string, unknown>, id = 'rt-1'): unknown =>
      decide(seeded, command({ type: 'runtime.update', id, patch: patch as never }), NOW, env())

    expect(run({})).not.toHaveProperty('reject')
    expect(run({}, 'rt-404')).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '运行时不存在: rt-404' },
    })
    expect(run({ executorKey: '  ' })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '运行时缺少执行器键（executorKey）' },
    })
  })

  it('runtime.probed：写入完整行，lastProbe 是行的一部分', () => {
    expect(
      decide(
        view({ runtimes: [runtime()] }),
        command({ type: 'runtime.probed', id: 'rt-1', probe }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [at('runtime.probed', { runtime: runtime({ lastProbe: probe }) })] })

    expect(
      decide(view(), command({ type: 'runtime.probed', id: 'rt-404', probe }), NOW, env()),
    ).toEqual({ facts: [], reject: { code: 'not_found', message: '运行时不存在: rt-404' } })
  })

  it('runtime.remove：被智能体引用时拒绝；存在则 tombstone；不存在静默', () => {
    expect(
      decide(
        view({ runtimes: [runtime()], agents: [agent()] }),
        command({ type: 'runtime.remove', id: 'rt-1' }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '运行时被智能体引用，无法删除: rt-1' },
    })

    expect(
      decide(
        view({ runtimes: [runtime()] }),
        command({ type: 'runtime.remove', id: 'rt-1' }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [at('runtime.removed', { runtime: runtime() })] })

    expect(decide(view(), command({ type: 'runtime.remove', id: 'rt-404' }), NOW, env())).toEqual({
      facts: [],
    })
  })
})

describe('kernel/decide 智能体', () => {
  it('agent.create：默认描述/提示词为空、事实为完整行', () => {
    expect(
      decide(
        view({ runtimes: [runtime()] }),
        command({ type: 'agent.create', input: { name: ' 实现者 ', runtimeId: 'rt-1' } }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [
        at('agent.created', {
          agent: agent({ id: 'agent-new-1', name: '实现者', systemPrompt: '', createdAt: NOW }),
        }),
      ],
    })

    expect(
      decide(
        view({ runtimes: [runtime()] }),
        command({
          type: 'agent.create',
          input: {
            name: '实现者',
            description: '负责实现',
            runtimeId: 'rt-1',
            systemPrompt: '提示词',
          },
        }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [
        at('agent.created', {
          agent: agent({
            id: 'agent-new-1',
            name: '实现者',
            description: '负责实现',
            systemPrompt: '提示词',
            createdAt: NOW,
          }),
        }),
      ],
    })
  })

  it('agent.create：环境变量只收字符串值（非字符串值被丢弃）', () => {
    const decision = decide(
      view({ runtimes: [runtime()] }),
      command({
        type: 'agent.create',
        input: {
          name: 'env',
          runtimeId: 'rt-1',
          // 形状由 protocol/validate 把关；内核只防御非字符串值（脏输入不炸、也不落库）
          env: { OK: 'v', BAD: 1 } as unknown as Record<string, string>,
        },
      }),
      NOW,
      env(),
    )
    expect(decision).toEqual({
      facts: [
        at('agent.created', {
          agent: agent({
            id: 'agent-new-1',
            name: 'env',
            systemPrompt: '',
            env: { OK: 'v' },
            createdAt: NOW,
          }),
        }),
      ],
    })
  })

  it('agent.create：执行配置字段透传，权限模式按枚举落行', () => {
    const decision = decide(
      view({ runtimes: [runtime()] }),
      command({
        type: 'agent.create',
        input: {
          name: 'fast',
          runtimeId: 'rt-1',
          model: 'deepseek/v3',
          reasoningEffort: 'high',
          maxConcurrent: 3,
          permissionMode: 'danger-full-access',
          env: { FOO: 'bar' },
        },
      }),
      NOW,
      env(),
    )

    expect(decision).toEqual({
      facts: [
        at('agent.created', {
          agent: agent({
            id: 'agent-new-1',
            name: 'fast',
            systemPrompt: '',
            model: 'deepseek/v3',
            reasoningEffort: 'high',
            maxConcurrent: 3,
            permissionMode: 'danger-full-access',
            env: { FOO: 'bar' },
            createdAt: NOW,
          }),
        }),
      ],
    })
    const createdAgent = (decision.facts[0]?.payload as { agent: Agent }).agent
    expect(createdAgent.maxConcurrent).toBe(3)
    expect(createdAgent).toHaveProperty('maxConcurrent')
    expect(Object.keys(createdAgent)).toContain('maxConcurrent')
  })

  it('agent.create：名称必填、运行时必须存在、权限模式非法都 reject', () => {
    const run = (input: Record<string, unknown>): unknown =>
      decide(
        view({ runtimes: [runtime()] }),
        command({ type: 'agent.create', input: input as { name: string; runtimeId: string } }),
        NOW,
        env(),
      )

    expect(run({ name: '', runtimeId: 'rt-1' })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '智能体名称必填' },
    })
    expect(run({ name: 'a', runtimeId: 'rt-404' })).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '运行时不存在: rt-404' },
    })
    expect(run({ name: 'a', runtimeId: 'rt-1', permissionMode: 'root' })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '不支持的权限模式: root' },
    })
    expect(run({ name: 'a', runtimeId: 'rt-1', maxConcurrent: 0 })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '并发上限必须是正整数' },
    })
    expect(run({ name: 'a', runtimeId: 'rt-1', maxConcurrent: 1.5 })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '并发上限必须是正整数' },
    })
  })

  it('agent.create / update：并发上限超上限压到 8，update 不给就沿用当前值', () => {
    const created = decide(
      view({ runtimes: [runtime()] }),
      command({
        type: 'agent.create',
        input: { name: 'a', runtimeId: 'rt-1', maxConcurrent: 99 },
      }),
      NOW,
      env(),
    )
    expect((created.facts[0]?.payload as { agent: Agent }).agent.maxConcurrent).toBe(8)

    const updated = decide(
      view({ agents: [agent({ maxConcurrent: 4 })], runtimes: [runtime()] }),
      command({ type: 'agent.update', id: 'ag-1', patch: { name: '新名字' } }),
      NOW,
      env(),
    )
    expect((updated.facts[0]?.payload as { agent: Agent }).agent.maxConcurrent).toBe(4)

    const badUpdate = decide(
      view({ agents: [agent({ maxConcurrent: 4 })], runtimes: [runtime()] }),
      command({ type: 'agent.update', id: 'ag-1', patch: { maxConcurrent: 0 } }),
      NOW,
      env(),
    )
    expect(badUpdate).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '并发上限必须是正整数' },
    })
  })

  it('agent.update：patch 局部覆盖；未给 runtimeId 不校验', () => {
    const seeded = view({ agents: [agent()], runtimes: [runtime()] })

    expect(
      decide(
        seeded,
        command({
          type: 'agent.update',
          id: 'ag-1',
          patch: { name: ' 新名字 ', description: 'd2' },
        }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [
        at('agent.updated', {
          agent: agent({ name: '新名字', description: 'd2' }),
        }),
      ],
    })

    expect(
      decide(
        seeded,
        command({ type: 'agent.update', id: 'ag-1', patch: { runtimeId: '' as never } }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [at('agent.updated', { agent: agent() })] })
  })

  it('agent.update：执行配置按 patch 覆盖（模型 / 思考强度 / 权限 / 并发 / 环境）', () => {
    const decision = decide(
      view({ agents: [agent()], runtimes: [runtime()] }),
      command({
        type: 'agent.update',
        id: 'ag-1',
        patch: {
          permissionMode: 'read-only',
          model: 'deepseek/v3',
          reasoningEffort: 'low',
          maxConcurrent: 2,
          env: { BAR: 'baz' },
        },
      }),
      NOW,
      env(),
    )

    expect(decision).toEqual({
      facts: [
        at('agent.updated', {
          agent: agent({
            permissionMode: 'read-only',
            model: 'deepseek/v3',
            reasoningEffort: 'low',
            maxConcurrent: 2,
            env: { BAR: 'baz' },
          }),
        }),
      ],
    })
    const updatedRow = (decision.facts[0]?.payload as { agent: Agent }).agent
    expect(updatedRow.maxConcurrent).toBe(2)
  })

  it('agent.create / agent.update：模型 id 归一（剥 [1m]、解 %2F），非法格式拒收', () => {
    const created = decide(
      view({ runtimes: [runtime()] }),
      command({
        type: 'agent.create',
        input: {
          name: '模型',
          runtimeId: 'rt-1',
          model: ' magpie/auto%2Fdeepseek-v4.1-flash[1m] ',
        },
      }),
      NOW,
      env(),
    )
    const createdAgent = (created.facts[0]?.payload as { agent: { model: string | null } }).agent
    expect(createdAgent.model).toBe('magpie/auto/deepseek-v4.1-flash')

    const updated = decide(
      view({ agents: [agent()], runtimes: [runtime()] }),
      command({ type: 'agent.update', id: 'ag-1', patch: { model: '  ' } }),
      NOW,
      env(),
    )
    expect((updated.facts[0]?.payload as { agent: { model: string | null } }).agent.model).toBe(
      null,
    )

    const badCreate = decide(
      view({ runtimes: [runtime()] }),
      command({
        type: 'agent.create',
        input: { name: '坏模型', runtimeId: 'rt-1', model: 'nomodel' },
      }),
      NOW,
      env(),
    )
    expect(badCreate.reject?.code).toBe('invalid_input')
    expect(badCreate.reject?.message).toContain('模型格式不对')

    const badUpdate = decide(
      view({ agents: [agent()], runtimes: [runtime()] }),
      command({ type: 'agent.update', id: 'ag-1', patch: { model: 'x/' } }),
      NOW,
      env(),
    )
    expect(badUpdate.reject?.code).toBe('invalid_input')
  })

  it('agent.update：目标不存在 / 运行时不存在 / 权限模式非法都 reject', () => {
    const seeded = view({ agents: [agent()], runtimes: [runtime()] })

    expect(
      decide(seeded, command({ type: 'agent.update', id: 'ag-404', patch: {} }), NOW, env()),
    ).toEqual({ facts: [], reject: { code: 'not_found', message: '智能体不存在: ag-404' } })

    expect(
      decide(
        seeded,
        command({ type: 'agent.update', id: 'ag-1', patch: { runtimeId: 'rt-404' } }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [], reject: { code: 'not_found', message: '运行时不存在: rt-404' } })

    expect(
      decide(
        seeded,
        command({
          type: 'agent.update',
          id: 'ag-1',
          patch: { permissionMode: 'root' as never },
        }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [], reject: { code: 'invalid_input', message: '不支持的权限模式: root' } })
  })

  it('agent.remove：被阶段 / 对话引用时拒绝；存在则 tombstone；不存在静默', () => {
    expect(
      decide(
        view({ agents: [agent()], stages: [stage({ agentId: 'ag-1', entryMode: 'agent' })] }),
        command({ type: 'agent.remove', id: 'ag-1' }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [],
      reject: {
        code: 'conflict',
        message:
          '智能体被工作流阶段「待办」引用，无法删除：先到「工作流」里把这个阶段换绑到别的智能体',
      },
    })

    // 被对话引用同样拒删：`conversations.agent_id` 是外键 RESTRICT，不拦就会抛 SQLite 原始错误
    expect(
      decide(
        view({ agents: [agent()], conversations: [conversation()] }),
        command({ type: 'agent.remove', id: 'ag-1' }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [],
      reject: {
        code: 'conflict',
        message: '智能体被 1 个对话引用（含已归档），无法删除：先删除这些对话，再回来删智能体',
      },
    })

    // 已归档的对话也算引用（归档只影响列表，不解除外键）
    const archived = [conversation(), conversation({ id: 'cv-2', archivedAt: LATER })]
    expect(
      decide(
        view({ agents: [agent()], conversations: archived }),
        command({ type: 'agent.remove', id: 'ag-1' }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [],
      reject: {
        code: 'conflict',
        message: '智能体被 2 个对话引用（含已归档），无法删除：先删除这些对话，再回来删智能体',
      },
    })

    // 别的智能体的对话不算引用
    expect(
      decide(
        view({ agents: [agent()], conversations: [conversation({ agentId: 'ag-9' })] }),
        command({ type: 'agent.remove', id: 'ag-1' }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [at('agent.removed', { agent: agent() })] })

    expect(
      decide(
        view({ agents: [agent()] }),
        command({ type: 'agent.remove', id: 'ag-1' }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [at('agent.removed', { agent: agent() })] })

    expect(decide(view(), command({ type: 'agent.remove', id: 'ag-404' }), NOW, env())).toEqual({
      facts: [],
    })
  })
})

describe('kernel/decide 工作流', () => {
  it('workflow.create：阶段 id 稳定生成、下标目标解析、三种 entry_mode 全覆盖', () => {
    expect(
      decide(
        view({ agents: [agent()] }),
        command({
          type: 'workflow.create',
          input: {
            name: ' 研发 ',
            description: '描述',
            stages: [
              { name: ' 待办 ', entryMode: 'none' },
              {
                name: '实现',
                entryMode: 'agent',
                agentId: 'ag-1',
                exits: [{ on: 'done', do: 'goto', stageIndex: 2 }],
              },
              {
                name: '验收',
                entryMode: 'user',
                exits: [{ on: 'errored', do: 'goto', stageIndex: 0 }],
              },
            ],
          },
        }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [
        at('workflow.created', {
          workflow: workflow({
            id: 'workflow-new-1',
            name: '研发',
            description: '描述',
            createdAt: NOW,
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-1',
            workflowId: 'workflow-new-1',
            name: '待办',
            builtin: 'todo',
            position: 0,
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-2',
            workflowId: 'workflow-new-1',
            name: '实现',
            position: 1,
            entryMode: 'agent',
            agentId: 'ag-1',
            exits: { done: { do: 'goto', stageId: 'stage-new-3' } },
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-3',
            workflowId: 'workflow-new-1',
            name: '验收',
            position: 2,
            entryMode: 'user',
            exits: { errored: { do: 'goto', stageId: 'stage-new-1' } },
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-4',
            workflowId: 'workflow-new-1',
            name: '已阻塞',
            builtin: 'blocked',
            position: 3,
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-5',
            workflowId: 'workflow-new-1',
            name: '已完成',
            builtin: 'done',
            position: 4,
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-6',
            workflowId: 'workflow-new-1',
            name: '已取消',
            builtin: 'cancelled',
            position: 5,
          }),
        }),
      ],
    })
  })

  // 出口只剩 goto / await / close——「再来一轮」只能由人触发（拖回阶段 / 重新执行）。
  it('workflow.create：出口只落 goto / await / close（M34 移除 retry）', () => {
    const decision = decide(
      view({ agents: [agent()] }),
      command({
        type: 'workflow.create',
        input: {
          name: '返工流',
          stages: [
            {
              name: '实现',
              entryMode: 'agent',
              agentId: 'ag-1',
              exits: [{ on: 'errored', do: 'await' }],
            },
          ],
        },
      }),
      NOW,
      env(),
    )

    const created = decision.facts
      .filter((fact) => fact.type === 'stage.created')
      .map((fact) => (fact.payload as { stage: WorkflowStage }).stage)
      .find((stage) => stage.name === '实现')

    expect(created?.exits).toEqual({ errored: { do: 'await' } })
  })

  it('workflow.create：非闸门阶段配验收 → reject（文案可读）；闸门阶段配验收 → 通过', () => {
    const run = (stages: unknown): ReturnType<typeof decide> =>
      decide(
        view({ agents: [agent(), agent({ id: 'ag-2', name: '判定者' })] }),
        command({ type: 'workflow.create', input: { name: 'w', stages } as never }),
        NOW,
        env(),
      )

    expect(
      run([
        { name: '实现', entryMode: 'agent', agentId: 'ag-1', acceptance: ['pnpm check 退出码 0'] },
      ]),
    ).toEqual({
      facts: [],
      reject: {
        code: 'invalid_input',
        message: '阶段「实现」不是判定阶段：验收条目只能配在闸门阶段',
      },
    })

    const accepted = run([
      { name: '实现', entryMode: 'agent', agentId: 'ag-1' },
      {
        name: '验收',
        entryMode: 'agent',
        agentId: 'ag-2',
        judge: { maxFails: null },
        acceptance: ['pnpm check 退出码 0', '覆盖每条验收标准'],
      },
    ])
    expect(accepted.reject).toBeUndefined()
    const gate = accepted.facts
      .filter((fact) => fact.type === 'stage.created')
      .map((fact) => (fact.payload as { stage: WorkflowStage }).stage)
      .find((stage) => stage.name === '验收')
    expect(gate?.acceptance).toEqual(['pnpm check 退出码 0', '覆盖每条验收标准'])
  })

  it('workflow.create：判定者与被验阶段同一智能体 → reject', () => {
    const decision = decide(
      view({ agents: [agent()] }),
      command({
        type: 'workflow.create',
        input: {
          name: 'w',
          stages: [
            { name: '实现', entryMode: 'agent', agentId: 'ag-1' },
            {
              name: '验收',
              entryMode: 'agent',
              agentId: 'ag-1',
              judge: { maxFails: null },
              acceptance: ['pnpm check 退出码 0'],
            },
          ],
        } as never,
      }),
      NOW,
      env(),
    )

    expect(decision).toEqual({
      facts: [],
      reject: {
        code: 'invalid_input',
        message: '阶段「验收」的判定者不能与被验阶段「实现」是同一个智能体',
      },
    })
  })

  it('workflow.create：名称必填、阶段集合校验、智能体必须存在', () => {
    const run = (input: Record<string, unknown>): unknown =>
      decide(
        view({ agents: [agent()] }),
        command({ type: 'workflow.create', input: input as never }),
        NOW,
        env(),
      )

    expect(run({ name: '', stages: [{ name: 'a', entryMode: 'none' }] })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '工作流名称必填' },
    })
    expect(run({ name: 'w', stages: [] })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '工作流至少需要一个阶段' },
    })
    expect(run({ name: 'w', stages: [{ name: 's', entryMode: 'agent' }] })).toEqual({
      facts: [],
      reject: {
        code: 'invalid_input',
        message: '阶段「s」设为交给智能体时必须选择智能体',
      },
    })
    expect(
      run({ name: 'w', stages: [{ name: 's', entryMode: 'agent', agentId: 'ag-404' }] }),
    ).toEqual({ facts: [], reject: { code: 'not_found', message: '智能体不存在: ag-404' } })
  })

  it('阶段「要干什么」：新建去空白落行，只改说明也产 stage.updated（M9）', () => {
    const created = decide(
      view({ agents: [agent()] }),
      command({
        type: 'workflow.create',
        input: {
          name: 'w',
          stages: [{ name: '待办', entryMode: 'none', instructions: '  读需求  ' }],
        },
      }),
      NOW,
      env(),
    )
    expect((created.facts[1]?.payload as { stage: WorkflowStage }).stage.instructions).toBe(
      '读需求',
    )

    const updated = decide(
      view({
        workflows: [workflow()],
        stages: [stage({ id: 'st-1', instructions: '旧说明' })],
      }),
      command({
        type: 'workflow.update',
        id: 'wf-1',
        input: {
          name: '研发',
          stages: [{ id: 'st-1', name: '待办', entryMode: 'none', instructions: '新说明' }],
        },
      }),
      NOW,
      env(),
    )
    const stageFacts = updated.facts.filter((fact) => fact.type === 'stage.updated')
    expect(stageFacts).toHaveLength(1)
    expect((stageFacts[0]?.payload as { stage: WorkflowStage }).stage.instructions).toBe('新说明')

    // 说明没变（含缺省 ↔ 空串）时不产 stage.updated：避免每次保存都刷一遍阶段
    const unchanged = decide(
      view({
        workflows: [workflow()],
        stages: [builtinStage('todo', 0, { id: 'st-1', instructions: '' })],
      }),
      command({
        type: 'workflow.update',
        id: 'wf-1',
        input: { name: '研发', stages: [{ id: 'st-1', name: '待办', entryMode: 'none' }] },
      }),
      NOW,
      env(),
    )
    expect(unchanged.facts.some((fact) => fact.type === 'stage.updated')).toBe(false)
  })

  it('闸门：新增 / 改次数产 stage.updated，配置未变不产（M11）', () => {
    const update = (judge: StageInput['judge']): ReturnType<typeof decide> =>
      decide(
        view({
          agents: [agent()],
          workflows: [workflow()],
          stages: [stage({ id: 'st-1', entryMode: 'agent', agentId: 'ag-1' })],
        }),
        command({
          type: 'workflow.update',
          id: 'wf-1',
          input: {
            name: '研发',
            stages: [{ id: 'st-1', name: '待办', entryMode: 'agent', agentId: 'ag-1', judge }],
          },
        }),
        NOW,
        env(),
      )

    // 从「不是闸门」变成闸门 → 落 stage.updated
    const added = update({ maxFails: 3 })
    const addedFacts = added.facts.filter((fact) => fact.type === 'stage.updated')
    expect(addedFacts).toHaveLength(1)
    expect((addedFacts[0]?.payload as { stage: WorkflowStage }).stage.judge).toEqual({
      maxFails: 3,
    })

    // 次数从 3 改 5 → 同样落 stage.updated
    const changed = decide(
      view({
        agents: [agent()],
        workflows: [workflow()],
        stages: [
          stage({
            id: 'st-1',
            entryMode: 'agent',
            agentId: 'ag-1',
            judge: { maxFails: 3 },
            exits: {},
          }),
        ],
      }),
      command({
        type: 'workflow.update',
        id: 'wf-1',
        input: {
          name: '研发',
          stages: [
            {
              id: 'st-1',
              name: '待办',
              entryMode: 'agent',
              agentId: 'ag-1',
              judge: { maxFails: 5 },
            },
          ],
        },
      }),
      NOW,
      env(),
    )
    expect(changed.facts.some((fact) => fact.type === 'stage.updated')).toBe(true)

    // 配置逐字段相同 → 不产 stage.updated
    const same = decide(
      view({
        agents: [agent()],
        workflows: [workflow()],
        stages: [
          builtinStage('todo', 0, {
            id: 'st-1',
            entryMode: 'agent',
            agentId: 'ag-1',
            judge: { maxFails: 3 },
            exits: {},
          }),
        ],
      }),
      command({
        type: 'workflow.update',
        id: 'wf-1',
        input: {
          name: '研发',
          stages: [
            {
              id: 'st-1',
              name: '待办',
              entryMode: 'agent',
              agentId: 'ag-1',
              judge: { maxFails: 3 },
            },
          ],
        },
      }),
      NOW,
      env(),
    )
    expect(same.facts.some((fact) => fact.type === 'stage.updated')).toBe(false)
  })

  it('workflow.update：按 id 差量——保留 id 更新、新阶段新 id、缺失旧阶段 tombstone、任务按 position 重挂', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-1', position: 0, name: '待办' }),
        stage({ id: 'st-2', position: 1, name: '实现', entryMode: 'agent', agentId: 'ag-1' }),
      ],
      agents: [agent()],
      tasks: [
        task({ id: 't-1', currentStageId: 'st-1' }),
        task({ id: 't-2', currentStageId: 'st-2', createdAt: LATER }),
        task({ id: 't-3', currentStageId: null }),
      ],
    })

    expect(
      decide(
        seeded,
        command({
          type: 'workflow.update',
          id: 'wf-1',
          input: {
            name: '研发v2',
            stages: [
              {
                id: 'st-2',
                name: '实现',
                entryMode: 'agent',
                agentId: 'ag-1',
                exits: [{ on: 'errored', do: 'goto', stageIndex: 1 }],
              },
              {
                name: '验收',
                entryMode: 'user',
                exits: [{ on: 'errored', do: 'goto', stageIndex: 0 }],
              },
            ],
          },
        }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [
        at('workflow.updated', {
          workflow: workflow({ name: '研发v2' }),
        }),
        at('stage.deleted', { stage: stage({ id: 'st-1', position: 0, name: '待办' }) }),
        at('stage.updated', {
          stage: stage({
            id: 'st-2',
            position: 1,
            name: '实现',
            entryMode: 'agent',
            agentId: 'ag-1',
            exits: { errored: { do: 'goto', stageId: 'stage-new-1' } },
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-2',
            name: '待办',
            builtin: 'todo',
            position: 0,
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-1',
            position: 2,
            name: '验收',
            entryMode: 'user',
            exits: { errored: { do: 'goto', stageId: 'st-2' } },
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-3',
            name: '已阻塞',
            builtin: 'blocked',
            position: 3,
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-4',
            name: '已完成',
            builtin: 'done',
            position: 4,
          }),
        }),
        at('stage.created', {
          stage: stage({
            id: 'stage-new-5',
            name: '已取消',
            builtin: 'cancelled',
            position: 5,
          }),
        }),
        at('task.moved', {
          task: task({ id: 't-1', currentStageId: 'stage-new-2' }),
          from: 'st-1',
          to: 'stage-new-2',
        }),
      ],
    })
  })

  it('workflow.update：无 id 的提交等价整表重建，任务按旧 position 回挂', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ id: 'st-1', position: 0 }), stage({ id: 'st-2', position: 1 })],
      tasks: [
        task({ id: 't-1', currentStageId: 'st-1' }),
        task({ id: 't-2', currentStageId: 'st-2', createdAt: LATER }),
      ],
    })

    expect(
      decide(
        seeded,
        command({
          type: 'workflow.update',
          id: 'wf-1',
          input: {
            name: '研发',
            stages: [
              { name: 'A', entryMode: 'none' },
              { name: 'B', entryMode: 'none' },
            ],
          },
        }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [
        at('workflow.updated', { workflow: workflow() }),
        at('stage.deleted', { stage: stage({ id: 'st-1', position: 0 }) }),
        at('stage.deleted', { stage: stage({ id: 'st-2', position: 1 }) }),
        at('stage.created', {
          stage: stage({ id: 'stage-new-3', name: '待办', builtin: 'todo', position: 0 }),
        }),
        at('stage.created', {
          stage: stage({ id: 'stage-new-1', name: 'A', position: 1 }),
        }),
        at('stage.created', {
          stage: stage({ id: 'stage-new-2', name: 'B', position: 2 }),
        }),
        at('stage.created', {
          stage: stage({ id: 'stage-new-4', name: '已阻塞', builtin: 'blocked', position: 3 }),
        }),
        at('stage.created', {
          stage: stage({ id: 'stage-new-5', name: '已完成', builtin: 'done', position: 4 }),
        }),
        at('stage.created', {
          stage: stage({ id: 'stage-new-6', name: '已取消', builtin: 'cancelled', position: 5 }),
        }),
        at('task.moved', {
          task: task({ id: 't-1', currentStageId: 'stage-new-3' }),
          from: 'st-1',
          to: 'stage-new-3',
        }),
        at('task.moved', {
          task: task({ id: 't-2', currentStageId: 'stage-new-1', createdAt: LATER }),
          from: 'st-2',
          to: 'stage-new-1',
        }),
      ],
    })
  })

  it('workflow.update：阶段集合与名称未变时只发 workflow.updated（阶段不重建）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: builtinStages(),
    })

    expect(
      decide(
        seeded,
        command({
          type: 'workflow.update',
          id: 'wf-1',
          input: {
            name: '研发',
            stages: [
              { id: 'bs-todo', name: '待办', entryMode: 'none', builtin: 'todo' },
              { id: 'bs-blocked', name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
              { id: 'bs-done', name: '已完成', entryMode: 'none', builtin: 'done' },
              { id: 'bs-cancelled', name: '已取消', entryMode: 'none', builtin: 'cancelled' },
            ],
          },
        }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [at('workflow.updated', { workflow: workflow() })] })
  })

  it('M18 内置阶段：名称 / 类别 / 交接由内核锁定，缺的内置阶段按既有行还原', () => {
    const seeded = view({ workflows: [workflow()], stages: builtinStages() })
    const update = (stages: StageInput[]): ReturnType<typeof decide> =>
      decide(
        seeded,
        command({ type: 'workflow.update', id: 'wf-1', input: { name: '研发', stages } }),
        NOW,
        env(),
      )

    expect(update([{ id: 'bs-todo', name: '待办', entryMode: 'none', builtin: 'done' }])).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '阶段「待办」是内置阶段，类别不可修改' },
    })
    expect(update([{ id: 'bs-done', name: '验收', entryMode: 'none' }])).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '内置阶段「已完成」不可改名' },
    })
    expect(
      update([
        {
          id: 'bs-cancelled',
          name: '已取消',
          entryMode: 'none',
          handoffs: [{ on: 'done', workflowId: 'wf-2', stageId: null }],
        },
      ]),
    ).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '内置阶段「已取消」不允许派单' },
    })
    // 只提交「待办」：另外三条内置阶段按既有行还原，位置不变 → 只有 workflow.updated
    expect(update([{ id: 'bs-todo', name: '待办', entryMode: 'none', builtin: 'todo' }])).toEqual({
      facts: [at('workflow.updated', { workflow: workflow() })],
    })
  })

  it('M18 内置阶段：新建时缺的内置阶段按默认值补齐、禁止改名与终态交接', () => {
    const create = (stages: StageInput[]): ReturnType<typeof decide> =>
      decide(
        view({ agents: [agent()] }),
        command({ type: 'workflow.create', input: { name: 'w', stages } }),
        NOW,
        env(),
      )

    expect(create([{ name: '待办', entryMode: 'none', builtin: 'done' }])).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '内置阶段名称固定为「已完成」' },
    })
    expect(
      create([
        {
          name: '已完成',
          entryMode: 'none',
          handoffs: [{ on: 'done', workflowId: 'wf-1', stageId: null }],
        },
      ]),
    ).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '内置阶段「已完成」不允许派单' },
    })
    const created = create([{ name: '开发', entryMode: 'agent', agentId: 'ag-1' }])
    expect(created.facts.map((fact) => fact.type)).toEqual([
      'workflow.created',
      'stage.created',
      'stage.created',
      'stage.created',
      'stage.created',
      'stage.created',
    ])
    const rows = created.facts
      .filter((fact) => fact.type === 'stage.created')
      .map((fact) => (fact.payload as { stage: WorkflowStage }).stage)
    expect(rows.map((row) => [row.name, row.builtin ?? null, row.position])).toEqual([
      ['待办', 'todo', 0],
      ['开发', null, 1],
      ['已阻塞', 'blocked', 2],
      ['已完成', 'done', 3],
      ['已取消', 'cancelled', 4],
    ])
  })

  it('workflow.update：非法输入与守卫（名称/阶段/存在性/活跃 run/智能体/阶段 id）', () => {
    const seed: Seed = {
      workflows: [workflow()],
      stages: [stage({ id: 'st-1', name: '开发' })],
      agents: [agent()],
      tasks: [task({ id: 't-1' })],
    }
    const seeded = view(seed)
    const validStages: StageInput[] = [{ id: 'st-1', name: '开发', entryMode: 'none' }]
    const run = (over: Record<string, unknown>, target = seeded): unknown =>
      decide(
        target,
        command({
          type: 'workflow.update',
          id: 'wf-1',
          input: { name: '研发', stages: validStages, ...over },
        }),
        NOW,
        env(),
      )

    expect(run({ name: '' })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '工作流名称必填' },
    })
    expect(run({ stages: [] })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '工作流至少需要一个阶段' },
    })
    expect(
      decide(
        view({ workflows: [], stages: [stage()] }),
        command({
          type: 'workflow.update',
          id: 'wf-404',
          input: { name: 'x', stages: [{ name: 'a', entryMode: 'none' }] },
        }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [], reject: { code: 'not_found', message: '工作流不存在: wf-404' } })
    expect(run({}, view({ ...seed, active: ['t-1'] }))).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '工作流有执行中的任务，无法修改阶段: wf-1' },
    })
    expect(
      decide(
        seeded,
        command({
          type: 'workflow.update',
          id: 'wf-1',
          input: { name: 'x', stages: [{ name: 'a', entryMode: 'agent', agentId: 'ag-404' }] },
        }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [], reject: { code: 'not_found', message: '智能体不存在: ag-404' } })
    expect(
      run({
        stages: [
          { id: 'st-1', name: 'a', entryMode: 'none' },
          { id: 'st-1', name: 'b', entryMode: 'none' },
        ],
      }),
    ).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '阶段 id 重复: st-1' },
    })
    expect(run({ stages: [{ id: 'st-404', name: 'a', entryMode: 'none' }] })).toEqual({
      facts: [],
      reject: {
        code: 'conflict',
        message: '阶段「a」已不存在（st-404），工作流可能已在别处被修改',
      },
    })
  })

  it('workflow.remove：级联发 stage/task tombstone（不依赖 SQL 级联）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ id: 'st-1', position: 0 }), stage({ id: 'st-2', position: 1 })],
      tasks: [
        task({ id: 't-1', currentStageId: 'st-2', createdAt: LATER }),
        task({ id: 't-2', currentStageId: 'st-1' }),
      ],
    })

    expect(decide(seeded, command({ type: 'workflow.remove', id: 'wf-1' }), NOW, env())).toEqual({
      facts: [
        at('workflow.removed', { workflow: workflow() }),
        at('stage.deleted', { stage: stage({ id: 'st-1', position: 0 }) }),
        at('stage.deleted', { stage: stage({ id: 'st-2', position: 1 }) }),
        at('task.removed', { task: task({ id: 't-2', currentStageId: 'st-1' }) }),
        at('task.removed', {
          task: task({ id: 't-1', currentStageId: 'st-2', createdAt: LATER }),
        }),
      ],
    })

    expect(decide(view(), command({ type: 'workflow.remove', id: 'wf-404' }), NOW, env())).toEqual({
      facts: [],
    })
  })
})

describe('kernel/decide 任务', () => {
  /** 手工建任务现在自带隐式线程：三条事实的固定前缀。 */
  const IMPLICIT_THREAD_FACTS = ['thread.opened', 'thread.task_attached', 'task.created']

  const createdTaskOf = (decision: { facts: FactDraft[] }) => {
    const fact = decision.facts.find((item) => item.type === 'task.created')
    expect(fact, '应产 task.created').toBeDefined()
    return (fact?.payload as { task: Task }).task
  }
  const openedThreadOf = (decision: { facts: FactDraft[] }) => {
    const fact = decision.facts.find((item) => item.type === 'thread.opened')
    expect(fact, '应产 thread.opened').toBeDefined()
    return (fact?.payload as { thread: ThreadRow }).thread
  }

  it('task.create：默认进首阶段（按 position），空 stageId 走缺省', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ id: 'st-2', position: 1 }), stage({ id: 'st-1', position: 0 })],
    })

    const first = decide(
      seeded,
      command({
        type: 'task.create',
        input: { title: ' 写计划 ', workflowId: 'wf-1', projectId: 'pj-1' },
      }),
      NOW,
      env(),
    )
    expect(first.facts.map((fact) => fact.type)).toEqual(IMPLICIT_THREAD_FACTS)
    expect(createdTaskOf(first)).toMatchObject({
      id: 'task-new-1',
      title: '写计划',
      currentStageId: 'st-1',
      threadId: 'thread-new-1',
      parentTaskId: null,
      createdAt: NOW,
      updatedAt: NOW,
    })
    expect(openedThreadOf(first)).toMatchObject({
      id: 'thread-new-1',
      source: 'manual',
      externalRef: null,
      title: '写计划',
      status: 'open',
      taskIds: [],
      rootTaskIds: [],
    })

    const second = decide(
      seeded,
      command({
        type: 'task.create',
        input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1', stageId: 'st-2' },
      }),
      NOW,
      env(),
    )
    expect(createdTaskOf(second)).toMatchObject({
      currentStageId: 'st-2',
      threadId: 'thread-new-1',
    })

    const blank = decide(
      seeded,
      command({
        type: 'task.create',
        input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1', stageId: '' },
      }),
      NOW,
      env(),
    )
    expect(createdTaskOf(blank)).toMatchObject({ currentStageId: 'st-1' })
  })

  it('task.create：工作流没有任何阶段时 currentStageId 落 null', () => {
    const decision = decide(
      view({ workflows: [workflow()] }),
      command({
        type: 'task.create',
        input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1' },
      }),
      NOW,
      env(),
    )
    expect(decision.facts.map((fact) => fact.type)).toEqual(IMPLICIT_THREAD_FACTS)
    expect(createdTaskOf(decision)).toMatchObject({ currentStageId: null })
  })

  it('task.create：标题必填、工作流必须存在、起始阶段必须属于该工作流', () => {
    const seeded = view({
      workflows: [workflow(), workflow({ id: 'wf-2' })],
      stages: [stage({ id: 'st-1' }), stage({ id: 'st-9', workflowId: 'wf-2' })],
    })
    const run = (input: Record<string, unknown>): unknown =>
      decide(seeded, command({ type: 'task.create', input: input as never }), NOW, env())

    expect(run({ title: ' ', workflowId: 'wf-1', projectId: 'pj-1' })).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '任务标题必填' },
    })
    expect(run({ title: 't', workflowId: 'wf-404' })).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '工作流不存在: wf-404' },
    })
    expect(run({ title: 't', workflowId: 'wf-1', projectId: 'pj-1', stageId: 'st-9' })).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '起始阶段不属于该工作流: st-9' },
    })
  })

  it('task.move：落点即目标，from/to 进事实，updatedAt 刷新', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-1', position: 0 }),
        stage({ id: 'st-2', position: 1, entryMode: 'agent', agentId: 'ag-1' }),
      ],
      agents: [agent()],
      tasks: [task({ id: 't-1' })],
    })

    expect(
      decide(seeded, command({ type: 'task.move', id: 't-1', stageId: 'st-2' }), NOW, env()),
    ).toEqual({
      facts: [
        at('task.moved', {
          task: task({ id: 't-1', currentStageId: 'st-2', updatedAt: NOW }),
          from: 'st-1',
          to: 'st-2',
        }),
      ],
    })
  })

  it('task.move：从已阻塞拖回原阶段清空闸门预算并触发进入效果', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-1', position: 0, name: '实现', entryMode: 'agent', agentId: 'ag-1' }),
        builtinStage('blocked', 1),
      ],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [
        task({
          id: 't-1',
          currentStageId: 'bs-blocked',
          gateFailsByStage: { 'st-1': 2, other: 1 },
        }),
      ],
    })

    const decision = decide(
      seeded,
      command({ type: 'task.move', id: 't-1', stageId: 'st-1' }),
      NOW,
      env(),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'task.moved',
      'run.queued',
      'task.comment_added',
    ])
    const moved = decision.facts[0]?.payload as { task: Task }
    expect(moved.task).toMatchObject({
      currentStageId: 'st-1',
      gateFailsByStage: {},
      updatedAt: NOW,
    })
    const queued = decision.facts[1]?.payload as { run: RunRow }
    expect(queued.run).toMatchObject({ stageId: 'st-1', taskId: 't-1', status: 'queued' })
  })

  it('task.move：拖到当前阶段原地零效果（单条事实 from=to，不产其它事实）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ id: 'st-1' })],
      tasks: [task({ id: 't-1' })],
    })

    expect(
      decide(seeded, command({ type: 'task.move', id: 't-1', stageId: 'st-1' }), NOW, env()),
    ).toEqual({
      facts: [
        at('task.moved', {
          task: task({ id: 't-1', updatedAt: NOW }),
          from: 'st-1',
          to: 'st-1',
        }),
      ],
    })
  })

  it('task.move：归档过的任务照常改阶段（M53：归档不拦业务，标记原样保留）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ id: 'st-1', position: 0 }), stage({ id: 'st-2', position: 1 })],
      tasks: [task({ id: 't-1', archivedAt: 'archived-at' })],
    })

    expect(
      decide(seeded, command({ type: 'task.move', id: 't-1', stageId: 'st-2' }), NOW, env()),
    ).toEqual({
      facts: [
        at('task.moved', {
          task: task({
            id: 't-1',
            currentStageId: 'st-2',
            archivedAt: 'archived-at',
            updatedAt: NOW,
          }),
          from: 'st-1',
          to: 'st-2',
        }),
      ],
    })
  })

  it('task.move：任务/工作流不存在、当前阶段无效、执行中、目标阶段无效都 reject', () => {
    const other = stage({ id: 'st-9', workflowId: 'wf-2' })
    const seed: Seed = {
      workflows: [workflow(), workflow({ id: 'wf-2' })],
      stages: [stage({ id: 'st-1', position: 0 }), other],
      tasks: [task({ id: 't-1' }), task({ id: 't-2', currentStageId: null, createdAt: LATER })],
    }
    const seeded = view(seed)
    const run = (id: string, stageId: string, target = seeded): unknown =>
      decide(target, command({ type: 'task.move', id, stageId }), NOW, env())

    expect(run('t-404', 'st-1')).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '任务不存在: t-404' },
    })
    expect(run('t-2', 'st-1')).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '任务当前阶段无效' },
    })
    expect(run('t-1', 'st-1', view({ ...seed, active: ['t-1'] }))).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '执行中的阶段不能拖动' },
    })
    expect(run('t-1', 'st-9')).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '目标阶段无效: st-9' },
    })
    expect(
      decide(
        view({ workflows: [workflow()], stages: [stage()], tasks: [task({ id: 't-1' })] }),
        command({ type: 'task.move', id: 't-1', stageId: 'st-1' }),
        NOW,
        env(),
      ),
    ).not.toHaveProperty('reject')
    expect(
      decide(
        view({ workflows: [], stages: [stage()], tasks: [task({ workflowId: 'wf-404' })] }),
        command({ type: 'task.move', id: 't-1', stageId: 'st-1' }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [], reject: { code: 'not_found', message: '工作流不存在: wf-404' } })
  })

  it('task.archive：只写 archivedAt 并刷新 updatedAt；已是归档态时零事实（幂等）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ id: 'st-1' })],
      tasks: [
        task({ id: 't-1' }),
        task({ id: 't-2', archivedAt: 'archived-at', createdAt: LATER }),
      ],
    })

    expect(decide(seeded, command({ type: 'task.archive', id: 't-1' }), NOW, env())).toEqual({
      facts: [at('task.archived', { task: task({ id: 't-1', archivedAt: NOW, updatedAt: NOW }) })],
    })

    // 已经归档过：不重复产事实（可逆，取消归档走 archived:false）
    expect(decide(seeded, command({ type: 'task.archive', id: 't-2' }), NOW, env())).toEqual({
      facts: [],
    })

    // 取消归档：`archived: false` 只把 archivedAt 清回 null（可逆，UI 的「取消归档」靠这条）
    expect(
      decide(seeded, command({ type: 'task.archive', id: 't-2', archived: false }), NOW, env()),
    ).toEqual({
      facts: [
        at('task.archived', {
          task: task({ id: 't-2', archivedAt: null, createdAt: LATER, updatedAt: NOW }),
        }),
      ],
    })

    // 本来就没归档：取消归档零事实（同一方向上的幂等）
    expect(
      decide(seeded, command({ type: 'task.archive', id: 't-1', archived: false }), NOW, env()),
    ).toEqual({ facts: [] })
  })

  it('task.archive：任务不存在 / 执行中都 reject（M53：归档不看阶段与工作流）', () => {
    const seed: Seed = {
      workflows: [workflow()],
      stages: [stage({ id: 'st-1' })],
      tasks: [task({ id: 't-1' }), task({ id: 't-2', currentStageId: null, createdAt: LATER })],
    }

    expect(decide(view(), command({ type: 'task.archive', id: 't-404' }), NOW, env())).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '任务不存在: t-404' },
    })
    // 阶段缺失也能归档：归档只写一个时刻
    expect(decide(view(seed), command({ type: 'task.archive', id: 't-2' }), NOW, env())).toEqual({
      facts: [
        at('task.archived', {
          task: task({
            id: 't-2',
            currentStageId: null,
            createdAt: LATER,
            archivedAt: NOW,
            updatedAt: NOW,
          }),
        }),
      ],
    })
    expect(
      decide(
        view({ ...seed, active: ['t-1'] }),
        command({ type: 'task.archive', id: 't-1' }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [], reject: { code: 'conflict', message: '执行中的阶段不能归档' } })
  })

  it('task.stop：活跃 run 逐条请求取消，终态与已请求的跳过；任务行不动', () => {
    const seeded = view({
      tasks: [task({ id: 't-1' })],
      runs: [
        runRow({ id: 'run-q', status: 'queued', queueSeq: 1 }),
        runRow({ id: 'run-r', status: 'running', queueSeq: 2 }),
        runRow({ id: 'run-w', status: 'waiting', queueSeq: 3 }),
        runRow({ id: 'run-done', status: 'succeeded', queueSeq: 4 }),
        runRow({ id: 'run-c', status: 'running', queueSeq: 5, cancelRequested: true }),
      ],
    })

    expect(decide(seeded, command({ type: 'task.stop', id: 't-1' }), NOW, env())).toEqual({
      facts: [
        at('run.cancel_requested', {
          run: runRow({ id: 'run-q', status: 'queued', queueSeq: 1, cancelRequested: true }),
          by: 'owner',
        }),
        at('run.cancel_requested', {
          run: runRow({ id: 'run-r', status: 'running', queueSeq: 2, cancelRequested: true }),
          by: 'owner',
        }),
        at('run.cancel_requested', {
          run: runRow({ id: 'run-w', status: 'waiting', queueSeq: 3, cancelRequested: true }),
          by: 'owner',
        }),
      ],
    })
  })

  it('task.stop：任务不存在 reject；没有活跃 run 零事实（重复点幂等）', () => {
    expect(decide(view(), command({ type: 'task.stop', id: 't-404' }), NOW, env())).toEqual({
      facts: [],
      reject: { code: 'not_found', message: '任务不存在: t-404' },
    })
    expect(
      decide(
        view({
          tasks: [task({ id: 't-1' })],
          runs: [runRow({ id: 'run-done', status: 'failed' })],
        }),
        command({ type: 'task.stop', id: 't-1' }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [] })
  })

  it('移到「已完成」：任务名下还 open 的卡随任务一起收起（reason=cancelled，别的任务/已答的卡不动）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-1' }),
        stage({ id: 'st-done', position: 9, builtin: 'done', entryMode: 'none', agentId: null }),
      ],
      tasks: [task({ id: 't-1' }), task({ id: 't-2', createdAt: LATER })],
      cards: [
        card({ id: 'card-1', runId: 'run-1', taskId: 't-1', kind: 'ask' }),
        card({ id: 'card-2', runId: 'run-9', taskId: 't-9', createdAt: LATER }),
        card({ id: 'card-3', runId: 'run-1', taskId: 't-1', status: 'answered', createdAt: LATER }),
      ],
    })

    const decision = decide(
      seeded,
      command({ type: 'task.move', id: 't-1', stageId: 'st-done' }),
      NOW,
      env(),
    )
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'task.moved',
      'task.finished',
      'card.resolved',
    ])
    const resolved = decision.facts[2]?.payload as { card: Card; reason: string }
    expect(resolved.card.id).toBe('card-1')
    expect(resolved.card.status).toBe('resolved')
    expect(resolved.card.updatedAt).toBe(NOW)
    expect(resolved.reason).toBe('cancelled')
    // 同一批的完成事实带 outcome：完成与否由阶段类别区分，归档不再承担这个信息
    expect((decision.facts[1]?.payload as { outcome: string }).outcome).toBe('done')
  })

  it('移到「已取消」：task.finished 带 outcome=cancelled，线程按结束归档（M53）', () => {
    const thread: ThreadRow = {
      id: 'th-1',
      source: 'manual',
      externalRef: null,
      title: '话题',
      status: 'open',
      taskIds: ['t-1'],
      rootTaskIds: ['t-1'],
      concurrency: 1,
      notesVersion: 0,
      notes: [],
      events: [],
      lastActivityAt: CREATED,
      createdAt: CREATED,
    }
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-1' }),
        stage({
          id: 'st-cancelled',
          position: 8,
          builtin: 'cancelled',
          entryMode: 'none',
          agentId: null,
        }),
      ],
      tasks: [task({ id: 't-1', threadId: 'th-1' })],
      threads: [thread],
    })

    const decision = decide(
      seeded,
      command({ type: 'task.move', id: 't-1', stageId: 'st-cancelled' }),
      NOW,
      env(),
    )
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'task.moved',
      'task.comment_added',
      'task.finished',
      'thread.closed',
    ])
    const finished = decision.facts[2]?.payload as { outcome: string; task: Task }
    // 「已取消」也是「结束」，但口径必须分清：取消不能当完成
    expect(finished.outcome).toBe('cancelled')
    expect(finished.task.currentStageId).toBe('st-cancelled')
    expect(finished.task.archivedAt).toBeNull()
    expect(decision.facts[3]?.payload).toMatchObject({ reason: 'all-tasks-done' })
  })

  it('子任务移到「已取消」也算结束：父任务照常 rollup（M53）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-1', entryMode: 'none', agentId: null }),
        stage({
          id: 'st-cancelled',
          position: 8,
          builtin: 'cancelled',
          entryMode: 'none',
          agentId: null,
        }),
      ],
      tasks: [
        task({ id: 't-parent' }),
        task({ id: 't-child', parentTaskId: 't-parent', createdAt: LATER }),
      ],
    })

    const decision = decide(
      seeded,
      command({ type: 'task.move', id: 't-child', stageId: 'st-cancelled' }),
      NOW,
      env(),
    )
    // 人工跳转留痕在前（已取消不是「待办」的自然去向），随后是完成事实与父任务 rollup
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'task.moved',
      'task.comment_added',
      'task.finished',
      'task.children_settled',
      'task.comment_added',
    ])
    expect((decision.facts[3]?.payload as { action: string }).action).toBe('notify')
    // 取消的子任务也算「结束」——rollup 认的是阶段语义，不是「做成没做成」
    const comment = (decision.facts[1]?.payload as { comment: { author: string; text: string } })
      .comment
    expect(comment.author).toBe('system')
    expect(comment.text).toContain('人工跳转')
  })

  it('run.host_settled(cancelled)：该 run 还 open 的 ask 卡一并收起，知会卡保留', () => {
    const seeded = view({
      runs: [runRow({ id: 'run-1', status: 'running' })],
      cards: [
        card({ id: 'card-1', runId: 'run-1', taskId: 't-9', kind: 'ask' }),
        card({ id: 'card-n', runId: 'run-1', taskId: 't-9', kind: 'notice' }),
      ],
    })

    const decision = decide(
      seeded,
      { type: 'run.host_settled', runId: 'run-1', status: 'cancelled' },
      NOW,
      env(),
    )
    expect(decision.facts.map((fact) => fact.type)).toEqual(['run.cancelled', 'card.resolved'])
  })
  it('task.remove：tombstone；不存在静默', () => {
    expect(
      decide(
        view({ tasks: [task({ id: 't-1' })] }),
        command({ type: 'task.remove', id: 't-1' }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [at('task.removed', { task: task({ id: 't-1' }) })] })

    expect(decide(view(), command({ type: 'task.remove', id: 't-404' }), NOW, env())).toEqual({
      facts: [],
    })
  })

  it('task.remove：同 queueSeq / createdAt 的 run 按 id 排序删除（D13 事实序稳定）', () => {
    const result = decide(
      view({
        tasks: [task({ id: 't-1' })],
        runs: [
          runRow({ id: 'run-b', queueSeq: 1, createdAt: CREATED }),
          runRow({ id: 'run-a', queueSeq: 1, createdAt: CREATED }),
        ],
      }),
      command({ type: 'task.remove', id: 't-1' }),
      NOW,
      env(),
    )

    expect(result.facts.map((fact) => fact.type)).toEqual([
      'run.removed',
      'run.removed',
      'task.removed',
    ])
    expect(
      result.facts.slice(0, 2).map((fact) => (fact.payload as { runId: string }).runId),
    ).toEqual(['run-a', 'run-b'])
  })
})

describe('kernel/decide 进入效果（run.queued）', () => {
  /** agent 阶段 + 智能体 + 运行时齐全的种子。 */
  const agentView = (over: Partial<Seed> = {}): View =>
    view({
      workflows: [workflow()],
      stages: [stage({ id: 'st-1', entryMode: 'agent', agentId: 'ag-1' })],
      agents: [agent()],
      runtimes: [runtime()],
      ...over,
    })

  const entryRun = (facts: FactDraft[], id = 'run-new-1') => {
    const fact = facts.find((item) => item.type === 'run.queued')
    expect(fact, '应产 run.queued').toBeDefined()
    const run = (fact?.payload as { run: RunRow }).run
    expect(run.id).toBe(id)
    return run
  }

  it('task.create 进 agent 阶段：同批产 run.queued，行字段与提示词逐字正确', () => {
    const decision = decide(
      agentView(),
      command({
        type: 'task.create',
        input: { title: '写计划', workflowId: 'wf-1', projectId: 'pj-1' },
      }),
      NOW,
      env(),
    )
    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'thread.opened',
      'thread.task_attached',
      'task.created',
      'run.queued',
    ])
    const run = entryRun(decision.facts)
    expect(run).toEqual({
      id: 'run-new-1',
      purpose: 'stage',
      taskId: 'task-new-1',
      conversationId: null,
      stageId: 'st-1',
      agentId: 'ag-1',
      script: null,
      runtimeId: 'rt-1',
      ruleId: null,
      rulesVersion: 0,
      executorKey: 'dsh',
      threadId: 'thread-new-1',
      cwd: 'D:/work',
      access: 'edit',
      skill: null,
      promptRef: null,
      eventIds: [],
      hops: 0,
      turn: 1,
      resumeSessionId: null,
      threadContextRef: null,
      queueSeq: 0,
      status: 'queued',
      prompt: `# 本轮任务提示词\n\n## Instructions\n\nsys\n\n## 任务：写计划\n\n## 阶段：待办\n\n${CONTRACT}\n\n${REPRODUCE}\n\n${INTERRUPT}`,
      output: '',
      error: null,
      errorCode: null,
      exitCode: null,
      sessionId: null,
      usage: null,
      durationMs: null,
      leaseId: null,
      attempt: 0,
      attempts: 0,
      leaseUntil: null,
      notBefore: null,
      deadlineAt: null,
      cancelRequested: false,
      deliverables: null,
      startedAt: null,
      endedAt: null,
      createdAt: NOW,
    })
  })

  it('user / none 入口：只建任务，不产 run.queued', () => {
    for (const entryMode of ['user', 'none'] as const) {
      const decision = decide(
        agentView({ stages: [stage({ id: 'st-1', entryMode })] }),
        command({
          type: 'task.create',
          input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1' },
        }),
        NOW,
        env(),
      )
      expect(decision.facts.map((fact) => fact.type)).toEqual([
        'thread.opened',
        'thread.task_attached',
        'task.created',
      ])
    }
  })

  it('缺智能体 / 缺运行时：只建任务，不产 run.queued', () => {
    const missingAgent = decide(
      agentView({ agents: [] }),
      command({
        type: 'task.create',
        input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1' },
      }),
      NOW,
      env(),
    )
    expect(missingAgent.facts.map((fact) => fact.type)).toEqual([
      'thread.opened',
      'thread.task_attached',
      'task.created',
    ])

    const missingRuntime = decide(
      agentView({ runtimes: [] }),
      command({
        type: 'task.create',
        input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1' },
      }),
      NOW,
      env(),
    )
    expect(missingRuntime.facts.map((fact) => fact.type)).toEqual([
      'thread.opened',
      'thread.task_attached',
      'task.created',
    ])

    const noAgentBound = decide(
      agentView({ stages: [stage({ id: 'st-1', entryMode: 'agent', agentId: null })] }),
      command({
        type: 'task.create',
        input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1' },
      }),
      NOW,
      env(),
    )
    expect(noAgentBound.facts.map((fact) => fact.type)).toEqual([
      'thread.opened',
      'thread.task_attached',
      'task.created',
    ])
  })

  it('脚本阶段进入：run.queued 带脚本快照、无智能体、access=full、提示词只有资料（M40）', () => {
    const script = {
      runtimeId: 'rt-1',
      steps: [{ label: '门禁', args: ['check'], acceptance: 1 }],
      cwd: 'C:/scripts',
      env: { CI: '1' },
      timeoutMs: 600_000,
    }
    const view = agentView({
      stages: [
        stage({
          id: 'st-1',
          name: '自测',
          entryMode: 'script',
          agentId: null,
          script,
          instructions: '先跑门禁',
          judge: { maxFails: null },
          acceptance: ['pnpm check 退出码 0'],
        }),
      ],
    })
    const decision = decide(
      view,
      command({
        type: 'task.create',
        input: {
          title: '写计划',
          description: '先跑门禁再评审',
          workflowId: 'wf-1',
          projectId: 'pj-1',
        },
      }),
      NOW,
      env(),
    )
    const run = entryRun(decision.facts)
    expect(run.agentId).toBeNull()
    expect(run.script).toEqual(script)
    expect(run.runtimeId).toBe('rt-1')
    // 脚本轮没有会话、权限恒为 full、工作目录取项目文件夹（优先于脚本自己的 cwd）
    expect(run.resumeSessionId).toBeNull()
    expect(run.access).toBe('full')
    expect(run.cwd).toBe('D:/work')
    // 提示词只有资料：任务 / 阶段 / 阶段说明 / 验收条目
    expect(run.prompt).toContain('# 任务\n写计划')
    expect(run.prompt).toContain('先跑门禁再评审')
    expect(run.prompt).toContain('# 阶段\n自测')
    expect(run.prompt).toContain('先跑门禁')
    expect(run.prompt).toContain('1. pnpm check 退出码 0')
    expect(run.prompt).not.toContain('sys')
  })

  it('脚本阶段缺配置 / 缺运行时 / 任务没有工作区：零 run 或回落脚本工作目录（M40）', () => {
    const script = {
      runtimeId: 'rt-1',
      steps: [{ label: '', args: ['check'] }],
      cwd: 'C:/scripts',
      env: {},
      timeoutMs: null,
    }
    const create = (over: Parameters<typeof agentView>[0]) =>
      decide(
        agentView(over),
        command({
          type: 'task.create',
          input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1' },
        }),
        NOW,
        env(),
      )
    // 脚本阶段没配脚本：不派活（校验会挡，这里直接喂脏数据）
    expect(
      create({
        stages: [stage({ id: 'st-1', entryMode: 'script', agentId: null, script: null })],
      }).facts.map((fact) => fact.type),
    ).toEqual(['thread.opened', 'thread.task_attached', 'task.created'])
    // 脚本引用的运行时不存在：零 run
    expect(
      create({
        stages: [stage({ id: 'st-1', entryMode: 'script', agentId: null, script })],
        runtimes: [],
      }).facts.map((fact) => fact.type),
    ).toEqual(['thread.opened', 'thread.task_attached', 'task.created'])
  })

  it('脚本阶段任务没有项目时用脚本自己的工作目录（M40）', () => {
    const script = {
      runtimeId: 'rt-1',
      steps: [{ label: '', args: [] }],
      cwd: 'C:/scripts',
      env: {},
      timeoutMs: null,
    }
    const decision = decide(
      agentView({
        stages: [stage({ id: 'st-1', entryMode: 'script', agentId: null, script })],
      }),
      command({
        type: 'task.create',
        input: { title: 't', workflowId: 'wf-1' },
      }),
      NOW,
      env(),
    )
    // 没有项目 → 用脚本自己配的工作目录
    expect(entryRun(decision.facts).cwd).toBe('C:/scripts')
  })

  it('权限模式映射到 access：read-only→read、workspace-write→edit、danger-full-access→full', () => {
    const cases = [
      ['read-only', 'read'],
      ['workspace-write', 'edit'],
      ['danger-full-access', 'full'],
    ] as const
    for (const [permissionMode, access] of cases) {
      const decision = decide(
        agentView({ agents: [agent({ permissionMode })] }),
        command({
          type: 'task.create',
          input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1' },
        }),
        NOW,
        env(),
      )
      expect(entryRun(decision.facts).access).toBe(access)
    }
  })

  it('task.move 进 agent 阶段：任务事实 + run.queued（提示词用目标阶段名）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-1', position: 0 }),
        stage({ id: 'st-2', position: 1, name: '实现', entryMode: 'agent', agentId: 'ag-1' }),
      ],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [task({ id: 't-1' })],
    })

    const decision = decide(
      seeded,
      command({ type: 'task.move', id: 't-1', stageId: 'st-2' }),
      NOW,
      env(),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual(['task.moved', 'run.queued'])
    const run = entryRun(decision.facts)
    expect(run).toMatchObject({
      taskId: 't-1',
      stageId: 'st-2',
      agentId: 'ag-1',
      runtimeId: 'rt-1',
      status: 'queued',
      turn: 1,
      attempt: 0,
      queueSeq: 0,
    })
    expect(run.prompt).toBe(
      `# 本轮任务提示词\n\n## Instructions\n\nsys\n\n## 任务：任务\n\n## 阶段：实现\n\n${REPRODUCE}\n\n${INTERRUPT}`,
    )
  })

  it('task.move 原地（from===to）不产 run.queued；归档过的任务换阶段照常入队（M53）', () => {
    const sameStage = decide(
      view({
        workflows: [workflow()],
        stages: [stage({ id: 'st-1', entryMode: 'agent', agentId: 'ag-1' })],
        agents: [agent()],
        runtimes: [runtime()],
        tasks: [task({ id: 't-1', currentStageId: 'st-1' })],
      }),
      command({ type: 'task.move', id: 't-1', stageId: 'st-1' }),
      NOW,
      env(),
    )
    expect(sameStage.facts.map((fact) => fact.type)).toEqual(['task.moved'])

    const archived = decide(
      agentView({
        stages: [
          stage({ id: 'st-1', position: 0 }),
          stage({ id: 'st-2', position: 1, entryMode: 'agent', agentId: 'ag-1' }),
        ],
        tasks: [task({ id: 't-1', archivedAt: 'archived-at' })],
      }),
      command({ type: 'task.move', id: 't-1', stageId: 'st-2' }),
      NOW,
      env(),
    )
    expect(archived.facts.map((fact) => fact.type)).toEqual(['task.moved', 'run.queued'])
  })

  it('同一任务每次进入 agent 阶段都重新建 run（往返两次各一条）', () => {
    const base = {
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-1', position: 0 }),
        stage({ id: 'st-2', position: 1, entryMode: 'agent', agentId: 'ag-1' }),
      ],
      agents: [agent()],
      runtimes: [runtime()],
    }
    const first = decide(
      view({ ...base, tasks: [task({ id: 't-1', currentStageId: 'st-1' })] }),
      command({ type: 'task.move', id: 't-1', stageId: 'st-2' }),
      NOW,
      env(),
    )
    const back = decide(
      view({ ...base, tasks: [task({ id: 't-1', currentStageId: 'st-2' })] }),
      command({ type: 'task.move', id: 't-1', stageId: 'st-1' }),
      NOW,
      env(),
    )
    const again = decide(
      view({ ...base, tasks: [task({ id: 't-1', currentStageId: 'st-1' })] }),
      command({ type: 'task.move', id: 't-1', stageId: 'st-2' }),
      NOW,
      env(),
    )

    expect(first.facts.map((fact) => fact.type)).toEqual(['task.moved', 'run.queued'])
    expect(back.facts.map((fact) => fact.type)).toEqual(['task.moved', 'task.comment_added'])
    expect(again.facts.map((fact) => fact.type)).toEqual(['task.moved', 'run.queued'])
  })

  it('回执成功流转到 agent 阶段：run.succeeded + task.moved + 下一轮 run.queued', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({
          id: 'st-1',
          position: 0,
          entryMode: 'agent',
          agentId: 'ag-1',
          exits: { done: { do: 'goto', stageId: 'st-2' } },
        }),
        stage({ id: 'st-2', position: 1, name: '实现', entryMode: 'agent', agentId: 'ag-1' }),
      ],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [task({ id: 't-1' })],
      runs: [runRow({ id: 'run-1' })],
      active: ['t-1'],
    })

    const decision = decide(
      seeded,
      host({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'succeeded', leaseId: 'run-1:1', turn: 1, output: 'done' },
      }),
      NOW,
      env(),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.succeeded',
      'task.moved',
      'run.queued',
    ])
    const moved = decision.facts[1]?.payload as { from: string | null; to: string | null }
    expect(moved).toMatchObject({ from: 'st-1', to: 'st-2' })
    const queued = entryRun(decision.facts)
    expect(queued).toMatchObject({ taskId: 't-1', stageId: 'st-2', status: 'queued' })
    expect(queued.prompt).toBe(
      `# 本轮任务提示词\n\n## Instructions\n\nsys\n\n## 任务：任务\n\n## 阶段：实现\n\n${REPRODUCE}\n\n${INTERRUPT}`,
    )
    // 进入效果由宿主调度器发起（actor 标明来源）
    expect(decision.facts[2]?.actor).toEqual({ kind: 'host', via: 'scheduler' })
  })

  it('回执失败打回到另一个 agent 阶段：同样产下一轮 run.queued', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({ id: 'st-0', position: 0, name: '重做', entryMode: 'agent', agentId: 'ag-1' }),
        stage({
          id: 'st-1',
          position: 1,
          entryMode: 'agent',
          agentId: 'ag-1',
          exits: { errored: { do: 'goto', stageId: 'st-0' } },
        }),
      ],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [task({ id: 't-1' })],
      runs: [runRow({ id: 'run-1' })],
      active: ['t-1'],
    })

    const decision = decide(
      seeded,
      host({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: {
          status: 'failed',
          leaseId: 'run-1:1',
          turn: 1,
          errorCode: 'exit_nonzero',
          error: '退出码 1',
        },
      }),
      NOW,
      env(),
    )

    expect(decision.facts.map((fact) => fact.type)).toEqual([
      'run.failed',
      'task.moved',
      'run.queued',
    ])
    expect(entryRun(decision.facts)).toMatchObject({ stageId: 'st-0', taskId: 't-1' })
  })

  it('回执失败显式原地等待 / 取消：零流转、不重建 run', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [
        stage({
          id: 'st-1',
          entryMode: 'agent',
          agentId: 'ag-1',
          exits: { errored: { do: 'await' } },
        }),
      ],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [task({ id: 't-1' })],
      runs: [runRow({ id: 'run-1' })],
      active: ['t-1'],
    })

    const failed = decide(
      seeded,
      host({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'failed', leaseId: 'run-1:1', turn: 1, errorCode: 'run_failed' },
      }),
      NOW,
      env(),
    )
    expect(failed.facts.map((fact) => fact.type)).toEqual(['run.failed'])

    const cancelled = decide(
      seeded,
      host({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'cancelled', leaseId: 'run-1:1', turn: 1, errorCode: 'cancelled' },
      }),
      NOW,
      env(),
    )
    expect(cancelled.facts.map((fact) => fact.type)).toEqual(['run.cancelled'])
  })
})

describe('kernel/decide run.frames', () => {
  it('执行中的 run：帧按宿主分配的 seq 原样入账（actor 标调度器）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage()],
      tasks: [task({ id: 't-1' })],
      runs: [runRow({ id: 'run-1' })],
    })
    const frames = [
      { runId: 'run-1', seq: 1, type: 'text' as const, text: 'hi' },
      { runId: 'run-1', seq: 2, type: 'status' as const, status: 'running' },
    ]

    expect(
      decide(seeded, host({ type: 'run.frames', runId: 'run-1', turn: 1, frames }), NOW, env()),
    ).toEqual({
      facts: [
        {
          type: 'run.frames',
          actor: { kind: 'host', via: 'scheduler' },
          at: NOW,
          payload: { runId: 'run-1', turn: 1, frames },
        },
      ],
    })
  })

  it('终态 / 不存在 / 轮次不匹配：静默零事实', () => {
    const terminal = view({
      tasks: [task({ id: 't-1' })],
      runs: [runRow({ id: 'run-1', status: 'succeeded' })],
    })
    const frames = [{ runId: 'run-1', seq: 1, type: 'text' as const, text: 'x' }]

    expect(
      decide(terminal, host({ type: 'run.frames', runId: 'run-1', turn: 1, frames }), NOW, env()),
    ).toEqual({ facts: [] })

    expect(
      decide(view(), host({ type: 'run.frames', runId: 'ghost', turn: 1, frames }), NOW, env()),
    ).toEqual({ facts: [] })

    const running = view({ tasks: [task({ id: 't-1' })], runs: [runRow({ id: 'run-1' })] })
    const otherTurn = frames.map((frame) => ({ ...frame }))
    expect(
      decide(
        running,
        host({ type: 'run.frames', runId: 'run-1', turn: 2, frames: otherTurn }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [] })
  })
})

describe('kernel/prompt taskPrompt', () => {
  it('空段过滤：空 systemPrompt / 空描述不产生多余空行', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ id: 'st-1', name: '执行', entryMode: 'agent', agentId: 'ag-1' })],
      agents: [agent({ systemPrompt: '' })],
      runtimes: [runtime()],
    })
    const decision = decide(
      seeded,
      command({
        type: 'task.create',
        input: { title: 'T', workflowId: 'wf-1', projectId: 'pj-1' },
      }),
      NOW,
      env(),
    )
    const queued = decision.facts.find((fact) => fact.type === 'run.queued')
    const run = (queued?.payload as { run: RunRow }).run
    expect(run.prompt).toBe(
      `# 本轮任务提示词\n\n## 任务：T\n\n## 阶段：执行\n\n${CONTRACT}\n\n${REPRODUCE}\n\n${INTERRUPT}`,
    )
  })

  it('描述非空时按「智能体 → 任务 → 描述 → 阶段」顺序、两两空行分隔', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ id: 'st-1', name: '执行', entryMode: 'agent', agentId: 'ag-1' })],
      agents: [agent({ systemPrompt: 'sys' })],
      runtimes: [runtime()],
    })
    const decision = decide(
      seeded,
      command({
        type: 'task.create',
        input: { title: 'T', description: '做点事', workflowId: 'wf-1', projectId: 'pj-1' },
      }),
      NOW,
      env(),
    )
    const queued = decision.facts.find((fact) => fact.type === 'run.queued')
    const run = (queued?.payload as { run: RunRow }).run
    expect(run.prompt).toBe(
      `# 本轮任务提示词\n\n## Instructions\n\nsys\n\n## 任务：T\n\n做点事\n\n## 阶段：执行\n\n${CONTRACT}\n\n${REPRODUCE}\n\n${INTERRUPT}`,
    )
  })
})

describe('kernel/prompt taskPrompt（无阶段名）', () => {
  it('stageName 为 null 时不拼阶段段', () => {
    expect(
      taskPrompt(agent({ systemPrompt: 'sys' }), task({ title: 'T', description: 'd' }), null),
    ).toBe(
      `# 本轮任务提示词\n\n## Instructions\n\nsys\n\n## 任务：T\n\nd\n\n## 执行约定\n\n${REPRODUCE}\n\n${INTERRUPT}`,
    )
  })
})

describe('kernel/decide 引用扫描', () => {
  it('runtime.remove：多智能体时只拦截真正引用它的那个', () => {
    const other = runtime({ id: 'rt-2', name: '另一个运行时' })
    const second = agent({ id: 'ag-2', runtimeId: 'rt-2' })
    const seeded = view({
      runtimes: [runtime(), other],
      agents: [agent(), second],
    })

    // 第一个智能体不引用 rt-2：扫描继续，最终命中第二个
    expect(decide(seeded, command({ type: 'runtime.remove', id: 'rt-2' }), NOW, env())).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '运行时被智能体引用，无法删除: rt-2' },
    })
  })

  it('agent.remove：前序阶段绑了别的智能体时仍识别出后续引用', () => {
    const second = agent({ id: 'ag-2' })
    const seeded = view({
      runtimes: [runtime()],
      agents: [agent(), second],
      stages: [
        stage({ id: 'st-1', position: 0, agentId: 'ag-1' }),
        stage({ id: 'st-2', position: 1, agentId: 'ag-2' }),
      ],
    })

    expect(decide(seeded, command({ type: 'agent.remove', id: 'ag-2' }), NOW, env())).toEqual({
      facts: [],
      reject: {
        code: 'conflict',
        message:
          '智能体被工作流阶段「待办」引用，无法删除：先到「工作流」里把这个阶段换绑到别的智能体',
      },
    })
  })
})

describe('kernel/decide M8：任务派生', () => {
  const threadRow = (over: Partial<ThreadRow> = {}): ThreadRow => ({
    id: 'th-1',
    source: 'manual',
    externalRef: null,
    title: '父任务',
    status: 'open',
    taskIds: ['t-1'],
    rootTaskIds: ['t-1'],
    concurrency: 1,
    notesVersion: 0,
    notes: [],
    events: [],
    lastActivityAt: NOW,
    createdAt: CREATED,
    ...over,
  })

  const agentStage = stage({ entryMode: 'agent', agentId: 'ag-1' })

  const seededView = (over: Partial<Seed> = {}): View => {
    const seeded = view({
      workflows: [workflow()],
      stages: [agentStage],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [task({ threadId: 'th-1' })],
      runs: [runRow()],
      ...over,
    })
    seeded.threads.set('th-1', threadRow())
    return seeded
  }

  it('run.receipt spawn：建子任务并挂父任务 / 继承线程（Agent 自报 parentTaskId 被忽略）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [agentStage],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [task({ threadId: 'th-1' })],
      runs: [runRow()],
    })
    seeded.threads.set('th-1', threadRow())
    const decision = decide(
      seeded,
      host({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: {
          status: 'succeeded',
          leaseId: 'run-1:1',
          turn: 1,
          spawn: [
            { subject: '实现登录页', key: 'a', parentTaskId: '伪造' } as never,
            { subject: '实现鉴权接口' },
          ],
        },
      }),
      NOW,
      env(),
    )
    const created = decision.facts
      .filter((fact) => fact.type === 'task.created')
      .map((fact) => (fact.payload as { task: Task }).task)
    expect(created).toHaveLength(2)
    expect(created[0]).toMatchObject({
      parentTaskId: 't-1',
      threadId: 'th-1',
      origin: 'spawn',
      spawnedByRunId: 'run-1',
      spawnKey: 'a',
      currentStageId: 'st-1',
    })
    // 子任务进入 agent 阶段 → 各自有 queued run
    expect(decision.facts.filter((fact) => fact.type === 'run.queued')).toHaveLength(2)
    // 回执终态照常落库
    expect(decision.facts.some((fact) => fact.type === 'run.succeeded')).toBe(true)
  })

  it('spawnPolicy=off 的阶段：回执 spawn 全部丢弃', () => {
    const seeded = seededView({
      stages: [stage({ entryMode: 'agent', agentId: 'ag-1', spawnPolicy: 'off' })],
    })
    const decision = decide(
      seeded,
      host({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: {
          status: 'succeeded',
          leaseId: 'run-1:1',
          turn: 1,
          spawn: [{ subject: '不应创建' }],
        },
      }),
      NOW,
      env(),
    )
    expect(decision.facts.some((fact) => fact.type === 'task.created')).toBe(false)
  })

  it('task.create 带 parentTaskId：子任务继承父线程、parentTaskId 指父；父不存在/跨工作流/已完成被拒', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage()],
      tasks: [task({ threadId: 'th-1' })],
    })
    seeded.threads.set('th-1', threadRow())
    const ok = decide(
      seeded,
      command({
        type: 'task.create',
        input: { title: '子任务', workflowId: 'wf-1', projectId: 'pj-1', parentTaskId: 't-1' },
      }),
      NOW,
      env(),
    )
    const created = ok.facts.find((fact) => fact.type === 'task.created')
    expect((created?.payload as { task: Task }).task).toMatchObject({
      parentTaskId: 't-1',
      threadId: 'th-1',
    })
    expect(ok.facts.some((fact) => fact.type === 'thread.opened')).toBe(false)

    expect(
      decide(
        seeded,
        command({
          type: 'task.create',
          input: { title: '子任务', workflowId: 'wf-1', projectId: 'pj-1', parentTaskId: 'ghost' },
        }),
        NOW,
        env(),
      ),
    ).toEqual({ facts: [], reject: { code: 'not_found', message: '父任务不存在: ghost' } })

    const doneParent = view({
      workflows: [workflow()],
      stages: [
        stage(),
        stage({ id: 'st-done', position: 9, builtin: 'done', entryMode: 'none', agentId: null }),
      ],
      tasks: [task({ currentStageId: 'st-done' })],
    })
    expect(
      decide(
        doneParent,
        command({
          type: 'task.create',
          input: { title: '子任务', workflowId: 'wf-1', projectId: 'pj-1', parentTaskId: 't-1' },
        }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [],
      reject: { code: 'conflict', message: '父任务已结束，不能挂子任务: t-1' },
    })
  })

  it('子任务完成 → 父任务 rollup：全部子任务结束才产 children_settled + 唤醒父 Agent', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [agentStage],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [
        task({ id: 't-1', threadId: 'th-1' }),
        task({ id: 't-2', parentTaskId: 't-1', threadId: 'th-1', origin: 'spawn' }),
      ],
    })
    seeded.stages.set(
      'st-done',
      stage({ id: 'st-done', position: 9, builtin: 'done', entryMode: 'none', agentId: null }),
    )
    seeded.threads.set('th-1', threadRow({ taskIds: ['t-1', 't-2'] }))
    const decision = decide(
      seeded,
      command({ type: 'task.move', id: 't-2', stageId: 'st-done' }),
      NOW,
      env(),
    )
    expect(decision.facts.some((fact) => fact.type === 'task.children_settled')).toBe(true)
    const wake = decision.facts.find((fact) => fact.type === 'run.queued')
    expect((wake?.payload as { run: { taskId: string } }).run.taskId).toBe('t-1')
  })

  it('删掉子任务同样触发 rollup；父任务已有活跃 run 时不重复触发', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [agentStage],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [
        task({ id: 't-1', threadId: 'th-1' }),
        task({ id: 't-2', parentTaskId: 't-1', threadId: 'th-1', origin: 'spawn' }),
      ],
      runs: [runRow({ id: 'run-parent', taskId: 't-1', status: 'running' })],
      active: ['t-1'],
    })
    seeded.threads.set('th-1', threadRow({ taskIds: ['t-1', 't-2'] }))
    const decision = decide(seeded, command({ type: 'task.remove', id: 't-2' }), NOW, env())
    expect(decision.facts.some((fact) => fact.type === 'task.removed')).toBe(true)
    // 父任务已有活跃 run → rollup 幂等跳过
    expect(decision.facts.some((fact) => fact.type === 'task.children_settled')).toBe(false)
  })

  it('task.create：父任务跨工作流被拒', () => {
    const seeded = view({
      workflows: [workflow(), workflow({ id: 'wf-2', name: '另一个流程' })],
      stages: [stage()],
      tasks: [task({ workflowId: 'wf-2' })],
    })
    expect(
      decide(
        seeded,
        command({
          type: 'task.create',
          input: { title: '子任务', workflowId: 'wf-1', projectId: 'pj-1', parentTaskId: 't-1' },
        }),
        NOW,
        env(),
      ),
    ).toEqual({
      facts: [],
      reject: { code: 'invalid_input', message: '父任务不属于该工作流: t-1' },
    })
  })

  it('run.receipt 把子任务跑完 → 自动 rollup 父任务（级联）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ entryMode: 'agent', agentId: 'ag-1' })],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [
        task({ id: 't-1', threadId: 'th-1' }),
        task({ id: 't-2', parentTaskId: 't-1', threadId: 'th-1', origin: 'spawn' }),
      ],
      runs: [runRow({ id: 'run-1', taskId: 't-2' })],
    })
    seeded.threads.set('th-1', threadRow({ taskIds: ['t-1', 't-2'] }))
    const decision = decide(
      seeded,
      host({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'succeeded', leaseId: 'run-1:1', turn: 1 },
      }),
      NOW,
      env(),
    )
    expect(
      decision.facts.some(
        (fact) =>
          fact.type === 'task.finished' && (fact.payload as { task: Task }).task.id === 't-2',
      ),
    ).toBe(true)
    expect(decision.facts.some((fact) => fact.type === 'task.children_settled')).toBe(true)
    const wakeTaskIds = decision.facts
      .filter((fact) => fact.type === 'run.queued')
      .map((fact) => (fact.payload as { run: { taskId: string } }).run.taskId)
    expect(wakeTaskIds).toContain('t-1')
  })

  it('rollup 沿链级联：子任务完成 → 父完成任务 → 祖父完成任务', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ entryMode: 'agent', agentId: 'ag-1', onChildrenSettled: 'complete' })],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [
        task({ id: 'g' }),
        task({ id: 'p', parentTaskId: 'g', threadId: 'th-1' }),
        task({ id: 'c', parentTaskId: 'p', threadId: 'th-1', origin: 'spawn' }),
      ],
      runs: [runRow({ id: 'run-1', taskId: 'c' })],
    })
    seeded.threads.set('th-1', threadRow({ taskIds: ['g', 'p', 'c'] }))
    const decision = decide(
      seeded,
      host({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'succeeded', leaseId: 'run-1:1', turn: 1 },
      }),
      NOW,
      env(),
    )
    const completedIds = decision.facts
      .filter((fact) => fact.type === 'task.finished')
      .map((fact) => (fact.payload as { task: Task }).task.id)
    expect(completedIds).toEqual(expect.arrayContaining(['c', 'p', 'g']))
  })

  it('还有兄弟子任务未终态：本次不 rollup（循环里跳过）', () => {
    const seeded = view({
      workflows: [workflow()],
      stages: [stage({ entryMode: 'agent', agentId: 'ag-1' })],
      agents: [agent()],
      runtimes: [runtime()],
      tasks: [
        task({ id: 't-1' }),
        task({ id: 't-2', parentTaskId: 't-1', threadId: 'th-1', origin: 'spawn' }),
        task({ id: 't-3', parentTaskId: 't-1', threadId: 'th-1', origin: 'spawn' }),
      ],
      runs: [runRow({ id: 'run-1', taskId: 't-2' })],
    })
    seeded.threads.set('th-1', threadRow({ taskIds: ['t-1', 't-2', 't-3'] }))
    const decision = decide(
      seeded,
      host({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'succeeded', leaseId: 'run-1:1', turn: 1 },
      }),
      NOW,
      env(),
    )
    expect(decision.facts.some((fact) => fact.type === 'task.children_settled')).toBe(false)
  })
})

describe('kernel/commands/workflow 阶段下标与文案比较', () => {
  it('indexTarget：下标 → 阶段 id；缺省与越界都归 null', () => {
    expect(indexTarget(['st-1', 'st-2'], 0)).toBe('st-1')
    expect(indexTarget(['st-1', 'st-2'], 1)).toBe('st-2')
    expect(indexTarget(['st-1', 'st-2'], null)).toBeNull()
    expect(indexTarget(['st-1', 'st-2'], undefined)).toBeNull()
    // 越界在产品路径上被 `validateStageSet` 先挡住，但判定本身必须能测
    expect(indexTarget(['st-1', 'st-2'], 9)).toBeNull()
  })

  it('sameInstructions：缺省与空串视为同值（改了「要干什么」要能存下去）', () => {
    expect(sameInstructions('', '')).toBe(true)
    expect(sameInstructions(undefined, '')).toBe(true)
    expect(sameInstructions(null, undefined)).toBe(true)
    expect(sameInstructions('干活', '干活')).toBe(true)
    expect(sameInstructions('干活', '')).toBe(false)
  })
})

describe('kernel/commands/task 人工跳转留痕的「自然去向」文案', () => {
  const flow = {
    ...workflow(),
    stages: [stage(), stage({ id: 'st-2', name: '实现', position: 1 })],
  }

  it('目标阶段还在：「自然去向」用它自己的名字', () => {
    expect(naturalStageLabel('st-2', flow)).toBe('实现')
  })

  it('没有下一阶段（自然去向是完成）：文案写「完成」', () => {
    expect(naturalStageLabel(null, flow)).toBe('完成')
  })

  it('目标阶段已不在工作流里（脏投影）：文案退「未知阶段」，不写空', () => {
    expect(naturalStageLabel('st-404', flow)).toBe('未知阶段')
  })
})

describe('M40：阶段脚本的落库、引用校验与比较', () => {
  const script = {
    runtimeId: 'rt-1',
    steps: [{ label: '', args: ['check'] }],
    cwd: null,
    env: { CI: '1' },
    timeoutMs: null,
  }

  const scriptView = (over: Parameters<typeof view>[0] = {}): View =>
    view({
      workflows: [workflow()],
      agents: [agent()],
      runtimes: [runtime()],
      stages: [
        builtinStage('todo', 0),
        stage({
          id: 'st-1',
          name: '自测',
          position: 1,
          entryMode: 'script',
          agentId: null,
          script,
        }),
        builtinStage('blocked', 2),
        builtinStage('done', 3),
        builtinStage('cancelled', 4),
      ],
      ...over,
    })

  const updateInput = (stageOver: Partial<StageInput>): WorkflowInput => ({
    name: '研发',
    stages: [{ id: 'st-1', name: '自测', entryMode: 'script', script, ...stageOver }],
  })

  it('workflow.create：脚本原样落行、脚本阶段不挂智能体', () => {
    const decision = decide(
      view({ runtimes: [runtime()] }),
      command({
        type: 'workflow.create',
        input: { name: 'w', stages: [{ name: '自测', entryMode: 'script', script }] },
      }),
      NOW,
      env(),
    )
    const created = decision.facts.find(
      (fact) =>
        fact.type === 'stage.created' &&
        (fact.payload as { stage: WorkflowStage }).stage.name === '自测',
    )
    const row = (created?.payload as { stage: WorkflowStage }).stage
    expect(row.entryMode).toBe('script')
    expect(row.agentId).toBeNull()
    expect(row.script).toEqual(script)
  })

  it('workflow.create：脚本引用的运行时不存在 → 整份拒收', () => {
    const decision = decide(
      view({ runtimes: [] }),
      command({
        type: 'workflow.create',
        input: { name: 'w', stages: [{ name: '自测', entryMode: 'script', script }] },
      }),
      NOW,
      env(),
    )
    expect(decision.reject?.code).toBe('not_found')
    expect(decision.reject?.message).toBe('运行时不存在: rt-1')
  })

  it('workflow.update：切回智能体时清空脚本、保留智能体', () => {
    const decision = decide(
      scriptView(),
      command({
        type: 'workflow.update',
        id: 'wf-1',
        input: {
          name: '研发',
          stages: [{ id: 'st-1', name: '自测', entryMode: 'agent', agentId: 'ag-1' }],
        },
      }),
      NOW,
      env(),
    )
    const updated = decision.facts.find(
      (fact) =>
        fact.type === 'stage.updated' &&
        (fact.payload as { stage: WorkflowStage }).stage.id === 'st-1',
    )
    const row = (updated?.payload as { stage: WorkflowStage }).stage
    expect(row.entryMode).toBe('agent')
    expect(row.agentId).toBe('ag-1')
    expect(row.script).toBeNull()
  })

  it('workflow.update：脚本引用的运行时不存在 → 整份拒收', () => {
    const decision = decide(
      scriptView(),
      command({
        type: 'workflow.update',
        id: 'wf-1',
        input: updateInput({ script: { ...script, runtimeId: 'rt-404' } }),
      }),
      NOW,
      env(),
    )
    expect(decision.reject?.code).toBe('not_found')
    expect(decision.reject?.message).toBe('运行时不存在: rt-404')
  })

  it('workflow.update：脚本没变不产 stage.updated，改一个字段就产', () => {
    const unchanged = decide(
      scriptView(),
      command({ type: 'workflow.update', id: 'wf-1', input: updateInput({}) }),
      NOW,
      env(),
    )
    expect(
      unchanged.facts.some(
        (fact) =>
          fact.type === 'stage.updated' &&
          (fact.payload as { stage: WorkflowStage }).stage.id === 'st-1',
      ),
    ).toBe(false)

    const changed = decide(
      scriptView(),
      command({
        type: 'workflow.update',
        id: 'wf-1',
        input: updateInput({ script: { ...script, env: { CI: '2' } } }),
      }),
      NOW,
      env(),
    )
    const updated = changed.facts.find(
      (fact) =>
        fact.type === 'stage.updated' &&
        (fact.payload as { stage: WorkflowStage }).stage.id === 'st-1',
    )
    expect((updated?.payload as { stage: WorkflowStage }).stage.script?.env).toEqual({ CI: '2' })

    // 键数量变化也算变了（sameEnv 的长度分支）
    const envChanged = decide(
      scriptView(),
      command({
        type: 'workflow.update',
        id: 'wf-1',
        input: updateInput({ script: { ...script, env: { CI: '1', EXTRA: 'x' } } }),
      }),
      NOW,
      env(),
    )
    expect(
      envChanged.facts.some(
        (fact) =>
          fact.type === 'stage.updated' &&
          (fact.payload as { stage: WorkflowStage }).stage.id === 'st-1',
      ),
    ).toBe(true)
  })
})
