/** 线程行原语与会话现算；每个变更返回新行，由事实顺序演进保证重建与增量 fold 一致。 */
import type { RunRow, Task } from '@workbench/protocol/entities'
import { isTaskOver, taskPhaseOf, type TaskPhase } from '@workbench/protocol/entities'
import type { EventReceivedPayload } from '@workbench/protocol/facts'
import {
  THREAD_INACTIVITY_MS,
  THREAD_LIMITS,
  type ThreadCloseReason,
  type ThreadEventRef,
  type ThreadNote,
  type ThreadNoteAuthor,
  type ThreadRow,
  type ThreadStatus,
} from '@workbench/protocol/thread'
import type { Actor, Environment, FactDraft, Id, Iso, View } from '../core/types'

const truncate = (value: string, max: number): string =>
  Array.from(value).length > max ? Array.from(value).slice(0, max).join('') : value

/** 线程标题：事件 subject 优先，其次 summary；都空时用来源。 */
export function threadTitle(
  source: string,
  event: Pick<EventReceivedPayload, 'subject' | 'summary'>,
): string {
  return truncate(event.subject.trim() || event.summary.trim() || source, THREAD_LIMITS.title)
}

/** 按 `(source, externalRef)` 找线程；`externalRef` 为 null 的隐式线程不参与事件归并。 */
export function findThreadByKey(
  view: View,
  source: string,
  externalRef: string | null,
): ThreadRow | undefined {
  if (externalRef === null) return undefined
  for (const thread of view.threads.values()) {
    if (thread.source === source && thread.externalRef === externalRef) return thread
  }
  return undefined
}

/** 新线程行（`thread.opened` 的 payload）。 */
export function openThreadRow(
  env: Environment,
  input: { source: string; externalRef: string | null; title: string; now: Iso },
  concurrency = 1,
): ThreadRow {
  return {
    id: env.nextId('thread'),
    source: input.source,
    externalRef: input.externalRef,
    title: truncate(input.title.trim() || input.source, THREAD_LIMITS.title),
    status: 'open',
    taskIds: [],
    rootTaskIds: [],
    concurrency,
    notesVersion: 0,
    notes: [],
    events: [],
    lastActivityAt: input.now,
    createdAt: input.now,
  }
}

/** 事件引用（只存摘要与资料指针，正文留资料文件）。 */
export function eventRefOf(event: EventReceivedPayload, at: Iso): ThreadEventRef {
  return {
    eventId: event.eventId,
    type: event.type,
    subject: event.subject,
    summary: truncate(event.summary, 200),
    link: event.link,
    detailRef: event.detailRef,
    at,
  }
}

const capTail = <T>(items: T[], max: number): T[] =>
  items.length > max ? items.slice(items.length - max) : items

/** 追加事件引用（同一 `eventId` 只记一次；保最新 50 条）。 */
export function withEvent(thread: ThreadRow, event: EventReceivedPayload, at: Iso): ThreadRow {
  const exists = thread.events.some((item) => item.eventId === event.eventId)
  const events = exists ? thread.events : [...thread.events, eventRefOf(event, at)]
  return {
    ...thread,
    events: capTail(events, THREAD_LIMITS.events),
    lastActivityAt: at,
    status: 'open',
  }
}

/** rootTaskIds 收线程内无父任务者；交接任务虽挂来源父任务（在别线程），在本线程仍是根。 */
export function withTask(thread: ThreadRow, task: Task, at: Iso): ThreadRow {
  const taskIds = thread.taskIds.includes(task.id) ? thread.taskIds : [...thread.taskIds, task.id]
  const parentInThread = task.parentTaskId !== null && thread.taskIds.includes(task.parentTaskId)
  const rootTaskIds =
    !parentInThread && !thread.rootTaskIds.includes(task.id)
      ? [...thread.rootTaskIds, task.id]
      : thread.rootTaskIds
  return { ...thread, taskIds, rootTaskIds, lastActivityAt: at }
}

