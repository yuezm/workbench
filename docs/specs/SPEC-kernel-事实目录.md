---
type: spec
status: active
---

# Spec: kernel · 事实目录

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)

## 事实目录

### `event.received`

- **payload 关键字段**：`eventId, source, type, subject, summary, detailRef, link, hops, originRunId, dedupeKey`（`summary`
  ≤200；`detailRef` 指向宿主落的资料文件）
- **投影**：—（只入账；M6 起命中规则由同一批事实产 `task.created`，重建时按 seq fold 一致）

### `event.dropped`

- **payload 关键字段**：`eventId, hops, reason`（`hops > maxHops` 的熔断审计）
- **投影**：—（仅审计，不派活、不建卡）

### `event.merged`

- **payload 关键字段**：`run: RunRow, eventId`（M6.5：事件合并到 queued run；整行让 `project` 保持纯函数）
- **投影**：`runs.eventIds`（仅 queued run 可合并）

### `rules.replaced`

- **payload 关键字段**：`ruleSet: RuleSetRow`（`id='current'`、`version`、`replacedAt`、`rules: AutomationRule[]`；整批替换）
- **投影**：`rule_sets`（单行）

### `plugins.replaced`

- **payload 关键字段**：`pluginSettings: PluginSettingsRow`（`id='current'`、`version`、`replacedAt`、
  `settings: PluginSetting[]`；整批替换非密钥设置）
- **投影**：`plugin_settings`（单行，第 14 张投影表；secret 不在事实里）

### `rule.fired`

- **payload 关键字段**：`fire: RuleFireRow`（`ruleId/version/scheduledFor/firedAt/taskId`；仅 cron 到点，append-only）
- **投影**：`rule_fires`

### `run.queued`

- **payload 关键字段**：`run: RunRow`（整行；入队事实，`queueSeq` 由 `project` 用事实 `seq` 回填）
- **投影**：`runs`

### `run.claimed`

- **payload 关键字段**：`run: RunRow`（整行；`leaseId` / `attempt` / `leaseUntil` / `deadlineAt` 在行里）
- **投影**：`runs`

### `run.lease_extended`

- **payload 关键字段**：`run: RunRow`（整行；心跳只进 `leaseUntil`，停机补时只进 `deadlineAt`）
- **投影**：`runs`

### `run.waiting`

- **payload 关键字段**：`run: RunRow, cardIds: Id[], turn`（同时释放租约与并发位；`cardIds` 是本次挂起产生的卡片）
- **投影**：`runs.status='waiting'`

### `run.frames`

- **payload 关键字段**：`runId, turn, frames[]`（协议帧批量入账；单批 ≤ `maxFramesPerBatch`，超出拆分为多条，不丢弃；帧 `seq` 由宿主按 run 全局单调分配）
- **投影**：`run_events`

### `run.abandoned`

- **payload 关键字段**：`run: RunRow`（整行；回 `queued` + 退避，`attempts` / `notBefore` 在行里）
- **投影**：`runs`

### `run.succeeded` / `run.failed` / `run.cancelled`

- **payload 关键字段**：`run: RunRow`（整行；`output` / `sessionId` / `usage` / `errorCode` / `exitCode` / `durationMs` 都在行里）
- **投影**：`runs`

### `run.usage`

- **payload 关键字段**：`run: RunRow`（运行中增量；终态事实携带最终值覆盖）
- **投影**：`runs.usage`

### `run.cancel_requested`

- **payload 关键字段**：`run: RunRow, by`
- **投影**：`runs.cancelRequested`

### `run.receipt_rejected`

- **payload 关键字段**：`runId, leaseId, turn, reason`（迟到/重复/不匹配回执的审计，不覆盖终态）
- **投影**：—（仅审计，不改 `runs`）

### `run.removed`

- **payload 关键字段**：`runId`（任务删除时随事实显式删除 run，替代 SQL 级联）
- **投影**：`runs`、`run_events` 删除

### `card.opened`

- **payload 关键字段**：`card: Card`（整行；`version=1`、`delivery='pending'`）
- **投影**：`cards`

### `card.updated`

- **payload 关键字段**：`card: Card`（整行；`version+1`、投递重置 `pending`）、`changes?: string[]`（变更字段名，审计）
- **投影**：`cards`

### `card.delivered`

- **payload 关键字段**：`card: Card`（整行；`delivery='delivered'`、`deliveryRef=ref`）、`ref: string`
- **投影**：`cards`

### `card.delivery_failed`

- **payload 关键字段**：`card: Card`（整行；`delivery='failed'`）、`error: string`
- **投影**：`cards`

### `card.answered`

- **payload 关键字段**：`card: Card`（整行；`status='answered'`、`optionIndex`、`answeredBy`、`answeredAt`）、`by: 'ui'|'channel'`
- **投影**：`cards`

### `card.resolved`

- **payload 关键字段**：`card: Card`（整行；`status='resolved'`）、`reason: 'agent'|'manual'|'cancelled'`
- **投影**：`cards`

### `stage.errored`

- **payload 关键字段**：
  `task: Task, stage, stageName, reason: 'review_unaddressed'|'budget_exhausted'|'stalled', reportId, findings[]`（M55：
  阶段走不动的原因；任务行由同批 `task.moved` 落）
- **投影**：—（仅审计；时间线、知会、任务评论读它）

### `task.created`

- **payload 关键字段**：
  `taskId`、`workflowId`、`stageId`、`threadId`、`parentTaskId?`、
  `title`、`descriptionRef?`、`origin: 'manual'|'rule'`、`ruleId?`、
  `externalRef?`、`labels?`
- **投影**：`tasks`

