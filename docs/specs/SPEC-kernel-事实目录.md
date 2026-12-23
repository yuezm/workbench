---
type: spec
status: active
---

# Spec: kernel · 事实目录

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)
> 合法事实名全集以 `FACT_TYPES` 为准（当前 75 项）。整行 payload（`row` / `task` / `run` / `card` 等）保证 `project` 不回查历史状态。

## 任务、项目与工作流

| 事实                                                 | payload 关键字段                                                         | 投影落点                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------- |
| `workflow.created` / `workflow.updated`              | `workflow`（整行，含阶段）                                               | `workflows` 等               |
| `workflow.removed`                                   | `workflow`（tombstone）                                                  | 删除 `workflows` 行          |
| `stage.created` / `stage.updated`                    | `stage`（整行）                                                          | `workflow_stages`（id 稳定） |
| `stage.deleted`                                      | 阶段 id / tombstone                                                      | `workflow_stages` 标记或删除 |
| `project.created` / `project.updated`                | `project`（`id/name/path/description/createdAt/updatedAt`）              | `projects`                   |
| `project.removed`                                    | `project`（tombstone）                                                   | 删除 `projects` 行           |
| `task.created`                                       | `task`（含 origin、workflowId、threadId、projectId）                     | `tasks`                      |
| `task.updated`                                       | `task`（整行）                                                           | `tasks`                      |
| `task.moved`                                         | 任务字段、`from`、`to`、`by`                                             | `tasks`                      |
| `task.finished`                                      | 任务字段、`outcome: 'done'                                               | 'cancelled'`                 | `tasks`（与 `task.moved` 同批） |
| `task.archived`                                      | 任务字段、`archivedAt`                                                   | `tasks`                      |
| `task.tier_changed`                                  | `task`、`from`、`to`、`signal`、`reason`（只作资料）                     | `tasks`                      |
| `task.completed`                                     | 旧版「完成=归档」事实，只读兼容重建，新代码不再产出                      | `tasks`                      |
| `task.removed`                                       | 任务 id / 整行                                                           | 删 `tasks` 并联删评论与评审  |
| `task.comment_added`                                 | `comment`（`author` 仅 `owner` 或 `system`；旧 `agent` 归一为 `system`） | `task_comments`              |
| `task.children_settled`                              | `parentTaskId, childIds, batchNo, action`                                | 仅审计，不写业务表           |
| `agent.created` / `updated` / `removed`              | 智能体定义 / tombstone（含 `runtimeId`、`systemPrompt`）                 | `agents`                     |
| `runtime.created` / `updated` / `removed` / `probed` | 完整 `Runtime` 行（含 `executorKey`）或探测结论                          | `runtimes`                   |

## 运行与卡片

| 事实                                             | payload 关键字段                                                | 投影落点                         |
| ------------------------------------------------ | --------------------------------------------------------------- | -------------------------------- |
| `run.queued`                                     | `run`（整行，`prompt` 入账，`queueSeq` 由事实 `seq` 回填）      | `runs`                           |
| `run.claimed`                                    | `run`（含 `leaseId` / `attempt` / `leaseUntil` / `deadlineAt`） | `runs`                           |
| `run.lease_extended`                             | `run`（心跳延 `leaseUntil`，停机补时延 `deadlineAt`）           | `runs`                           |
| `run.waiting`                                    | `run, cardIds, turn`（释放租约与并发位）                        | `runs.status='waiting'`          |
| `run.frames`                                     | `runId, turn, frames[]`（单批 ≤500，超出拆条）                  | `run_events`                     |
| `run.abandoned`                                  | `run`（回 `queued` + 退避，`attempts` / `notBefore` 更新）      | `runs`                           |
| `run.succeeded` / `run.failed` / `run.cancelled` | 整行 `run`（终态含 output / errorCode 等）                      | `runs`                           |
| `run.usage`                                      | `run`（增量用量；终态事实携带最终值覆盖）                       | `runs.usage`                     |
| `run.cancel_requested`                           | `run, by`                                                       | `runs.cancelRequested`           |
| `run.receipt_rejected`                           | `runId, leaseId, turn, reason`                                  | 仅审计，不改 `runs`              |
| `run.removed`                                    | `runId`                                                         | 删 `runs` 与对应 `run_events`    |
| `stage.errored`                                  | `task, stage, stageName, reason, reportId, findings[]`          | 仅审计（时间线、通知、评论读它） |
| `card.opened`                                    | `card`（整行，`version=1`，`delivery='pending'`）               | `cards`                          |
| `card.updated`                                   | `card`（`version+1`、重置 `pending`）、`changes?`               | `cards`                          |
| `card.delivered`                                 | `card`、`ref`（`delivery='delivered'`）                         | `cards`                          |
| `card.delivery_failed`                           | `card`、`error`（`delivery='failed'`）                          | `cards`                          |
| `card.answered`                                  | `card`（`status='answered'`）、`by: 'ui'                        | 'channel'`、`note?`              | `cards`      |
| `card.resolved`                                  | `card`（`status='resolved'`）、`reason: 'agent'                 | 'manual'                         | 'cancelled'` | `cards` |

