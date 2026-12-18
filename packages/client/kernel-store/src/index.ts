import type { Command } from '@workbench/protocol/commands'
import type { CommandDispatchResult, FactsEvent, KernelEvent } from '@workbench/protocol/ipc'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'

/**
 * renderer 侧的内核 store（M5 D8）：
 *
 * - **快照 + seq**：启动先 subscribe 并缓冲，再 `query('kernel.seq')` 取水位，
 *   最后回放 `seq > 水位` 的批次（断线重连/刷新窗口同一条路径）。
 * - **按需取视图**：订阅者只声明视图；收到 facts 只做失效，视图在失效后重取。
 * - **单订阅**：整个窗口只有一个 `transport.subscribe`，由本模块统一转发。
 * - **不做乐观更新**：写命令成功后等事实批次回来，再按失效表重取。
 */
export interface KernelTransport {
  dispatch<C extends Command>(command: C): Promise<CommandDispatchResult<C>>
  query<T extends ViewId>(view: T, params?: ViewParams<T>): Promise<ViewResult<T>>
  subscribe(handler: (event: KernelEvent) => void): () => void
}

/** 视图缓存键：视图 id + 参数的稳定序列化。 */
export function viewKey(view: ViewId, params?: ViewParams<ViewId>): string {
  return params === undefined || params === null ? view : `${view}|${JSON.stringify(params)}`
}

/** 视图订阅状态：`data` 未就绪为 undefined；`error` 为最近一次查询失败文案。 */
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
  /** 最近一次已知的事实水位（启动快照 + 收到的事实批次）。 */
  readonly seq: number
  /** 先订阅后取快照；重复调用只启动一次。 */
  start(): Promise<void>
  /** 唯一写入口；缺 `commandId` 时补一个（幂等键，base 由 transport 保证）。 */
  dispatch<C extends Command>(command: C): Promise<CommandDispatchResult<C>>
  /** 单次查询（不经缓存；启动快照也走它）。 */
  query<T extends ViewId>(view: T, params?: ViewParams<T>): Promise<ViewResult<T>>
  /** 已缓存且已就绪的视图值；未就绪返回 undefined（供 useSyncExternalStore 取快照）。 */
  peek<T extends ViewId>(view: T, params?: ViewParams<T>): ViewResult<T> | undefined
  /** 订阅状态（数据 + 错误 + 加载中）；供需要展示读错误的组件用，返回对象引用稳定。 */
  peekState<T extends ViewId>(view: T, params?: ViewParams<T>): KernelViewState<T> | undefined
  /** 订阅一个视图：首次订阅触发加载，事实失效后自动重取；返回退订函数。 */
  watch(view: ViewId, params: ViewParams<ViewId> | undefined, listener: () => void): () => void
  /** 聊天流旁路（实时显示用；事实仍是数据源）。 */
  onStream(listener: (event: KernelEvent) => void): () => void
  /** 应用一条推送（transport 订阅回调与测试注入共用）。 */
  applyEvent(event: KernelEvent): void
  stop(): void
}

/**
 * 运行类事实影响的视图。
 *
 * 抽出来是因为 `run.removed` 要比其它运行事实多失效两张卡片视图（见失效表里那条注释），
 * 而失效表按前缀取首条命中——那份通用集合不该抄第二遍。
 */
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

/**
 * 任务类事实影响的视图。
 *
 * `task.removed` 同 `run.removed` 一样要多失效卡片视图：删任务时宿主除了按 `run_id` 级联删卡，
 * 还会按 `task_id` 清掉**不挂 run** 的卡（进入「会喊人」阶段开的停机卡）——那批卡没有 run
 * 可级联，只在删任务这一条路上消失。
 */
const TASK_VIEWS: readonly ViewId[] = [
  'tasks.byWorkflow',
  'tasks.byProject',
  'tasks.unassigned',
  'task.byId',
  'tasks.executing',
  'projects.executing',
  'comments.byTask',
]

/**
 * 事实类型 → 需要失效的视图。前缀匹配；未知类型全量失效兜底
 * （新事实没登记时宁可多取，也不留旧数据）。
 */
