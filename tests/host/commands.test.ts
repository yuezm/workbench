// @vitest-environment node
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, Card, RunRow, Runtime, RuntimeProbe, Task } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import type { Command } from '@workbench/protocol/commands'
import type { CommandValue } from '@workbench/protocol/ipc'
import type { ExecutorPort } from '@workbench/protocol/executor'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { project } from '@workbench/kernel/scopes/project'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import type { KernelPort } from '@workbench/kernel/core/types'
import { createCommandRouter, type CommandRouter } from '@workbench/host/commands'
import type { ProjectAgentsInit } from '@workbench/host/project-agents'
import { createProjectionWriter } from '@workbench/host-store/projection-apply'
import { createStore, StoreError } from '@workbench/host-store/index'
import { createMemoryDb, sample } from './store/test-support'

const NOW = '2026-01-01T00:00:00.000Z'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T
/** 智能体目标触发不建任务，命令值类型必须是 Task | null。 */
const ruleTriggerValueType: Assert<Equal<CommandValue<'rule.trigger'>, Task | null>> = true

let openDbs: DatabaseSync[] = []

afterEach(() => {
  for (const db of openDbs) db.close()
  openDbs = []
})

const readyProbe: RuntimeProbe = {
  state: 'ready',
  path: 'C:/tools/dsh.exe',
  cliVersion: '1.0.0',
  protocolVersion: 1,
  pluginVersion: null,
  error: null,
  output: 'ok',
  elapsedMs: 3,
  checkedAt: NOW,
}

const unavailableProbe: RuntimeProbe = {
  ...readyProbe,
  state: 'unavailable',
  error: '命令不存在',
}

interface Harness {
  db: DatabaseSync
  store: ReturnType<typeof createStore>
  router: CommandRouter
  dispatched: Array<Record<string, unknown>>
  probe: ReturnType<typeof vi.fn>
  port: ExecutorPort
}