- 卡片投递按 `(cardId, version)` 去重：同一版本只投一次；`delivery='delivered'` 表示已送达至少一个通道，`deliveryRef` 记最后成功通道。
- `run.prompt` 随 `run.queued` 整行入账供重建；`promptRef` 只是资料引用。

## 事件、规则、授权与评审

| 事实                              | payload 关键字段                                                          | 投影落点                          |
| --------------------------------- | ------------------------------------------------------------------------- | --------------------------------- |
| `event.received`                  | 事件白名单字段（eventId, source, subject, summary, hops, identity 等）    | `events`                          |
| `event.dropped`                   | `eventId, hops, reason`（`hops > maxHops`）                               | 仅审计，不派活、不建卡            |
| `event.admitted` / `event.denied` | 见 [SPEC-authority-概念与契约.md](./SPEC-authority-概念与契约.md)「事实」 | 仅审计                            |
| `event.merged`                    | `run: RunRow, eventId`（并入 queued run）                                 | `runs.eventIds`                   |
| `event.skipped`                   | `eventId, ruleId, version, reason: 'rule-disabled'`                       | `event_skips`                     |
| `rules.replaced`                  | `ruleSet`（`id='current'`、`version`、`replacedAt`、`rules`）             | `rule_sets`                       |
| `rule.fired`                      | `fire`（`ruleId/version/scheduledFor/firedAt/taskId`，仅 cron 到点）      | `rule_fires`（追加）              |
| `rule.replayed`                   | `ruleId, eventId, taskId, skipped`                                        | 审计/补跑记录                     |
| `mandate.*` / `assess.decided`    | 见 authority「事实」分册                                                  | `mandates`/`assessments` 或仅审计 |
| `review.reported`                 | `report: ReviewReport`                                                    | `review_reports`                  |
| `review.addressed`                | `report`（整行 upsert）+ `addressed: string[]`（本轮处置 id）             | `review_reports`                  |
| `plugins.replaced`                | `pluginSettings`（version、settings；secret 不入账）                      | `plugin_settings`                 |

## 线程、对话与导入

| 事实                                           | payload 关键字段                                           | 投影落点        |
| ---------------------------------------------- | ---------------------------------------------------------- | --------------- |
| `thread.opened`                                | `thread: ThreadRow`（完整行）                              | `threads`       |
| `thread.event_attached`                        | `thread, eventId, summary?`                                | `threads`       |
| `thread.task_attached`                         | `thread, taskId, ruleId?`                                  | `threads`       |
| `thread.note_appended`                         | `thread, note`（行内 `notes` 已追加）                      | `threads`       |
| `thread.closed` / `thread.reopened`            | `thread` + reason 或 eventId                               | `threads`       |
| `thread.bound`                                 | `thread, source, externalRef`                              | `threads`       |
| `thread.removed`                               | `thread`（tombstone；run 由同批 `run.removed` 删）         | 删 `threads` 行 |
| `conversation.created` / `updated` / `removed` | 对话整行（含 `projectId`、`agentId`）                      | `conversations` |
| `message.appended`                             | `conversationId, messageId, role, content, runId?, error?` | `messages`      |
| `snapshot.imported`                            | `table, rows[], importedFrom`（按表分批导入）              | 对应投影        |

派生事件：回执 `events[]` 每条写一条 `event.received`（`hops = 父 run.hops + 1`、正文落资料文件、`originRunId` 指向父 run），
同一批内继续做准入与规则匹配；派生任务的线程与父任务由内核按 `originRunId` 推导，不取 Agent 自报。

`timeline` 对无 `cause` 的 `snapshot.imported` 返回「迁移导入」，不伪造决策因果链。旧 `runtime.*` 缺 `executorKey` 时由读取侧归一补齐，
实时写入与重建折出同一行，不保留废弃字段。
