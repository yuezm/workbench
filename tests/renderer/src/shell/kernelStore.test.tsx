import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import type { Command } from '@workbench/protocol/commands'
import type { KernelEvent } from '@workbench/protocol/ipc'
import { VIEW_IDS, type ViewId, type ViewParams, type ViewResult } from '@workbench/protocol/views'
import {
  configureKernel,
  createKernelStore,
  getKernelStore,
  resetKernelForTest,
  viewKey,
  type KernelStore,
  type KernelTransport,
} from '@workbench/client-kernel-store'
import { useKernelView, useKernelViewState } from '@workbench/client-shell/useKernelView'
import { installFakeKernel, stopFakeKernel } from '../../shell/fake-kernel'

interface FakeTransport {
  transport: KernelTransport
  emit(event: KernelEvent): void
  subscribed: number
  unsubscribed: number
  queries: Array<{ view: ViewId; params: unknown }>
  dispatchSpy: ReturnType<typeof vi.fn>
}

/** 内存 transport：`kernel.seq` 返回当前水位，视图值从初始表取。 */
function fakeTransport(initialViews: Partial<Record<ViewId, unknown>> = {}): FakeTransport {
  const views = new Map<string, unknown>(Object.entries(initialViews))
  const seq = 0
  let handler: ((event: KernelEvent) => void) | null = null
  const state = {
    subscribed: 0,
    unsubscribed: 0,
    queries: [] as Array<{ view: ViewId; params: unknown }>,
    dispatchSpy: vi.fn(),
  }

  const transport: KernelTransport = {
    dispatch: <C extends Command>(command: C) => {
      state.dispatchSpy(command)
      return Promise.resolve({ facts: [], value: null })
    },
    query: <T extends ViewId>(view: T, params?: ViewParams<T>) => {
      state.queries.push({ view, params })
      if (view === 'kernel.seq') return Promise.resolve(seq as ViewResult<T>)
      const value = views.get(viewKey(view, params as ViewParams<ViewId> | undefined))
      return Promise.resolve(value as ViewResult<T>)
    },
    subscribe: (cb) => {
      state.subscribed += 1
      handler = cb
      return () => {
        state.unsubscribed += 1
        handler = null
      }
    },
  }

  return {
    transport,
    emit: (event) => handler?.(event),
    get subscribed() {
      return state.subscribed
    },
    get unsubscribed() {
      return state.unsubscribed
    },
    get queries() {
      return state.queries
    },
    get dispatchSpy() {
      return state.dispatchSpy
    },
  }
}

/** 包装成可手动控制快照返回的版本（测试里只用于续传用例）。 */
function controlledTransport(): FakeTransport & { release(value: number): void; hold(): void } {
  const base = fakeTransport()
  let release: ((value: number) => void) | null = null
  let held = false
  const original = base.transport.query
  const transport: KernelTransport = {
    dispatch: base.transport.dispatch,
    subscribe: base.transport.subscribe,
    query: <T extends ViewId>(view: T, params?: ViewParams<T>) => {
      if (view === 'kernel.seq' && held) {
        return new Promise<number>((resolve) => {
          release = (value) => resolve(value)
        }) as Promise<ViewResult<T>>
      }
      return original(view, params)
    },
  }
  return {
    transport,
    emit: base.emit,
    get subscribed() {
      return base.subscribed
    },
    get unsubscribed() {
      return base.unsubscribed
    },
    get queries() {
      return base.queries
    },
    get dispatchSpy() {
      return base.dispatchSpy
    },
    hold: () => {
      held = true
    },
    release: (value) => {
      held = false
      release?.(value)
    },
  }
}
async function started(store: KernelStore): Promise<void> {
  await store.start()
}

