---
type: spec
status: active
---

# Spec: ai-workflow · 数据与接口

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 实体契约

所有实体带 `id` 与 ISO 时间戳（`createdAt` / `updatedAt` 按实体而定）；以下为对外契约字段，不是数据库 DDL。

### 运行时与连接

- `Runtime`：`name`、`executorKey`（执行器插件键）、`command`、`profile`、`argsTemplate`（JSON 数组文本，空串 = 无参数）、`enabled`、
  `lastProbe`（`RuntimeProbe | null`）。执行配置不在运行时上。
- `RuntimeProbe`：`state`（`ready` / `unavailable`）、`path`、`cliVersion`、`protocolVersion`、`pluginVersion`、`error`、
  `output`（尾部 ≤4000 字符）、`elapsedMs`、`checkedAt`。
- `DetectedRuntime`：`command`、`label`、`path`、`executorKey`（无插件认领为 `''`）、`supported`。仅供表单预填。
- `RuntimeExecutorChoice`：`{ key, label, command, profile }`，顺序同注册表执行器顺序。

### 智能体与工作区

- `Agent`：`name`、`description`、`runtimeId`、`systemPrompt`、`model`（`provider/model` 或 `null`）、
  `reasoningEffort`（`null` = 模型默认）、`maxConcurrent`（1–8，默认 1）、`permissionMode`（`read-only` / `workspace-write` /
  `danger-full-access`）、`workdir`（`null` = 项目目录或默认目录）、`env`（键值对象）。
- `Project`（界面称「工作区」）：`name`、`path`（本地文件夹绝对路径）、`description`；名称与路径在集合内唯一。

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
  `output` 等于 `text` 事件汇总。
- `RunEvent`：`runId`、`seq`（同 run 内单调递增）、`type`（`status` / `text` / `thinking` / `tool_call` / `tool_result`）与对应负载；
  `thinking` 与工具事件不并入 `output`。
- `Card`：`runId`（停机卡可为 `null`）、`taskId`、`conversationId`、`kind`（`ask` / `notice` / `stall`）、`title`、`text`、
  `options`、`key`、`version`、`status`（`open` / `answered` / `resolved`）、`delivery`（`pending` / `delivered` /
  `failed`，至少一个通道确认即为 `delivered`）、`optionIndex`、`answeredBy`、`answeredAt`。

### 会话与线程

- `Conversation`：`title`、`agentId`、`projectId`、`threadId`、`sessionId`、`archivedAt`；`Message`：`conversationId`、
  `role`（`user` / `assistant`）、`content`、`error`。本模块界面不渲染聊天，契约保留供内核与线程上下文使用。

## 三动词映射

### 读视图（`query`）

| 视图 id                                                             | 参数                            | 用途                                                                        |
| ------------------------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------- |
| `runtimes.all` / `runtimes.statuses` / `runtimes.workloads`         | 无                              | 连接清单、健康与 running/queued 负载                                        |
| `runtimes.executors` / `runtimes.detected` / `runtimes.models`      | 无 / 无 / `runtimeId`           | 宿主只读视图：执行器选择项、本机检测、模型列表                              |
| `runtimes.default-workdir`                                          | 无                              | 智能体 `workdir` 留空时的实际工作目录                                       |
| `system.dependencies`                                               | 无                              | 现场探测 Node.js / Git / GitHub CLI，不落库、不含 token                     |
| `agents.all` / `workflows.all` / `projects.all`                     | 无                              | 智能体、工作流（含阶段）、工作区清单                                        |
| `tasks.byWorkflow` / `tasks.byProject`                              | `workflowId` / `projectId`      | 任务查询（另见 `tasks.unassigned` / `task.byId`）                           |
| `tasks.executing` / `projects.executing` / `tasks.byParent`         | 无 / 无 / `parentTaskId`        | 执行中任务与工作区、子任务                                                  |
| `runs.byTask` / `run.byId` / `runs.active-by-task` / `runs.waiting` | `taskId` / `id` / `taskId` / 无 | 运行查询                                                                    |
| `run.events` / `run.last-event-seq`                                 | `runId`                         | 运行事件流与最大 seq                                                        |
| `run.approvals`                                                     | `runId`                         | 宿主只读：会话日志里的沙箱提权记录                                          |
| `cards.open` / `cards.byRun`                                        | 无 / `runId`                    | 未关闭卡片                                                                  |
| `comments.byTask` / `reviews.byTask`                                | `taskId`                        | 反馈与评审报告                                                              |
| `thread.byId` / `threads.open`                                      | `id` / 无                       | 线程查询                                                                    |
| `workflow.stage-metrics`                                            | `workflowId`                    | 阶段指标：`runs`、`verdicts`、`degraded`、`asks`、`humanComments`、`byTier` |
| `usage.daily` / `usage.byAgent`                                     | `UsageArgs`                     | 用量统计                                                                    |
| `rules.all` / `rules.preview` / `rules.next`                        | 见内核视图契约                  | 规则查询与预览                                                              |

完整视图清单以 `protocol/views` 的 `VIEW_IDS` 为准。宿主视图只读、不写库、不发失效。

### 写命令（`dispatch`）

所有写命令带唯一 `commandId`；宿主 `commands` 表按命令幂等回放（`reject` 不缓存），重复提交不重复产事实。

- 运行时：`runtime.create`（宿主先按 `executorKey` manifest 补齐 `command`/`profile` 等缺省并探测，失败不落库）、`runtime.update`（保存后重探测并更新
  `lastProbe`，探测失败不拒绝保存）、`runtime.remove`、`runtime.probe`（产 `runtime.probed`）。不支持探测的执行器返回可读错误。
- 智能体与工作区：`agent.create` / `agent.update` / `agent.remove`，`project.create` / `project.update` / `project.remove`。
  `agent.remove` 被阶段或会话引用时拒绝；`project.remove` 有活跃任务时拒绝。
- 工作流：`workflow.create` / `workflow.update` / `workflow.remove`；删除工作流产 `stage.deleted` / `task.removed` /
  `run.removed`，不依赖 SQL 级联保证重建等价。
- 任务：`task.create`（`input` 含 `title` / `workflowId`，`projectId` 省略或 `null` = 默认目录且非空时须存在，可选 `stageId` 起始阶段、
  `parentTaskId`）、`task.move`、`task.update`（只改 `description`）、`task.archive`（`archived` 缺省 `true`）、`task.remove`、
  `task.tier`、`task.stop`、`task.rerun`、`task.reask`、`task.comment`。
- 卡片与线程：`card.answer`（`cardId`、`optionIndex`、`via`、`note?`）、`card.resolve`，以及 `thread.*` 系列命令。

### 桥接与推送

- 目录选择：`window.workbench.listDirs(path?)` 列出本机目录（`pickFolder()` 已收敛）；服务信息走 `window.workbench.info()`。
- 渲染层统一经 `shell/kernelStore`（先订阅再按 `kernel.seq` 快照对齐、失效重取、单订阅）；`subscribe` 的 `{kind:'facts', seq, types}` 驱动视图失效，
  `{kind:'stream'|'stream-end'}` 只做实时显示旁路。
- 契约扩展只加命令与视图 id，不改 `WorkbenchApi` 形状、不恢复具名 RPC。
