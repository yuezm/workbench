import type { Input } from '@workbench/protocol/inputs'
import type { Decision, Environment, FactDraft, Iso, View } from '../../core/types'
import {
  boundFacts,
  closedFacts,
  findThreadByKey,
  makeNote,
  noteFacts,
  openedFacts,
  openThreadRow,
  withBinding,
  withNote,
  withStatus,
} from '../threads'
import { done, OWNER, ownerDraft, reject, runsOfTask } from './common'

/** 入口键必须唯一：同一入口只能有一个话题，否则无法判定消息归属。 */
export function openThread(
  view: View,
  input: Extract<Input, { type: 'thread.open' }>,
  now: Iso,
  env: Environment,
): Decision {
  const source = input.source.trim()
  const externalRef = input.externalRef?.trim() || null
  if (findThreadByKey(view, source, externalRef) !== undefined) {
    return reject('conflict', '入口已被话题占用: ' + source + '/' + String(externalRef))
  }
  const title = input.title?.trim() || source
  const thread = openThreadRow(env, { source, externalRef, title, now })
  return done(openedFacts(thread, OWNER, now))
}

export function noteThread(
  view: View,
  input: Extract<Input, { type: 'thread.note' }>,
  now: Iso,
  env: Environment,
): Decision {
  const thread = view.threads.get(input.threadId)
  if (!thread) return reject('not_found', '线程不存在: ' + input.threadId)
  const note = makeNote(env, 'owner', input.text.trim(), now)
  const next = withNote(thread, note, now)
  return done(noteFacts(next, note, OWNER, now))
}

export function closeThread(
  view: View,
  input: Extract<Input, { type: 'thread.close' }>,
  now: Iso,
): Decision {
  // 人工归档：幂等（已关闭零事实）；新事件到达会自动重开
  const thread = view.threads.get(input.threadId)
  if (!thread) return reject('not_found', '线程不存在: ' + input.threadId)
  if (thread.status === 'closed') return done([])
  return done(closedFacts(withStatus(thread, 'closed', now), 'manual', OWNER, now))
}

export function bindThread(
  view: View,
  input: Extract<Input, { type: 'thread.bind' }>,
  now: Iso,
): Decision {
  // 把隐式线程绑定到外部入口：目标键不能被别的线程占用（身份唯一）
  const thread = view.threads.get(input.threadId)
  if (!thread) return reject('not_found', '线程不存在: ' + input.threadId)
  const source = input.source.trim()
  const externalRef = input.externalRef.trim()
  const existing = findThreadByKey(view, source, externalRef)
  if (existing !== undefined && existing.id !== thread.id) {
    return reject('conflict', '入口已被线程占用: ' + source + '/' + externalRef)
  }
  const bound = withBinding(thread, source, externalRef, now)
  return done(boundFacts(bound, source, externalRef, OWNER, now))
}

/** 先逐条删 run 再删任务与线程，保证重建结果一致；仍有执行中的 run 时拒绝删除。 */
export function removeThread(
  view: View,
  input: Extract<Input, { type: 'thread.remove' }>,
  now: Iso,
): Decision {
  const thread = view.threads.get(input.threadId)
  if (!thread) return done([])
  const taskIds = new Set(thread.taskIds)
  for (const run of view.runs.values()) {
    if (run.taskId === null || !taskIds.has(run.taskId)) continue
    if (run.status === 'queued' || run.status === 'running' || run.status === 'waiting') {
      return reject('conflict', '线程内还有执行中的任务，先停止执行再删除线程')
    }
  }
  const facts: FactDraft[] = []
  for (const taskId of thread.taskIds) {
    for (const run of runsOfTask(view, taskId)) {
      facts.push(ownerDraft('run.removed', { runId: run.id }, now))
    }
    const task = view.tasks.get(taskId)
    if (task !== undefined) facts.push(ownerDraft('task.removed', { task }, now))
  }
  facts.push(ownerDraft('thread.removed', { thread }, now))
  return done(facts)
}