describe('renderer/shell/kernelStore', () => {
  it('启动顺序：先订阅、再取快照、最后回放快照之后的事实', async () => {
    const fake = controlledTransport()
    fake.hold()
    const store = createKernelStore(fake.transport)
    void store.start()

    expect(fake.subscribed).toBe(1)
    // 快照未回：先到达的批次进入缓冲，不失效
    fake.emit({ kind: 'facts', seq: 4, types: ['task.created'] })

    fake.release(2)
    await store.start()

    // 快照 seq=2，缓冲批次 seq=4 要回放 → 视图重取
    const watched: Array<number> = []
    const off = store.watch('tasks.byWorkflow', { workflowId: 'wf-1' }, () => watched.push(1))
    await Promise.resolve()
    expect(store.seq).toBe(4)
    expect(watched.length).toBeGreaterThan(0)
    off()
  })

  it('快照之前的缓冲批次被丢弃（seq 不大于快照）', async () => {
    const fake = controlledTransport()
    fake.hold()
    const store = createKernelStore(fake.transport)
    void store.start()
    fake.emit({ kind: 'facts', seq: 1, types: ['task.created'] })
    fake.release(5)
    await store.start()
    expect(store.seq).toBe(5)
    const off = store.watch('agents.all', undefined, () => {})
    await Promise.resolve()
    await Promise.resolve()
    // 只加载订阅的视图一次：被丢弃的批次没有触发额外失效重取
    expect(fake.queries.filter((entry) => entry.view === 'agents.all')).toHaveLength(1)
    off()
  })

  it('同一窗口只订阅一次；两个视图共用一个 IPC 订阅', async () => {
    const fake = fakeTransport({ 'agents.all': [], 'tasks.executing': [] })
    const store = createKernelStore(fake.transport)
    await started(store)

    const offA = store.watch('agents.all', undefined, () => {})
    const offB = store.watch('tasks.executing', undefined, () => {})
    fake.emit({ kind: 'facts', seq: 1, types: ['agent.created'] })
    await Promise.resolve()
    await Promise.resolve()

    expect(fake.subscribed).toBe(1)
    expect(
      fake.queries.filter((entry) => entry.view === 'agents.all').length,
    ).toBeGreaterThanOrEqual(2)
    expect(fake.queries.filter((entry) => entry.view === 'tasks.executing').length).toBe(1)
    offA()
    offB()
  })

  it('事实批次按失效表重取；流事件不触发视图查询', async () => {
    const fake = fakeTransport({ 'cards.open': [], 'run.events': [] })
    const store = createKernelStore(fake.transport)
    await started(store)
    const offCard = store.watch('cards.open', undefined, () => {})
    const offEvents = store.watch('run.events', { runId: 'run-1' }, () => {})
    await Promise.resolve()

    const before = fake.queries.length
    fake.emit({ kind: 'facts', seq: 2, types: ['card.opened'] })
    await Promise.resolve()
    await Promise.resolve()
    expect(fake.queries.length).toBeGreaterThan(before)
    const afterFacts = fake.queries.length

    fake.emit({
      kind: 'stream',
      runId: 'run-1',
      conversationId: 'cv-1',
      event: { seq: 1, type: 'text', text: 'hi' },
    } as KernelEvent)
    await Promise.resolve()
    expect(fake.queries.length).toBe(afterFacts)
    offCard()
    offEvents()
  })

  it('规则事实只失效 rules.all：rules.replaced / rule.fired 都不触发全量失效', async () => {
    const fake = fakeTransport({ 'rules.all': { version: 1, rules: [] }, 'agents.all': [] })
    const store = createKernelStore(fake.transport)
    await started(store)
    const offRules = store.watch('rules.all', undefined, () => {})
    const offAgents = store.watch('agents.all', undefined, () => {})
    await Promise.resolve()
    await Promise.resolve()

    const ruleQueries = (): number =>
      fake.queries.filter((entry) => entry.view === 'rules.all').length
    const agentQueries = (): number =>
      fake.queries.filter((entry) => entry.view === 'agents.all').length
    const rulesBefore = ruleQueries()
    const agentsBefore = agentQueries()

    fake.emit({ kind: 'facts', seq: 2, types: ['rules.replaced'] })
    await Promise.resolve()
    await Promise.resolve()
    expect(ruleQueries()).toBe(rulesBefore + 1)
    // 未登记会走未知事实全量失效；这里必须保持 0 次额外查询
    expect(agentQueries()).toBe(agentsBefore)

    fake.emit({ kind: 'facts', seq: 3, types: ['rule.fired'] })
    await Promise.resolve()
    await Promise.resolve()
    expect(ruleQueries()).toBe(rulesBefore + 2)
    expect(agentQueries()).toBe(agentsBefore)

    offRules()
    offAgents()
  })

  it('规则事实失效 rules.next / rules.runs：replaced 两者都失效，fired 只失效 next；run/conversation 事实失效 runs', async () => {
    const fake = fakeTransport({ 'rules.all': { version: 1, rules: [] }, 'agents.all': [] })
    const store = createKernelStore(fake.transport)
    await started(store)
    const nextParams = { now: '2026-11-14T10:00:00.000Z' }
    const offAll = store.watch('rules.all', undefined, () => {})
    const offNext = store.watch('rules.next', nextParams, () => {})
    const offRuns = store.watch('rules.runs', undefined, () => {})
    const offAgents = store.watch('agents.all', undefined, () => {})
    await Promise.resolve()
    await Promise.resolve()

    const countOf = (view: ViewId): number =>
      fake.queries.filter((entry) => entry.view === view).length
    const snapshot = (): Record<string, number> => ({
      all: countOf('rules.all'),
      next: countOf('rules.next'),
      runs: countOf('rules.runs'),
      agents: countOf('agents.all'),
    })
    const flush = async (): Promise<void> => {
      await Promise.resolve()
      await Promise.resolve()
    }

    const initial = snapshot()
    fake.emit({ kind: 'facts', seq: 2, types: ['rules.replaced'] })
    await flush()
    expect(snapshot()).toEqual({
      all: initial.all + 1,
      next: initial.next + 1,
      runs: initial.runs + 1,
      agents: initial.agents,
    })
    // rules.next 按调用方传入的 now 参数重取
    expect(fake.queries.filter((entry) => entry.view === 'rules.next').at(-1)?.params).toEqual(
      nextParams,
    )

    const afterReplaced = snapshot()
    fake.emit({ kind: 'facts', seq: 3, types: ['rule.fired'] })
    await flush()
    expect(snapshot()).toEqual({
      all: afterReplaced.all + 1,
      next: afterReplaced.next + 1,
      runs: afterReplaced.runs,
      agents: afterReplaced.agents,
    })

    const afterFired = snapshot()
    fake.emit({ kind: 'facts', seq: 4, types: ['run.queued'] })
    await flush()
    expect(snapshot().runs).toBe(afterFired.runs + 1)
    expect(snapshot().next).toBe(afterFired.next)

    const afterRun = snapshot()
    fake.emit({ kind: 'facts', seq: 5, types: ['conversation.removed'] })
    await flush()
    expect(snapshot().runs).toBe(afterRun.runs + 1)
    expect(snapshot().agents).toBe(initial.agents)

    offAll()
    offNext()
    offRuns()
    offAgents()
  })

  it('插件设置事实只失效 plugins.all / plugins.settings，不触发全量失效', async () => {
    const fake = fakeTransport({
      'plugins.all': [],
      'plugins.settings': { version: 0, replacedAt: null, settings: [] },
      'agents.all': [],
    })
    const store = createKernelStore(fake.transport)
    await started(store)
    const offAll = store.watch('plugins.all', undefined, () => {})
    const offSettings = store.watch('plugins.settings', undefined, () => {})
    const offAgents = store.watch('agents.all', undefined, () => {})
    await Promise.resolve()
    await Promise.resolve()

    const countOf = (view: ViewId): number =>
      fake.queries.filter((entry) => entry.view === view).length
    const allBefore = countOf('plugins.all')
    const settingsBefore = countOf('plugins.settings')
    const agentsBefore = countOf('agents.all')

    fake.emit({ kind: 'facts', seq: 2, types: ['plugins.replaced'] })
    await Promise.resolve()
    await Promise.resolve()
    expect(countOf('plugins.all')).toBe(allBefore + 1)
    expect(countOf('plugins.settings')).toBe(settingsBefore + 1)
    // 未登记会走未知事实全量失效；这里 agents.all 必须不重取
    expect(countOf('agents.all')).toBe(agentsBefore)

    offAll()
    offSettings()
    offAgents()
  })

  it('线程事实与外部事件只失效 thread.byId，不触发其它视图重取', async () => {
    const fake = fakeTransport({ 'thread.byId': null, 'agents.all': [] })
    const store = createKernelStore(fake.transport)
    await started(store)
    const offThread = store.watch('thread.byId', { threadId: 'th-1' }, () => {})
    const offAgents = store.watch('agents.all', undefined, () => {})
    await Promise.resolve()
    await Promise.resolve()

    const threadQueries = (): number =>
      fake.queries.filter((entry) => entry.view === 'thread.byId').length
    const agentQueries = (): number =>
      fake.queries.filter((entry) => entry.view === 'agents.all').length
    const threadsBefore = threadQueries()
    const agentsBefore = agentQueries()

    // 线程行随 thread.* 事实整行更新
    fake.emit({ kind: 'facts', seq: 2, types: ['thread.note_appended'] })
    await Promise.resolve()
    await Promise.resolve()
    expect(threadQueries()).toBe(threadsBefore + 1)
    expect(agentQueries()).toBe(agentsBefore)

    // 外部事件可能归入 / 重开线程：同样只失效线程视图（未知前缀会全量失效，这里不能发生）
    fake.emit({ kind: 'facts', seq: 3, types: ['event.received'] })
    await Promise.resolve()
    await Promise.resolve()
    expect(threadQueries()).toBe(threadsBefore + 2)
    expect(agentQueries()).toBe(agentsBefore)

    offThread()
    offAgents()
  })

  it('run.removed 连带失效卡片视图：删任务 / 删线程后通知条不留死条目', async () => {
    const fake = fakeTransport({ 'cards.open': [], 'cards.byRun': [], 'run.byId': null })
    const store = createKernelStore(fake.transport)
    await started(store)
    const offOpen = store.watch('cards.open', undefined, () => {})
    const offByRun = store.watch('cards.byRun', { runId: 'run-1' }, () => {})
    const offRun = store.watch('run.byId', { runId: 'run-1' }, () => {})
    await Promise.resolve()
    await Promise.resolve()

    const countOf = (view: ViewId): number =>
      fake.queries.filter((entry) => entry.view === view).length
    const openBefore = countOf('cards.open')
    const byRunBefore = countOf('cards.byRun')
    const runBefore = countOf('run.byId')

    // 宿主删 run 行时按 run_id 联删卡片（投影级联），而删任务 / 删线程 / 删工作流只产
    // 这两类事实：卡片视图不跟着失效，顶部通知条就会留一张点进去只有「任务不存在」、
    // 也没有关闭入口的死条目（关不掉、点不动）。
    fake.emit({ kind: 'facts', seq: 2, types: ['run.removed', 'task.removed'] })
    await Promise.resolve()
    await Promise.resolve()
    expect(countOf('cards.open')).toBe(openBefore + 1)
    expect(countOf('cards.byRun')).toBe(byRunBefore + 1)
    // 通用 run.* 视图照旧失效：为 run.removed 单开的那条不能把它顶掉
    expect(countOf('run.byId')).toBe(runBefore + 1)

    offOpen()
    offByRun()
    offRun()
  })

  it('task.removed 连带失效卡片视图：不挂 run 的停机卡只在删任务这条路上消失', async () => {
    const fake = fakeTransport({ 'cards.open': [], 'tasks.byProject': [], 'task.byId': null })
    const store = createKernelStore(fake.transport)
    await started(store)
    const offOpen = store.watch('cards.open', undefined, () => {})
    const offTasks = store.watch('tasks.byProject', { projectId: 'pj-1' }, () => {})
    const offTask = store.watch('task.byId', { taskId: 't-1' }, () => {})
    await Promise.resolve()
    await Promise.resolve()

    const countOf = (view: ViewId): number =>
      fake.queries.filter((entry) => entry.view === view).length
    const openBefore = countOf('cards.open')
    const tasksBefore = countOf('tasks.byProject')
    const taskBefore = countOf('task.byId')

    // 删任务时宿主按 `task_id` 联删不挂 run 的卡片（进入「会喊人」阶段开的停机卡）：
    // 这类卡没有 run 可级联，通知条能不能清干净全看这一条失效
    fake.emit({ kind: 'facts', seq: 2, types: ['task.removed', 'thread.removed'] })
    await Promise.resolve()
    await Promise.resolve()
    expect(countOf('cards.open')).toBe(openBefore + 1)
    // 通用 task.* 视图照旧失效：为 task.removed 单开的那条不能把它顶掉
    expect(countOf('tasks.byProject')).toBe(tasksBefore + 1)
    expect(countOf('task.byId')).toBe(taskBefore + 1)

    offOpen()
    offTasks()
    offTask()
  })

  it('项目列表执行中视图随 run.* / task.* 事实失效（含 run.removed / task.removed）', async () => {
    const fake = fakeTransport({ 'projects.executing': { projectIds: [], unassigned: false } })
    const store = createKernelStore(fake.transport)
    await started(store)
    const off = store.watch('projects.executing', undefined, () => {})
    await Promise.resolve()
    await Promise.resolve()

    const count = (): number =>
      fake.queries.filter((entry) => entry.view === 'projects.executing').length
    const before = count()
    const facts = [
      'run.queued',
      'run.waiting',
      'run.succeeded',
      'run.removed',
      'task.moved',
      'task.archived',
      'task.removed',
    ] as const
    for (const [index, type] of facts.entries()) {
      fake.emit({ kind: 'facts', seq: index + 2, types: [type] })
      await Promise.resolve()
      await Promise.resolve()
      expect(count()).toBe(before + index + 1)
    }
    off()
  })

  it('缓存键包含参数：不同 taskId 各自缓存，重复订阅同一键不再查询', async () => {
    const fake = fakeTransport()
    const store = createKernelStore(fake.transport)
    await started(store)
    const offA = store.watch('runs.byTask', { taskId: 't-1' }, () => {})
    const offB = store.watch('runs.byTask', { taskId: 't-2' }, () => {})
    const offC = store.watch('runs.byTask', { taskId: 't-1' }, () => {})
    await Promise.resolve()
    await Promise.resolve()
    expect(fake.queries.filter((entry) => entry.view === 'runs.byTask')).toHaveLength(2)
    offA()
    offB()
    offC()
  })

  it('dispatch：缺 commandId 时补一个幂等键，已有时原样透传', async () => {
    const fake = fakeTransport()
    const store = createKernelStore(fake.transport)
    await started(store)

    await store.dispatch({ type: 'task.archive', id: 't-1' } as Command)
    const first = fake.dispatchSpy.mock.calls[0][0] as Command
    expect(first.commandId).toBeTruthy()

    await store.dispatch({ type: 'task.archive', id: 't-1', commandId: 'fixed' } as Command)
    const second = fake.dispatchSpy.mock.calls[1][0] as Command
    expect(second.commandId).toBe('fixed')
  })

  it('stop：退订 transport 并清空监听', async () => {
    const fake = fakeTransport()
    const store = createKernelStore(fake.transport)
    await started(store)
    const listener = vi.fn()
    store.watch('agents.all', undefined, listener)
    await Promise.resolve()
    await Promise.resolve()
    const before = listener.mock.calls.length
    store.stop()
    expect(fake.unsubscribed).toBe(1)
    fake.emit({ kind: 'facts', seq: 9, types: ['agent.created'] })
    expect(listener).toHaveBeenCalledTimes(before)
  })

  it('onStream 收到聊天流事件，facts 不进入流旁路', async () => {
    const fake = fakeTransport()
    const store = createKernelStore(fake.transport)
    await started(store)
    const streamed: KernelEvent[] = []
    const off = store.onStream((event) => streamed.push(event))
    fake.emit({ kind: 'facts', seq: 1, types: ['run.queued'] })
    fake.emit({ kind: 'stream-end', runId: 'run-1', conversationId: 'cv-1' })
    expect(streamed.map((event) => event.kind)).toEqual(['stream-end'])
    off()
  })

  it('落后于已知水位的事实批次不推进 seq', async () => {
    const fake = fakeTransport()
    const store = createKernelStore(fake.transport)
    await started(store)

    fake.emit({ kind: 'facts', seq: 7, types: ['agent.created'] })
    expect(store.seq).toBe(7)

    // 重连 / 乱序补发的旧批次：不把水位拉回去
    fake.emit({ kind: 'facts', seq: 3, types: ['agent.created'] })
    expect(store.seq).toBe(7)
  })
})

