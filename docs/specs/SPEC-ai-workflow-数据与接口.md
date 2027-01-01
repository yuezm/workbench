---
type: spec
status: active
---

# Spec: ai-workflow · 数据与接口

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 实体契约

所有实体带 `id` 与 ISO 时间戳（`createdAt` / `updatedAt` 按实体而定）；以下为对外契约字段，不是数据库 DDL。

### 运行时与连接

- `Runtime`：连接字段 `name`、`executorKey`、`command`、`profile`、`argsTemplate`、`enabled`、`lastProbe`（`RuntimeProbe | null`）；
  字段约束与 `argsTemplate` 占位符白名单见 [SPEC-ai-workflow-运行时.md](./SPEC-ai-workflow-运行时.md)「运行时模型」。执行配置不在运行时上。
- `RuntimeProbe`：`state`（`ready` / `unavailable`）、`path`、`cliVersion`、`protocolVersion`、`pluginVersion`、`error`、
  `output`、`elapsedMs`、`checkedAt`。协议校验对 `output` 的上限为 ≤40000 字符（`COMMAND_LIMITS.probeOutput = 40_000`）；
  内置 dsh / claude / hermes 执行器探针通常只回传输出尾部 ≤4000 字符（插件内部 `OUTPUT_TAIL_LIMIT`），4000 不是协议上限。
- `DetectedRuntime`：`command`、`label`、`path`、`executorKey`（无插件认领为 `''`）、`supported`。仅供表单预填。
- `RuntimeExecutorChoice`：`{ key, label, command, profile }`，顺序同注册表执行器顺序。

### 智能体与工作区

- `Agent`：`name`、`description`、`runtimeId`、`systemPrompt`、`model`（`provider/model` 或 `null`）、
  `reasoningEffort`（`null` = 模型默认）、`maxConcurrent`（1–8，默认 1）、`permissionMode`（`read-only` / `workspace-write` /
  `danger-full-access`，与 `run.access` / `mandate.scope.access` 的映射与上限见 [SPEC-authority.md](./SPEC-authority.md)）、
  `env`（键值对象）。