/** 追加笔记（保最新 50 条；`notesVersion` 每次 +1）。 */
export function withNote(thread: ThreadRow, note: ThreadNote, at: Iso): ThreadRow {
  return {
    ...thread,
    notes: capTail([...thread.notes, note], THREAD_LIMITS.notes),
    notesVersion: thread.notesVersion + 1,
    lastActivityAt: at,
  }
}

/** 改状态；重开时清空 `lastActivityAt` 到当前时刻。 */
export function withStatus(thread: ThreadRow, status: ThreadStatus, at: Iso): ThreadRow {
  return { ...thread, status, lastActivityAt: at }
}

/** 绑定外部入口：行内 `source/externalRef` 改成入口键。 */
export function withBinding(
  thread: ThreadRow,
  source: string,
  externalRef: string,
  at: Iso,
): ThreadRow {
  return { ...thread, source, externalRef, lastActivityAt: at }
}

// ---------- 读视图 ----------

/** 线程内的任务（按 `taskIds` 顺序，已删的任务自然跳过）。 */
export function tasksOfThread(view: View, thread: ThreadRow): Task[] {
  const tasks: Task[] = []
  for (const taskId of thread.taskIds) {
    const task = view.tasks.get(taskId)
    if (task) tasks.push(task)
  }
  return tasks
}

/** 任务的阶段语义（结束与否只看阶段类别，与归档无关）。 */
export function phaseOf(view: View, task: Task): TaskPhase {
  return taskPhaseOf(
    task.currentStageId === null ? undefined : view.stages.get(task.currentStageId),
  )
}

/** 线程内还没结束的任务（完成 / 取消都算结束；复用策略只看它们）。 */
export function unfinishedTasksOfThread(view: View, thread: ThreadRow): Task[] {
  return tasksOfThread(view, thread).filter((task) => !isTaskOver(phaseOf(view, task)))
}

const TERMINAL_RUN: ReadonlySet<string> = new Set(['succeeded', 'failed', 'cancelled'])

/** 视图里满足 `match` 的终态 run，按「结束 → 创建 → id」升序（后写覆盖先写）。 */
function settledRuns(view: View, match: (run: RunRow) => boolean): RunRow[] {
  return [...view.runs.values()]
    .filter((run) => match(run) && TERMINAL_RUN.has(run.status))
    .sort(
      (a, b) =>
        (a.endedAt ?? a.createdAt).localeCompare(b.endedAt ?? b.createdAt) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    )
}

/** threadSessions 仅供展示；派活续接只看 taskSessions，同线程其它任务不得复用这段会话历史。 */
export function threadSessions(view: View, threadId: Id): Record<Id, Id> {
  const sessions: Record<Id, Id> = {}
  for (const run of settledRuns(
    view,
    (run) => run.threadId === threadId && run.agentId !== null && run.sessionId !== null,
  )) {
    // filter 已收口 agentId/sessionId 非空，这里只做类型断言
    sessions[run.agentId as Id] = run.sessionId as Id
  }
  return sessions
}

/** 派活唯一续接键：同任务同智能体跨轮共享，换任务或智能体开新会话；跨任务上下文靠索引与产物。 */
export function taskSessions(view: View, taskId: Id): Record<Id, Id> {
  const sessions: Record<Id, Id> = {}
  for (const run of settledRuns(
    view,
    (run) => run.taskId === taskId && run.agentId !== null && run.sessionId !== null,
  )) {
    sessions[run.agentId as Id] = run.sessionId as Id
  }
  return sessions
}

/** 该任务在视图里已有的 run 数（下一轮 `turn` = 已有数 + 1）。 */
export function runCountOfTask(view: View, taskId: Id): number {
  let count = 0
  for (const run of view.runs.values()) {
    if (run.taskId === taskId) count += 1
  }
  return count
}