/** useKernelView：视图值变化驱动重渲染（不轮询、不重复订阅）。 */
function Probe({ view }: { view: 'agents.all' }): ReactElement {
  const value = useKernelView(view)
  return <div data-testid="probe">{value === undefined ? 'loading' : String(value.length)}</div>
}

describe('renderer/shell/useKernelView', () => {
  it('先渲染 loading，快照就绪后展示视图；失效后自动重取', async () => {
    const fake = fakeTransport({ 'agents.all': [] })
    configureKernel(fake.transport)
    render(<Probe view="agents.all" />)
    expect(screen.getByTestId('probe').textContent).toBe('loading')
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByTestId('probe').textContent).toBe('0')

    fake.emit({ kind: 'facts', seq: 1, types: ['agent.created'] })
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByTestId('probe').textContent).toBe('0')
    resetKernelForTest()
  })

  it('VIEW_IDS 数量与视图缓存键无关；键函数稳定', () => {
    expect(viewKey('runs.byTask', { taskId: 't-1' })).toBe('runs.byTask|{"taskId":"t-1"}')
    expect(viewKey('agents.all')).toBe('agents.all')
    expect(VIEW_IDS.length).toBeGreaterThan(0)
  })
})

/** 读错误：`useKernelViewState` 暴露 transport 的错误文案，恢复后回到数据。 */
function StateProbe(): ReactElement {
  const state = useKernelViewState('agents.all')
  if (state.error !== null) return <div data-testid="state">{state.error}</div>
  return (
    <div data-testid="state">
      {state.data === undefined ? 'loading' : String(state.data.length)}
    </div>
  )
}

