import type { Command } from '@workbench/protocol/commands'
import type { CommandDispatchResult, FactsEvent, KernelEvent } from '@workbench/protocol/ipc'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'

export interface KernelTransport {
  dispatch<C extends Command>(command: C): Promise<CommandDispatchResult<C>>
  query<T extends ViewId>(view: T, params?: ViewParams<T>): Promise<ViewResult<T>>
  subscribe(handler: (event: KernelEvent) => void): () => void
}

export function viewKey(view: ViewId, params?: ViewParams<ViewId>): string {
  return params === undefined || params === null ? view : `${view}|${JSON.stringify(params)}`
}

export interface KernelViewState<T extends ViewId> {
  data: ViewResult<T> | undefined
  error: string | null
  loading: boolean
}

interface ViewEntry {
  view: ViewId
  params: ViewParams<ViewId> | undefined
  value: unknown
  ready: boolean
  stale: boolean
  loading: boolean
  error: string | null
  state: KernelViewState<ViewId>
  listeners: Set<() => void>
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export interface KernelStore {
  readonly seq: number
  start(): Promise<void>
  dispatch<C extends Command>(command: C): Promise<CommandDispatchResult<C>>
  query<T extends ViewId>(view: T, params?: ViewParams<T>): Promise<ViewResult<T>>
  peek<T extends ViewId>(view: T, params?: ViewParams<T>): ViewResult<T> | undefined
  peekState<T extends ViewId>(view: T, params?: ViewParams<T>): KernelViewState<T> | undefined
  watch(view: ViewId, params: ViewParams<ViewId> | undefined, listener: () => void): () => void
  /** 聊天流旁路：仅供实时显示，事实仍是数据源。 */
  onStream(listener: (event: KernelEvent) => void): () => void
  applyEvent(event: KernelEvent): void
  stop(): void
}

const RUN_VIEWS: readonly ViewId[] = [
  'tasks.executing',
  'projects.executing',
  'runtimes.statuses',
  'runs.byTask',
  'run.byId',
  'run.events',
  'run.last-event-seq',
  'runs.active-by-task',
  'runs.active-by-conversation',
  'run.approvals',
]

/** 规则运行摘要随 run 生命周期事实失效；流帧 / 租约续期 / 用量不触发。 */
const RUN_RULE_VIEWS: readonly ViewId[] = [...RUN_VIEWS, 'rules.runs']

const TASK_VIEWS: readonly ViewId[] = [
  'tasks.byWorkflow',
  'tasks.byProject',
  'tasks.unassigned',
  'task.byId',
  'tasks.executing',
  'projects.executing',
  'comments.byTask',
]

const INVALIDATION: ReadonlyArray<{ prefix: string; views: readonly ViewId[] }> = [
  { prefix: 'workflow.', views: ['workflows.all', 'tasks.byWorkflow', 'task.byId'] },
  { prefix: 'stage.', views: ['workflows.all', 'tasks.byWorkflow'] },
  { prefix: 'agent.', views: ['agents.all', 'workflows.all'] },
  { prefix: 'runtime.', views: ['runtimes.all', 'runtimes.statuses'] },
  // 项目行变化时看板标题要重取（任务归属不随项目改名变）。
  { prefix: 'project.', views: ['projects.all', 'tasks.byProject', 'tasks.unassigned'] },
  // 不挂 run 的任务停机卡只随 task.removed 消失，仍需失效卡片视图。
  { prefix: 'task.removed', views: [...TASK_VIEWS, 'cards.open', 'cards.byRun'] },
  { prefix: 'task.', views: TASK_VIEWS },
  // run.removed 必须排在 run. 前并失效卡片视图，否则通知条会留下无关闭入口的死条目。
  { prefix: 'run.removed', views: [...RUN_RULE_VIEWS, 'cards.open', 'cards.byRun'] },
  { prefix: 'run.queued', views: RUN_RULE_VIEWS },
  { prefix: 'run.claimed', views: RUN_RULE_VIEWS },
  { prefix: 'run.waiting', views: RUN_RULE_VIEWS },
  { prefix: 'run.succeeded', views: RUN_RULE_VIEWS },
  { prefix: 'run.failed', views: RUN_RULE_VIEWS },
  { prefix: 'run.cancelled', views: RUN_RULE_VIEWS },
  { prefix: 'run.abandoned', views: RUN_RULE_VIEWS },
  { prefix: 'run.', views: RUN_VIEWS },
  { prefix: 'card.', views: ['cards.open', 'cards.byRun'] },
  { prefix: 'mandate.', views: ['mandates.byTask'] },
  {
    prefix: 'conversation.',
    views: [
      'conversations.all',
      'conversations.byProject',
      'conversations.unassigned',
      'messages.byConversation',
      'rules.runs',
    ],
  },
  {
    prefix: 'message.',
    views: [
      'messages.byConversation',
      'conversations.all',
      'conversations.byProject',
      'conversations.unassigned',
    ],
  },
  {
    prefix: 'rules.replaced',
    views: ['rules.all', 'rules.next', 'rules.runs', 'authority.current'],
  },
  { prefix: 'rule.fired', views: ['rules.all', 'rules.next', 'rules.runs'] },
  { prefix: 'plugins.replaced', views: ['plugins.all', 'plugins.settings'] },
  { prefix: 'thread.', views: ['thread.byId'] },
  // 外部事件可能归入或重开线程，event. 也失效线程视图；未命中时多取一次无害。
  { prefix: 'event.', views: ['thread.byId'] },
]

function invalidatedViews(types: readonly string[]): Set<ViewId> | null {
  const affected = new Set<ViewId>()
  for (const type of types) {
    const rule = INVALIDATION.find((entry) => type.startsWith(entry.prefix))
    if (rule === undefined) return null
    for (const view of rule.views) affected.add(view)
  }
  return affected
}

/** commandId 是幂等键；无 WebCrypto 时退化为时间戳加计数（仅测试环境）。 */
let fallbackId = 0
function nextCommandId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID()
  fallbackId += 1
  return `cmd-${Date.now()}-${fallbackId}`
}

