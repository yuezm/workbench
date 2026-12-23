---
type: spec
status: active
---

# Spec: kernel · 契约与输入

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)

## Kernel Objective

固定「输入 → `decide` → 事实 → `project` → 投影」链路，让阶段流转、调度、审批挂起、失败重试、跳数熔断与准入授权只在内核定义一次。
开库、重建执行、spawn、通知、UI 与 HTTP 都在宿主或插件。

## 派活单位：智能体

- **智能体（Agent）**：派活目标 + 执行配置（Instructions、模型、思考强度、访问权限、工作目录、环境变量、`maxConcurrent`），绑定一个运行时。
- **运行时（Runtime）**：一条连接——`executorKey`、启动命令、profile、参数模板、启用开关、探测结论；不含执行配置。
- **执行器插件（Executor）**：协议适配，无状态，按 `runtime.executorKey` 从注册表选，不是派活目标。

派活链固定为：**规则 → 任务（工作流 + 阶段）→ 阶段 `entry_mode`（agent / script / user / none）→ 绑定的智能体或脚本 → 运行时 `executorKey`**。
规则只建任务，不直接派 run；任务本身不携带「派给谁」的指令。内核只校验 `executorKey` 形状（`^[a-z][a-z0-9-]{0,63}$`），取值合法性由宿主按注册表判。

权限与工作目录折算：`permissionMode` 映射 `run.access`（闸门阶段至少 `full`，否则跑不了验收命令）；
`run.cwd` 取项目文件夹，无项目时回落智能体 `workdir` 或默认工作目录。并发窗口按智能体 `maxConcurrent`（1–8，默认 1），脚本按连接 1 条。

## 类型契约

- 输入分两类：带 `commandId` 的用户命令（`COMMAND_NAMES`）与宿主内部输入（`HOST_INPUT_NAMES`，不经 HTTP、无 `commandId`）。
- `decide(view, input, now, env): Decision` 返回
  `{ facts: FactDraft[], reject?: { code: Reason, message: string } }`；纯函数、不抛业务异常。
- `project(fact): Change[]` 把事实映射为投影行变更（`row = null` 表示删除）；实时写入与全量重建共用同一函数。
- `viewSpec(input)` 声明该输入要装载的投影表与切片，禁止全表装载；决策耗时按「装载 + `decide`」一起计量（基准口径见
  `scripts/bench.mjs`）。`nextWakeAt(view, now, env)` 返回下一个到期时刻（cron、`notBefore`、租约或提醒）。
- 可重建投影表以 `PROJECTION_TABLES` 为准（含 `tasks`、`workflows`、`workflow_stages`、`agents`、`runtimes`、`projects`、`runs`、
  `run_events`、
  `conversations`、`messages`、`cards`、`rule_sets`、`rule_fires`、`threads`、`plugin_settings`、`task_comments`、
  `review_reports`、`events`、
  `event_skips`、`mandates`、`assessments`）；`facts` 本身不在清空白名单里。
- `Limits` 缺省值：`maxStagesPerWorkflow=50`、`maxArrayLength=500`、`maxHops=8`、`leaseMs=600000`（10 min）、
  `heartbeatMs=30000`、
  `maxAttempts=3`、`backoffBaseMs=15000`、`backoffCapMs=60000`、`runTimeoutMs=3600000`（60 min）、`cancelGraceMs=3000`、
  `killAfterMs=2000`、
  `maxFramesPerBatch=500`、`maxSpawnItems=32`、`maxSpawnDepth=8`。测试可注入缩短值，语义不变。

## 输入目录

用户命令（owner 发起，均带 `commandId` 由宿主幂等表回放；校验失败 reject 零事实、不缓存）：