function setup(
  options: {
    probeResult?: RuntimeProbe
    /** 注入的 AGENTS.md 生成器（缺省 = 宿主不生成，与真实装配解耦） */
    projectAgents?: (projectPath: string, projectName: string) => ProjectAgentsInit
    /** 诊断出口（缺省不注入，与真实装配一致：装配根传 log） */
    warn?: (message: string) => void
  } = {},
): Harness {
  const db = createMemoryDb()
  openDbs.push(db)
  const kernel: KernelPort = { decide, project, viewSpec, nextWakeAt }
  let counter = 0
  const store = createStore({
    db,
    kernel,
    now: () => NOW,
    newId: () => {
      counter += 1
      return `id-${counter}`
    },
  })
  const probe = vi.fn(async (): Promise<RuntimeProbe> => options.probeResult ?? readyProbe)
  const port: ExecutorPort = {
    probe,
    models: async () => [],
    run: async () => ({ status: 'succeeded', leaseId: 'lease', turn: 1 }),
  }
  const dispatched: Array<Record<string, unknown>> = []
  const router = createCommandRouter({
    store,
    dispatch: (input) => {
      dispatched.push(input as Record<string, unknown>)
      return store.dispatch(input)
    },
    executors: { forRuntime: () => port },
    executorDefaults: (key) => ({
      executorKey: key ?? 'dsh',
      command: 'dsh',
      profile: 'multica',
    }),
    hostView: (view, params) => {
      if (view === 'runtimes.executors')
        return [{ key: 'dsh', label: 'dsh', command: 'dsh', profile: 'm' }]
      if (view === 'runtimes.detected') return []
      return { runtimeId: params?.runtimeId ?? '' }
    },
    ...(options.projectAgents === undefined ? {} : { projectAgents: options.projectAgents }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
  })
  return { db, store, router, dispatched, probe, port }
}

const workflowCommand = (commandId = 'c-workflow'): Command => ({
  commandId,
  type: 'workflow.create',
  input: {
    name: '研发',
    stages: [
      { name: '待办', entryMode: 'none' },
      { name: '完成', entryMode: 'user' },
    ],
  },
})

const projectCommand = (commandId = 'c-project'): Command => ({
  commandId,
  type: 'project.create',
  input: { name: '工作台', path: 'D:/work' },
})

const taskCommand = (workflowId: string, projectId = 'pj-1', commandId = 'c-task'): Command => ({
  commandId,
  type: 'task.create',
  input: { title: '任务', workflowId, projectId },
})

const runtimeInput = { name: '本机 dsh', executorKey: 'dsh' }

describe('host/commands：命令路由（M5）', () => {
  it('普通命令：提交事实并返回实体值；同一 commandId 重复提交返回原事实、不重复落库', async () => {
    const { store, router } = setup()
    const first = await router.dispatch(workflowCommand())
    expect(first.facts.map((fact) => fact.type)).toEqual([
      'workflow.created',
      'stage.created',
      'stage.created',
      'stage.created',
      'stage.created',
      'stage.created',
    ])
    expect((first.value as { name: string; stages: unknown[] }).name).toBe('研发')
    const stages = (first.value as { stages: Array<{ name: string; builtin: string | null }> })
      .stages
    // 规范顺序：待办 → 自己添加的阶段 → 已阻塞 → 已完成 → 已取消
    expect(stages.map((stage) => stage.name)).toEqual([
      '待办',
      '完成',
      '已阻塞',
      '已完成',
      '已取消',
    ])
    expect(stages.map((stage) => stage.builtin)).toEqual([
      'todo',
      null,
      'blocked',
      'done',
      'cancelled',
    ])

    const factsBefore = store.factsCount()
    const second = await router.dispatch(workflowCommand())
    expect(second.facts).toEqual(first.facts)
    expect(second.value).toMatchObject({ id: (first.value as { id: string }).id })
    expect(store.factsCount()).toBe(factsBefore)
  })

  it('workflow.create：阶段 id 先按提交顺序发，再给补建的内置阶段发（内置 id 更靠后）', async () => {
    const { router } = setup()
    const created = await router.dispatch({
      commandId: 'c-order',
      type: 'workflow.create',
      // 提交顺序与规范顺序相反：待办排在自己添加的阶段之后
      input: {
        name: '乱序',
        stages: [
          { name: '实现', entryMode: 'none' },
          { name: '待办', entryMode: 'none' },
        ],
      },
    })
    const stages = (created.value as { stages: Array<{ id: string; name: string }> }).stages
    // id-1 是工作流；提交的两个阶段按提交顺序拿 id-2 / id-3；三个补建的内置阶段拿 id-4..id-6
    expect((created.value as { id: string }).id).toBe('id-1')
    expect(stages.map((stage) => [stage.name, stage.id])).toEqual([
      ['待办', 'id-3'],
      ['实现', 'id-2'],
      ['已阻塞', 'id-4'],
      ['已完成', 'id-5'],
      ['已取消', 'id-6'],
    ])
    // 位置 = 规范顺序的 0 基下标
    expect(created.facts.filter((fact) => fact.type === 'stage.created')).toHaveLength(5)
  })

  it('reject 不记录幂等：同一 commandId 再提交会重新决策并照样拒绝', async () => {
    const { store, router } = setup()
    await expect(router.dispatch(taskCommand('missing'))).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(store.factsCount()).toBe(0)
    await expect(router.dispatch(taskCommand('missing'))).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  it('runtime.create：先探测通过才落库，探测结论同批入账；重复提交不再探测', async () => {
    const { store, router, probe } = setup()
    const command: Command = {
      commandId: 'c-runtime',
      type: 'runtime.create',
      input: runtimeInput,
    }
    const result = await router.dispatch(command)
    expect(probe).toHaveBeenCalledTimes(1)
    expect(result.facts.map((fact) => fact.type)).toEqual(['runtime.created', 'runtime.probed'])
    expect((result.value as Runtime).lastProbe?.state).toBe('ready')

    const factsBefore = store.factsCount()
    const replay = await router.dispatch(command)
    expect(probe).toHaveBeenCalledTimes(1)
    expect(store.factsCount()).toBe(factsBefore)
    // 编排命令回放的是「首次落库的内核事实」：探测事实不重复回放，实体值仍取当前行
    expect(replay.facts).toEqual([result.facts[0]])
    expect((replay.value as Runtime).id).toBe((result.value as Runtime).id)
  })

  it('runtime.create：参数模板进草稿（探测看到它）并原样落库，不被静默丢成空串', async () => {
    const { store, router, probe } = setup()
    const created = await router.dispatch({
      commandId: 'c-runtime',
      type: 'runtime.create',
      input: { ...runtimeInput, argsTemplate: ' ["--print","{prompt}"] ' },
    })

    // 探测拿到的是补全后的整行（下划线 trim 过）：非法模板在创建阶段就该被拦
    expect(probe).toHaveBeenCalledWith(
      expect.objectContaining({ argsTemplate: '["--print","{prompt}"]' }),
    )
    expect((created.value as Runtime).argsTemplate).toBe('["--print","{prompt}"]')
    expect(store.query('runtimes.all')[0].argsTemplate).toBe('["--print","{prompt}"]')
  })

  it('runtime.create：探测失败不落库、不产事实', async () => {
    const { store, router } = setup({ probeResult: unavailableProbe })
    await expect(
      router.dispatch({ commandId: 'c-runtime', type: 'runtime.create', input: runtimeInput }),
    ).rejects.toMatchObject({ code: 'conflict', message: '探测失败：命令不存在' })
    expect(store.factsCount()).toBe(0)
    expect(store.query('runtimes.all')).toEqual([])
  })

  it('runtime.create / runtime.update：执行配置不再属于运行时（旧字段被忽略）', async () => {
    const { store, router } = setup()
    const created = await router.dispatch({
      commandId: 'c-runtime',
      type: 'runtime.create',
      input: {
        ...runtimeInput,
        permissionMode: 'read-only',
        model: 'deepseek/v4',
        reasoningEffort: 'high',
      },
    } as unknown as Command)
    const runtime = created.value as Runtime
    expect(runtime).toMatchObject({ executorKey: 'dsh', command: 'dsh', enabled: true })
    for (const key of ['permissionMode', 'model', 'reasoningEffort']) {
      expect(Object.keys(runtime), key).not.toContain(key)
    }

    const updated = await router.dispatch({
      commandId: 'c-runtime-update',
      type: 'runtime.update',
      id: runtime.id,
      patch: { permissionMode: 'danger-full-access' },
    } as unknown as Command)
    const row = store.query('runtimes.all').find((item) => item.id === runtime.id) as Runtime
    expect(updated.value).toMatchObject({ enabled: true })
    for (const key of ['permissionMode']) {
      expect(Object.keys(row), key).not.toContain(key)
    }
  })

  it('agent.create / agent.update：执行配置在智能体上（默认值、显式值与非法值）', async () => {
    const { store, router } = setup()
    const runtime = await router.dispatch({
      commandId: 'c-runtime',
      type: 'runtime.create',
      input: runtimeInput,
    })
    const runtimeId = (runtime.value as Runtime).id

    // 默认值：模型默认、可写、无环境变量
    const created = await router.dispatch({
      commandId: 'c-agent',
      type: 'agent.create',
      input: { name: '助手', runtimeId },
    })
    const agentId = (created.value as { id: string }).id
    const stored = store.query('agents.all').find((item) => item.id === agentId)
    expect(stored).toMatchObject({
      model: null,
      reasoningEffort: null,
      maxConcurrent: 1,
      permissionMode: 'workspace-write',
      env: {},
    })
    expect(stored).toHaveProperty('maxConcurrent', 1)
    // 显式值整行落库（env 走 JSON 列，读回来是对象）
    const updated = await router.dispatch({
      commandId: 'c-agent-update',
      type: 'agent.update',
      id: agentId,
      patch: {
        model: 'deepseek/v4',
        reasoningEffort: 'high',
        maxConcurrent: 3,
        permissionMode: 'danger-full-access',
        env: { CI: '1' },
      },
    })
    expect(updated.value).toMatchObject({
      model: 'deepseek/v4',
      reasoningEffort: 'high',
      maxConcurrent: 3,
      permissionMode: 'danger-full-access',
      env: { CI: '1' },
    })

    // 非法值仍被校验层拒绝（错误文案指明是哪一列）
    await expect(
      router.dispatch({
        commandId: 'c-agent-bad-mode',
        type: 'agent.create',
        input: { name: '坏权限', runtimeId, permissionMode: 'root' },
      } as unknown as Command),
    ).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'input.permissionMode取值必须是 read-only / workspace-write / danger-full-access',
    })
  })

  it('runtime.update：保存后重探，探测结论入账', async () => {
    const { router, probe } = setup()
    const created = await router.dispatch({
      commandId: 'c-runtime',
      type: 'runtime.create',
      input: runtimeInput,
    })
    const runtimeId = (created.value as Runtime).id
    const updated = await router.dispatch({
      commandId: 'c-update',
      type: 'runtime.update',
      id: runtimeId,
      patch: { enabled: false },
    })
    expect(probe).toHaveBeenCalledTimes(2)
    expect(updated.facts.map((fact) => fact.type)).toEqual(['runtime.updated', 'runtime.probed'])
    expect((updated.value as Runtime).enabled).toBe(false)
  })

  it('runtime.probe：只传 id，宿主探测并返回结论；重复提交不再探测', async () => {
    const { router, probe } = setup()
    const created = await router.dispatch({
      commandId: 'c-runtime',
      type: 'runtime.create',
      input: runtimeInput,
    })
    const runtimeId = (created.value as Runtime).id
    const probeCommand: Command = { commandId: 'c-probe', type: 'runtime.probe', id: runtimeId }
    const result = await router.dispatch(probeCommand)
    expect(probe).toHaveBeenCalledTimes(2)
    expect(result.facts.map((fact) => fact.type)).toEqual(['runtime.probed'])
    expect((result.value as RuntimeProbe).state).toBe('ready')

    const replay = await router.dispatch(probeCommand)
    expect(probe).toHaveBeenCalledTimes(2)
    expect(replay.facts).toEqual(result.facts)
  })

  it('app.event：未声明的事件类型与未知 app 都拒绝（当前没有 app 声明事件）', async () => {
    const { router } = setup()
    await expect(
      router.dispatch({
        commandId: 'c-event-2',
        type: 'app.event',
        appId: 'ai-workflow',
        eventType: 'ai-workflow.completed',
        subject: '完成',
      }),
    ).rejects.toMatchObject({
      code: 'invalid_input',
      message: '未声明的事件类型: ai-workflow/ai-workflow.completed',
    })
    await expect(
      router.dispatch({
        commandId: 'c-event-3',
        type: 'app.event',
        appId: 'unknown',
        eventType: 'ai-workflow.completed',
        subject: 'x',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('rules.replace：整批保存返回新版本与规则清单；重复 commandId 不重复产事实', async () => {
    const { store, router } = setup()
    const workflow = (await router.dispatch(workflowCommand())).value as { id: string }
    const rule: AutomationRule = {
      id: 'rule-1',
      name: 'Issue 进研发',
      when: { source: 'github', types: ['issues.opened'] },
      to: { workflowId: workflow.id },
      enabled: true,
    }
    const command: Command = { commandId: 'c-rules', type: 'rules.replace', rules: [rule] }

    const saved = await router.dispatch(command)
    expect(saved.facts.map((fact) => fact.type)).toEqual(['rules.replaced'])
    expect(saved.value).toEqual({ version: 1, rules: [rule] })
    expect(store.query('rules.all')).toEqual({ version: 1, rules: [rule] })

    // 幂等回放：不重复产事实，返回值与首次一致（读的是当前投影）
    const replay = await router.dispatch(command)
    expect(replay.facts).toEqual(saved.facts)
    expect(replay.value).toEqual(saved.value)
    expect(store.factsCount()).toBe(7)
  })

  it('rules.replace：非法整批 reject，旧规则继续生效', async () => {
    const { store, router } = setup()
    const workflow = (await router.dispatch(workflowCommand())).value as { id: string }
    const rule: AutomationRule = {
      id: 'rule-1',
      name: 'Issue 进研发',
      when: { source: 'github', types: ['issues.opened'] },
      to: { workflowId: workflow.id },
      enabled: true,
    }
    await router.dispatch({ commandId: 'c-rules', type: 'rules.replace', rules: [rule] })

    // 空名在 validateCommand 就拒收：零事实、旧版继续生效
    await expect(
      router.dispatch({
        commandId: 'c-rules-bad',
        type: 'rules.replace',
        rules: [{ ...rule, name: '' }],
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    expect(store.query('rules.all')).toEqual({ version: 1, rules: [rule] })
    expect(store.factsCount()).toBe(7)
  })

  it('rule.trigger：手动运行建一条规则任务并返回任务值；重复 commandId 幂等', async () => {
    const { store, router } = setup()
    const workflow = (await router.dispatch(workflowCommand())).value as { id: string }
    const rule: AutomationRule = {
      id: 'rule-1',
      name: 'Issue 进研发',
      when: { source: 'github', types: ['issues.opened'] },
      to: { workflowId: workflow.id },
      enabled: true,
    }
    await router.dispatch({ commandId: 'c-rules', type: 'rules.replace', rules: [rule] })
    const command: Command = { commandId: 'c-trigger', type: 'rule.trigger', ruleId: 'rule-1' }

    const fired = await router.dispatch(command)
    expect(fired.facts.map((fact) => fact.type)).toEqual([
      'thread.opened',
      'thread.task_attached',
      'task.created',
    ])
    const task = fired.value as Task
    expect(task).toMatchObject({
      title: 'Issue 进研发',
      workflowId: workflow.id,
      origin: 'rule',
      ruleId: 'rule-1',
      externalRef: null,
    })
    expect(task.threadId).not.toBeNull()
    expect(task.parentTaskId).toBeNull()
    expect(store.query('task.byId', { taskId: task.id })).toEqual(task)

    const replay = await router.dispatch(command)
    expect(replay.facts).toEqual(fired.facts)
    expect(replay.value).toEqual(fired.value)
    // workflow(6，含 3 条补建的内置阶段) + rules.replaced + thread 两行 + task.created
    expect(store.factsCount()).toBe(10)
  })

  it('rule.trigger：智能体目标返回 null（不建任务）；工作流目标返回 Task', async () => {
    const { store, router } = setup()
    await router.dispatch({
      commandId: 'c-rt-agent',
      type: 'runtime.create',
      input: runtimeInput,
    })
    const runtime = store.query('runtimes.all')[0]
    if (runtime === undefined) throw new Error('缺少运行时')
    const agentResult = await router.dispatch({
      commandId: 'c-ag-agent',
      type: 'agent.create',
      input: { name: '实现者', runtimeId: runtime.id },
    })
    const agent = agentResult.value as Agent
    const workflowResult = await router.dispatch(workflowCommand())
    const workflow = workflowResult.value as { id: string }
    const rules: AutomationRule[] = [
      {
        id: 'rule-agent',
        name: '晚间总结',
        when: { cron: '0 9 * * *' },
        to: { agentId: agent.id },
        prompt: '总结今天',
        enabled: true,
      },
      {
        id: 'rule-workflow',
        name: '每日巡检',
        when: { cron: '0 10 * * *' },
        to: { workflowId: workflow.id },
        enabled: true,
      },
    ]
    await router.dispatch({ commandId: 'c-rules-agent', type: 'rules.replace', rules })

    const agentTrigger = await router.dispatch({
      commandId: 'c-trigger-agent',
      type: 'rule.trigger',
      ruleId: 'rule-agent',
    })
    const agentValue = agentTrigger.value as Task | null
    expect(agentValue).toBeNull()
    expect(agentTrigger.facts.map((fact) => fact.type)).toEqual([
      'conversation.created',
      'message.appended',
      'run.queued',
    ])
    const run = store.query('run.byId', {
      runId:
        store.query('runs.active-by-conversation', {
          conversationId: store.query('conversations.all')[0]?.id ?? '',
        })[0]?.id ?? '',
    })
    expect(run).toMatchObject({ purpose: 'chat', ruleId: 'rule-agent', taskId: null })
    expect(store.query('conversations.all')).toHaveLength(1)

    const workflowTrigger = await router.dispatch({
      commandId: 'c-trigger-workflow',
      type: 'rule.trigger',
      ruleId: 'rule-workflow',
    })
    const workflowValue = workflowTrigger.value as Task | null
    expect(workflowValue).toMatchObject({
      title: '每日巡检',
      workflowId: workflow.id,
      origin: 'rule',
      ruleId: 'rule-workflow',
    })
    expect(ruleTriggerValueType).toBe(true)
  })

  it('event.received 是宿主输入：不能经命令路由（renderer）提交', async () => {
    const { router } = setup()
    await expect(
      router.dispatch({
        type: 'event.received',
        event: { source: 'github', type: 'issues.opened', subject: 'x' },
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('task.remove：先取消该任务活跃 run，再删任务（进程不成孤儿）', async () => {
    const { db, store, router, dispatched } = setup()
    const workflow = await router.dispatch(workflowCommand())
    const workflowRow = workflow.value as { id: string; stages: Array<{ id: string }> }
    const project = (await router.dispatch(projectCommand())).value as { id: string }
    const task = await router.dispatch(taskCommand(workflowRow.id, project.id))
    const taskRow = task.value as { id: string; currentStageId: string }
    createProjectionWriter(db).apply(
      {
        table: 'runs',
        key: 'run-active',
        row: sample.run({
          id: 'run-active',
          taskId: taskRow.id,
          stageId: taskRow.currentStageId,
          agentId: null,
          runtimeId: null,
          status: 'queued',
        }),
      },
      NOW,
    )

    dispatched.length = 0
    const result = await router.dispatch({
      commandId: 'c-remove',
      type: 'task.remove',
      id: taskRow.id,
    })
    const types = dispatched.map((input) => input['type'])
    expect(types[0]).toBe('run.cancel')
    expect(types[types.length - 1]).toBe('task.remove')
    expect(result.facts.map((fact) => fact.type)).toContain('task.removed')
    expect(store.query('task.byId', { taskId: taskRow.id })).toBeNull()
  })

  it('project.remove：执行中的任务拦删除；其余任务归默认目录（task.updated + 重建等价）', async () => {
    const { db, store, router } = setup()
    const workflowRow = (await router.dispatch(workflowCommand())).value as {
      id: string
      stages: Array<{ id: string }>
    }
    const project = (await router.dispatch(projectCommand())).value as { id: string }
    const taskRow = (await router.dispatch(taskCommand(workflowRow.id, project.id))).value as {
      id: string
      currentStageId: string
    }
    const runId = 'run-active'
    createProjectionWriter(db).apply(
      {
        table: 'runs',
        key: runId,
        row: sample.run({
          id: runId,
          taskId: taskRow.id,
          stageId: taskRow.currentStageId,
          agentId: null,
          runtimeId: null,
          status: 'running',
        }),
      },
      NOW,
    )

    // 有活跃 run → 拒绝；项目与任务都不动
    await expect(
      router.dispatch({ commandId: 'c-project-blocked', type: 'project.remove', id: project.id }),
    ).rejects.toMatchObject({ code: 'conflict' })
    expect(store.query('projects.all')).toHaveLength(1)

    // 跑完（run 落终态）后可以删：任务不跟着消失，归默认目录
    createProjectionWriter(db).apply(
      {
        table: 'runs',
        key: runId,
        row: sample.run({
          id: runId,
          taskId: taskRow.id,
          stageId: taskRow.currentStageId,
          agentId: null,
          runtimeId: null,
          status: 'succeeded',
        }),
      },
      NOW,
    )
    const removed = await router.dispatch({
      commandId: 'c-project-remove',
      type: 'project.remove',
      id: project.id,
    })
    expect(removed.facts.map((fact) => fact.type)).toEqual(['task.updated', 'project.removed'])
    expect(store.query('projects.all')).toEqual([])

    const unassigned = store.query('tasks.unassigned')
    expect(unassigned.map((row) => [row.id, row.projectId])).toEqual([[taskRow.id, null]])

    // 事实只追加：重建投影后同一批任务仍归默认目录
    store.rebuild()
    expect(store.query('tasks.unassigned')).toEqual(unassigned)
  })

  it('chat.remove：先取消该对话活跃聊天 run，再删对话', async () => {
    const { db, store, router, dispatched } = setup()
    const created = router.dispatch({
      commandId: 'c-chat',
      type: 'chat.create',
      agentId: 'ag-missing',
    })
    // 缺智能体会被拒绝；先建运行时/智能体再建对话（覆盖 create 的实体值）
    await expect(created).rejects.toMatchObject({ code: 'not_found' })

    await router.dispatch({
      commandId: 'c-runtime',
      type: 'runtime.create',
      input: runtimeInput,
    })
    const runtime = store.query('runtimes.all')[0]
    if (runtime === undefined) throw new Error('缺少运行时')
    const agent = await router.dispatch({
      commandId: 'c-agent',
      type: 'agent.create',
      input: { name: '助手', runtimeId: runtime.id },
    })
    const conversation = await router.dispatch({
      commandId: 'c-chat-2',
      type: 'chat.create',
      agentId: (agent.value as { id: string }).id,
    })
    const conversationId = (conversation.value as { id: string }).id
    createProjectionWriter(db).apply(
      {
        table: 'runs',
        key: 'run-chat',
        row: sample.run({
          id: 'run-chat',
          purpose: 'chat',
          taskId: null,
          stageId: null,
          agentId: null,
          runtimeId: null,
          conversationId,
          status: 'running',
        }),
      },
      NOW,
    )
    dispatched.length = 0
    await router.dispatch({
      commandId: 'c-chat-remove',
      type: 'chat.remove',
      conversationId,
    })
    const types = dispatched.map((input) => input['type'])
    expect(types[0]).toBe('run.cancel')
    expect(types[types.length - 1]).toBe('chat.remove')
    expect(store.query('conversations.all')).toEqual([])
  })

  it('card.answer：返回回答后的卡片，事实入账', async () => {
    const { db, store, router } = setup()
    const run: RunRow = sample.run({
      id: 'run-waiting',
      taskId: null,
      stageId: null,
      agentId: null,
      runtimeId: null,
      status: 'waiting',
      turn: 2,
      queueSeq: 1,
    })
    const card: Card = sample.card({
      id: 'card-1',
      runId: run.id,
      taskId: null,
      options: ['甲', '乙'],
      status: 'open',
    })
    const writer = createProjectionWriter(db)
    writer.apply({ table: 'runs', key: run.id, row: run }, NOW)
    writer.apply({ table: 'cards', key: card.id, row: card }, NOW)

    const result = await router.dispatch({
      commandId: 'c-answer',
      type: 'card.answer',
      cardId: card.id,
      optionIndex: 1,
      via: 'ui',
    })
    const answered = result.value as Card
    expect(answered.status).toBe('answered')
    expect(answered.optionIndex).toBe(1)
    expect(result.facts.map((fact) => fact.type)).toEqual(['card.answered', 'run.queued'])
    expect(store.query('run.byId', { runId: run.id })?.status).toBe('queued')
  })

  it('query：DB 视图走 store，宿主视图走注入；未知视图/缺参数拒绝', async () => {
    const { router } = setup()
    const workflow = await router.dispatch(workflowCommand())
    const workflowId = (workflow.value as { id: string }).id
    await expect(router.query('tasks.byWorkflow', { workflowId })).resolves.toEqual([])
    await expect(router.query('runtimes.executors')).resolves.toEqual([
      { key: 'dsh', label: 'dsh', command: 'dsh', profile: 'm' },
    ])
    await expect(router.query('runtimes.detected')).resolves.toEqual([])
    await expect(router.query('runtimes.models', { runtimeId: 'rt-1' })).resolves.toEqual({
      runtimeId: 'rt-1',
    })
    await expect(router.query('unknown.view')).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(router.query('tasks.byWorkflow')).rejects.toMatchObject({
      code: 'invalid_input',
      message: '视图 tasks.byWorkflow 需要参数 workflowId',
    })
    await expect(router.query('kernel.seq')).resolves.toBeGreaterThan(0)
  })

  it('未知 executorKey：给可读错误（不静默降级）', async () => {
    const harness = setup()
    const router = createCommandRouter({
      store: harness.store,
      dispatch: (input) => harness.store.dispatch(input),
      executors: { forRuntime: () => null },
      executorDefaults: (key) => ({
        executorKey: key ?? 'dsh',
        command: 'dsh',
        profile: 'm',
      }),
      hostView: () => null,
    })
    await expect(
      router.dispatch({ commandId: 'c-runtime', type: 'runtime.create', input: runtimeInput }),
    ).rejects.toMatchObject({ code: 'not_found', message: '执行器插件未注册: dsh' })
  })

  it('非法命令形状由 validateCommand 拒绝', async () => {
    const { router } = setup()
    await expect(router.dispatch({ type: 'task.create' })).rejects.toMatchObject({
      code: 'invalid_input',
    })
    const error = await router
      .dispatch({ commandId: 'c', type: 'task.move', id: 't-1' })
      .catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(StoreError)
  })

  it('workflow.remove：先取消该工作流下所有任务的活跃 run，再删工作流', async () => {
    const { db, store, router, dispatched } = setup()
    const workflow = await router.dispatch(workflowCommand())
    const workflowRow = workflow.value as { id: string; stages: Array<{ id: string }> }
    const project = (await router.dispatch(projectCommand())).value as { id: string }
    const task = await router.dispatch(taskCommand(workflowRow.id, project.id))
    const taskRow = task.value as { id: string; currentStageId: string }
    createProjectionWriter(db).apply(
      {
        table: 'runs',
        key: 'run-active',
        row: sample.run({
          id: 'run-active',
          taskId: taskRow.id,
          stageId: taskRow.currentStageId,
          agentId: null,
          runtimeId: null,
          status: 'running',
        }),
      },
      NOW,
    )
    dispatched.length = 0
    const result = await router.dispatch({
      commandId: 'c-workflow-remove',
      type: 'workflow.remove',
      id: workflowRow.id,
    })
    const types = dispatched.map((input) => input['type'])
    expect(types[0]).toBe('run.cancel')
    expect(types[types.length - 1]).toBe('workflow.remove')
    expect(result.facts.map((fact) => fact.type)).toContain('workflow.removed')
    expect(store.query('workflows.all')).toEqual([])
  })

  it('执行器不支持探测：runtime.create 给 unsupported 且不落库', async () => {
    const harness = setup()
    const router = createCommandRouter({
      store: harness.store,
      dispatch: (input) => harness.store.dispatch(input),
      executors: {
        forRuntime: () => ({
          run: async () => ({ status: 'succeeded', leaseId: 'l', turn: 1 }),
        }),
      },
      executorDefaults: (key) => ({ executorKey: key ?? 'dsh', command: 'dsh', profile: 'm' }),
      hostView: () => null,
    })
    await expect(
      router.dispatch({ commandId: 'c-runtime', type: 'runtime.create', input: runtimeInput }),
    ).rejects.toMatchObject({ code: 'unsupported', message: '执行器不支持探测: dsh' })
    expect(harness.store.factsCount()).toBe(0)
  })

  it('探测失败但无错误文案：按「未知错误」给出可读冲突', async () => {
    const { router } = setup({ probeResult: { ...readyProbe, state: 'unavailable', error: null } })
    await expect(
      router.dispatch({ commandId: 'c-runtime', type: 'runtime.create', input: runtimeInput }),
    ).rejects.toMatchObject({ code: 'conflict', message: '探测失败：未知错误' })
  })

  it('runtime.update / runtime.probe：未知运行时给 not_found', async () => {
    const { router } = setup()
    await expect(
      router.dispatch({
        commandId: 'c-update',
        type: 'runtime.update',
        id: 'rt-missing',
        patch: { enabled: false },
      }),
    ).rejects.toMatchObject({ code: 'not_found', message: '运行时不存在: rt-missing' })
    await expect(
      router.dispatch({ commandId: 'c-probe', type: 'runtime.probe', id: 'rt-missing' }),
    ).rejects.toMatchObject({ code: 'not_found', message: '运行时不存在: rt-missing' })
  })

  it('回放实体值：update / move / resolve / chat.create 各走 valueOf 分支', async () => {
    const { db, store, router } = setup()
    const workflow = await router.dispatch(workflowCommand())
    const workflowRow = workflow.value as { id: string; stages: Array<{ id: string }> }
    const project = (await router.dispatch(projectCommand())).value as { id: string }
    const task = await router.dispatch(taskCommand(workflowRow.id, project.id))
    const taskRow = task.value as { id: string; currentStageId: string }
    const describeCommand: Command = {
      commandId: 'c-describe',
      type: 'task.update',
      id: taskRow.id,
      patch: { description: '补一句验收标准' },
    }
    const described = await router.dispatch(describeCommand)
    expect((described.value as { description: string }).description).toBe('补一句验收标准')
    expect(
      ((await router.dispatch(describeCommand)).value as { description: string }).description,
    ).toBe('补一句验收标准')

    const moveCommand: Command = {
      commandId: 'c-move',
      type: 'task.move',
      id: taskRow.id,
      stageId: workflowRow.stages[1]!.id,
    }
    const moved = await router.dispatch(moveCommand)
    expect((moved.value as { currentStageId: string }).currentStageId).toBe(
      workflowRow.stages[1]!.id,
    )
    const movedReplay = await router.dispatch(moveCommand)
    expect((movedReplay.value as { id: string }).id).toBe(taskRow.id)

    const workflowUpdate: Command = {
      commandId: 'c-workflow-update',
      type: 'workflow.update',
      id: workflowRow.id,
      input: {
        name: '研发二',
        stages: [{ id: workflowRow.stages[0]!.id, name: '待办', entryMode: 'none' }],
      },
    }
    const updated = await router.dispatch(workflowUpdate)
    expect((updated.value as { name: string }).name).toBe('研发二')
    expect(((await router.dispatch(workflowUpdate)).value as { name: string }).name).toBe('研发二')

    await router.dispatch({ commandId: 'c-runtime', type: 'runtime.create', input: runtimeInput })
    const runtime = store.query('runtimes.all')[0]
    if (runtime === undefined) throw new Error('缺少运行时')
    const agent = await router.dispatch({
      commandId: 'c-agent',
      type: 'agent.create',
      input: { name: '助手', runtimeId: runtime.id },
    })
    const agentId = (agent.value as { id: string }).id
    const agentUpdate: Command = {
      commandId: 'c-agent-update',
      type: 'agent.update',
      id: agentId,
      patch: { name: '新助手' },
    }
    expect(((await router.dispatch(agentUpdate)).value as { name: string }).name).toBe('新助手')
    expect(((await router.dispatch(agentUpdate)).value as { name: string }).name).toBe('新助手')

    const run = sample.run({
      id: 'run-waiting-2',
      taskId: null,
      stageId: null,
      agentId: null,
      runtimeId: null,
      status: 'waiting',
      turn: 2,
    })
    const card = sample.card({
      id: 'card-2',
      runId: run.id,
      taskId: null,
      status: 'open',
    })
    const writer = createProjectionWriter(db)
    writer.apply({ table: 'runs', key: run.id, row: run }, NOW)
    writer.apply({ table: 'cards', key: card.id, row: card }, NOW)
    const resolveCommand: Command = {
      commandId: 'c-resolve',
      type: 'card.resolve',
      cardId: card.id,
    }
    expect(((await router.dispatch(resolveCommand)).value as Card).status).toBe('resolved')
    expect(((await router.dispatch(resolveCommand)).value as Card).status).toBe('resolved')

    const chatCreate: Command = {
      commandId: 'c-chat-create',
      type: 'chat.create',
      agentId,
    }
    expect(((await router.dispatch(chatCreate)).value as { id: string }).id).toBeTruthy()
    expect(((await router.dispatch(chatCreate)).value as { id: string }).id).toBeTruthy()
  })

  it('回放零事实命令：事实为空、实体值为 null（不重新决策）', async () => {
    const { store, router } = setup()
    store.rememberCommand('c-empty', [])
    const result = await router.dispatch(workflowCommand('c-empty'))
    expect(result.facts).toEqual([])
    expect(result.value).toBeNull()
  })

  it('chat.remove：对话不存在时静默（preflight 无活跃 run，内核零事实）', async () => {
    const { router } = setup()
    const result = await router.dispatch({
      commandId: 'c-chat-remove',
      type: 'chat.remove',
      conversationId: 'cv-missing',
    })
    expect(result.facts).toEqual([])
    expect(result.value).toBeNull()
  })

  it('回放 chat.create：对话已被删除时实体值为 null（不伪造行）', async () => {
    const { db, store, router } = setup()
    db.prepare(
      `INSERT INTO facts (type, actor_json, at, cause, hops, payload) VALUES
       ('conversation.created', '{"kind":"owner","via":"ui"}', ?, NULL, NULL,
        '{"conversation":{"id":"cv-gone"}}')`,
    ).run(NOW)
    const seq = (db.prepare('SELECT MAX(seq) AS n FROM facts').get() as unknown as { n: number }).n
    store.rememberCommand('c-chat-gone', [
      {
        seq,
        type: 'conversation.created',
        actor: { kind: 'owner', via: 'ui' },
        at: NOW,
        payload: { conversation: { id: 'cv-gone' } },
      } as never,
    ])

    const result = await router.dispatch({
      commandId: 'c-chat-gone',
      type: 'chat.create',
      agentId: 'ag-1',
    })

    expect(result.facts).toHaveLength(1)
    expect(result.facts[0]?.type).toBe('conversation.created')
    expect(result.value).toBeNull()
  })
})

describe('host/commands：防御分支与默认值', () => {
  it('runtime.create 未指定 executorKey：按注册表首项补默认值', async () => {
    const { router } = setup()
    const result = await router.dispatch({
      commandId: 'c-default',
      type: 'runtime.create',
      input: { name: '无键运行时' },
    })
    expect((result.value as Runtime).executorKey).toBe('dsh')
    expect((result.value as Runtime).command).toBe('dsh')
    expect((result.value as Runtime).profile).toBe('multica')
  })

  it('编排命令的事实被丢弃时给 unsupported（防御分支）', async () => {
    const harness = setup()
    const router = createCommandRouter({
      store: harness.store,
      dispatch: (input) => {
        const record = input as { type?: string }
        if (record.type === 'runtime.create') return { facts: [] }
        return harness.store.dispatch(input)
      },
      executors: { forRuntime: () => harness.port },
      executorDefaults: (key) => ({ executorKey: key ?? 'dsh', command: 'dsh', profile: 'm' }),
      hostView: () => null,
    })
    await expect(
      router.dispatch({ commandId: 'c-runtime', type: 'runtime.create', input: runtimeInput }),
    ).rejects.toMatchObject({ code: 'unsupported', message: '缺少事实: runtime.created' })
  })

  it('runtime.update 的实体行缺失时给 not_found（防御分支）', async () => {
    const harness = setup()
    const router = createCommandRouter({
      store: harness.store,
      dispatch: (input) => {
        const record = input as { type?: string }
        if (record.type === 'runtime.update') return { facts: [] }
        return harness.store.dispatch(input)
      },
      executors: { forRuntime: () => harness.port },
      executorDefaults: (key) => ({ executorKey: key ?? 'dsh', command: 'dsh', profile: 'm' }),
      hostView: () => null,
    })
    await expect(
      router.dispatch({
        commandId: 'c-update',
        type: 'runtime.update',
        id: 'rt-x',
        patch: { enabled: false },
      }),
    ).rejects.toMatchObject({ code: 'not_found', message: '运行时不存在: rt-x' })
  })

  it('回放空事实：所有 valueOf 分支返回 null', async () => {
    const { store, router } = setup()
    const cases: Command[] = [
      {
        commandId: 'e1',
        type: 'workflow.create',
        input: { name: 'x', stages: [{ name: '待办', entryMode: 'none' }] },
      },
      { commandId: 'e2', type: 'agent.create', input: { name: 'a', runtimeId: 'rt-1' } },
      { commandId: 'e3', type: 'runtime.create', input: runtimeInput },
      { commandId: 'e4', type: 'runtime.update', id: 'rt-1', patch: { enabled: false } },
      { commandId: 'e5', type: 'runtime.probe', id: 'rt-1' },
      {
        commandId: 'e6',
        type: 'task.create',
        input: { title: 't', workflowId: 'wf-1', projectId: 'pj-1' },
      },
      { commandId: 'e7', type: 'task.move', id: 't-1', stageId: 's-1' },
      { commandId: 'e8', type: 'card.answer', cardId: 'card-1', optionIndex: 0 },
      { commandId: 'e9', type: 'card.resolve', cardId: 'card-1' },
      { commandId: 'e10', type: 'chat.create', agentId: 'ag-1' },
      {
        commandId: 'e11',
        type: 'workflow.update',
        id: 'wf-missing',
        input: { name: 'x', stages: [{ name: '待办', entryMode: 'none' }] },
      },
      { commandId: 'e12', type: 'agent.update', id: 'ag-missing', patch: { name: 'x' } },
      { commandId: 'e13', type: 'rule.trigger', ruleId: 'rule-missing' },
    ]
    for (const command of cases) store.rememberCommand(command.commandId, [])
    for (const command of cases) {
      const result = await router.dispatch(command)
      expect(result.facts, command.type).toEqual([])
      expect(result.value, command.type).toBeNull()
    }
  })

  it('回放坏载荷：实体缺少 id / id 非字符串时 value 为 null（不抛）', async () => {
    const { db, store, router } = setup()
    db.prepare(
      `INSERT INTO facts (type, actor_json, at, cause, hops, payload) VALUES
       ('workflow.created', '{"kind":"owner","via":"ui"}', ?, NULL, NULL, '{"workflow":{"name":"x"}}')`,
    ).run(NOW)
    db.prepare(
      `INSERT INTO facts (type, actor_json, at, cause, hops, payload) VALUES
       ('workflow.created', '{"kind":"owner","via":"ui"}', ?, NULL, NULL, '{"workflow":{"id":7}}')`,
    ).run(NOW)
    const factAt = {
      seq: 1,
      type: 'workflow.created' as const,
      actor: { kind: 'owner' as const, via: 'ui' as const },
      at: NOW,
      payload: { workflow: { id: 'wf-1' } },
    }
    store.rememberCommand('c-bad-payload', [factAt] as never)
    expect(
      (
        await router.dispatch({
          commandId: 'c-bad-payload',
          type: 'workflow.create',
          input: { name: 'x', stages: [{ name: '待办', entryMode: 'none' }] },
        })
      ).value,
    ).toBeNull()

    store.rememberCommand('c-bad-payload-2', [{ ...factAt, seq: 2 }] as never)
    expect(
      (
        await router.dispatch({
          commandId: 'c-bad-payload-2',
          type: 'workflow.create',
          input: { name: 'x', stages: [{ name: '待办', entryMode: 'none' }] },
        })
      ).value,
    ).toBeNull()
  })
})

describe('host/commands：跨类型事实区间回放', () => {
  it('区间内先出现无关事实：跳过它再取实体 id（entityIdOf continue 分支）', async () => {
    const { db, store, router } = setup()
    db.prepare(
      `INSERT INTO facts (type, actor_json, at, cause, hops, payload) VALUES
       ('event.received', '{"kind":"host","via":"channel"}', ?, NULL, NULL, '{"source":"app"}')`,
    ).run(NOW)
    db.prepare(
      `INSERT INTO facts (type, actor_json, at, cause, hops, payload) VALUES
       ('workflow.created', '{"kind":"owner","via":"ui"}', ?, NULL, NULL, '{"workflow":{"id":"wf-mixed"}}')`,
    ).run(NOW)
    createProjectionWriter(db).apply(
      {
        table: 'workflows',
        key: 'wf-mixed',
        row: sample.workflow({ id: 'wf-mixed', name: '混合' }),
      },
      NOW,
    )
    store.rememberCommand('c-mixed', [
      {
        seq: 1,
        type: 'event.received',
        actor: { kind: 'host', via: 'channel' },
        at: NOW,
        payload: { source: 'app' } as never,
      },
      {
        seq: 2,
        type: 'workflow.created',
        actor: { kind: 'owner', via: 'ui' },
        at: NOW,
        payload: { workflow: { id: 'wf-mixed' } } as never,
      },
    ] as never)

    const result = await router.dispatch({
      commandId: 'c-mixed',
      type: 'workflow.create',
      input: { name: '混合', stages: [{ name: '待办', entryMode: 'none' }] },
    })
    expect((result.value as { id: string }).id).toBe('wf-mixed')
  })

  it('task.comment：返回值是追加的评论行（重放同一 commandId 不重复产事实）', async () => {
    const { router, store } = setup()
    const workflow = (await router.dispatch(workflowCommand())).value as { id: string }
    const project = (await router.dispatch(projectCommand())).value as { id: string }
    const task = (await router.dispatch(taskCommand(workflow.id, project.id))).value as {
      id: string
    }

    const first = await router.dispatch({
      commandId: 'c-comment',
      type: 'task.comment',
      taskId: task.id,
      text: '按钮改成粉色',
    })
    expect(first.value).toEqual(
      expect.objectContaining({ taskId: task.id, author: 'owner', text: '按钮改成粉色' }),
    )
    expect(store.query('comments.byTask', { taskId: task.id })).toEqual([first.value])

    const replay = await router.dispatch({
      commandId: 'c-comment',
      type: 'task.comment',
      taskId: task.id,
      text: '按钮改成粉色',
    })
    expect(replay.value).toEqual(first.value)
    expect(store.query('comments.byTask', { taskId: task.id })).toHaveLength(1)
  })
})

describe('host/commands：valueOf 空事实兜底', () => {
  /** 写入不落事实的路由：用于验证 valueOf 在「事实/投影缺失」时的兜底值。 */
  function emptyFactRouter(): CommandRouter {
    const { store } = setup()
    store.ensureProjection()
    return createCommandRouter({
      store,
      dispatch: () => ({ facts: [] }) as never,
      executors: { forRuntime: () => null },
      executorDefaults: (key) => ({
        executorKey: key ?? 'dsh',
        command: 'dsh',
        profile: 'multica',
      }),
      hostView: () => null,
    })
  }

  it('project.update：实体查不到时 value 为 null（command.id 分支 + 查找 null 兜底）', async () => {
    const router = emptyFactRouter()
    const result = await router.dispatch({
      commandId: 'c-pu',
      type: 'project.update',
      id: 'pj-x',
      patch: { name: '改名' },
    })
    expect(result.facts).toEqual([])
    expect(result.value).toBeNull()
  })

  it('project.create：无 project.created 事实时 value 为 null（id===null 兜底）', async () => {
    const router = emptyFactRouter()
    const result = await router.dispatch({
      commandId: 'c-pc',
      type: 'project.create',
      input: { name: '新项目', path: 'D:/new' },
    })
    expect(result.value).toBeNull()
  })

  it('task.comment：无 comment_added 事实时 value 为 null（fact undefined 兜底）', async () => {
    const router = emptyFactRouter()
    const result = await router.dispatch({
      commandId: 'c-tc',
      type: 'task.comment',
      taskId: 't-x',
      text: '反馈',
    })
    expect(result.value).toBeNull()
  })
})
describe('createCommandRouter：review.export（M14 提升为文档）', () => {
  const idOf = (result: { value: unknown }): string => (result.value as { id: string }).id

  const reportRow = (taskId: string) => ({
    id: 'run-r:1',
    taskId,
    stageId: 'st-1',
    runId: 'run-r',
    threadId: null,
    rev: 1,
    verdict: 'fail' as const,
    checks: [{ cmd: 'pnpm check', exitCode: 1 }],
    findings: [
      {
        id: 'run-r:1#R1',
        key: 'R1',
        severity: 'blocker' as const,
        location: 'src/a.ts:1',
        claim: '导出缺 hash',
        evidence: null,
        requiredAction: '补 hash 后复跑',
        status: 'open' as const,
        note: null,
        addressedByRunId: null,
        updatedAt: NOW,
      },
    ],
    artifact: null,
    createdAt: NOW,
    updatedAt: NOW,
  })

  it('写到 <项目>/docs/reviews/<slug>-<任务id8>-r<rev>.md，返回绝对路径', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wb-export-'))
    const h = setup()
    const project = await h.router.dispatch({
      commandId: 'p1',
      type: 'project.create',
      input: { name: 'P', path: root },
    })
    const workflow = await h.router.dispatch(workflowCommand('w1'))
    const created = await h.router.dispatch({
      commandId: 't1',
      type: 'task.create',
      input: { title: '导出/任务*1', workflowId: idOf(workflow), projectId: idOf(project) },
    })
    const taskId = idOf(created)
    createProjectionWriter(h.db).apply(
      { table: 'review_reports', key: 'run-r:1', row: reportRow(taskId) },
      NOW,
    )

    const result = await h.router.dispatch({
      commandId: 'e1',
      type: 'review.export',
      taskId,
      reportId: 'run-r:1',
    })
    const target = (result.value as { path: string }).path
    expect(target).toBe(
      path.join(root, 'docs', 'reviews', `导出-任务-1-${taskId.slice(0, 8)}-r1.md`),
    )
    const text = readFileSync(target, 'utf8')
    expect(text).toContain('# 评审报告：导出/任务*1')
    expect(text).toContain('R1 [blocker]')
    expect(text).toContain('`pnpm check` → 退出码 1')
  })

  it('没有报告 / 报告 id 不存在 / 任务未归属工作区：分别给出可读的拒绝文案', async () => {
    const h = setup()
    const project = await h.router.dispatch({
      commandId: 'p2',
      type: 'project.create',
      input: { name: 'P', path: mkdtempSync(path.join(tmpdir(), 'wb-export-')) },
    })
    const workflow = await h.router.dispatch(workflowCommand('w2'))
    const created = await h.router.dispatch({
      commandId: 't2',
      type: 'task.create',
      input: { title: '任务', workflowId: idOf(workflow), projectId: idOf(project) },
    })
    const taskId = idOf(created)
    await expect(
      h.router.dispatch({ commandId: 'e2', type: 'review.export', taskId }),
    ).rejects.toThrow('还没有评审报告')

    createProjectionWriter(h.db).apply(
      { table: 'review_reports', key: 'run-r:1', row: reportRow(taskId) },
      NOW,
    )
    await expect(
      h.router.dispatch({ commandId: 'e3', type: 'review.export', taskId, reportId: 'nope' }),
    ).rejects.toThrow('报告不存在')

    // 报告属于别的任务：按 id 取不到（不越权）
    await expect(
      h.router.dispatch({ commandId: 'e4', type: 'review.export', taskId, reportId: 'run-r:1' }),
    ).resolves.toBeTruthy()
  })

  it('任务没有工作区：拒绝（docs/reviews 需要一个仓库落脚）', async () => {
    const h = setup()
    const workflow = await h.router.dispatch(workflowCommand('w3'))
    const created = await h.router.dispatch({
      commandId: 't3',
      type: 'task.create',
      input: { title: '任务', workflowId: idOf(workflow) },
    })
    await expect(
      h.router.dispatch({ commandId: 'e5', type: 'review.export', taskId: idOf(created) }),
    ).rejects.toThrow('未归属工作区')
  })
})

describe('createCommandRouter：review.export 的宿主侧判空（内核已先拒的二次守卫）', () => {
  /** 仅宿主路由跳过内核校验，才能覆盖宿主读库时再判一次的分支。 */
  const hostOnlyRouter = (store: Harness['store']): CommandRouter =>
    createCommandRouter({
      store,
      dispatch: () => ({ facts: [], value: null }) as never,
      executors: { forRuntime: () => null },
      executorDefaults: (key) => ({
        executorKey: key ?? 'dsh',
        command: 'dsh',
        profile: 'multica',
      }),
      hostView: () => null,
    })

  const reportRowFor = (taskId: string, over: Record<string, unknown> = {}) => ({
    id: 'run-r:1',
    taskId,
    stageId: 'st-1',
    runId: 'run-r',
    threadId: null,
    rev: 1,
    verdict: 'fail' as const,
    checks: [],
    findings: [],
    artifact: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  })

  it('报告不存在：不给 id 报无报告可导，给了 id 报该 id（code 为 conflict）', async () => {
    const h = setup()
    const workflow = await h.router.dispatch(workflowCommand('hw-none'))
    const created = await h.router.dispatch({
      commandId: 'ht-none',
      type: 'task.create',
      input: { title: '无报告任务', workflowId: (workflow.value as { id: string }).id },
    })
    const id = (created.value as { id: string }).id
    const router = hostOnlyRouter(h.store)
    await expect(
      router.dispatch({ commandId: 'hx1', type: 'review.export', taskId: id }),
    ).rejects.toMatchObject({ code: 'conflict' })
    await expect(
      router.dispatch({ commandId: 'hx2', type: 'review.export', taskId: id, reportId: 'run-r:9' }),
    ).rejects.toMatchObject({ code: 'conflict' })
    await expect(
      router.dispatch({ commandId: 'hx3b', type: 'review.export', taskId: id }),
    ).rejects.toThrow('还没有评审报告可导出')
    await expect(
      router.dispatch({
        commandId: 'hx4b',
        type: 'review.export',
        taskId: id,
        reportId: 'run-r:9',
      }),
    ).rejects.toThrow('报告不存在: run-r:9')
  })

  it('reportId 缺省时宿主导出与内核一致选 locateReport（打回报告优先于高 rev 其它报告）', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wb-export-'))
    const h = setup()
    const project = await h.router.dispatch({
      commandId: 'ps1',
      type: 'project.create',
      input: { name: 'P', path: root },
    })
    const workflow = await h.router.dispatch(workflowCommand('ws1'))
    const workflowId = (workflow.value as { id: string }).id
    const created = await h.router.dispatch({
      commandId: 'ts1',
      type: 'task.create',
      input: {
        title: '任务',
        workflowId,
        projectId: (project.value as { id: string }).id,
      },
    })
    const taskId = (created.value as { id: string }).id
    const currentStageId = (
      h.db.prepare('SELECT current_stage_id FROM tasks WHERE id = ?').get(taskId) as unknown as {
        current_stage_id: string
      }
    ).current_stage_id
    const reviewStageId = (
      h.db
        .prepare('SELECT id FROM workflow_stages WHERE workflow_id = ? AND id != ?')
        .get(workflowId, currentStageId) as unknown as { id: string }
    ).id
    // 让验收阶段 failed goto 到当前阶段（构成「打回当前阶段报告」），另一条报告 rev 更大
    h.db
      .prepare('UPDATE workflow_stages SET exits_json = ? WHERE id = ?')
      .run(JSON.stringify({ failed: { do: 'goto', stageId: currentStageId } }), reviewStageId)
    const base = reportRowFor(taskId)
    createProjectionWriter(h.db).apply(
      {
        table: 'review_reports',
        key: 'run-r:1',
        row: { ...base, id: 'run-r:1', rev: 1, stageId: reviewStageId },
      },
      NOW,
    )
    createProjectionWriter(h.db).apply(
      {
        table: 'review_reports',
        key: 'run-r:2',
        row: { ...base, id: 'run-r:2', rev: 2, stageId: currentStageId },
      },
      NOW,
    )
    const result = await h.router.dispatch({ commandId: 'es1', type: 'review.export', taskId })
    expect((result.value as { path: string }).path).toContain('-r1.md')
  })

  it('报告在但任务行已不存在：报「任务不存在」（脏投影下的二次判空）', async () => {
    const h = setup()
    // 造脏投影：报告指向一个已经没有任务行的 taskId（外键关掉才能构造）
    h.db.exec('PRAGMA foreign_keys = OFF')
    createProjectionWriter(h.db).apply(
      { table: 'review_reports', key: 'run-r:1', row: reportRowFor('t-ghost') },
      NOW,
    )
    await expect(
      hostOnlyRouter(h.store).dispatch({
        commandId: 'hx3',
        type: 'review.export',
        taskId: 't-ghost',
      }),
    ).rejects.toThrow('任务不存在: t-ghost')
  })

  it('任务未归属工作区：报告与任务都在也拒绝（docs/reviews 需要一个仓库落脚）', async () => {
    const h = setup()
    const workflow = await h.router.dispatch(workflowCommand('hw1'))
    const created = await h.router.dispatch({
      commandId: 'ht1',
      type: 'task.create',
      input: { title: '没有项目的任务', workflowId: (workflow.value as { id: string }).id },
    })
    const taskId = (created.value as { id: string }).id
    createProjectionWriter(h.db).apply(
      { table: 'review_reports', key: 'run-r:1', row: reportRowFor(taskId) },
      NOW,
    )
    await expect(
      hostOnlyRouter(h.store).dispatch({ commandId: 'hx4', type: 'review.export', taskId }),
    ).rejects.toThrow('未归属工作区')
  })

  it('项目行已不存在（脏投影）：同样按「未归属工作区」拒绝，不抛原始错误', async () => {
    const h = setup()
    const project = await h.router.dispatch({
      commandId: 'hp2',
      type: 'project.create',
      input: { name: 'P', path: mkdtempSync(path.join(tmpdir(), 'wb-export-')) },
    })
    const workflow = await h.router.dispatch(workflowCommand('hw2'))
    const created = await h.router.dispatch({
      commandId: 'ht2',
      type: 'task.create',
      input: {
        title: '项目被删的任务',
        workflowId: (workflow.value as { id: string }).id,
        projectId: (project.value as { id: string }).id,
      },
    })
    const taskId = (created.value as { id: string }).id
    createProjectionWriter(h.db).apply(
      { table: 'review_reports', key: 'run-r:1', row: reportRowFor(taskId) },
      NOW,
    )
    // 项目行消失、任务行仍带着 projectId（外键关掉才能构造）
    h.db.exec('PRAGMA foreign_keys = OFF')
    h.db.prepare('DELETE FROM projects WHERE id = ?').run((project.value as { id: string }).id)
    await expect(
      hostOnlyRouter(h.store).dispatch({ commandId: 'hx5', type: 'review.export', taskId }),
    ).rejects.toThrow('未归属工作区')
  })
})

describe('host/commands 项目 AGENTS.md（M53）', () => {
  it('project.create 后用项目路径与名称补一份默认 AGENTS.md', async () => {
    const ensure = vi.fn((path: string): ProjectAgentsInit => ({
      path: `${path}/AGENTS.md`,
      created: true,
      error: null,
    }))
    const { router } = setup({ projectAgents: ensure })

    const result = await router.dispatch(projectCommand())

    expect(ensure).toHaveBeenCalledWith('D:/work', '工作台')
    expect(result.facts.map((fact) => fact.type)).toEqual(['project.created'])
  })

  it('生成失败不影响项目创建（诊断走 warn 出口）', async () => {
    const ensure = vi.fn((): ProjectAgentsInit => ({
      path: 'D:/work/AGENTS.md',
      created: false,
      error: '工作区目录不存在',
    }))
    const warn = vi.fn()
    const { router, store } = setup({ projectAgents: ensure, warn })

    const result = await router.dispatch(projectCommand())

    expect(result.value).not.toBeNull()
    expect(store.query('projects.all')).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('AGENTS.md'))
  })

  it('未装配时什么都不做（宿主测试与真实装配解耦）', async () => {
    const { router, store } = setup()

    await router.dispatch(projectCommand())

    expect(store.query('projects.all')).toHaveLength(1)
  })

  it('projects.all 查不到刚建的项目（投影还没就绪）：跳过生成，不抛也不误报', async () => {
    // 事实已入账、投影行还没读到：这条路上「找不到项目」是正常的中间态，
    // 不能因为查不到就抛（项目创建已经成功，AGENTS.md 只是附加动作）。
    const ensure = vi.fn((): ProjectAgentsInit => ({
      path: 'D:/work/AGENTS.md',
      created: true,
      error: null,
    }))
    const db = createMemoryDb()
    openDbs.push(db)
    const store = createStore({
      db,
      kernel: { decide, project, viewSpec, nextWakeAt },
      now: () => NOW,
    })
    const blind = {
      ...store,
      query: (view: string, params?: unknown): unknown =>
        view === 'projects.all' ? [] : store.query(view as never, params as never),
    }

    const router = createCommandRouter({
      store: blind as unknown as ReturnType<typeof createStore>,
      dispatch: (input) => store.dispatch(input),
      executors: {
        forRuntime: () => ({ probe: async () => readyProbe }) as unknown as ExecutorPort,
      },
      executorDefaults: () => ({ executorKey: 'dsh', command: 'dsh', profile: 'multica' }),
      hostView: () => [],
      projectAgents: ensure,
    })

    const result = await router.dispatch(projectCommand())

    expect(result.facts.map((fact) => fact.type)).toEqual(['project.created'])
    expect(ensure).not.toHaveBeenCalled()
  })
})