export function createKernelStore(transport: KernelTransport): KernelStore {
  const entries = new Map<string, ViewEntry>()
  const streamListeners = new Set<(event: KernelEvent) => void>()
  let seq = 0
  let started: Promise<void> | null = null
  let unsubscribeTransport: (() => void) | null = null
  const buffered: FactsEvent[] = []
  let snapshotReady = false

  const entryFor = (view: ViewId, params: ViewParams<ViewId> | undefined): ViewEntry => {
    const key = viewKey(view, params)
    const existing = entries.get(key)
    if (existing) return existing
    const created: ViewEntry = {
      view,
      params,
      value: undefined,
      ready: false,
      stale: false,
      loading: false,
      error: null,
      state: { data: undefined, error: null, loading: false },
      listeners: new Set(),
    }
    entries.set(key, created)
    return created
  }

  const publish = (entry: ViewEntry): void => {
    entry.state = {
      data: entry.ready ? (entry.value as ViewResult<ViewId>) : undefined,
      error: entry.error,
      loading: entry.loading,
    }
    for (const listener of entry.listeners) listener()
  }

  const fetchEntry = (entry: ViewEntry): void => {
    if (entry.loading) return
    entry.loading = true
    entry.stale = false
    publish(entry)
    transport
      .query(entry.view, entry.params)
      .then((value) => {
        entry.value = value
        entry.ready = true
        entry.error = null
        entry.loading = false
        publish(entry)
        // 请求期间又有事实失效：再取一次，避免把旧值当最新。
        if (entry.stale) fetchEntry(entry)
      })
      .catch((error: unknown) => {
        entry.loading = false
        // 失败保留旧值并交给订阅者展示错误，下次失效或订阅时再试。
        entry.error = errorText(error)
        publish(entry)
      })
  }

  const invalidate = (views: Set<ViewId> | null): void => {
    for (const entry of entries.values()) {
      if (views !== null && !views.has(entry.view)) continue
      entry.stale = true
      if (entry.listeners.size > 0) fetchEntry(entry)
    }
  }

  const handleEvent = (event: KernelEvent): void => {
    if (event.kind !== 'facts') {
      for (const listener of streamListeners) listener(event)
      return
    }
    if (!snapshotReady) {
      buffered.push(event)
      return
    }
    if (event.seq > seq) seq = event.seq
    invalidate(invalidatedViews(event.types))
  }

  const start = (): Promise<void> => {
    if (started) return started
    // 先订阅再取快照：加载期间的增量先缓冲，再按 seq 续传。
    unsubscribeTransport = transport.subscribe(handleEvent)
    started = transport
      .query('kernel.seq')
      .then((value) => {
        seq = value
        snapshotReady = true
        for (const event of buffered) {
          if (event.seq > seq) {
            seq = event.seq
            invalidate(invalidatedViews(event.types))
          }
        }
        buffered.length = 0
      })
      .catch(() => {
        // 快照失败不阻塞 UI：按到达顺序应用已缓冲的事实。
        snapshotReady = true
        for (const event of buffered) handleEvent(event)
        buffered.length = 0
      })
    return started
  }

  return {
    get seq() {
      return seq
    },
    start,
    dispatch: <C extends Command>(command: C): Promise<CommandDispatchResult<C>> => {
      const withId =
        command.commandId === undefined || command.commandId === ''
          ? ({ ...command, commandId: nextCommandId() } as C)
          : command
      return transport.dispatch(withId)
    },
    query: <T extends ViewId>(view: T, params?: ViewParams<T>): Promise<ViewResult<T>> =>
      transport.query(view, params),
    peek: <T extends ViewId>(view: T, params?: ViewParams<T>): ViewResult<T> | undefined => {
      const entry = entries.get(viewKey(view, params as ViewParams<ViewId> | undefined))
      return entry?.ready === true ? (entry.value as ViewResult<T>) : undefined
    },
    peekState: <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): KernelViewState<T> | undefined => {
      const entry = entries.get(viewKey(view, params as ViewParams<ViewId> | undefined))
      return entry?.state as KernelViewState<T> | undefined
    },
    watch: (view, params, listener) => {
      const entry = entryFor(view, params)
      entry.listeners.add(listener)
      if (!entry.ready || entry.stale) fetchEntry(entry)
      return () => {
        entry.listeners.delete(listener)
      }
    },
    onStream: (listener) => {
      streamListeners.add(listener)
      return () => {
        streamListeners.delete(listener)
      }
    },
    applyEvent: handleEvent,
    stop: () => {
      unsubscribeTransport?.()
      unsubscribeTransport = null
      streamListeners.clear()
      for (const entry of entries.values()) entry.listeners.clear()
      entries.clear()
      started = null
      snapshotReady = false
      buffered.length = 0
    },
  }
}

let current: KernelStore | null = null

export function configureKernel(transport: KernelTransport): KernelStore {
  current?.stop()
  current = createKernelStore(transport)
  void current.start()
  return current
}

export function getKernelStore(): KernelStore {
  if (current === null) throw new Error('kernelStore 未装配（先调用 configureKernel）')
  return current
}

export function resetKernelForTest(): void {
  current?.stop()
  current = null
}