- `task.create`：标题必填、工作流与起始阶段有效；父任务存在且未结束、同工作流同项目；项目给了必须存在；按阶段 `entry_mode` 进入。
- `task.move`：无活跃 run；落点即目标，落内置完成/取消阶段同批产 `task.finished`；偏离自然去向时追加 `system` 评论。
- `task.update`：只认 `description`（标题不可改），且任务停在 `todo` 内置阶段；去空白后与现值相同则零事实。
- `task.archive`：无活跃 run；只写 `archivedAt`（`archived:false` 清除）；业务完成看阶段类别，不看归档时间。
- `task.tier`：改任务档位并产 `task.tier_changed`。
- `task.stop`：任务存在；对活跃 run 产 `run.cancel_requested`（`by='owner'`）并撤销该任务未撤销的授权；终态由宿主落 `run.cancelled`。
- `task.remove`：删除任务、执行记录与相关投影；顺带按线程剩余任务决定线程关闭或 `thread.removed`（见 review / task 详情分册）。
- `task.comment`：正文去空白非空、≤2000 字；`rerun=true` 且停在派活阶段且无活跃 run 时再排一轮。
- `task.rerun`：任务未结束、无活跃 run、当前阶段为 `agent`/`script` 且目标与运行时有效；否则 reject。
- `task.reask`：限 `agent` 入口。闸门轮次数 ≤1 时补 `verdict`/`checks`；非闸门在报告打回本阶段且仍有 open 阻断项、轮次数 ≤2 时补 `addresses`（均续接会话）。
- `thread.open` / `note` / `close` / `bind` / `remove`：笔记 ≤2000 字；`bind` 的入口未被占用；`remove` 要求线程内无活跃 run。
- `card.answer`：卡为 `open`、`optionIndex` 在范围内；普通 ask 卡要求 run 为 `waiting`（`stall` 卡只确认接手、不续接 run）；同 run 的 open
  卡全答完才续接。
- `card.resolve`：卡为 `open`；置 `resolved{reason:'manual'}`，不改 run 状态。
- `workflow.*` / `agent.*` / `runtime.*`：引用完整、字段合法；有活跃 run 拒改阶段；被引用时拒删。`runtime.probe` 由宿主编排，进 `decide` 返回
  `unsupported`。
- `project.create` / `update` / `remove`：名称与路径必填且唯一；有执行中任务拒删；删除把其余任务与会话改归默认目录（`projectId=null`）。
- `rules.replace` / `rule.trigger` / `rule.replay`：规则整批校验（非法整批拒）；手动触发建任务；规则事件回放。
- `plugins.replace`：整批校验非密钥插件设置，非法整批拒；secret 不在命令内。`plugin.set` 由宿主编排，`decide` 直接返回 `unsupported`。
- `app.event`：`appId + eventType` 在白名单内、摘要 ≤200 字；产 `event.received`（`source='app'`）并走规则匹配。
- `chat.create` / `send` / `remove` / `cancel` / `archive`：同一对话同时只跑一轮；`projectId` 可省；本模块界面不提供入口。
- `review.export`：导出评审报告，由宿主编排落文件（内核只校验归属并零事实放行）。

宿主内部输入（`actor` 限宿主或内核）：

- `event.received`：字段白名单、不带 `cwd`/`agent`/`runtime`/`access`/`prompt`；先跳数检查（超限只 `event.dropped`），再入账、准入与规则匹配。
- `run.claim`：运行时已配置且启用、`capacity` 1–8；领取前做授权重校验，再按窗口放行产 `run.claimed`。
- `run.heartbeat`：`leaseId` 匹配当前租约 → `run.lease_extended`（只延 `leaseUntil`）。
- `run.receipt`：run 匹配、`leaseId` 与 `turn` 对应当前轮 → 终态事实 + 回执字段效果 + 阶段流转；不匹配产 `run.receipt_rejected`（不重复推进）。
- `run.frames`：批量协议帧入账（超单批 500 上限分包，不丢弃）。`run.cancel`：run 为 `queued`/`running`/`waiting` → `run.cancel_requested`。
- `run.host_settled`：宿主兜底终态（`run.failed` / `run.cancelled`）。`card.delivered` / `card.delivery_failed`：投递回报。
- `clock.tick`：处理重试到期、cron 到点、租约过期、超时、线程闲置与静默巡检；带 `downtimeMs`（0–86400000）时只给在跑 run 补 `deadlineAt`。

幂等：外部事件按 `(source, dedupeKey)` 去重；回执按 `(runId, turn, payload 哈希)` 判重（同哈希回放、异哈希 `conflict`）；
命令按 `commandId` 由宿主在同事务回放已产事实区间。
