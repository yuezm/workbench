import type { NotifierFn } from '@workbench/api-http/notify'
import type { Channels } from '@workbench/host/channels'
import type { Clock } from '@workbench/host/clock'
import type { FactFeed } from '@workbench/host/feed'
import { noticesFromFacts } from '@workbench/host/notices'
import type { ReconcileSummary } from '@workbench/host/reconcile'
import type { Scheduler } from '@workbench/host/scheduler'
import type { DispatchResult } from '@workbench/host-store/index'
import type { Fact } from '@workbench/kernel/core/types'
import type { RunEvent } from '@workbench/protocol/entities'

export function passthroughDispatch(effects: {
  dispatch: (input: unknown) => DispatchResult
}): (input: unknown) => DispatchResult {
  return (input) => effects.dispatch(input)
}

/** rules.replaced 变更 cron 规则后立即重排宿主时钟；其他事实不打扰睡眠。 */
export function onFactsWithClockRearm(
  holder: { current: Pick<Clock, 'rearm'> | null },
  publish: (facts: readonly Fact[]) => void,
): (facts: readonly Fact[]) => void {
  return (facts) => {
    publish(facts)
    if (facts.some((fact) => fact.type === 'rules.replaced')) holder.current?.rearm()
  }
}

/** holder 打破 clock 与 scheduler 的构造环：clock 先建，装配完成后填 scheduler。 */
export function clockTickHook(holder: { current: Pick<Scheduler, 'wake'> | null }): () => void {
  return () => holder.current?.wake()
}

/** 装配完成前调用说明顺序错误，抛可读错误而非带着 null 继续。 */
export function schedulerRef(holder: { current: Scheduler | null }): () => Scheduler {
  return () => {
    const scheduler = holder.current
    if (scheduler === null) throw new Error('调度器尚未装配')
    return scheduler
  }
}

/** effects 构造时就要 channels，而 hub 必须等 effects 建完；过早调用时抛错而非带着 null。 */
export function lazyChannelHub(holder: { current: Channels | null }): () => Channels {
  return () => {
    const hub = holder.current
    if (hub === null) throw new Error('通道 hub 尚未装配')
    return hub
  }
}

export function chatStreamHooksOf(feed: Pick<FactFeed, 'stream'>): {
  onChatStream: (runId: string, conversationId: string, event: RunEvent) => void
  onChatStreamEnd: (runId: string, conversationId: string) => void
} {
  return {
    onChatStream: (runId, conversationId, event) =>
      feed.stream({ kind: 'stream', runId, conversationId, event }),
    onChatStreamEnd: (runId, conversationId) =>
      feed.stream({ kind: 'stream-end', runId, conversationId }),
  }
}

/** 只把任务完成与运行失败事实转成在线通知，其他事实不打扰。 */
export function announceNoticesOf(notifier: NotifierFn): (facts: readonly Fact[]) => void {
  return (facts) => {
    for (const request of noticesFromFacts(facts)) {
      notifier(request.title, request.body, request.target)
    }
  }
}

export function prefixedLog(
  target: (line: string) => void,
  prefix: string,
): (line: string) => void {
  return (line) => target(`${prefix}${line}`)
}

/** 只有确实回收了东西才输出诊断；正常启动不给噪音日志。 */
export function reconcileLogLines(summary: ReconcileSummary): string[] {
  if (
    summary.killed > 0 ||
    summary.facts > 0 ||
    summary.settledChats > 0 ||
    summary.settledWaitings > 0
  ) {
    return [
      `[reconcile] 终止残留进程 ${summary.killed} 个、清理登记 ${summary.cleared} 行、回收事实 ${summary.facts} 条`,
    ]
  }
  return []
}