- `Project`（界面称「工作区」）：`name`、`path`（本地文件夹绝对路径）、`description`、`mainBranch`（git 主分支名，如 `main` /
  `release/v3.4.6`；空串表示未设置，恒为 trim 后的字符串）；名称与路径在集合内唯一。`mainBranch` 非空时须为合法 git 分支名形状（≤200
  字符，不得含空白、控制字符、`~ ^ : ? * [ \`、`..`、`@{`、`//`，不得为 `@`、以 `-` 开头、以 `/` 或 `.` 开头/结尾、以 `.lock`
  结尾或任一 `path` 段以 `.` 开头）；只校形状，不探测仓库。创建缺省为空串；更新缺省保持原值，空串/纯空白清空。

### 工作流与阶段

- `Workflow`：`name`、`description`、`defaultTier`（`quick` / `standard` / `full`，缺省 `quick`）；视图 `workflows.all` 返回带
  `stages` 的 `WorkflowWithStages`。
- `WorkflowStage`：`name`、`position`、`entryMode`（`none` / `agent` / `script` / `user`）、`agentId`、
  `script`（`StageScript`，仅 `entryMode='script'` 时非空）、`builtin`（`todo` / `blocked` / `done` / `cancelled` 或 `null`）、
  `exits`、`handoffs`、`subtaskStageId`、`onChildrenSettled`（`wake` / `notify` / `complete` 或 `null`）、
  `spawnPolicy`（`off` / `agent`）、`instructions`、`acceptance`（仅闸门非空）、`runTimeoutMs`（5–240 分钟或 `null` = 全局 60 分钟）、
  `notifyOnPark`、`minTier`、`judge`（`{ maxFails }` 或 `null`）。
- `StageScript`：`runtimeId`（命令执行器连接）、`steps`（1–8 条 `{ label, args, acceptance? }`，`args` ≤20 项且单项 ≤500 字符，逐项 argv
  不经 shell，禁止 `{prompt}`/`{model}`/`{effort}`）、`cwd`、`env`、`timeoutMs`（整轮超时，null = 用阶段超时）、`runAll`（默认 `true`，
  `false` 时首个非零退出即停）。脚本每条步骤产一条 `checks`，其中 `acceptance` 指向第 n 条验收。
- 写输入 `StageInput` 用 `stageIndex`（阶段数组下标）指定 `exits` 的 `goto` 目标；更新时回传 `id` 保留既有阶段。

### 任务与运行

- `Task`：`title`、`description`、`workflowId`、`projectId`（界面手工创建必填；命令省略或传 `null` 表示默认目录）、`currentStageId`、
  `archivedAt`（非空 = 已归档）、`gateFailsByStage`、`tier`、`origin`（`manual` / `rule` / `handoff` / `spawn`）、`ruleId`、
  `externalRef`、`labels`、`threadId`、`parentTaskId`、`spawnedByRunId`、`batchNo`、`spawnKey`、`handoffFromTaskId` 等来源字段。
- `Run`：`taskId`、`stageId`、`agentId`（脚本轮为 `null`）、`runtimeId`（运行时被删后置 `null`，历史 run 保留）、`status`（`queued` /
  `running` / `waiting` / `succeeded` / `failed` / `cancelled`）、`purpose`（`stage` / `chat` / `assess`）、`prompt`、
  `output`、`error`、`errorCode`、`exitCode`、`checks`、`sessionId`、`usage`、`durationMs`、`access`、`attempt` 与租约/调度字段。
  规则脚本目标触发的独立脚本 run 带 `script` 快照，`purpose='stage'` 且
  `taskId/stageId/conversationId/agentId=null`、`prompt=''`、`access='full'`。`output` 等于 `text` 事件汇总。
- `RunEvent`：`runId`、`seq`（同 run 内单调递增）、`type`（`status` / `text` / `thinking` / `tool_call` / `tool_result`）与对应负载；
  `thinking` 与工具事件不并入 `output`。
- `Card`：`runId`（停机卡可为 `null`）、`taskId`、`conversationId`、`kind`（`ask` / `notice` / `stall`）、`title`、`text`、
  `options`、`optionActions`（可选，与 `options` 平行的 `(OptionAction | null)[]`，缺省或项为 `null` 按无去向）、`key`、`version`、
  `status`（`open` / `answered` / `resolved`）、`delivery`（`pending` / `delivered` / `failed`，至少一个通道确认即为 `delivered`）、
  `optionIndex`、`answeredBy`、`answeredAt`。`OptionAction` 为 `{do:'goto', stage}` / `{do:'retry'}` / `{do:'await'}` /
  `{do:'close'}`，口径见 [SPEC-kernel-契约与输入.md](./SPEC-kernel-契约与输入.md)「类型契约」。

### 对话与线程

- `Conversation`（对话实体）：`title`、`agentId`、`projectId`、`threadId`、`sessionId`、`archivedAt`；`Message`：`conversationId`、
  `role`（`user` / `assistant`）、`content`、`error`。本模块界面不渲染聊天，契约保留供内核与线程上下文使用。

## 三动词映射

### 读视图（`query`）

<!-- prettier-ignore -->
- `runtimes.all` / `runtimes.statuses` / `runtimes.workloads`（无参）：连接清单、健康状态与 running/queued 负载。
- `runtimes.executors`（无参）：执行器选择项（`RuntimeExecutorChoice` 列表，顺序同注册表）。
- `runtimes.detected`（无参）：宿主只读的本机运行时检测结果；`runtimes.models`（`runtimeId`）：模型列表。
- `git.branches`（`path` 可选）：指定目录所属 git 仓库的本地分支名（只取 `refs/heads`，不含分离 HEAD 伪条目；排序去重）；
  路径为空、目录不存在、非 git 仓库或 git 不可用时返回空数组（不抛错）。
- `runtimes.default-workdir`（无参）：默认目录任务与未指定 `cwd` 的脚本实际使用的默认工作目录。
- `system.dependencies`（无参）：现场探测 Node.js / Git / GitHub CLI（依赖页取 `node`/`git`，GitHub 连接页取 `gh`），不落库、不含 token。
- `agents.all` / `workflows.all` / `projects.all`（无参）：智能体、工作流（含阶段）、工作区清单。
- `tasks.byWorkflow`（`workflowId`）/ `tasks.byProject`（`projectId`）：按工作流 / 工作区查任务；另有 `tasks.unassigned` /
  `task.byId`（`taskId`）。
- `tasks.executing` / `projects.executing`（无参）：执行中任务与执行中工作区；`tasks.byParent`（`taskId`）：直接子任务。
- `runs.byTask`（`taskId`）/ `runs.active-by-task`（`taskId`）：任务运行记录；`run.byId`（`runId`）：单条运行；
  `runs.waiting`（无参）：等待中的运行。`runs.active-by-conversation`（`conversationId`）返回聊天活跃 run，并附来源字段
  `purpose='chat'` 与 `ruleId`（非规则触发为 `null`）。
- `run.events` / `run.last-event-seq`（`runId`）：运行事件流与最大 `seq`。
- `run.approvals`（`runId`）：宿主只读：dsh 会话日志里的执行提权记录（审计用，详见运行时册「智能体执行配置」）。
- `cards.open`（无参）/ `cards.byRun`（`runId`）/ `cards.byTask`（`taskId`）：未关闭卡片与按运行、按任务查询（`cards.byTask`
  按 `createdAt` 升序、同毫秒按写入序；连接器合并护栏据此找最近一张确认卡）。
- `comments.byTask` / `reviews.byTask`（`taskId`）：任务反馈与评审报告。
- `thread.byId`（`threadId`）/ `threads.open`（无参）：线程查询。
- `workflow.stage-metrics`（`workflowId`）：阶段指标 `runs`、`verdicts`、`degraded`、`asks`、`humanComments`、`byTier`。
- `usage.daily` / `usage.byAgent`（`UsageArgs`）：用量统计。
- `rules.all` / `rules.preview` / `rules.next` / `rules.runs`（参数见内核视图契约）：规则查询与预览。
  `rules.runs`（无参）返回当前规则集中有运行记录的规则（按 `ruleId` 升序），每条含最近一次运行摘要
  （`id`、`status`、`taskId`、`conversationId`、按 400 码点截断加 `…` 的 `output`、同样截断的 `error`、`createdAt`、`startedAt`、`endedAt`）
  与仍存在的关联对话 id（按对话创建时间升序去重）；最近一次 `rule.fired` 未执行（运行时停用 / 智能体、脚本或工作流目标失效、
  非闸门危险阶段等）时附可选字段 `lastFireSkippedReason`，已执行或尚无触发记录时省略该字段。

完整视图清单以协议包 `VIEW_IDS` 为准。宿主视图只读、不写库、不发失效。

### 写命令（`dispatch`）

所有写命令由客户端生成唯一 `commandId`、重试沿用同一 id；幂等回放规则见
[SPEC-kernel-契约与输入.md](./SPEC-kernel-契约与输入.md)「输入目录」。

- 运行时：`runtime.create`（宿主先按 `executorKey` manifest 补齐 `command`/`profile` 等缺省并探测，失败不落库）、`runtime.update`（保存后重探测并更新
  `lastProbe`，探测失败不拒绝保存）、`runtime.remove`、`runtime.probe`（产 `runtime.probed`）。不支持探测的执行器返回可读错误。
- 智能体与工作区：`agent.create` / `agent.update` / `agent.remove`，`project.create` / `project.update` / `project.remove`。
  `project.create` / `project.update` 对 `mainBranch` trim 与形状校验，非法拒绝 `invalid_input`；
  `agent.remove` 被工作流阶段或对话（含已归档对话）引用时拒绝；`project.remove` 在该工作区下存在未结束的阶段运行任务
  （内核 `activeTaskIds`：存在 `purpose='stage'` 且状态为 `queued` / `running` / `waiting` 的 run 的任务）时拒绝。
- 工作流：`workflow.create` / `workflow.update` / `workflow.remove`；阶段名去空白后必填且唯一（内置与用户阶段一起判重，重复拒收
  `阶段名称「<名称>」重复，请保持阶段名唯一`）；删除工作流产 `stage.deleted` / `task.removed` /
  `run.removed`，不依赖 SQL 级联保证重建等价。
- 任务：`task.create`（`input` 含 `title` / `workflowId`，`projectId` 省略或 `null` = 默认目录且非空时须存在，可选 `stageId` 起始阶段、
  `parentTaskId`）、`task.move`、`task.update`（只改 `description`）、`task.archive`（`archived` 缺省 `true`）、`task.remove`、
  `task.tier`、`task.stop`、`task.rerun`、`task.reask`、`task.comment`。
- 卡片与线程：`card.answer`（`cardId`、`optionIndex`、`via`、`note?`；所选选项带去向时先结算等待 run 再按去向动任务，
  见 [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」）、`card.resolve`，以及 `thread.*` 系列命令。

### 桥接与推送

- 目录选择：`window.workbench.listDirs(path?)` 列出本机目录（`pickFolder()` 已收敛）；服务信息走 `window.workbench.info()`。
- 渲染层统一经 `shell/kernelStore`（先订阅再按 `kernel.seq` 快照对齐、失效重取、单订阅）；`subscribe` 的 `{kind:'facts', seq, types}` 驱动视图失效，
  `{kind:'stream'|'stream-end'}` 只做实时显示旁路。
- 契约扩展只加命令与视图 id，不改 `WorkbenchApi` 形状、不恢复具名 RPC。
