/**
 * 结局通知（M12）：把「任务结束了」翻译成系统通知。
 *
 * 为什么要单独一条路径：M4–M11 的系统通知只由卡片投递产生（`card.opened` → 通道 → notify），
 * 于是「智能体说了什么」会被弹，「任务跑完了 / 跑挂了」反而没有通知。这里补上后者，
 * 口径对齐 SPEC-ai-workflow-审批与通知.md「通知分层」的**查看级**：
 *
 * - `task.finished`（智能体 / 宿主推进到终态阶段，M53）→ 一条「任务完成：<标题>」，
 *   事实里的 `outcome='cancelled'`（移到内置「已取消」）改说「任务已取消：<标题>」——
 *   都叫「完成」会把人刚取消的事说反；
 * - `run.failed`（终态失败：重试已用尽 / 超时 / 执行器丢失）→ 一条「任务运行失败」，
 *   一批里多个任务同时失败时合成一条并带数量（弹三次不如说「3 个」）；
 * - **人在 UI 里自己点的完成不算**（`fact.actor.kind === 'owner'`）：你刚做完的事不必再提醒；
 * - 聊天 run（`taskId === null`）不通知：回答就在对话里，弹窗只是噪音。
 *
 * 落点：完成通知带 `taskId`（点通知直接进任务详情）；失败通知只在**只有一个任务失败**时带，
 * 一批里几个任务一起挂没有单一落点，跳哪个都是猜。
 *
 * 纯函数，只读事实行；同一批事实里同一任务只产一条。
 */
import type { Fact } from '@workbench/kernel/core/types'
import type { StageErroredPayload } from '@workbench/protocol/facts'
import type { Task } from '@workbench/protocol/entities'
import type { NotifyTarget } from '@workbench/protocol/ipc'

/** 一条待发的系统通知（title/body 只作 `notify` 参数，不拼命令或模板）。 */
export interface NoticeRequest {
  title: string
  body: string
  /**
   * 点通知后的落点（缺省 = 只弹不跳）。
   *
   * 结局通知能定位到**任务**，定位不到具体卡片：完成 / 失败时卡已被内核收起。
   * 一批里多个任务同时失败没有单一落点，宁可不跳，也不要随机跳一个。
   */
  target?: NotifyTarget
}

/** 结局通知的固定正文（不含任务正文，避免长文进通知条）。 */
export const SETTLEMENT_NOTICE_BODY = {
  failed: '点开工作台查看失败原因',
  completed: '点开工作台查看结果',
  cancelled: '点开工作台查看这次取消留下了什么',
} as const

/**
 * 结束通知的标题（M53）：`task.finished` 带 `outcome`，取消与完成不能共用一句话——
 * 人刚把一条任务移进「已取消」，弹「任务完成」是直接说反。
 */
const finishedNoticeOf = (
  title: string,
  outcome: 'done' | 'cancelled',
): { title: string; body: string } =>
  outcome === 'cancelled'
    ? { title: `任务已取消：${title}`, body: SETTLEMENT_NOTICE_BODY.cancelled }
    : { title: `任务完成：${title}`, body: SETTLEMENT_NOTICE_BODY.completed }

/** 失败通知的标题（失败事实不带任务行，只能给通用标题 + 数量）。 */
const FAILED_TITLE = '任务运行失败'

/** 停机（M55）的正文：说清停在哪、为什么停、去哪儿接着干。 */
const STALLED_BODY = '阶段无法推进，已移到「已阻塞」，点开工作台接手'

/** 多个任务同时失败时的标题：弹 N 次不如一次说清。 */
const failedTitleOf = (count: number): string =>
  count > 1 ? `${FAILED_TITLE}（${count} 个）` : FAILED_TITLE

/**
 * 一批已提交事实 → 待发通知。
 *
 * 顺序固定：**完成（按事实顺序）在前，失败聚合一条在后**。去重键是任务 id：
 * 同一任务在一批里被级联完成 / 反复失败都只算一次。
 */
export function noticesFromFacts(facts: readonly Fact[]): NoticeRequest[] {
  const completed: NoticeRequest[] = []
  const completedTasks = new Set<string>()
  const stalled: NoticeRequest[] = []
  const stalledTasks = new Set<string>()
  const failedTasks = new Set<string>()

  for (const fact of facts) {
    if (fact.type === 'stage.errored') {
      // M55：机器自己走不动了必须弹——这条路径以前只留一条任务评论，人得自己发现。
      // 人自己拖出来的阻塞不打扰（actor 是 owner 时说明他知道自己在干什么）。
      if (fact.actor.kind === 'owner') continue
      const payload = fact.payload as StageErroredPayload
      if (stalledTasks.has(payload.task.id)) continue
      stalledTasks.add(payload.task.id)
      stalled.push({
        title: `任务停机待接手：${payload.task.title}`,
        body: STALLED_BODY,
        target: { taskId: payload.task.id },
      })
      continue
    }
    if (fact.type === 'task.finished') {
      // 人自己点的完成不打扰：只有 host / agent 推进的完成才是「发生了什么」
      if (fact.actor.kind === 'owner') continue
      const { task, outcome } = fact.payload as {
        task: Task
        outcome: 'done' | 'cancelled'
      }
      if (completedTasks.has(task.id)) continue
      completedTasks.add(task.id)
      completed.push({
        ...finishedNoticeOf(task.title, outcome),
        target: { taskId: task.id },
      })
      continue
    }
    if (fact.type === 'run.failed') {
      const run = (fact.payload as { run: { taskId: string | null } }).run
      // 聊天轮次失败在会话里可见（错误消息），不打断人
      if (run.taskId === null) continue
      failedTasks.add(run.taskId)
    }
  }

  if (failedTasks.size === 0) return [...completed, ...stalled]
  const failed = [...failedTasks]
  const failedNotice: NoticeRequest = {
    title: failedTitleOf(failed.length),
    body: SETTLEMENT_NOTICE_BODY.failed,
  }
  // 只有一个任务失败时落点明确；多个任务一起失败时通知本身就是「一批」，不挂落点
  if (failed.length === 1) failedNotice.target = { taskId: failed[0] }
  return [...completed, ...stalled, failedNotice]
}
