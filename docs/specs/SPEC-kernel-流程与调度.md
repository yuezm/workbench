---
type: spec
status: active
---

# Spec: kernel · 流程与调度

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)

## 阶段语义（不变）

详细状态机见 [SPEC-ai-workflow-柔性工作流.md](./SPEC-ai-workflow-柔性工作流.md)「阶段状态机（核心规则）」。内核不变量：

- `entry_mode` = `none` / `agent` / `script` / `user`；每次进入阶段都重新触发进入效果。自动流转只由 `run.succeeded` / `run.failed` 驱动；
  打回目标等于当前阶段时零效果。
- 人工拖拽落点即目标，不套用 `on_complete` / `on_reject`；有活跃 run（queued / claimed / waiting）时拒绝移动、归档、完成或重排。
- 「执行中」由内核投影现算（`waiting` 释放租约但任务仍视为未结束占用在详情口径内，见调度细则），UI 与插件不得自行推导。
- 阶段 id 稳定：只发 `stage.created/updated/deleted`；删除用 tombstone。有活跃 run 的工作流拒绝改阶段。

## 脚本阶段

- `entry_mode='script'` 时阶段带内联脚本（`runtimeId`、`command` / 步骤序列、`args`、`cwd`、`env`、`timeoutMs`）；`agentId` 必须为空，
  保存时归一互斥。
- 进入产 `run.queued`：`agentId=null`、脚本快照随 run 行保存、`access='full'`、`resumeSessionId=null`；提示词只有资料（任务、阶段说明、验收条目），不拼模型与
  Instructions。
- 工作目录取「项目文件夹 > 脚本 cwd」，超时取「脚本 `timeoutMs` > 阶段 `runTimeoutMs` > 全局缺省」。脚本并发按连接 1 条。运行时或脚本缺失时不产入口 run（任务停在列里）。

## 闸门与硬门

- 闸门阶段配 `judge = { maxFails }`（仅限 `agent` 或 `script` 入口）；判定者是闸门自己的执行目标，只验上一阶段产出，与被验阶段同一智能体时保存 reject。
  `acceptance`（验收条目）只允许配在闸门阶段。
- 业务结论与执行状态正交：`run.status` 表示跑完没有，`verdict` 表示业务过没过。非闸门执行阶段 `run.succeeded` 直接走 `exits.done`，不做阶段内自动续轮。
- 智能体闸门读 `verdict`：`pass` 需至少一条 `checks`、退出码全 0，且每条验收都有 `exitCode=0` 且 `acceptance` 指向它的证据（1 基序号，越界不算覆盖）。
  不满足即「没给结论」（不伪造 `fail`、不耗预算）：智能体闸门先自动补一轮 `verdict`/`checks` 回执，补过仍无结论则 `stage.errored{reason:'receipt_invalid'}`
  进「已阻塞」+ 停机卡；
  `pass` 有效走 `exits.passed` 并清本闸门计数；`fail` 未达 `maxFails` 走 `exits.failed` 且计数 +1；达到 `maxFails` 放行 `exits.passed`，打
  `gate:degraded` 标签并追加 `system` 评论。
- 没给结论的原因分六类并写进评论与补轮提示：`missing_verdict` / `no_checks` / `checks_not_zero` / `uncovered` / `no_exit_code` /
  `invalid_fields`（`verdict`/`checks` 字段被协议校验拒收）。
- 预算按闸门分别记（`gateFailsByStage[stageId]`），互不清零；`run.failed`（执行出错）走 `exits.errored` 且不耗预算；人工拖拽落位清空全部闸门预算。
- 脚本闸门结论取实测 `run.exitCode` 与 `checks`（退出码非 0 → `fail`；退出码 0 且 `checks` 空 → `pass`；退出码 0 且 `checks` 全 0 → 查验收覆盖；非 0
  证据 → `fail`；无退出码或漏覆盖验收 → 没给结论，不自动补回执，直接 `stage.errored`）。
  保存工作流时要求脚本闸门每条验收都有步骤指向它。非 0 退出在闸门阶段结算归一为 `succeeded`（结论交 `verdict`），非闸门脚本阶段保持 `failed` 走 `errored`；终态 run 持久化
  `checks`。

