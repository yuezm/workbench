---
type: spec
status: active
---

# Spec: kernel · 流程与调度

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)

## 阶段语义

完整流转状态机（内置阶段、出口表、闸门判定、派单条件）见
[SPEC-ai-workflow-柔性工作流.md](./SPEC-ai-workflow-柔性工作流.md)「阶段状态机」。内核不变量：

- `entry_mode` 为 `none` / `agent` / `script` / `user`；每次真实进入新阶段（`from ≠ to`）都重新执行进入效果，终态类别（`done` / `closed`）不派活。
  自动流转由 `run.succeeded` / `run.failed` 驱动；打回目标等于当前阶段时零效果。
- 人工 `task.move` 落点即目标，不套用出口表；存在活跃 run（`queued` / `running` / `waiting`）时拒绝移动、归档或重跑。
- 「执行中」由内核视图统一计算（存在 `queued` / `running` / `waiting` run），UI 与插件不得自行推导；`waiting` 不占租约与并发位。
- 阶段 id 稳定：只发 `stage.created` / `stage.updated` / `stage.deleted`；删除用 tombstone。有活跃 run 的工作流拒绝改阶段。

## 脚本阶段

- `entry_mode='script'` 时阶段带内联脚本（`runtimeId`、`command` / 步骤序列、`args`、`cwd`、`env`、`timeoutMs`）；`agentId` 必须为空，
  保存时归一互斥。
- 进入产 `run.queued`：`agentId=null`、脚本快照随 run 行保存、`access='full'`、`resumeSessionId=null`；提示词只有资料（任务、阶段说明、验收条目），不拼模型与
  Instructions。
- 工作目录取「项目文件夹 > 脚本 cwd」，超时取「脚本 `timeoutMs` > 阶段 `runTimeoutMs` > 全局缺省」。脚本并发按连接 1 条。运行时或脚本缺失时不产入口 run（任务停在列里）。

## 闸门补充口径

状态机与判定矩阵见 [SPEC-ai-workflow-柔性工作流.md](./SPEC-ai-workflow-柔性工作流.md)「判定与闸门」；内核侧补充约定：

- 没给结论的原因分六类并写进评论与补轮提示：`missing_verdict` / `no_checks` / `checks_not_zero` / `uncovered` / `no_exit_code` /
  `invalid_fields`（`verdict`/`checks` 字段被协议校验拒收）。
- 非 0 退出在脚本闸门结算归一为 `succeeded`（结论交 `checks` 与退出码），非闸门脚本阶段保持 `failed` 走 `exits.errored`；终态 run 持久化 `checks`。
- **手动 `task.reask` 补轮计数**：按「本阶段累计轮次」计，即该任务在当前阶段全部 `purpose='stage'` 的 run 总数（含 `queued` / `running` / `waiting`），
  不看 `createdAt` / `updatedAt`。闸门补 `verdict` / `checks` 在累计轮次 ≤1 时受理（>1 拒绝）；非闸门补 `addresses` 在累计轮次 ≤2 时受理（>2 拒绝）。
  人工 `task.move` 只清空 `gateFailsByStage` 预算，不清零本阶段累计轮次（但会更新 `task.updatedAt`，影响下方评审硬门锚点）。
- **评审硬门自动补 `addresses`**：按锚点计当前阶段、`purpose='stage'` 且 `createdAt ≥ max(报告 createdAt, 任务 updatedAt)` 的 run 数；
  预算 3 轮（`REPAIR_BUDGET`）与耗尽收口见 [SPEC-review-handoff.md](./SPEC-review-handoff.md)「阻断口径与硬门」；人工移动更新 `updatedAt` 推后锚点。
- **智能体闸门自动补回执**：不按 run 数计数，只看本阶段最近一次 run 是否已带补回执标记（`promptRef` 为 `receipt-repair`）；最多自动补一次，
  补过仍无结论即转 `receipt_invalid` 收口（见 [SPEC-ai-workflow-柔性工作流.md](./SPEC-ai-workflow-柔性工作流.md)「判定与闸门（judge）」）。

### 阶段走不动与停机

- **硬门预算**：评审阻断项（`blocker` / `high`）未逐条处置时的自动补 `addresses`、3 轮上限与预算耗尽后收口，唯一口径见
  [SPEC-review-handoff.md](./SPEC-review-handoff.md)「阻断口径与硬门」「阶段错误收口」。