### `project.created` / `project.updated`

- **payload 关键字段**：`project: Project`（完整行：`id/name/path/description/createdAt/updatedAt`；M10）
- **投影**：`projects`（第 16 张投影表）

### `project.removed`

- **payload 关键字段**：`project: Project`（tombstone；项目下没有执行中任务才会产）
- **投影**：`projects`（删除行）

### `task.moved` / `task.finished` / `task.archived` / `task.removed`

- **payload 关键字段**：任务字段 / `from, to, by`；`task.finished` 另带 `outcome: 'done'|'cancelled'`（M53，与 `task.moved` 同批）
- **投影**：`tasks`

### `task.updated`

- **payload 关键字段**：`task: Task`（整行；动归属不动阶段：删项目时把遗留任务归默认目录，`projectId=null`）
- **投影**：`tasks`

### `task.comment_added`

- **payload 关键字段**：`comment: TaskComment`（`id/taskId/author/text/createdAt`；任务行不变，纯追加）
  `author` 只有 `owner`（人）与 `system`（内核/宿主自动留痕）；旧事实的 `agent` 投影时归一为 `system`
- **投影**：`task_comments`（第 15 张投影表；任务删除时按 `task_id` 联删）

### `thread.opened`

- **payload 关键字段**：`thread: ThreadRow`（完整行）
- **投影**：`threads`

### `thread.event_attached`

- **payload 关键字段**：`thread: ThreadRow, eventId, summary?`（行内 `events` 已追加）
- **投影**：`threads`

### `thread.task_attached`

- **payload 关键字段**：`thread: ThreadRow, taskId, ruleId?`（行内 `taskIds/rootTaskIds` 已更新）
- **投影**：`threads`

### `thread.note_appended`

- **payload 关键字段**：`thread: ThreadRow, note: ThreadNote`（行内 `notes` 已追加）
- **投影**：`threads`

### `thread.closed` / `thread.reopened`

- **payload 关键字段**：`thread: ThreadRow, reason: manual|all-tasks-done|inactivity` / `thread: ThreadRow, eventId`
- **投影**：`threads`

### `thread.bound`

- **payload 关键字段**：`thread: ThreadRow, source, externalRef`（把手工线程绑定到外部入口）
- **投影**：`threads`

### `thread.removed`

- **payload 关键字段**：`thread: ThreadRow`（tombstone；线程内的 run 由同批 `run.removed` 逐条删除，不在这里联删）
- **投影**：`threads`（删行）

### `workflow.created` / `updated` / `removed`

- **payload 关键字段**：定义（含阶段）；`versions`
- **投影**：`workflows`

### `stage.created` / `stage.updated` / `stage.deleted`

- **payload 关键字段**：阶段定义 / `tombstone`
- **投影**：`stages`（id 稳定，删除不重建整表）

### `agent.created` / `updated` / `removed`

- **payload 关键字段**：定义（含 `runtimeId`、`systemPrompt`）
- **投影**：`agents`

### `runtime.created` / `updated` / `removed` / `probed`

- **payload 关键字段**：配置（含 `executorKey`）、探测结论
- **投影**：`runtimes`

### `plugin.configured`

- **payload 关键字段**：`pluginId, kind, config`（secret 字段不进事实）
- **投影**：`plugin_config`

### `conversation.created` / `updated` / `removed`

- **payload 关键字段**：对话（含 `projectId`，M11 可空 = 默认目录）、`agentId`
- **投影**：`conversations`

### `message.appended`

- **payload 关键字段**：`conversationId, messageId, role, content, runId?, error?`
- **投影**：`messages`

### `snapshot.imported`

- **payload 关键字段**：`table, rows[], importedFrom`（按表分批；M1 迁移专用，只写一次）
- **投影**：对应投影

**卡片 payload（M4，D1）：** 六条 `card.*` 事实**一律携带完整 `card: Card` 行**（`card.updated` 另带 `changes`，投递/回答/关闭另带 `ref` / `error`
/ `by` / `reason` 审计字段）。这样 `project` 保持纯函数、只做「一行事实 → 一行投影」，重建时无需回查历史状态；投递状态是 `cards` 的单列 `delivery`（= 已送达至少一个通道），
不按通道拆表，`deliveryRef` 记最后一个成功通道。投递按 `(cardId, version)` 去重：同一版本只投一次，`card.updated` 把
`version+1`并重置`delivery='pending'`。

**派生事件（M4 入账 / M6 消费）：** 回执 `events[]` 的每条事件写一条 `event.received`（`hops = 父 run.hops + 1`，`summary` ≤200 字；`detail`
由宿主落 `artifacts/<eventId>.md` 并把路径放 `detailRef`；`dedupeKey` 原样保留）；`hops > maxHops` 时只写 `event.dropped`、不派活、不建卡。
M4的事件**不参与投影**；M6 起同一批事实里立即按规则集建任务；M6.5 起派生事件按父 run 归线程/父任务（`originRunId` → `threadId` + `parentTaskId`），
线程当前有queuedrun 时合并为 `event.merged`。

**运行时 payload（M3）：** `runtime.created` / `updated` / `removed` / `probed` 的 payload 是完整 `Runtime` 行，
**不再带协议族字段**（`protocolFamily` 是旧字段，仅迁移归一用）；老 payload 由宿主 `normalizeRuntime` 在折叠时回填 `executorKey` / `argsTemplate`，
不保留兼容字段。这样重建与实时写入折出同一行。

**导入根：** `snapshot.imported` 是没有 `cause` 的基线，`timeline` 对它返回「迁移导入」而不是伪造因果链。导入之后的事实才具备完整 `why`。