describe('renderer/shell/useKernelViewState', () => {
  it('查询失败展示错误；清除失败后按最新值恢复', async () => {
    const kernel = installFakeKernel()
    kernel.setView('agents.all', undefined, [])
    render(<StateProbe />)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByTestId('state').textContent).toBe('0')

    kernel.failView('agents.all', undefined, '视图查询失败')
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByTestId('state').textContent).toBe('视图查询失败')

    kernel.clearFailure('agents.all', undefined)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByTestId('state').textContent).toBe('0')
    stopFakeKernel()
  })
})
/** params=null：暂不订阅（id 未选），不发查询、返回空态。 */
function DisabledProbe(): ReactElement {
  const state = useKernelViewState('runs.byTask', null)
  return (
    <div data-testid="disabled">
      {state.loading ? 'loading' : (state.error ?? 'ready')}:
      {state.data === undefined ? 'none' : String(state.data)}
    </div>
  )
}

/** params=null：暂不订阅（id 未选），不发查询、返回 undefined。 */
function DisabledViewProbe(): ReactElement {
  const value = useKernelView('agents.all', null)
  return (
    <div data-testid="view-disabled">{value === undefined ? 'none' : String(value.length)}</div>
  )
}

describe('renderer/shell/useKernelView：params=null 返回 undefined（不订阅）', () => {
  it('不发查询、返回 undefined', async () => {
    const fake = fakeTransport({ 'agents.all': [] })
    configureKernel(fake.transport)
    render(<DisabledViewProbe />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(fake.queries.some((entry) => entry.view === 'agents.all')).toBe(false)
    expect(screen.getByTestId('view-disabled').textContent).toBe('none')
    resetKernelForTest()
  })
})

describe('renderer/shell/useKernelView：params=null 暂不订阅', () => {
  it('不发查询、不返回 loading、无错误', async () => {
    const fake = fakeTransport()
    configureKernel(fake.transport)
    render(<DisabledProbe />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(fake.queries.some((entry) => entry.view === 'runs.byTask')).toBe(false)
    expect(screen.getByTestId('disabled').textContent).toBe('ready:none')
    resetKernelForTest()
  })
})
/** 手动控制查询返回的 transport（验证迟到响应 / 快照失败 / 流缓冲）。 */
function manualTransport(): {
  transport: KernelTransport
  resolveQuery(view: ViewId, value: unknown): void
  rejectQuery(view: ViewId, error: Error): void
  pending(): ViewId[]
} {
  const pendingResolvers: Array<{
    view: ViewId
    resolve: (value: unknown) => void
    reject: (error: Error) => void
  }> = []
  const transport: KernelTransport = {
    dispatch: <C extends Command>(_command: C) => Promise.resolve({ facts: [], value: null }),
    query: <T extends ViewId>(view: T): Promise<ViewResult<T>> =>
      new Promise<ViewResult<T>>((resolve, reject) => {
        pendingResolvers.push({
          view,
          resolve: (value) => resolve(value as ViewResult<T>),
          reject,
        })
      }),
    subscribe: () => () => {},
  }
  return {
    transport,
    resolveQuery: (view, value) => {
      const index = pendingResolvers.findIndex((entry) => entry.view === view)
      if (index < 0) throw new Error('没有待返回的查询: ' + view)
      pendingResolvers.splice(index, 1)[0]!.resolve(value)
    },
    rejectQuery: (view, error) => {
      const index = pendingResolvers.findIndex((entry) => entry.view === view)
      if (index < 0) throw new Error('没有待返回的查询: ' + view)
      pendingResolvers.splice(index, 1)[0]!.reject(error)
    },
    pending: () => pendingResolvers.map((entry) => entry.view),
  }
}

describe('renderer/shell/kernelStore：边界路径', () => {
  it('加载期间到达事实：迟到响应丢弃并重取一次', async () => {
    const manual = manualTransport()
    const store = createKernelStore(manual.transport)
    void store.start()
    manual.resolveQuery('kernel.seq', 0)
    await store.start()

    const values: unknown[] = []
    const off = store.watch('agents.all', undefined, () => values.push(store.peek('agents.all')))
    expect(manual.pending()).toEqual(['agents.all'])

    // 第一次查询未返回时来了事实：标记 stale，等响应后重取
    store.applyEvent({ kind: 'facts', seq: 1, types: ['agent.created'] })
    manual.resolveQuery('agents.all', ['旧值'])
    await Promise.resolve()
    await Promise.resolve()
    expect(manual.pending()).toEqual(['agents.all'])

    manual.resolveQuery('agents.all', ['新值'])
    await Promise.resolve()
    await Promise.resolve()
    expect(store.peek('agents.all')).toEqual(['新值'])
    expect(values.length).toBeGreaterThan(0)
    off()
  })

  it('快照查询失败：缓冲批次按到达顺序应用（不阻塞 UI）', async () => {
    const manual = manualTransport()
    const store = createKernelStore(manual.transport)
    const started = store.start()
    store.applyEvent({ kind: 'facts', seq: 7, types: ['agent.created'] })
    manual.rejectQuery('kernel.seq', new Error('库忙'))
    await started
    expect(store.seq).toBe(7)
  })

  it('流事件即时送达，不参与快照缓冲', async () => {
    const manual = manualTransport()
    const store = createKernelStore(manual.transport)
    void store.start()
    const streamed: string[] = []
    store.onStream((event) => streamed.push(event.kind))
    store.applyEvent({ kind: 'stream-end', runId: 'run-1', conversationId: 'cv-1' })
    expect(streamed).toEqual(['stream-end'])
    manual.resolveQuery('kernel.seq', 0)
    await store.start()
    expect(streamed).toEqual(['stream-end'])
  })

  it('没有 WebCrypto 时补时间戳幂等键', async () => {
    const fake = fakeTransport()
    const store = createKernelStore(fake.transport)
    await store.start()
    vi.stubGlobal('crypto', {})
    try {
      await store.dispatch({ type: 'task.archive', id: 't-1' } as Command)
      const command = fake.dispatchSpy.mock.calls[0][0] as Command
      expect(command.commandId).toMatch(/^cmd-/)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('未装配时取 store 明确报错；reset 后再取仍报错', () => {
    resetKernelForTest()
    expect(() => getKernelStore()).toThrow('kernelStore 未装配（先调用 configureKernel）')
  })
})
describe('renderer/shell/kernelStore：错误文案', () => {
  it('查询失败为非 Error 值时转成字符串', async () => {
    const fake = fakeTransport()
    const original = fake.transport.query
    fake.transport.query = <T extends ViewId>(view: T, params?: ViewParams<T>) => {
      if (view === 'agents.all') return Promise.reject('桥接字符串错误')
      return original(view, params)
    }
    const store = createKernelStore(fake.transport)
    await store.start()
    const off = store.watch('agents.all', undefined, () => {})
    await Promise.resolve()
    await Promise.resolve()
    expect(store.peekState('agents.all')).toMatchObject({
      data: undefined,
      error: '桥接字符串错误',
      loading: false,
    })
    off()
  })
})
