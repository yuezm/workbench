/** 需要执行器探测或删除前取消活跃 run 的命令才由宿主编排，其余交 effects.dispatch。 */
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Store } from '@workbench/host-store/index'
import type { DispatchResult } from '@workbench/host-store/index'
import type { Fact } from '@workbench/kernel/core/types'
import type { Runtime } from '@workbench/protocol/entities'
import type { Card } from '@workbench/protocol/entities'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { Command } from '@workbench/protocol/commands'
import type { Capability, PluginManifest } from '@workbench/protocol/manifest'
import type { PluginSetting, PluginSettingsView, PluginView } from '@workbench/protocol/plugins'
import type { DispatchResult as IpcDispatchResult, FactSummary } from '@workbench/protocol/ipc'
import type { ExecutorPort } from '@workbench/protocol/executor'
import {
  HOST_VIEW_IDS,
  type HostViewId,
  type ViewId,
  type ViewParams,
} from '@workbench/protocol/views'
import { validateCommand, validateQuery } from '@workbench/protocol/validate'
import { mergePluginSetting, type PluginSettingSeed } from '@workbench/kernel/scopes/plugins'
import { StoreError } from '@workbench/host-store/errors'
import { reviewDocFileName, reviewMarkdown } from '@workbench/kernel/scopes/review'
import { writeProjectDoc } from './artifacts'
import type { ProjectAgentsInit } from './project-agents'
import type { ReviewReport } from '@workbench/protocol/review'
import { isDeclaredAppEvent } from '@workbench/app-events'

export interface ExecutorDefaults {
  executorKey: string
  command: string
  profile: string
}

export type HostViewResolver = (
  view: HostViewId,
  params: Record<string, string> | undefined,
) => unknown

/** 内核不认识插件目录，磁盘能力与 secret 读写只能由宿主判断。 */
export interface PluginCommandDeps {
  entry(id: string): { manifest: PluginManifest; builtin: boolean } | null
  view(id: string): PluginView | null
  writeSecrets(pluginId: string, secrets: Record<string, string | null>): void
}

export interface CommandRouterDeps {
  store: Store
  dispatch: (input: unknown) => DispatchResult
  executors: { forRuntime(runtime: Runtime): ExecutorPort | null }
  executorDefaults: (key: string | undefined) => ExecutorDefaults
  hostView: HostViewResolver
  plugins?: PluginCommandDeps
  /** 依赖注入以免测试真的写盘；未注入时不生成。 */
  projectAgents?: (projectPath: string, projectName: string) => ProjectAgentsInit
  /** 诊断出口（装配根传 `log`）：自动生成 AGENTS.md 失败时留痕，不打断命令 */
  warn?: (message: string) => void
  newCommandId?: () => string
}

export interface CommandRouter {
  dispatch(command: unknown): Promise<IpcDispatchResult<unknown>>
  query(view: unknown, params?: unknown): Promise<unknown>
}

const summarize = (facts: readonly Fact[]): FactSummary[] =>
  facts.map((fact) => ({ seq: fact.seq, type: fact.type, at: fact.at }))

const entityIdOf = (facts: readonly Fact[], type: Fact['type']): string | null => {
  for (const fact of facts) {
    if (fact.type !== type) continue
    const payload = fact.payload as Record<string, unknown>
    for (const value of Object.values(payload)) {
      if (typeof value === 'object' && value !== null && 'id' in value) {
        const id = (value as { id: unknown }).id
        return typeof id === 'string' ? id : null
      }
    }
  }
  return null
}

