---
type: spec
status: active
---

# Spec: kernel · 事实目录

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)
> 合法事实名全集共 75 项（枚举以协议 `FACT_TYPES` 常量为准）。整行 payload（`row` / `task` / `run` / `card` 等）保证 `project` 不回查历史状态。
> 可重建投影清单与表结构以协议 `PROJECTION_TABLES` 和 schema 定义为准（见 ARCHITECTURE-插件宿主与运行链路）。

## 任务、项目与工作流

- `workflow.created` / `workflow.updated`：`workflow`（整行，含阶段）
- `workflow.removed`：`workflow`（tombstone）
- `stage.created` / `stage.updated`：`stage`（整行）
- `stage.deleted`：阶段 id / tombstone
- `project.created` / `project.updated`：`project`（`id/name/path/description/mainBranch/createdAt/updatedAt`；
  旧事实缺 `mainBranch` 投影归一为空串）
- `project.removed`：`project`（tombstone）
- `task.created`：`task`（含 origin、workflowId、threadId、projectId）
- `task.updated`：`task`（整行）
- `task.moved`：任务字段、`from`、`to`、`by`
- `task.finished`：任务字段、`outcome`（`done` 或 `cancelled`）；与 `task.moved` 同批
- `task.archived`：任务字段、`archivedAt`
- `task.tier_changed`：`task`、`from`、`to`、`signal`、`reason`（只作资料）
- `task.completed`：旧版「完成=归档」事实，只读兼容重建，新代码不再产出
- `task.removed`：任务 id / 整行
- `task.comment_added`：`comment`（`author` 仅 `owner` 或 `system`；旧 `agent` 归一为 `system`）
- `task.children_settled`：`parentTaskId, childIds, batchNo, action`（仅审计，不改业务视图）
- `agent.created` / `updated` / `removed`：智能体定义 / tombstone（含 `runtimeId`、`systemPrompt`）
- `runtime.created` / `updated` / `removed` / `probed`：完整 `Runtime` 行（含 `executorKey`）或探测结论

## 运行与卡片

- `run.queued`：`run`（整行，`prompt` 入账，`queueSeq` 由事实 `seq` 回填；脚本轮 `later` 重排为 `notBefore=later`、`turn+1`）
- `run.claimed`：`run`（含 `leaseId` / `attempt` / `leaseUntil` / `deadlineAt`）
- `run.lease_extended`：`run`（心跳延 `leaseUntil`，停机补时延 `deadlineAt`）
- `run.waiting`：`run, cardIds, turn`（释放租约与并发位）
- `run.frames`：`runId, turn, frames[]`（单批 ≤500，超出拆条）
- `run.abandoned`：`run`（回 `queued` + 退避，`attempts` / `notBefore` 更新）
- `run.succeeded` / `run.failed` / `run.cancelled`：整行 `run`（终态含 output / errorCode 等）
- `run.usage`：`run`（增量用量；终态事实携带最终值覆盖）
- `run.cancel_requested`：`run, by`
- `run.receipt_rejected`：`runId, leaseId, turn, reason`（仅审计，不改业务视图）
- `run.removed`：`runId`
- `stage.errored`：`task, stage, stageName, reason, reportId, findings[]`（仅审计，不改业务视图）
- `card.opened`：`card`（整行，`version=1`，`delivery='pending'`；整行含 `optionActions`，与 `options` 平行，旧事实缺省归一为空数组）
- `card.updated`：`card`（`version+1`、重置 `pending`）、`changes?`
- `card.delivered`：`card`、`ref`（`delivery='delivered'`）
- `card.delivery_failed`：`card`、`error`（`delivery='failed'`）
- `card.answered`：整行 `card`（`status='answered'`）、`by`（`ui` 或 `channel`）、可选 `note`；带去向选项作答同批另产
  `run.succeeded`（结算等待 run）、`task.moved`（`goto`）与进入/结束事实