/** 阶段轮次由 run 派生而不扩 RunRow；running/queued 也计一轮，使派活时已反映刚结束轮次。 */
export function stageRoundCount(view: View, taskId: Id, stageId: Id): number {
  let count = 0
  for (const run of view.runs.values()) {
    if (run.purpose === 'stage' && run.taskId === taskId && run.stageId === stageId) count += 1
  }
  return count
}

/** 任务当前阶段是否已有 queued run（只合并 queued；claimed / waiting 不合并）。 */
export function queuedRunOfTask(view: View, taskId: Id): RunRow | undefined {
  const runs = [...view.runs.values()].filter(
    (run) => run.taskId === taskId && run.status === 'queued',
  )
  runs.sort((a, b) => a.queueSeq - b.queueSeq || a.id.localeCompare(b.id))
  return runs[0]
}

// ---------- 事实 ----------

/** `thread.opened`（actor 由调用方给：规则内核 / owner）。 */
export function openedFacts(
  thread: ThreadRow,
  actor: Actor,
  now: Iso,
): FactDraft<'thread.opened'>[] {
  return [{ type: 'thread.opened', actor, at: now, payload: { thread } }]
}

/** `thread.event_attached`（行里的 `events` 已追加）。 */
export function eventAttachedFacts(
  thread: ThreadRow,
  event: EventReceivedPayload,
  actor: Actor,
  now: Iso,
): FactDraft<'thread.event_attached'>[] {
  return [
    {
      type: 'thread.event_attached',
      actor,
      at: now,
      payload: { thread, eventId: event.eventId, summary: truncate(event.summary, 200) },
    },
  ]
}

/** `thread.task_attached`（行里的 `taskIds` / `rootTaskIds` 已更新）。 */
export function taskAttachedFacts(
  thread: ThreadRow,
  task: Task,
  ruleId: Id | null,
  actor: Actor,
  now: Iso,
): FactDraft<'thread.task_attached'>[] {
  return [
    {
      type: 'thread.task_attached',
      actor,
      at: now,
      payload: { thread, taskId: task.id, ruleId },
    },
  ]
}

/** `thread.note_appended`（行里的 `notes` 已追加）。 */
export function noteFacts(
  thread: ThreadRow,
  note: ThreadNote,
  actor: Actor,
  now: Iso,
): FactDraft<'thread.note_appended'>[] {
  return [{ type: 'thread.note_appended', actor, at: now, payload: { thread, note } }]
}

/** `thread.closed` / `thread.reopened` / `thread.bound` 的事实包装。 */
export function closedFacts(
  thread: ThreadRow,
  reason: ThreadCloseReason,
  actor: Actor,
  now: Iso,
): FactDraft<'thread.closed'>[] {
  return [{ type: 'thread.closed', actor, at: now, payload: { thread, reason } }]
}

export function reopenedFacts(
  thread: ThreadRow,
  eventId: Id | null,
  actor: Actor,
  now: Iso,
): FactDraft<'thread.reopened'>[] {
  return [{ type: 'thread.reopened', actor, at: now, payload: { thread, eventId } }]
}

export function boundFacts(
  thread: ThreadRow,
  source: string,
  externalRef: string,
  actor: Actor,
  now: Iso,
): FactDraft<'thread.bound'>[] {
  return [{ type: 'thread.bound', actor, at: now, payload: { thread, source, externalRef } }]
}

// ---------- 生命周期 ----------

/** 归档判定须合并本批 thread.task_attached 的最新行；刚派生的任务未进视图，漏算会立即归档话题。 */
export function threadWithBatchTasks(
  thread: ThreadRow | undefined,
  facts: readonly FactDraft[],
): ThreadRow | undefined {
  if (thread === undefined) return thread
  let row = thread
  for (const fact of facts) {
    if (fact.type !== 'thread.task_attached') continue
    const attached = (fact.payload as { thread: ThreadRow }).thread
    if (attached.id === thread.id) row = attached
  }
  return row
}

