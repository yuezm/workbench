import { describe, expect, it } from 'vitest'
import type { Command } from '@workbench/protocol/commands'
import type { KernelEvent } from '@workbench/protocol/ipc'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'
import { createKernelStore, viewKey, type KernelTransport } from '@workbench/client-kernel-store'

interface FakeTransport {
  transport: KernelTransport
  emit(event: KernelEvent): void
  queries: Array<{ view: ViewId; params: unknown }>
}

function fakeTransport(initialViews: Partial<Record<ViewId, unknown>> = {}): FakeTransport {
  const views = new Map<string, unknown>(Object.entries(initialViews))
  let handler: ((event: KernelEvent) => void) | null = null
  const queries: Array<{ view: ViewId; params: unknown }> = []
  const transport: KernelTransport = {
    dispatch: <C extends Command>(_command: C) => Promise.resolve({ facts: [], value: null }),
    query: <T extends ViewId>(view: T, params?: ViewParams<T>) => {
      queries.push({ view, params })
      if (view === 'kernel.seq') return Promise.resolve(0 as ViewResult<T>)
      const value = views.get(viewKey(view, params as ViewParams<ViewId> | undefined))
      return Promise.resolve(value as ViewResult<T>)
    },
    subscribe: (cb) => {
      handler = cb
      return () => {
        handler = null
      }
    },
  }
  return {
    transport,
    emit: (event) => handler?.(event),
    queries,
  }
}

const flush = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('renderer/shell/kernelStore：rules.runs 精确失效', () => {
  it('run 终态与领取事实失效 rules.runs，流帧与租约续期不失效', async () => {
    const fake = fakeTransport({ 'rules.runs': [], 'agents.all': [] })
    const store = createKernelStore(fake.transport)
    await store.start()
    const offRuns = store.watch('rules.runs', undefined, () => {})
    const offAgents = store.watch('agents.all', undefined, () => {})
    await flush()

    const countOf = (view: ViewId): number =>
      fake.queries.filter((entry) => entry.view === view).length
    const runs = (): number => countOf('rules.runs')
    const agents = (): number => countOf('agents.all')
    let seq = 1

    // 高频流帧、租约续期与用量不计入规则运行摘要：不能触发 rules.runs 重取
    for (const type of ['run.frames', 'run.lease_extended', 'run.usage'] as const) {
      const before = runs()
      const agentsBefore = agents()
      fake.emit({ kind: 'facts', seq: ++seq, types: [type] })
      await flush()
      expect(runs()).toBe(before)
      expect(agents()).toBe(agentsBefore)
    }

    // 领取到终态这段时间里，规则摘要可能变（运行记录、对话、输出）
    for (const type of [
      'run.queued',
      'run.claimed',
      'run.waiting',
      'run.succeeded',
      'run.failed',
      'run.cancelled',
      'run.abandoned',
      'run.removed',
    ] as const) {
      const before = runs()
      fake.emit({ kind: 'facts', seq: ++seq, types: [type] })
      await flush()
      expect(runs()).toBe(before + 1)
    }

    offRuns()
    offAgents()
  })

  it('rule.fired 失效 rules.runs：定时跳过只写该事实，跳过原因须刷新', async () => {
    const fake = fakeTransport({ 'rules.runs': [], 'agents.all': [] })
    const store = createKernelStore(fake.transport)
    await store.start()
    const offRuns = store.watch('rules.runs', undefined, () => {})
    const offAgents = store.watch('agents.all', undefined, () => {})
    await flush()

    const countOf = (view: ViewId): number =>
      fake.queries.filter((entry) => entry.view === view).length
    const runsBefore = countOf('rules.runs')
    const agentsBefore = countOf('agents.all')
    fake.emit({ kind: 'facts', seq: 1, types: ['rule.fired'] })
    await flush()
    expect(countOf('rules.runs')).toBe(runsBefore + 1)
    expect(countOf('agents.all')).toBe(agentsBefore)

    offRuns()
    offAgents()
  })

  it('run.frames 仍失效通用 run 视图（未被精确 entries 挤掉）', async () => {
    const fake = fakeTransport({ 'run.byId': null })
    const store = createKernelStore(fake.transport)
    await store.start()
    const off = store.watch('run.byId', { runId: 'run-1' }, () => {})
    await flush()

    const count = (): number => fake.queries.filter((entry) => entry.view === 'run.byId').length
    const before = count()
    fake.emit({ kind: 'facts', seq: 1, types: ['run.frames'] })
    await flush()
    expect(count()).toBe(before + 1)
    off()
  })
})