- `card.resolved`：整行 `card`（`status='resolved'`）、`reason`（`agent` / `manual` / `cancelled` / `expired`；带去向卡不产 `expired`）

- 卡片投递去重与 `delivery` / `deliveryRef` 字段口径统一见
  [SPEC-plugins-接口-channel与app.md](./SPEC-plugins-接口-channel与app.md)「投递两层账与去重」。
- `run.prompt` 随 `run.queued` 整行入账供重建；`promptRef` 只是资料引用。

## 事件、规则、授权与评审

- `event.received`：字段含 `source/type/subject/summary/detailRef/link/hops/originRunId/dedupeKey/identity` 与 `eventId`；
  `identity` 仅供准入，事件投影表（`events`）不落 `identity`
- `event.dropped`：`eventId, hops, reason`（`hops > maxHops`）（仅审计，不改业务视图）
- `event.admitted` / `event.denied`：见 [SPEC-authority.md](./SPEC-authority.md)「事实」（仅审计，不改业务视图）
- `event.merged`：`run: RunRow, eventId`（并入 queued run）
- `event.skipped`：`eventId, ruleId, version, reason: 'rule-disabled'`
- `rules.replaced`：`ruleSet`（`id='current'`、`version`、`replacedAt`、`rules`）
- `rule.fired`：`fire`（`ruleId/version/scheduledFor/firedAt/taskId`，仅 cron 到点；智能体目标 `taskId=null` 并同批产对话与聊天 run；
  脚本目标 `taskId=null` 并同批产独立 `stage` run；目标不可用或非闸门危险阶段被跳过时仅记 `rule.fired` 且 `taskId=null`）
- `rule.replayed`：`ruleId, eventId, taskId, skipped`（仅审计，不改业务视图）
- `mandate.*` / `assess.decided`：见 authority「事实」分册（仅审计，不改业务视图）
- `review.reported`：`report: ReviewReport`
- `review.addressed`：`report`（整行 upsert）+ `addressed: string[]`（本轮处置 id）
- `plugins.replaced`：`pluginSettings`（version、settings；secret 不入账）

## 线程、对话与导入

- `thread.opened`：`thread: ThreadRow`（完整行）
- `thread.event_attached`：`thread, eventId, summary?`
- `thread.task_attached`：`thread, taskId, ruleId?`
- `thread.note_appended`：`thread, note`（行内 `notes` 已追加）
- `thread.closed` / `thread.reopened`：`thread` + reason 或 eventId
- `thread.bound`：`thread, source, externalRef`
- `thread.removed`：`thread`（tombstone；run 由同批 `run.removed` 删）
- `conversation.created` / `updated` / `removed`：对话整行（含 `projectId`、`agentId`）
- `message.appended`：`conversationId, messageId, role, content, runId?, error?`
- `snapshot.imported`：`table, rows[], importedFrom`（按表分批导入）

派生事件：回执 `events[]` 每条写一条 `event.received`（`hops = 父 run.hops + 1`、`detailRef` 恒为 `null`（正文不落资料文件）、
`originRunId` 指向父 run，不携带 `identity`；定时任务聊天 run（`purpose='chat'` 且 `ruleId` 非空）派生的 `source` 强制加 `derived:` 前缀，
默认不命中外部来源规则）；同一批内只对派生事件做线程归并与规则匹配（`eventThreadFacts`），
不再走准入判定（不产 `event.admitted` / `event.denied`、不据此授予 `mandate`）；准入只在外部 `event.received` 与 `app.event`
共用的入账入口进行（见 [SPEC-authority.md](./SPEC-authority.md)「准入表」）；派生事件的线程与派生任务的父任务由内核按 `originRunId` 推导，不取 Agent 自报。

`timeline` 对无 `cause` 的 `snapshot.imported` 返回「迁移导入」，不伪造决策因果链。旧 `runtime.*` 缺 `executorKey` 时由读取侧归一补齐，
实时写入与重建折出同一行，不保留废弃字段。