- **停机卡提醒**：回答停机卡只确认接手、不续接 run（见 [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」）；
  无人接手时 `clock.tick` 按 15min / 1h / 4h 三档对同一张卡 `version+1` 重推（首版已投，按 `version-1` 取下一档延迟），三档用完不再重推。
  `nextWakeAt` 纳入下次重推时刻与静默哨兵判停时刻。
- **静默哨兵**：`clock.tick` 扫描「未归档、非内置 `agent`/`script` 阶段、无活跃 run、任务下无任何 open 卡、最近一条带结束时刻的终态 run 距今 ≥10 分钟」的任务，
  按 `stage.errored{reason:'stalled'}` + 已阻塞 + 停机卡收口；已结束（`done` / `closed`）任务不触发。
- **进入喊人**：非内置 `none` / `user` 阶段配 `notifyOnPark=true` 时，任务经任意路径（含自动流转、拖拽、派单落点）移入且无 open 停机卡时新开一张 `kind='stall'` 卡；
  内置阶段 `notifyOnPark` 恒为 `false`。

## 规则

`AutomationRule` 字段：`id`、`name`、`enabled`（布尔，必填）、`when`、`to` 及可选 `prompt?`、`parallel?`（缺省 1）、`merge?`：

- `when`：`{ source, types: string[] }`（`type` 支持精确、`*`、`x.*` 前缀）或 `{ cron }`。
- `to`：`{ workflowId, stageId?, task?, thread? }`；`task` 含 `titleFrom?: 'subject'|'summary'` 与 `labels?`；`thread` 含
  `keyFrom: 'subject'|'externalRef'` 与 `onExisting?: 'reuse-task'|'new-task'`。
- 规则只建任务；同一事件命中多条启用规则全部匹配，不经过模型、不排序。`task.created` 记录 `ruleId` 与 `rulesVersion`，首轮 run 记录 `ruleId`、`rulesVersion`、
  `eventIds` 与 `hops`，规则 `prompt` 附到提示词末尾。
- 去重键取 `to.thread.keyFrom`（缺省 `subject`，取事件 `subject` 或 `dedupeKey ?? subject`）：同一规则 + 同一入口键已有未结束任务时不再新建（事件仍入账）；
  任务结束后可再建。
- 规则集整批替换、版本 +1；cron 触发写 `rule.fired`（最大已触发 `scheduledFor` 是下一轮基线），夏令时跳过不补、重复只触发一次、停机错过只补最近一次。
- `rule.trigger` 手动立即建任务（`externalRef=null`、标题取规则名），不写 `rule.fired`；规则停用或不存在时 reject。
- 字段生效边界：`thread` 归并与 queued run 合并已生效；`merge` 只作用于 queued run 合并，`parallel` 只校验与存储（未实现同规则多并行）。

## Thread（线程：上下文容器）

`ThreadRow` 字段：`id`、`source`、`externalRef`、`title`、`status`（`open` / `closed`），以及 `taskIds`、`rootTaskIds`、`concurrency`、
`notes`（最近 50 条）、`events`（最近 50 条引用）、`lastActivityAt`、`createdAt`。
`rootTaskIds` 指线程内没有父任务的任务（父在别的线程也算本线程根）；`notes` 与 `events` 各保留最近 50 条。

- **身份与归并**：`(source, externalRef)` 唯一。命中已存在线程先 `thread.event_attached`（已关闭先 `thread.reopened`）；不存在建隐式或显式线程。
  默认 `onExisting='reuse-task'`（线程有未完成任务则在其当前阶段再跑一轮，否则新建任务到规则起始阶段）；`new-task` 总是新建。
- **事件合并**：目标线程当前有 `queued` run 时产 `event.merged` 追加 `run.eventIds`，不新建 run；`running` / `waiting` 期间到达的事件只进线程时间线，不自动补跑。
- **派生上下文**：每轮从事实派生，同事实集必得同文本；派生文本包进数据围栏防结构注入（围栏长度取内容最长连续反引号游程 + 1，先截断后包裹），人写多行文本配平围栏。
  提示词顶层只有一个一级标题；线程上下文为一个二级段，内部各节统一用三级标题（含任务树、未决卡片、笔记、资料、产物、执行索引、最近一轮产出等）。
  - 「最近一轮产出」取最近一条有正文的智能体终态 `stage` run（排除取消轮与脚本轮），保留头部 2000 码点、独立预算不参与其余段丢弃；无正文时不写产物路径。
  - 其余段总量 ≤6000 码点，超出按资料清单 → 笔记 → 未决卡片 → 任务树的顺序丢弃（段内保新弃旧）并标注。
  - 提供当前任务 id 时任务树排除当前任务（其子任务按可见层级缩进），产出段属于当前任务时省任务名；线程里只有当前任务且无其它上下文时不产该段。
  - 出现条件：线程有事件、有笔记、多任务或已有终态 `stage` run 任一成立。
  - 执行索引列本线程终态 `stage` run（最多 24 行、2600 码点双上限，超出折叠计数）；产物路径集中在产物小节只给一次（只列 `output.md`）。
  - 反馈评论进提示词时作为资料段，取最近 10 条、每条 ≤200 码点（同毫秒按 id 升序）；评论作者只有 `owner` 与 `system`（旧 `agent` 归一为 `system`）。
- **会话续接**：续接会话键为 `(taskId, agentId)`，取该任务内该智能体最近一次终态 run 的 `sessionId`（换任务或换智能体即开新会话）。
  自动流转进入下一阶段默认开新会话（上一轮正文与待改项已在提示词里）；首轮运行、人工重跑、反馈勾选续做、补回执、卡片回答续接与评审硬门补轮续接原会话。
  脚本运行永不续接会话。
- **串行与生命周期**：同一线程 `running`（已领取）run 数 ≤ `thread.concurrency`（默认 1），超出排队；跨线程并行。
  全部任务完成/关闭 → 线程关闭（`all-tasks-done`）；任务删光 → `thread.removed`；超过 14 天无活动 → 关闭（`inactivity`）；新事件到达自动重开。
- **跨工作流派单与派生子任务**：机制分别见
  [SPEC-ai-workflow-柔性工作流.md](./SPEC-ai-workflow-柔性工作流.md)「派单（handoffs）与子任务收尾」与
  [SPEC-task-fanout.md](./SPEC-task-fanout.md)。派单只记 `handoffFrom*`、`parentTaskId` 恒为 `null`，不参与父子汇聚；
  只有 `parentTaskId` 指向来源的人工或 `spawn` 子任务才参与父任务收尾汇聚。

## 调度

### 领取与并发隔离

- 按 `notBefore` 升序、同序按入队 `seq` FIFO 领取；`waiting` 不占租约与并发位。
- 同一智能体同时最多 `maxConcurrent`（1–8，默认 1）条；同一连接上的不同智能体各占各窗口；脚本 run 按连接（`runtimeId`）固定 1 条。
- 同一线程同时领取中的 run 数 ≤ `thread.concurrency`（默认 1），超出排队。

### 租约、超时与停机补时

- 领取签发 `leaseId = runId:attempt`、`leaseUntil = now + leaseMs`（缺省 10 min，心跳 30 s）；
  `deadlineAt = now + (阶段 runTimeoutMs ?? limits.runTimeoutMs)`（缺省 60 min）。宿主进程超时取「`deadlineAt - 当前时刻`」，不另设一套时限。
- 租约过期 → `run.abandoned` 并 `attempts+1`；到 `deadlineAt` → `run.failed{errorCode:'timeout'}`（`actor` 为 host timeout）
  并按取消时序终止进程。
- `clock.tick` 带 `downtimeMs` 时只给在跑 run 补 `deadlineAt += downtimeMs`（产 `run.lease_extended`），本轮不判超期；租约本身不续，
  停机空窗不计入单轮超时预算。

### 迟到回执、重试与取消

- 只接受 `leaseId` 与 `turn` 均匹配当前轮的回执；旧 attempt 回执丢弃并记 `run.receipt_rejected` 审计，绝不覆盖终态。
- 执行器不可达、超时或取消无回执时由宿主发 `run.host_settled` 兜底落终态（`timeout` / `executor_lost` / `cancelled`）。
- 失败重试退避 `backoffBaseMs × 2^(attempts-1)`，封顶 `backoffCapMs`（缺省 15 s 起、60 s 封顶）；`attempts ≥ maxAttempts`（缺省 3）→
  `run.failed` 并开卡通知。
- 取消：内核记 `run.cancel_requested`，宿主按「cancel 帧 → 等 3 s → SIGTERM → 等 2 s → SIGKILL」终止进程，回执落 `run.cancelled`。
- 合并仅允许 `queued` run；其余状态下的新事件只记线程时间线，不静默丢弃。
