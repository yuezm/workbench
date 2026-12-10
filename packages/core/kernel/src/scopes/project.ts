/**
 * 事实 → 投影变更（实体五表 + runs / run_events / conversations / messages / cards）。
 *
 * 纯函数、无 IO。实体类事实一行映射一行（payload 行即完整行，删除类事实的行是
 * tombstone，投影写 `row: null`）；`snapshot.imported` 是批量例外，按 `payload.table`
 * 批量 upsert。M4 的 `card.*` 同样是整行 upsert；`event.received` / `event.dropped`
 * 只入账不投影，因此返回空变更。
 *
 * 运行类事实与实体事实同口径：**每条状态事实携带完整的 `run: RunRow`**，`project`
 * 只做「事实 → 行」的搬运（`run.queued` 额外用事实的 `seq` 回填 `queueSeq`，供领取 FIFO
 * 的稳定序号）。这样重建只靠事实、不需要回查数据库。
 *
 * `run_events` 是纯追加：`Change.key = '<runId>:<seq>'`，冲突即报错（禁止覆盖历史）。
 * 级联删除由宿主按父键完成：`run.removed` 只产 `runs` 删除，`projection-apply` 删行时
 * 按 `run_id` 联删 `run_events`；`conversation.removed` 同理联删 `messages`；任务删除联删
 * `task_comments`（M7.5）。
 *
 * 实时写入与重建共用这一条路径，所以同一事实序列按 seq fold 两次结果必然相同。
 */
import type { FactType, SnapshotImportedPayload } from '@workbench/protocol/facts'
import type { Task, Card, Workflow, WorkflowStage } from '@workbench/protocol/entities'
import type { Change, Fact, Id, ProjectionRow, ProjectionTable } from '../core/types'
import { legacyHandoffs, normalizeHandoffs } from './workflow/stage-handoffs'
import { legacyExits, legacyJudge } from './workflow/stage-machine'

/**
 * `Fact` 的默认泛型是单对象类型，`switch (fact.type)` 无法收窄 payload；
 * 展开成按事实名分发的判别联合后，每个分支都能拿到精确 payload。
 */
type AnyFact = { [K in FactType]: Fact<K> }[FactType]

/** 整行 upsert（主键即 `row.id`）。 */
const put = (table: ProjectionTable, row: ProjectionRow & { id: Id }): Change => ({
  table,
  key: row.id,
  row,
})

/** 显式指定投影键的 upsert（`run_events` 的主键是 `(runId, seq)`，行里没有 `id`）。 */
const putKeyed = (table: ProjectionTable, key: Id, row: ProjectionRow): Change => ({
  table,
  key,
  row,
})

const remove = (table: ProjectionTable, key: Id): Change => ({ table, key, row: null })

const runEventKey = (runId: Id, seq: number): Id => `${runId}:${seq}`

/**
 * 老事实 replay 的任务行归一（M6/M6.5）：`task.created` 等历史 payload 没有
 * `origin/ruleId/externalRef/labels`，M6.5 前的 payload 没有 `threadId/parentTaskId`；
 * 重建时按默认值补齐，避免投影列写入 undefined。
 */
export function normalizeTask(row: Task, at?: string): Task {
  const legacy = row as Partial<Task> & { status?: 'active' | 'completed' }
  // M53：老事实只有一个 `status`（completed = 完成 + 归档）。重建时把归档拆出来记时刻，
  // 完成改由阶段语义表达；没给 `at` 的调用方按 null 归一（仍在追踪）。
  const archivedAt = legacy.archivedAt ?? (legacy.status === 'completed' ? (at ?? null) : null)
  const { status: _legacyStatus, ...rest } = legacy
  return {
    ...(rest as Task),
    archivedAt,
    origin: legacy.origin ?? 'manual',
    ruleId: legacy.ruleId ?? null,
    externalRef: legacy.externalRef ?? null,
    labels: legacy.labels ?? [],
    projectId: legacy.projectId ?? null,
    threadId: legacy.threadId ?? null,
    // M53：派单产物曾经也挂 parentTaskId，重建时归一回「只有血缘、没有从属」
    parentTaskId: (legacy.origin ?? 'manual') === 'handoff' ? null : (legacy.parentTaskId ?? null),
    spawnedByRunId: legacy.spawnedByRunId ?? null,
    batchNo: legacy.batchNo ?? null,
    spawnKey: legacy.spawnKey ?? null,
    handoffFromTaskId: legacy.handoffFromTaskId ?? null,
    handoffFromStageId: legacy.handoffFromStageId ?? null,
    handoffFromRunId: legacy.handoffFromRunId ?? null,
    // M58：老事实没有档位，按 `quick` 归一——升级前建的任务行为与升级前一致
    // （`quick` 不过滤任何阶段，抬档只由入口默认值与硬信号推）
    tier: legacy.tier ?? 'quick',
  }
}