/** outcome 到阶段语义只映射一处，确保取消不会被覆盖表误作完成。 */
export function finishedPhaseOf(outcome: 'done' | 'cancelled'): TaskPhase {
  return outcome === 'done' ? 'finished' : 'cancelled'
}

export function batchTaskPhases(
  view: View,
  facts: readonly FactDraft[],
): Map<Id, TaskPhase | 'removed'> {
  const phases = new Map<Id, TaskPhase | 'removed'>()
  for (const fact of facts) {
    if (fact.type === 'task.created') {
      // 落点可能就是终态阶段（派单投到「已完成」是允许的）：按它自己的阶段判，别一律当「未开始」
      const task = (fact.payload as { task: Task }).task
      phases.set(task.id, phaseOf(view, task))
    } else if (fact.type === 'task.finished') {
      const { task, outcome } = fact.payload as {
        task: Task
        outcome: 'done' | 'cancelled'
      }
      phases.set(task.id, finishedPhaseOf(outcome))
    } else if (fact.type === 'task.removed') {
      phases.set((fact.payload as { task: Task }).task.id, 'removed')
    }
  }
  return phases
}

/** 任务全部完成后关线程；同批刚完成、删除或新建的任务尚未反映到视图，须用 overrides 修正判定。 */
export function closeIfAllDone(
  view: View,
  thread: ThreadRow | undefined,
  now: Iso,
  actor: Actor,
  overrides?: ReadonlyMap<Id, TaskPhase | 'removed'>,
): FactDraft[] {
  if (thread === undefined || thread.status === 'closed') return []
  for (const taskId of thread.taskIds) {
    const task = view.tasks.get(taskId)
    const phase = overrides?.get(taskId) ?? (task === undefined ? 'removed' : phaseOf(view, task))
    // 「已删」与「已结束」都算走完；先排掉 removed，剩下的才交给 isTaskOver（免掉类型断言）
    if (phase !== 'removed' && !isTaskOver(phase)) return []
  }
  return closedFacts(withStatus(thread, 'closed', now), 'all-tasks-done', actor, now)
}

/** 仅当线程内任务行删光才删除线程；本批刚删任务需跳过，尚有任务则归档保留。执行记录由各任务 run.removed 清理。 */
export function removedIfNoTasksLeft(
  view: View,
  thread: ThreadRow | undefined,
  removedTaskId: Id,
  actor: Actor,
  now: Iso,
): FactDraft<'thread.removed'>[] {
  if (thread === undefined) return []
  const left = thread.taskIds.filter((taskId) => taskId !== removedTaskId && view.tasks.has(taskId))
  if (left.length > 0) return []
  return [{ type: 'thread.removed', actor, at: now, payload: { thread } }]
}

/** 任务完成后取它所属线程（找不到 / 已关闭返回 undefined）。 */
export function threadOfTask(view: View, task: Task): ThreadRow | undefined {
  if (task.threadId === null) return undefined
  return view.threads.get(task.threadId)
}

/** 14 天无活动的 open 线程归档。 */
export function inactivityFacts(view: View, now: Iso, actor: Actor): FactDraft[] {
  const facts: FactDraft[] = []
  const timestamp = Date.parse(now)
  for (const thread of view.threads.values()) {
    if (thread.status !== 'open') continue
    const last = Date.parse(thread.lastActivityAt)
    if (Number.isNaN(last) || timestamp - last < THREAD_INACTIVITY_MS) continue
    facts.push(...closedFacts(withStatus(thread, 'closed', now), 'inactivity', actor, now))
  }
  return facts
}

/** 新笔记行（author 由调用方给；文本由校验层保证非空与长度）。 */
export function makeNote(
  env: Environment,
  author: ThreadNoteAuthor,
  text: string,
  now: Iso,
): ThreadNote {
  return {
    id: env.nextId('thread-note'),
    author,
    text: truncate(text, THREAD_LIMITS.noteText),
    at: now,
  }
}
