// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { Fact } from '@workbench/kernel/core/types'
import type { Clock } from '@workbench/host/clock'
import { createClock, type ClockTimer } from '@workbench/host/clock'
import { createEffects } from '@workbench/host/effects'
import { createStore } from '@workbench/host-store'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { project } from '@workbench/kernel/scopes/project'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import type { AutomationRule } from '@workbench/protocol/rules'
import { onFactsWithClockRearm } from '@workbench/bundle-base/wiring'
import { createMemoryDb } from '../host/store/test-support'

const AT = '2026-06-01T08:00:00.000Z'
const CRON = '0 9 * * *'

class FakeTimer implements ClockTimer {
  private current: number
  private seq = 0
  private readonly tasks = new Map<number, { at: number; run: () => void }>()

  constructor(startIso: string) {
    this.current = Date.parse(startIso)
  }

  setTimeout(callback: () => void, delayMs: number): unknown {
    this.seq += 1
    this.tasks.set(this.seq, { at: this.current + delayMs, run: callback })
    return this.seq
  }

  clearTimeout(handle: unknown): void {
    this.tasks.delete(handle as number)
  }

  nowIso(): string {
    return new Date(this.current).toISOString()
  }

  advance(ms: number): void {
    const target = this.current + ms
    for (;;) {
      let dueId: number | null = null
      let dueAt = Number.POSITIVE_INFINITY
      for (const [id, task] of this.tasks) {
        if (task.at <= target && task.at < dueAt) {
          dueAt = task.at
          dueId = id
        }
      }
      if (dueId === null) break
      const task = this.tasks.get(dueId)
      if (!task) break
      this.tasks.delete(dueId)
      this.current = task.at
      task.run()
    }
    this.current = target
  }
}

const rule = (agentId: string): AutomationRule => ({
  id: 'rule-cron',
  name: '到点任务',
  when: { cron: CRON },
  to: { agentId },
  enabled: true,
})

describe('onFactsWithClockRearm', () => {
  it('先发布事实；rules.replaced 触发 rearm，其他事实不触发；clock 未就绪不崩', () => {
    const calls: string[] = []
    const holder: { current: Pick<Clock, 'rearm'> | null } = { current: null }
    const publish = vi.fn((facts: readonly Fact[]) => {
      calls.push(`publish:${facts[0]?.type ?? 'empty'}`)
    })
    const onFacts = onFactsWithClockRearm(holder, publish)
    const replaced = [{ type: 'rules.replaced' } as unknown as Fact]
    const other = [{ type: 'rules.fired' } as unknown as Fact]

    expect(() => onFacts(replaced)).not.toThrow()
    expect(publish).toHaveBeenCalledTimes(1)

    const rearm = vi.fn(() => {
      calls.push('rearm')
    })
    holder.current = { rearm }
    onFacts(other)
    expect(rearm).not.toHaveBeenCalled()
    onFacts(replaced)
    expect(rearm).toHaveBeenCalledTimes(1)
    expect(calls.at(-2)).toBe('publish:rules.replaced')
    expect(calls.at(-1)).toBe('rearm')
  })
})

describe('rules.replace 后宿主时钟重排并准点触发', () => {
  it('新建 cron 规则后无需等到其它事件，时钟下一步即到点触发', () => {
    const timer = new FakeTimer(AT)
    const db = createMemoryDb()
    const kernel = { decide, project, viewSpec, nextWakeAt }
    const store = createStore({ db, kernel, now: () => timer.nowIso(), timezone: 'UTC' })
    store.ensureProjection()

    store.dispatch({
      type: 'runtime.create',
      commandId: 'rt',
      input: { name: '本机 dsh', executorKey: 'dsh', command: 'dsh' },
    })
    const runtime = store.query('runtimes.all')[0]
    if (runtime === undefined) throw new Error('缺少运行时')
    store.dispatch({
      type: 'agent.create',
      commandId: 'ag',
      input: { name: '实现者', runtimeId: runtime.id },
    })
    const agent = store.query('agents.all')[0]
    if (agent === undefined) throw new Error('缺少智能体')

    const holder: { current: Clock | null } = { current: null }
    const published: Fact[] = []
    const effects = createEffects({
      store,
      scheduler: () => ({ wake: () => {}, cancel: () => {} }),
      onFacts: onFactsWithClockRearm(holder, (facts) => published.push(...facts)),
    })
    const clock = createClock({
      store: {
        dispatch: (input) => effects.dispatch(input),
        nextWakeAt: (at) => store.nextWakeAt(at),
      },
      now: () => timer.nowIso(),
      onTick: () => {},
      timer,
    })
    holder.current = clock
    clock.start()
    expect(clock.nextAt()).toBeNull()

    effects.dispatch({
      type: 'rules.replace',
      commandId: 'rules-1',
      rules: [rule(agent.id)],
    })
    expect(published.some((fact) => fact.type === 'rules.replaced')).toBe(true)
    expect(clock.nextAt()).toBe('2026-06-01T09:00:00.000Z')
    expect(store.query('conversations.all')).toHaveLength(0)

    timer.advance(60 * 60 * 1000)
    expect(store.query('conversations.all')).toHaveLength(1)
    const run = store.query('runs.active-by-conversation', {
      conversationId: store.query('conversations.all')[0]?.id ?? '',
    })[0]
    expect(run).toMatchObject({ purpose: 'chat', status: 'queued', ruleId: 'rule-cron' })
    expect(clock.nextAt()).toBe('2026-06-02T09:00:00.000Z')
    db.close()
  })
})