/**
 * 老事实 replay 的工作流行归一（M58）：`workflow.*` 的 payload 缺 `defaultTier`，
 * 重建时按 `quick` 补——让投影列拿到确定的枚举值，而不是 undefined。
 */
export function normalizeWorkflow(row: Workflow): Workflow {
  const legacy = row as Partial<Workflow>
  return { ...row, defaultTier: legacy.defaultTier ?? 'quick' }
}

/** 老事实 replay 的阶段行归一（M7/M8/M9）：缺交接 / 子任务 / 阶段说明字段时补默认值。 */
function normalizeStage(row: WorkflowStage): WorkflowStage {
  const legacy = row as Partial<WorkflowStage>
  const judge = legacyJudge(legacy)
  return {
    ...row,
    // M29：老事实只有 M7 两列，按触发条件归一出派单数组；M50：话题策略补显式值
    handoffs: normalizeHandoffs(legacy.handoffs ?? legacyHandoffs(legacy)),
    // M32：四组旧去向归一成出口表；缺的去向由启动补齐按顺序补
    exits: legacyExits(legacy),
    judge,
    subtaskStageId: legacy.subtaskStageId ?? null,
    onChildrenSettled: legacy.onChildrenSettled ?? null,
    spawnPolicy: legacy.spawnPolicy ?? null,
    instructions: legacy.instructions ?? '',
    // M20/M34：老事实没有验收条目时按「未声明」归一；执行阶段上的条目一并作废
    // （验收只属于闸门阶段——留着它会让重建后的库里存在「配了却不生效」的字段）
    acceptance: judge === null ? [] : (legacy.acceptance ?? []),
    // M26：老事实没有阶段超时，按「用全局缺省」归一
    runTimeoutMs: legacy.runTimeoutMs ?? null,
    // M55：老事实进入时不喊人；内置阶段恒不喊（喊人的是「人肉排队」，内置阶段自己会被人看见）
    notifyOnPark: (legacy.builtin ?? null) === null && (legacy.notifyOnPark ?? false),
    // M58：老事实没有最低档位，按 `quick` 归一 = 所有档都能进（与升级前一致）
    minTier: legacy.minTier ?? 'quick',
  }
}

/**
 * 老事实 replay 的卡片行归一（M12 / M57）：M4–M11 的 `card.*` payload 没有 `kind`，
 * 按当时的口径补齐——`options` 非空 = `ask`，否则 = `notice`；M56 及以前的「进阶段喊人」
 * 停机卡把 `runId` 写成空串，这里折成 null（`cards.run_id` 是可空外键）。重建后投影列不会写
 * undefined，也不会写空串；后加的投递账 / 回答人列同样在这里补缺省。
 */
export function normalizeCard(row: Card): Card {
  const legacy = row as Partial<Card>
  return {
    ...row,
    // 不挂 run 的卡（进入「会喊人」阶段开的停机卡）历史事实里写成空串，投影列又声明了
    // `REFERENCES runs(id)`：空串既不是 NULL 也不是存在的 run，重建会撞外键，所以统一折成 null。
    runId: legacy.runId === undefined || legacy.runId === '' ? null : legacy.runId,
    kind: legacy.kind ?? (row.options.length > 0 ? 'ask' : 'notice'),
    // M41：投递账三列的老事实归一（老库 / 老日志都没有它们）
    deliveryAttempts: legacy.deliveryAttempts ?? 0,
    nextDeliveryAt: legacy.nextDeliveryAt ?? null,
    deliveryGivenUp: legacy.deliveryGivenUp ?? false,
    // M43：按通道的投递记录 / 回答人的老事实归一（M4–M42 的卡片行没有这两项）
    deliveryRefs: legacy.deliveryRefs ?? {},
    answeredByRef: legacy.answeredByRef ?? null,
  }
}