export function createCommandRouter(deps: CommandRouterDeps): CommandRouter {
  const { store } = deps
  const nextCommandId = deps.newCommandId ?? (() => randomUUID())

  const runtimePort = (runtime: Runtime): ExecutorPort => {
    const port = deps.executors.forRuntime(runtime)
    if (port === null) throw new StoreError('not_found', '执行器插件未注册: ' + runtime.executorKey)
    return port
  }

  const draftRuntime = (
    input: {
      executorKey?: string
      name: string
      command?: string
      profile?: string
      argsTemplate?: string
    },
    defaults: ExecutorDefaults,
  ): Runtime => ({
    id: 'draft',
    name: input.name.trim(),
    executorKey: input.executorKey ?? defaults.executorKey,
    command: input.command?.trim() || defaults.command,
    profile: input.profile?.trim() || defaults.profile,
    argsTemplate: input.argsTemplate?.trim() ?? '',
    enabled: true,
    createdAt: '',
    lastProbe: null,
  })

  const probeRuntime = async (port: ExecutorPort, runtime: Runtime) => {
    if (port.probe === undefined) {
      throw new StoreError('unsupported', '执行器不支持探测: ' + runtime.executorKey)
    }
    return port.probe(runtime)
  }

  const saveProbe = (
    runtimeId: string,
    probe: Awaited<ReturnType<typeof probeRuntime>>,
  ): Fact[] => {
    const result = deps.dispatch({
      type: 'runtime.probed',
      commandId: nextCommandId(),
      id: runtimeId,
      probe,
    })
    return result.facts
  }

  const runtimeById = (id: string): Runtime | null =>
    store.query('runtimes.all').find((runtime) => runtime.id === id) ?? null
  const agentById = (id: string) =>
    store.query('agents.all').find((agent) => agent.id === id) ?? null
  const workflowById = (id: string) =>
    store.query('workflows.all').find((workflow) => workflow.id === id) ?? null
  const taskById = (id: string) => store.query('task.byId', { taskId: id })

  /** 删除前必须取消活跃 run，否则投影删掉 run 后进程成孤儿。 */
  const cancelRuns = (runs: ReadonlyArray<{ id: string }>): void => {
    for (const run of runs) {
      try {
        deps.dispatch({ type: 'run.cancel', runId: run.id })
      } catch {
        // run 可能在查询与取消之间刚好结束，内核拒绝终态取消，删除不因此失败。
      }
    }
  }

  const preflight = (command: Command): void => {
    if (command.type === 'app.event' && !isDeclaredAppEvent(command.appId, command.eventType)) {
      throw new StoreError(
        'invalid_input',
        `未声明的事件类型: ${command.appId}/${command.eventType}`,
      )
    }
    if (command.type === 'task.remove') {
      cancelRuns(store.query('runs.active-by-task', { taskId: command.id }))
      return
    }
    if (command.type === 'workflow.remove') {
      for (const task of store.query('tasks.byWorkflow', { workflowId: command.id })) {
        cancelRuns(store.query('runs.active-by-task', { taskId: task.id }))
      }
      return
    }
    if (command.type === 'chat.remove') {
      cancelRuns(
        store.query('runs.active-by-conversation', { conversationId: command.conversationId }),
      )
    }
  }

  const valueOf = (command: Command, facts: readonly Fact[]): unknown => {
    switch (command.type) {
      case 'workflow.create':
      case 'workflow.update': {
        const id =
          command.type === 'workflow.update' ? command.id : entityIdOf(facts, 'workflow.created')
        return id === null ? null : workflowById(id)
      }
      case 'agent.create':
      case 'agent.update': {
        const id = command.type === 'agent.update' ? command.id : entityIdOf(facts, 'agent.created')
        return id === null ? null : agentById(id)
      }
      case 'runtime.create':
      case 'runtime.update': {
        const id =
          command.type === 'runtime.update' ? command.id : entityIdOf(facts, 'runtime.created')
        return id === null ? null : runtimeById(id)
      }
      case 'runtime.probe': {
        const fact = facts.find((item) => item.type === 'runtime.probed')
        return fact === undefined ? null : (fact.payload as { runtime: Runtime }).runtime.lastProbe
      }
      case 'project.create':
      case 'project.update': {
        const id =
          command.type === 'project.update' ? command.id : entityIdOf(facts, 'project.created')
        return id === null
          ? null
          : (store.query('projects.all').find((item) => item.id === id) ?? null)
      }
      case 'task.create':
      case 'task.move':
      case 'task.update':
      case 'task.archive': {
        const id = command.type === 'task.create' ? entityIdOf(facts, 'task.created') : command.id
        return id === null ? null : taskById(id)
      }
      case 'card.answer':
      case 'card.resolve': {
        const fact = facts.find(
          (item) =>
            item.type === (command.type === 'card.answer' ? 'card.answered' : 'card.resolved'),
        )
        return fact === undefined ? null : (fact.payload as { card: Card }).card
      }
      case 'chat.create': {
        const id = entityIdOf(facts, 'conversation.created')
        return id === null
          ? null
          : (store.query('conversations.all').find((item) => item.id === id) ?? null)
      }
      case 'rules.replace':
        // 整批保存后直接返回新快照，免得 IPC 再发一次查询。
        return store.query('rules.all')
      case 'rule.trigger': {
        const id = entityIdOf(facts, 'task.created')
        return id === null ? null : taskById(id)
      }
      case 'task.comment': {
        const fact = facts.find((item) => item.type === 'task.comment_added')
        return fact === undefined ? null : (fact.payload as { comment: TaskComment }).comment
      }
      case 'plugins.replace':
        return store.query('plugins.settings')
      case 'plugin.set':
        return null
      // 只改状态 / 只入账、没有可回传实体的命令：显式登记成 null，不靠 `default` 吞掉。
      // 新增一条命令却忘了在这里登记时，下面的穷尽断言会直接编译报错（`command` 在这里已是
      // never）；`v8 ignore` 只豁免覆盖率——这一支在产品路径上不可达，不该靠写测试把它「覆盖」掉。
      case 'workflow.remove':
      case 'agent.remove':
      case 'runtime.remove':
      case 'runtime.probed':
      case 'project.remove':
      case 'task.tier':
      case 'task.stop':
      case 'task.remove':
      case 'task.rerun':
      case 'task.reask':
      case 'chat.send':
      case 'chat.remove':
      case 'chat.cancel':
      case 'chat.archive':
      case 'app.event':
      case 'rule.replay':
      case 'thread.open':
      case 'thread.note':
      case 'thread.close':
      case 'thread.bind':
      case 'thread.remove':
      case 'review.export':
        return null
    }
    // 穷尽断言：switch 已覆盖全部命令，`command` 到这里是 never；漏一条这条就编不过。
    // 放在 switch **外面**而不是 `default:` 里：switch 的 default 会变成一条永远走不到的
    // 分支（覆盖率为它扣分，只能靠忽略注释兜），而 switch 外的这段本来就只有这一条路径。
    /* v8 ignore start */
    const unhandled: never = command
    return unhandled
    /* v8 ignore stop */
  }

  const executePlain = (command: Command): Fact[] => {
    preflight(command)
    return deps.dispatch(command).facts
  }

  /** 仅新建项目时补 AGENTS.md，不能给更新指向的既有仓库塞文件；失败不阻断。 */
  const initAgentsOfCreated = (facts: readonly Fact[]): void => {
    const ensure = deps.projectAgents
    if (ensure === undefined) return
    const id = entityIdOf(facts, 'project.created')
    const project = store.query('projects.all').find((item) => item.id === id)
    if (project === undefined) return
    const result = ensure(project.path, project.name)
    if (result.error !== null) deps.warn?.('AGENTS.md 未生成: ' + result.error)
  }

  const createRuntime = async (
    command: Extract<Command, { type: 'runtime.create' }>,
  ): Promise<IpcDispatchResult<unknown>> => {
    const defaults = deps.executorDefaults(command.input.executorKey)
    const draft = draftRuntime(command.input, defaults)
    const port = runtimePort(draft)
    const probe = await probeRuntime(port, draft)
    if (probe.state !== 'ready') {
      throw new StoreError('conflict', `探测失败：${probe.error ?? '未知错误'}`)
    }
    const created = deps.dispatch({
      type: 'runtime.create',
      commandId: command.commandId,
      input: {
        ...command.input,
        executorKey: draft.executorKey,
        command: draft.command,
        profile: draft.profile,
        argsTemplate: draft.argsTemplate,
      },
    })
    const runtimeId = entityIdOf(created.facts, 'runtime.created')
    if (runtimeId === null) throw new StoreError('unsupported', '缺少事实: runtime.created')
    const probed = saveProbe(runtimeId, probe)
    const facts = [...created.facts, ...probed]
    store.rememberCommand(command.commandId, facts)
    return { facts: summarize(facts), value: runtimeById(runtimeId) }
  }

  const updateRuntime = async (
    command: Extract<Command, { type: 'runtime.update' }>,
  ): Promise<IpcDispatchResult<unknown>> => {
    const updated = deps.dispatch({
      type: 'runtime.update',
      commandId: command.commandId,
      id: command.id,
      patch: command.patch,
    })
    const runtime = runtimeById(command.id)
    if (runtime === null) throw new StoreError('not_found', '运行时不存在: ' + command.id)
    const probe = await probeRuntime(runtimePort(runtime), runtime)
    const probed = saveProbe(runtime.id, probe)
    const facts = [...updated.facts, ...probed]
    store.rememberCommand(command.commandId, facts)
    return { facts: summarize(facts), value: runtimeById(command.id) }
  }

  const probeOnly = async (
    command: Extract<Command, { type: 'runtime.probe' }>,
  ): Promise<IpcDispatchResult<unknown>> => {
    const runtime = runtimeById(command.id)
    if (runtime === null) throw new StoreError('not_found', '运行时不存在: ' + command.id)
    const probe = await probeRuntime(runtimePort(runtime), runtime)
    const facts = saveProbe(runtime.id, probe)
    store.rememberCommand(command.commandId, facts)
    return { facts: summarize(facts), value: probe }
  }

  /**
   * 编排：把评审报告提升为项目文档（M14）。
   *
   * 内核只做归属校验（零事实），这里做真正的事：定位报告 → 读任务与项目 → 生成 markdown →
   * 写到 `<项目>/docs/reviews/<文件名>`。写盘失败直接抛（用户显式点的动作，不能悄悄失败）。
   */
  const exportReview = (
    command: Extract<Command, { type: 'review.export' }>,
  ): IpcDispatchResult<unknown> => {
    const facts = deps.dispatch(command).facts
    const reports: ReviewReport[] = store.query('reviews.byTask', { taskId: command.taskId })
    const report =
      command.reportId === undefined
        ? reports[reports.length - 1]
        : reports.find((item) => item.id === command.reportId)
    if (report === undefined) {
      throw new StoreError('not_found', '报告不存在: ' + (command.reportId ?? '（最新）'))
    }
    const task = taskById(command.taskId)
    if (task === null) throw new StoreError('not_found', '任务不存在: ' + command.taskId)
    const project =
      task.projectId === null
        ? null
        : (store.query('projects.all').find((item) => item.id === task.projectId) ?? null)
    if (project === null)
      throw new StoreError('conflict', '任务未归属工作区，无法落到 docs/reviews')
    const target = writeProjectDoc(
      path.join(project.path, 'docs', 'reviews'),
      reviewDocFileName(task.title, task.id, report.rev),
      reviewMarkdown(task.title, report),
    )
    return { facts: summarize(facts), value: { path: target } }
  }
  const defaultPluginConfig = (manifest: PluginManifest): PluginSetting['config'] => {
    const config: PluginSetting['config'] = {}
    for (const field of manifest.config ?? []) {
      if (field.type === 'secret') continue
      if (field.default !== undefined) config[field.key] = field.default
    }
    return config
  }

  const setPlugin = (
    command: Extract<Command, { type: 'plugin.set' }>,
  ): IpcDispatchResult<unknown> => {
    const pluginDeps = deps.plugins
    if (pluginDeps === undefined) throw new StoreError('unsupported', '插件设置未装配')
    const entry = pluginDeps.entry(command.pluginId)
    if (entry === null) throw new StoreError('not_found', '插件不存在: ' + command.pluginId)
    const current: PluginSettingsView = store.query('plugins.settings')
    const existing = current.settings.find((setting) => setting.id === command.pluginId)
    const seed: PluginSettingSeed = existing ?? {
      id: command.pluginId,
      kind: entry.manifest.kind,
      enabled: entry.builtin,
      granted: entry.builtin ? [...entry.manifest.capabilities] : [],
      config: defaultPluginConfig(entry.manifest),
    }
    const merged = mergePluginSetting(seed, command)
    const declared = entry.manifest.capabilities
    const undeclared = merged.granted.find(
      (capability: Capability) => !declared.includes(capability),
    )
    if (undeclared !== undefined) {
      throw new StoreError('invalid_input', '插件未声明该能力: ' + undeclared)
    }
    if (command.secrets !== undefined) {
      const allowed = new Set(
        (entry.manifest.config ?? [])
          .filter((field) => field.type === 'secret')
          .map((field) => field.key),
      )
      const unknown = Object.keys(command.secrets).find((key) => !allowed.has(key))
      if (unknown !== undefined) {
        throw new StoreError('invalid_input', '插件未声明该 secret 字段: ' + unknown)
      }
    }
    const settings = [...current.settings.filter((setting) => setting.id !== merged.id), merged]
    deps.dispatch({ type: 'plugins.replace', commandId: command.commandId, settings })
    if (command.secrets !== undefined) pluginDeps.writeSecrets(command.pluginId, command.secrets)
    return {
      facts: summarize(store.commandFacts(command.commandId) ?? []),
      value: pluginDeps.view(command.pluginId),
    }
  }

  return {
    dispatch: async (command) => {
      const validated = validateCommand(command)
      if (!validated.ok) throw new StoreError('invalid_input', validated.message)
      const parsed = validated.command

      // 同一 commandId 重放直接返回原事实，不重复探测或决策。
      const replay = store.commandFacts(parsed.commandId)
      if (replay !== null) {
        return { facts: summarize(replay), value: valueOf(parsed, replay) }
      }

      if (parsed.type === 'runtime.create') return createRuntime(parsed)
      if (parsed.type === 'runtime.update') return updateRuntime(parsed)
      if (parsed.type === 'runtime.probe') return probeOnly(parsed)
      if (parsed.type === 'plugin.set') return setPlugin(parsed)
      if (parsed.type === 'review.export') return exportReview(parsed)

      const facts = executePlain(parsed)
      if (parsed.type === 'project.create') initAgentsOfCreated(facts)
      return { facts: summarize(facts), value: valueOf(parsed, facts) }
    },
    query: async (view, params) => {
      const validated = validateQuery(view, params)
      if (!validated.ok) throw new StoreError('invalid_input', validated.message)
      if ((HOST_VIEW_IDS as readonly string[]).includes(validated.view)) {
        // 宿主视图参数全是字符串 id；数字只出现在 DB 侧的聚合视图。
        return deps.hostView(
          validated.view as HostViewId,
          validated.params as Record<string, string> | undefined,
        )
      }
      return store.query(validated.view as ViewId, validated.params as ViewParams<ViewId>)
    },
  }
}