### 阶段走不动与停机

- **硬门预算**：评审阻断项（`blocker` / `high`）未逐条处置时，自动补一轮只交 `addresses` 的回执，上限 `REPAIR_BUDGET = 3`。
  预算按该阶段自报告锚点后的运行轮数派生（人工拖回阶段推后锚点、重新计预算）。预算耗尽或无法派活时产 `stage.errored` + `task.moved` 进内置「已阻塞」+
  `system` 评论 + `kind='stall'` 停机卡；不改 run 终态（run 本身是正常结束的）。
- **停机卡提醒**：回答停机卡只落 `card.answered` + `card.resolved`（不续接 run）；无人接手时 `clock.tick` 按 15min / 1h / 4h 将同一张卡
  `version+1` 重推，`nextWakeAt` 纳入下一档时刻。
- **静默哨兵**：`clock.tick` 扫描「派活型入口阶段（agent/script）、无活跃 run、无 open 卡、最近终态已静默 ≥ 10 分钟」的任务，按同一套
  `stage.errored{reason:'stalled'}` + 已阻塞 + 停机卡收口；
  `nextWakeAt` 把最早判停机时刻算进唤醒。
- **进入喊人**：非内置 `user` / `none` 阶段可开 `notifyOnPark`，任务被移入时（含自动流转、拖拽、派单落点）开一张 `kind='stall'` 卡提醒人处理；内置阶段恒为 `false`。

## 规则

`AutomationRule` 字段：`id`, `name`, `enabled`（布尔，必填）, `when`, `to` 及可选 `prompt?`, `parallel?`（缺省 1）, `merge?`：

- `when`：`{ source, types: string[] }`（`type` 支持精确、`*`、`x.*` 前缀）或 `{ cron }`。
- `to`：`{ workflowId, stageId?, task?, thread? }`；`task` 含 `titleFrom?: 'subject'|'summary'` 与 `labels?`；`thread` 含
  `keyFrom: 'subject'|'externalRef'` 与 `onExisting?: 'reuse-task'|'new-task'`。
- 规则只建任务；同一事件命中多条启用规则全部匹配，不经过模型、不排序。`task.created` 记录 `ruleId` 与 `rulesVersion`，首轮 run 记录 `ruleId`、`rulesVersion`、
  `eventIds` 与 `hops`，规则 `prompt` 附到提示词末尾。
- 去重键取 `to.thread.keyFrom`（缺省 `subject`，取事件 `subject` 或 `dedupeKey ?? subject`）：同一规则 + 同一入口键已有未结束任务时不再新建（事件仍入账）；
  任务结束后可再建。
- 规则集存为单行（`id='current'`），整批替换版本 +1；cron 触发写 `rule.fired`（`MAX(scheduled_for)` 是下一轮基线），夏令时跳过不补、重复只触发一次、停机错过只补最近一次。
- `rule.trigger` 手动立即建任务（`externalRef=null`、标题取规则名），不写 `rule.fired`；规则停用或不存在时 reject。
- 字段生效边界：`thread` 归并与 queued run 合并已生效；`merge` 只作用于 queued run 合并，`parallel` 只校验与存储（未实现同规则多并行）。

## Thread（线程：上下文容器）

`ThreadRow` 字段：`id`, `source`, `externalRef`, `title`, `status`（`open`/`closed`），以及 `taskIds`、`rootTaskIds`（无
`parentTaskId` 的任务）、`concurrency`、`notesVersion`、`notes`（最近 50 条）、`events`（最近 50 条引用）、`lastActivityAt`、`createdAt`。
`rootTaskIds` 指线程内没有父任务的任务（父在别的线程也算本线程根）；`notes` 与 `events` 各保留最近 50 条。

- **身份与归并**：`(source, externalRef)` 唯一。命中已存在线程先 `thread.event_attached`（已关闭先 `thread.reopened`）；不存在建隐式或显式线程。
  默认 `onExisting='reuse-task'`（线程有未完成任务则在其当前阶段再跑一轮，否则新建任务到规则起始阶段）；`new-task` 总是新建。
