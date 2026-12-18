/** 所有写入口统一经 effects.dispatch：先提交事实再分发，订阅者异常必须隔离。 */
import type { Fact } from '@workbench/kernel/core/types'
import type { DispatchResult } from '@workbench/host-store/index'

export interface EffectsStore {
  dispatch(input: unknown): DispatchResult
}

/** 惰性取调度器，避免与 scheduler 的构造顺序耦合。 */
export interface EffectsScheduler {
  wake(): void
  cancel(runId: string): void
}

export interface EffectsChannels {
  dispatch(facts: readonly Fact[]): void
}

export interface EffectsOptions {
  store: EffectsStore
  scheduler: () => EffectsScheduler
  /** 通道 hub 惰性取：装配根可在 effects 之后才 startAll。 */
  channels?: () => EffectsChannels
  notifyChanged?: () => void
  /** 仅实时提交调用；重建与存量导入不能触发系统通知。 */
  announce?: (facts: readonly Fact[]) => void
  onFacts?: (facts: readonly Fact[]) => void
}

export interface Effects {
  dispatch(input: unknown): DispatchResult
  /** 调用方必须保证不在事务内调用。 */
  afterCommit(facts: readonly Fact[]): void
}

/** 隔离订阅者异常，一个抛错不能打断其余分发。 */
const safely = (run: () => void): void => {
  try {
    run()
  } catch {
    // 订阅者异常隔离
  }
}

const CARD_DISPATCH_TYPES: ReadonlySet<string> = new Set([
  'card.opened',
  'card.updated',
  'card.answered',
  'card.resolved',
])

const PROGRESS_DISPATCH_TYPES: ReadonlySet<string> = new Set(['message.appended'])

export function createEffects(options: EffectsOptions): Effects {
  const { store } = options

  const afterCommit = (facts: readonly Fact[]): void => {
    for (const fact of facts) {
      if (fact.type === 'run.queued') {
        safely(() => options.scheduler().wake())
        continue
      }
      if (fact.type === 'run.cancel_requested') {
        const runId = (fact.payload as { run: { id: string } }).run.id
        safely(() => options.scheduler().cancel(runId))
      }
    }
    if (facts.length === 0) return
    // hub 只选集并异步投递，异常与超时在 hub 内隔离。
    if (
      facts.some(
        (fact) => CARD_DISPATCH_TYPES.has(fact.type) || PROGRESS_DISPATCH_TYPES.has(fact.type),
      )
    ) {
      safely(() => options.channels?.().dispatch(facts))
    }
    safely(() => options.onFacts?.(facts))
    safely(() => options.announce?.(facts))
    safely(() => options.notifyChanged?.())
  }

  return {
    afterCommit,
    dispatch: (input) => {
      const result = store.dispatch(input)
      afterCommit(result.facts)
      return result
    },
  }
}