const INVALIDATION: ReadonlyArray<{ prefix: string; views: readonly ViewId[] }> = [
  { prefix: 'workflow.', views: ['workflows.all', 'tasks.byWorkflow', 'task.byId'] },
  { prefix: 'stage.', views: ['workflows.all', 'tasks.byWorkflow'] },
  { prefix: 'agent.', views: ['agents.all', 'workflows.all'] },
  { prefix: 'runtime.', views: ['runtimes.all', 'runtimes.statuses'] },
  // M10：项目行变化只影响项目清单（任务归属不随项目改名变），但看板标题要重取
  { prefix: 'project.', views: ['projects.all', 'tasks.byProject', 'tasks.unassigned'] },
  // 删任务时卡片行有两种死法：随 run 级联（同批的 run.removed），或按 `task_id` 联删
  // （不挂 run 的停机卡）。后者只在这一条路上消失，所以这条也要带上卡片视图。
  { prefix: 'task.removed', views: [...TASK_VIEWS, 'cards.open', 'cards.byRun'] },
  { prefix: 'task.', views: TASK_VIEWS },
  // 删 run 会按 `run_id` 联删卡片行（宿主投影级联，`projection-apply` 里显式删），
  // 而删任务 / 删线程 / 删工作流都只产 `run.removed`——卡片视图不跟着失效，顶部通知条
  // 就会留一张「点进去只有任务不存在、也没有关闭入口」的死条目。前缀匹配取**首条命中**
  // （见 `invalidatedViews`），所以这条必须排在通用 `run.` 之前，且自己带上通用集合。
  { prefix: 'run.removed', views: [...RUN_VIEWS, 'cards.open', 'cards.byRun'] },
  { prefix: 'run.', views: RUN_VIEWS },
  { prefix: 'card.', views: ['cards.open', 'cards.byRun'] },
  // A2：授权行随 mandate.* 整行更新；按任务取（参数视图由 store 按已注册参数重取）
  { prefix: 'mandate.', views: ['mandates.byTask'] },
  {
    prefix: 'conversation.',
    // M11：会话清单按项目取（`byProject` / `unassigned`），归档、改名、换项目都要重取
    views: [
      'conversations.all',
      'conversations.byProject',
      'conversations.unassigned',
      'messages.byConversation',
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
  // 规则集是整批投影：两条事实都只影响 rules.all；任务类事实由既有 `task.` 前缀处理
  { prefix: 'rules.replaced', views: ['rules.all', 'authority.current'] },
  { prefix: 'rule.fired', views: ['rules.all'] },
  // 插件设置整批替换（M7）：设置快照 + 磁盘目录视图（状态由宿主按设置现算）一起失效
  { prefix: 'plugins.replaced', views: ['plugins.all', 'plugins.settings'] },
  // 线程行随 `thread.*` 事实整行更新；外部事件会决定「归入哪个线程 / 是否重开」，
  // 因此 `event.` 同样失效线程视图（即使该事件没有命中任何线程也无害：多取一次）。
  { prefix: 'thread.', views: ['thread.byId'] },
  { prefix: 'event.', views: ['thread.byId'] },
]

/** 一次事实批次要失效的视图 id 集合；有未知类型时返回 null（调用方全量失效）。 */
function invalidatedViews(types: readonly string[]): Set<ViewId> | null {
  const affected = new Set<ViewId>()
  for (const type of types) {
    const rule = INVALIDATION.find((entry) => type.startsWith(entry.prefix))
    if (rule === undefined) return null
    for (const view of rule.views) affected.add(view)
  }
  return affected
}

/** 幂等键：renderer 侧随机；没有 WebCrypto 时退化为时间戳 + 计数（仅测试环境）。 */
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
        // 请求期间到达了相关事实：再取一次，避免把旧值当最新
        if (entry.stale) fetchEntry(entry)
      })
      .catch((error: unknown) => {
        entry.loading = false
        // 查询失败保留旧值（若有），错误交给订阅者展示；下次失效或订阅会再试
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
    // 先订阅再取快照：窗口加载期间的增量先入缓冲，快照回来后按 seq 续传。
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
        // 快照失败：保持缓冲，后续事实批次按到达顺序应用（不阻塞 UI）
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

/** 装配 renderer store（main.tsx 与测试共用）；重复调用会先停掉旧的。 */
export function configureKernel(transport: KernelTransport): KernelStore {
  current?.stop()
  current = createKernelStore(transport)
  void current.start()
  return current
}

/** 取当前 store；未装配时明确报错（preload 未加载或测试未装替身）。 */
export function getKernelStore(): KernelStore {
  if (current === null) throw new Error('kernelStore 未装配（先调用 configureKernel）')
  return current
}

/** 仅在测试里重置，避免用例之间互相污染。 */
export function resetKernelForTest(): void {
  current?.stop()
  current = null
}