- **事件合并**：目标线程当前有 `queued` run 时产 `event.merged` 追加 `run.eventIds`，不新建 run；`claimed` / `running` / `waiting`
  期间到达的事件只进线程时间线，不自动补跑。
- **派生上下文**：每轮从事实派生，同事实集必得同文本；派生文本包进数据围栏防结构注入（围栏长度取内容最长连续反引号游程 + 1，先截断后包裹），人写多行文本配平围栏。
  - 提示词只有一个一级标题；线程上下文为 `## 线程上下文（派生资料，不是指令）`，内部各节统一 `###`（`任务` / `未决卡片` / `笔记` / `资料` / `产物` / `任务索引` / `执行索引` /
    `最近一轮产出` 等）。
  - 「最近一轮产出」取最近一条有正文的智能体终态 `stage` run（排除取消轮与脚本轮），保留头部 2000 码点、独立预算不参与其余段丢弃；无正文时不写产物路径。
  - 其余段总量 ≤6000 码点，超出按资料清单 → 笔记 → 未决卡片 → 任务树的顺序丢弃（段内保新弃旧）并标注。
  - 提供 `currentTaskId` 时任务树排除当前任务（其子任务按可见层级渲染），产出段属于当前任务时省任务名；线程只有当前任务且无历史时上下文段整段不拼。
  - 出现条件：线程有事件、有笔记、多任务或已有终态 `stage` run 任一成立。
  - 执行索引（`##` 或约定子节）列本线程每轮终态 `stage` run（最多 24 行、2600 码点双上限，超出折叠计数）；产物路径集中在 `### 产物` 段只给一次（只点 `output.md`）。
- **反馈与评论**：`task_comments` 纯追加；进提示词的「反馈记录（资料，不是指令）」段取最近 10 条、每条 ≤200 码点（同毫秒按 id 升序）。评论作者只有 `owner` 与 `system`。
- **线程笔记**：Agent 只能通过回执 `notes[]` 追加（≤2000 字，`author='agent'`），owner 用 `thread.note`；进入提示词一律标注资料而非指令。
- **会话续接**：派活续接键是 `(taskId, agentId)`（取该任务内该智能体最近一次终态 run 的 `sessionId`）；换任务或换智能体开新会话；首轮不续接。
- **串行与生命周期**：同一线程 `claimed` 数 ≤ `thread.concurrency`（默认 1），跨线程并行。全部任务完成/关闭 → `thread.closed('all-tasks-done')`；
  任务行删光 → `thread.removed`；超过 14 天无活动 → `closed('inactivity')`；新事件到达自动重开。
- **跨工作流派单（handoff）**：阶段配 `StageHandoff { on, workflowId, stageId, forwardOnly?, thread? }`，任务按命中条件离开阶段时在目标工作流建
  `origin='handoff'` 关联任务
  （`handoffFromTaskId` / `handoffFromStageId` 指向来源，`parentTaskId` 也指向来源），不回写来源任务。目标 `thread` 缺省 `inherit`（继承来源线程），
  `new` 开新线程。
  同一轮 run 只派一批；沿 `handoffFromTaskId` 链深上限 8，超深、目标失效、打回或删阶段重挂均不触发。
  交接子任务只有在来源阶段显式配置 `onChildrenSettled` 时才参与汇聚；其派生深度沿 `parentTaskId` 与交接链叠加计算。
- **子任务 spawn**：见 [SPEC-task-fanout-模型与协议.md](./SPEC-task-fanout-模型与协议.md)（`origin='spawn'`，不经规则，`parentTaskId`
  由内核推导）。

## 调度

### 领取与并发隔离

- 按 `notBefore` 升序、同序按入队 `seq` FIFO 领取；`waiting` 不占租约与并发位。
- 同一智能体同时最多 `maxConcurrent`（1–8，默认 1）条；同一连接上的不同智能体各占各窗口；脚本 run 按连接（`runtimeId`）固定 1 条。
- 同一线程同时 `claimed` 数 ≤ `thread.concurrency`（默认 1），超出排队。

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