function importChanges(payload: SnapshotImportedPayload): Change[] {
  switch (payload.table) {
    case 'tasks':
      return payload.rows.map((row) => put('tasks', normalizeTask(row)))
    case 'workflows':
      return payload.rows.map((row) => put('workflows', normalizeWorkflow(row)))
    case 'workflow_stages':
      return payload.rows.map((row) => put('workflow_stages', row))
    case 'agents':
      return payload.rows.map((row) => put('agents', row))
    case 'runtimes':
      return payload.rows.map((row) => put('runtimes', row))
    case 'runs':
      // 存量行可能缺 M2 新列：默认值由宿主 writer 归一（见 `projection-apply`）。
      return payload.rows.map((row) => put('runs', row))
    case 'run_events':
      return payload.rows.map((row) => putKeyed('run_events', runEventKey(row.runId, row.seq), row))
    case 'conversations':
      return payload.rows.map((row) => put('conversations', row))
    case 'messages':
      return payload.rows.map((row) => put('messages', row))
  }
}

function changesOf(fact: AnyFact): Change[] {
  switch (fact.type) {
    case 'workflow.created':
    case 'workflow.updated':
      return [put('workflows', normalizeWorkflow(fact.payload.workflow))]
    case 'workflow.removed':
      return [remove('workflows', fact.payload.workflow.id)]
    case 'stage.created':
    case 'stage.updated':
      return [put('workflow_stages', normalizeStage(fact.payload.stage))]
    case 'stage.deleted':
      return [remove('workflow_stages', fact.payload.stage.id)]
    case 'agent.created':
    case 'agent.updated':
      return [put('agents', fact.payload.agent)]
    case 'agent.removed':
      return [remove('agents', fact.payload.agent.id)]
    case 'runtime.created':
    case 'runtime.updated':
    case 'runtime.probed':
      return [put('runtimes', fact.payload.runtime)]
    case 'runtime.removed':
      return [remove('runtimes', fact.payload.runtime.id)]
    case 'project.created':
    case 'project.updated':
      // M10：项目事实携带完整行（含 updatedAt），整行 upsert；重建不回查
      return [put('projects', fact.payload.project)]
    case 'project.removed':
      return [remove('projects', fact.payload.project.id)]
    case 'task.created':
    case 'task.updated':
    case 'task.moved':
    case 'task.finished':
    case 'task.archived':
    case 'task.tier_changed':
    case 'task.completed':
      // M6：规则任务带 origin/ruleId/externalRef/labels；老事实缺字段由归一补齐。
      // M53：老 `task.completed` 事实在这里拆成「归档时刻」（完成改由阶段语义表达）。
      return [put('tasks', normalizeTask(fact.payload.task, fact.at))]
    case 'task.removed':
      return [remove('tasks', fact.payload.task.id)]
    case 'task.comment_added':
      // M7.5：任务上下文 / 反馈是纯追加行；任务删除时由投影层按 task_id 联删（事实只带评论行）
      return [put('task_comments', fact.payload.comment)]
    case 'task.children_settled':
      // M8：审计事实，不写表；效果由 run.queued / card.opened / task.completed 表达。
      return []
    case 'run.queued':
      // 入队事实是唯一需要回填字段的 run 事实：queueSeq 取事实 seq（领取 FIFO 稳定序号）。
      return [put('runs', { ...fact.payload.run, queueSeq: fact.seq })]
    case 'run.claimed':
    case 'run.lease_extended':
    case 'run.waiting':
    case 'run.abandoned':
    case 'run.succeeded':
    case 'run.failed':
    case 'run.cancelled':
    case 'run.usage':
    case 'run.cancel_requested':
      // 完整行演进：状态、租约、终态、用量、取消标记都在 payload.run 里。
      return [put('runs', fact.payload.run)]
    case 'run.frames':
      return fact.payload.frames.map((frame) =>
        putKeyed('run_events', runEventKey(frame.runId, frame.seq), frame),
      )
    case 'run.receipt_rejected':
      // 审计事实：迟到 / 重复 / 不匹配的回执不覆盖终态。
      return []
    case 'run.removed':
      // 只删 runs：`run_events` 由宿主按 run_id 联删（事实只携带 runId）。
      return [remove('runs', fact.payload.runId)]
    case 'card.opened':
    case 'card.updated':
    case 'card.delivered':
    case 'card.delivery_failed':
    case 'card.answered':
    case 'card.resolved':
      // M4：卡片事实一律携带完整 `Card` 行，整行 upsert（投递/回答/关闭都不需要合并旧行）；
      // M12：老事实缺 `kind` 时按「选项是否为空」归一。
      return [put('cards', normalizeCard(fact.payload.card))]
    case 'event.received': {
      // M42：事件投影（补跑的依据）。老日志里的事实同样重建出这一行。
      const payload = fact.payload
      return [
        put('events', {
          id: payload.eventId,
          source: payload.source,
          type: payload.type,
          subject: payload.subject,
          summary: payload.summary,
          detailRef: payload.detailRef,
          link: payload.link,
          hops: payload.hops,
          originRunId: payload.originRunId,
          dedupeKey: payload.dedupeKey,
          receivedAt: fact.at,
        }),
      ]
    }
    case 'event.dropped':
      // M4 只入账、不投影；M6 起命中规则建任务由 decide 直接产 task.created，不回收这些事实。
      return []
    case 'mandate.granted':
    case 'mandate.revoked':
      // A2：授权整行事实 → 一任务一行的投影（撤销也只是覆盖同一行）
      return [put('mandates', fact.payload.mandate)]
    case 'mandate.revalidated':
      // A2：重校验只作审计；失败时的撤销由同批 mandate.revoked 表达
      return []
    case 'assess.decided':
      // A3：研判结论整行落表（一行事实 → 一行投影）
      return [put('assessments', fact.payload.assessment)]
    case 'event.admitted':
    case 'event.denied':
      // A1：准入结论只作审计（凭什么建 / 为什么不建），投影不新增表；重建时同样回放这两类事实。
      return []
    case 'event.skipped':
      // M42：停用规则命中的留痕（一条 rule × event 一行，id 确定性拼成）
      return [
        put('event_skips', {
          id: `${fact.payload.ruleId}:${fact.payload.eventId}`,
          ruleId: fact.payload.ruleId,
          eventId: fact.payload.eventId,
          version: fact.payload.version,
          skippedAt: fact.at,
          replayedAt: null,
        }),
      ]
    case 'rule.replayed':
      // M42：补跑后整行 upsert（payload 带的行已把 replayedAt 填上）
      return [put('event_skips', fact.payload.skipped)]
    case 'event.merged':
      // M6.5：事件合并进 queued run 的 eventIds（payload 带整行 run，重建不回查）
      return [put('runs', fact.payload.run)]
    case 'thread.opened':
    case 'thread.event_attached':
    case 'thread.task_attached':
    case 'thread.note_appended':
    case 'thread.closed':
    case 'thread.reopened':
    case 'thread.bound':
      // M6.5：线程事实一律携带完整 ThreadRow，整行 upsert
      return [put('threads', fact.payload.thread)]
    case 'thread.removed':
      // 只删 threads：线程内的 run 由同批 `run.removed` 逐条删除，不在这里联删
      return [remove('threads', fact.payload.thread.id)]
    case 'rules.replaced':
      // M6：规则集整批替换，一行事实 → 单行投影（key='current'）
      return [put('rule_sets', fact.payload.ruleSet)]
    case 'rule.fired':
      // M6：cron 触发记录，append-only（重复 id 由投影层主键报错）
      return [put('rule_fires', fact.payload.fire)]
    case 'plugins.replaced':
      // M7：插件设置整批替换，一行事实 → 单行投影（key='current'）
      return [put('plugin_settings', fact.payload.pluginSettings)]
    case 'review.reported':
    case 'review.addressed':
      // M14：评审结论与逐条处置都携带完整报告行（findings 状态已在行内），整行 upsert。
      // 改版是新 rev = 新行 id；处置是同一行 id 的状态演进——与 `card.*` 同口径。
      return [put('review_reports', fact.payload.report)]
    case 'stage.errored':
      // M55：审计事实，不写表——任务行进「已阻塞」由同批 `task.moved` 表达，
      // 这条只记「为什么走不动」，时间线与知会读它。
      return []
    case 'conversation.created':
    case 'conversation.updated':
      // M9：老事实没有 `archivedAt`，按 null 归一，重建与增量折出同一行；
      // M11：老事实没有 `projectId`，同样按 null 归一（默认目录）
      return [
        put('conversations', {
          ...fact.payload.conversation,
          projectId: fact.payload.conversation.projectId ?? null,
          archivedAt: fact.payload.conversation.archivedAt ?? null,
        }),
      ]
    case 'conversation.removed':
      // 只删 conversations：`messages` 由宿主按 conversation_id 联删。
      return [remove('conversations', fact.payload.conversation.id)]
    case 'message.appended': {
      const payload = fact.payload
      return [
        put('messages', {
          id: payload.messageId,
          conversationId: payload.conversationId,
          role: payload.role,
          content: payload.content,
          error: payload.error ?? null,
          createdAt: fact.at,
        }),
      ]
    }
    case 'snapshot.imported':
      return importChanges(fact.payload)
  }
}

/** 一行事实 → 该事实要写进投影的变更；删除用 `row: null`。 */
export function project(fact: Fact): Change[] {
  return changesOf(fact as AnyFact)
}
