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

/**
 * 系统通知正文（固定一句指引）。
 *
 * 卡片正文与选项**不进系统通知**：通知条只负责提醒「有人在等你」，
 * 阅读与选择在任务详情里做（正文可能很长，带候选清单，系统通知承载不了也不该承载）。
 */
export const NOTIFICATION_BODY = '点开工作台查看并处理'

/**
 * 这条通知点了该去哪儿：卡片本身 + 它挂的任务 / 会话。
 *
 * 抽成导出的纯函数，是因为「落点取哪些字段」是通道自己的决定（缺值不占位，避免渲染层
 * 收到 `null` 还要再判断一次），而它只有一行逻辑，直接单测比经过整个 hub 更快定位问题。
 * `appId` 不在这里：插件不认识产品名，装配根统一补。
 */
export function notifyTargetOf(card: Card): NotifyTarget {
  return {
    cardId: card.id,
    taskId: card.taskId ?? undefined,
    conversationId: card.conversationId ?? undefined,
  }
}

/**
 * 是否该为这张卡打扰人：`kind` 是内核口径；缺列的老数据按「有没有选项」兜底
 * （与 `kernel/project.normalizeCard` 同口径），免得把信息卡当提问弹出去。
 */
const needsAnswer = (card: { kind?: string; options: string[] }): boolean =>
  card.kind === 'ask' ||
  card.kind === 'stall' ||
  (card.kind === undefined && card.options.length > 0)

export const desktopChannel: ChannelPlugin = {
  async start(ctx: ChannelContext): Promise<() => void> {
    /** cardId → 已弹过的版本（进程内，重启清零：补投的 pending 卡会再提醒一次） */
    const notifiedVersion = new Map<string, number>()

    const off = ctx.onCard((card) => {
      // M43：只对仍 open 的卡弹；终态（answered / resolved）不打扰，但照样 ack，
      // 让 hub 知道这个通道已经跟上（否则每变一次状态都会再来问一遍）。
      if (
        card.status === 'open' &&
        needsAnswer(card) &&
        notifiedVersion.get(card.id) !== card.version
      ) {
        // 通知失败同步抛给 hub（不 catch）：本通道记为失败，其余通道继续。
        // 第三参是落点：点了通知直接进这张卡所在的任务 / 会话并高亮它。
        ctx.sdk.notify(card.title, NOTIFICATION_BODY, notifyTargetOf(card))
        notifiedVersion.set(card.id, card.version)
      }
      // 信息卡与同一版本的重复投递：不弹，但投影即送达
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
