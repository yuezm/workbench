/**
 * desktop 通道插件（M4 D10；M12 收敛打扰口径）。
 *
 * 打扰规则（M12，SPEC-ai-workflow-审批与通知.md「通知分层」）：
 * - **只对 `kind === 'ask'` 的卡弹系统通知**：`notice` 卡（回执 `notices`，没有选项、不阻塞
 *   续接）只进应用内通知区与任务详情，不打断人；
 * - **不按 run 合并**：每张 ask 卡都是一个独立的决定，`run` 相同不等于可以少弹一张。
 *   去重只按「同一张卡的同一个版本」——重启补投、通道重放不会重复打扰，
 *   而卡片原地更新（`card.updated`，`version + 1`，问题变了）照弹；
 * - 被跳过的卡照样 ack `delivered(card.id, card.version, 'desktop')`：投递语义是「已送达至少
 *   一个通道」，in-app 投影已经能看到它，跳过通知不是投递失败。
 *
 * 通知失败**不吞**：`sdk.notify` 同步抛错时同步抛给 hub，由 hub 按通道失败处理（全部通道失败
 * 才记 `card.delivery_failed`）。因此这里不加延时队列（异步失败就没有上报路径了）。
 *
 * 落点：通知带上这张卡的 `cardId` 与它挂的任务 / 会话（`notifyTargetOf`）。系统通知弹在操作
 * 系统里，点击由主进程接住、把窗口唤到前台再推给渲染层；通道只负责说「是这张卡」。
 *
 * 安全约定：title/body 只作 `notify` 参数，不拼 HTML/脚本/命令行；
 * 卡片正文永远不会进入命令行参数或模板。
 * `signal` abort 或 dispose 后停止订阅，dispose 可重复调用。
 */
import type { ChannelContext, ChannelPlugin } from '@workbench/protocol/channels'
import type { Card } from '@workbench/protocol/entities'
import type { NotifyTarget } from '@workbench/protocol/ipc'
import { desktopManifest } from './manifest'

export { desktopManifest } from './manifest'

/** 通知条只负责提醒；正文与选项留在任务详情里阅读，避免系统通知承载过长内容。 */
export const NOTIFICATION_BODY = '点开工作台查看并处理'

/** appId 由装配根统一补：插件不认识产品名。 */
export function notifyTargetOf(card: Card): NotifyTarget {
  return {
    cardId: card.id,
    taskId: card.taskId ?? undefined,
    conversationId: card.conversationId ?? undefined,
  }
}

/** 缺 kind 的旧数据按有无选项兜底，避免把信息卡当提问弹出去。 */
const needsAnswer = (card: { kind?: string; options: string[] }): boolean =>
  card.kind === 'ask' ||
  card.kind === 'stall' ||
  (card.kind === undefined && card.options.length > 0)

export const desktopChannel: ChannelPlugin = {
  async start(ctx: ChannelContext): Promise<() => void> {
    /** 仅进程内去重：重启或 dispose 后，补投会再次提醒。 */
    const notifiedVersion = new Map<string, number>()

    const off = ctx.onCard((card) => {
      // 终态不弹，但仍要 ack，避免 hub 反复重问。
      if (
        card.status === 'open' &&
        needsAnswer(card) &&
        notifiedVersion.get(card.id) !== card.version
      ) {
        // 通知失败同步抛给 hub 处理，不在此捕获。
        ctx.sdk.notify(card.title, NOTIFICATION_BODY, notifyTargetOf(card))
        notifiedVersion.set(card.id, card.version)
      }
      // 跳过通知仍要 ack：投影已可见，不代表投递失败。
      void ctx.delivered(card.id, card.version, desktopManifest.id)
    })

    let disposed = false
    const dispose = (): void => {
      if (disposed) return
      disposed = true
      off()
      notifiedVersion.clear()
      ctx.signal.removeEventListener('abort', dispose)
    }
    ctx.signal.addEventListener('abort', dispose, { once: true })
    if (ctx.signal.aborted) dispose()
    return dispose
  },
}
