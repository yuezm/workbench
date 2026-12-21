---
type: spec
status: active
---

# Spec: ai-workflow · 数据与接口

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 数据模型（SQLite）

> 单一数据库文件：`app.getPath('userData')/ai-workflow.db`。时间戳用 ISO 字符串；id 用 `crypto.randomUUID()`。schema 版本记在
> `PRAGMA user_version`。

### `runtimes`

- **关键字段**：id, name(uniq), executor_key, command, profile, args_template, enabled, last_probe_json, created_at
- **说明**：运行时 = 一条**连接**；`executor_key` 指向执行器插件（**无 CHECK**：取值合法性由宿主入口按插件注册表校验，避免加插件就改 DDL 触发全库重建；列本身 NOT NULL 无
  DEFAULT，必须由 IPC 按 manifest 补齐）；`last_probe_json` 存最近一次探测结论（从未探测为 NULL）。执行配置不在本表

### `agents`

- **关键字段**：id, name, description, runtime_id → runtimes, system_prompt, model, reasoning_effort,
  max_concurrent, permission_mode, workdir, env_json, created_at
- **说明**：智能体 = 连接 + 执行配置；`env_json` 存 `Record<string,string>`（默认 `'{}'`）；`permission_mode` 有
  CHECK（三档）；`max_concurrent` 是并发上限（1–8，默认 1）

### `workflows`

- **关键字段**：id, name, description, created_at
- **说明**：工作流

### `workflow_stages`

- **关键字段**：id, workflow_id → workflows, name, position, entry_mode, builtin, agent_id → agents?, exits_json,
  handoffs_json, judge_json, acceptance_json, max_rounds, created_at
- **说明**：`entry_mode` = `none`|`agent`|`user`；`position` 决定顺序，`(workflow_id, position)` 唯一；`builtin` =
  `todo`|`blocked`|`done`|`cancelled`（M18 内置阶段；NULL = 自己添加的阶段）；`acceptance_json` = **闸门阶段**的验收条目 JSON 数组（M34：
  非闸门阶段必须为空数组，内核拒收非空；条目行首列表序号在 `normalizeAcceptance` 剥掉，正文原样）；`run_timeout_ms` = 本阶段单轮运行超时
  （M26，毫秒 300000–14400000，NULL = 用全局缺省 60 min）

### `tasks`

- **关键字段**：id, title, description, workflow_id → workflows, project_id, current_stage_id → workflow_stages,
  archived_at, created_at, updated_at
- **说明**：`archived_at` = 归档时刻（NULL = 仍在追踪，M53 取代 `status`）；`project_id` 是弱引用（M10，NULL = 默认目录），任务的运行工作目录取工作区 `path`

### `projects`

- **关键字段**：id, name, path, description, created_at, updated_at
- **说明**：M10 工作区（数据层 `projects`）：名称与文件夹路径在集合内唯一（内核校验）；`path` 是绝对路径，
  也是该工作区任务的执行工作目录；工作区下有执行中的任务时拒绝删除；删除时其余任务与会话改归默认目录（`projectId=null`）

### `runs`

- **关键字段**：id, purpose, task_id → tasks?, conversation_id → conversations?, stage_id, agent_id, runtime_id (SET
  NULL), status, prompt, output, error, error_code, exit_code, session_id, usage_json, duration_ms,lease_id, attempt,
  attempts, lease_until, not_before, deadline_at, cancel_requested, started_at, ended_at,created_at
- **说明**：`purpose` = `stage`|`chat`；`status` = `queued`|`running`|`waiting`|`succeeded`|`failed`|`cancelled`；
  `error_code` 见「终态归一」；M2 起是事实投影（`run.*` 事实整行演进）

### `run_events`

- **关键字段**：run_id → runs(CASCADE), seq, type, payload_json, created_at
- **说明**：运行事件流；`(run_id, seq)` 唯一，按 `seq` 排序；`payload_json` 存事件其余字段；纯追加

### `conversations`

- **关键字段**：id, title, agent_id → agents(RESTRICT), project_id, session_id, archived_at, created_at, updated_at
- **说明**：一段对话：绑定智能体，**落在工作区上**（M11，`project_id` 可空 = 默认目录）；`session_id` 供下一轮续接，`updated_at` 决定会话列表顺序

### `messages`

- **关键字段**：id, conversation_id → conversations(CASCADE), role, content, error, created_at
- **说明**：`role` = `user`|`assistant`；助手消息的 `error` 记录失败原因（非零退出/超时/取消）

### `cards`

- **关键字段**：id, run_id? → runs(CASCADE), task_id?, conversation_id?, title, text, options_json, key, version, status,
  delivery, delivery_ref, option_index, answered_by, answered_at, created_at, updated_at
- **说明**：M4 卡片投影：`status` = `open`|`answered`|`resolved`；`delivery` = `pending`|`delivered`|`failed`（单列 = 已送达至少一个通道）；
  投递按 `(id, version)` 去重；正文只作通知/平台 API 参数。M57：`run_id` **可空**——进入「会喊人」阶段开的停机卡没有「等的那一轮」；这类卡随 `task_id`联删（`run_id`
  非空的仍随 run 联删）

> M2 起十张业务表全部是**事实投影**（另有 `facts` 事实日志、`projection_meta` 指纹/seq、宿主私有 `process_registry`）：写路径只有「追加事实 + 应用投影」，
> `INSERT/UPDATE/DELETE` 集中在 `packages/host/store/src/projection-apply.ts`；读路径走投影视图（`store.query`）。
> 旧`chat_conversations` / `chat_messages` 在首次启动时迁成导入事实后删除。

外键约束开启（`PRAGMA foreign_keys = ON`）。删除工作流/任务由内核显式产 `run.removed` / `stage.deleted` / `task.removed` 事实（不依赖 SQL 级联，
重建才等价）；删除被引用的运行时/智能体前先校验或拒绝（见 Boundaries）；运行时被删后 `runs.runtime_id` 置空、历史 run 保留。

**迁移（v1 → v2，`user_version` 1 → 2）：** 按 SQLite 12-step 重建 `runtimes` / `runs` / `chat_conversations`（v2 删掉了 v1 的
`kind` / `args_template` / `prompt_mode`，且新列带 CHECK），新增 `run_events`，最后写 `PRAGMA user_version = 2`。**已有数据保留**：旧运行时按v2
默认值补齐（`protocol_family=dsh`、`profile=multica`、`permission_mode=workspace-write`、`max_concurrent=1`——当时这几项都在运行时上，
M27 搬去智能体；
其中`protocol_family` 是旧字段，仅迁移归一用，M3 起由 `executor_key` 取代），旧 run
的`runtime_id`/`session_id`/`usage_json`/`duration_ms`为NULL、`error` 非空的失败 run 归 `exit_nonzero`，旧对话 `session_id` 为 NULL。
迁移期间临时关闭外键，失败回滚。不做 v1 兼容读取。**M2 升级：** 旧`runs`表缺调度列时首启一次性物理重建；v2
存量（含旧聊天表）由`packages/host/store/src/import.ts`写成`snapshot.imported` 导入根后重建投影。该兼容层M3**不删**（真实库仍是 v2 格式，首启必须靠它导入），
删除条件与顺序作为 M3之后的独立清理任务。

**M3 升级（格式指纹换新，`user_version` 仍为 2）：** `runtimes` 去掉 `protocol_family`（旧字段，仅迁移归一用；该列被 CHECK 引用，SQLite 不能
`DROP COLUMN`）、加 `executor_key`（NOT NULL，无 DEFAULT）与 `args_template`（DEFAULT `''`；语义从 v1 的空格分隔参数串改为 JSON 数组文本），
按12-step 物理重建：外键 OFF → 建临时表 → 拷贝旧行（旧协议族按「旧值 = 执行器键」回填、`args_template` 补空串）→ 删旧表 → 改名。`KERNEL_VERSION` 升到 `m3.0.0`，
与DDL 变化双触发 → **首启全量重建投影**；重建 fold 的是历史事实 payload，老 `runtime.*` payload 缺 `executorKey`，
由`normalizeRuntime`归一（缺`executorKey` → 取旧 `protocolFamily`，当前仅 `dsh`；`argsTemplate` 补空串）。回滚只能恢复升级前的 DB 备份。

**M4 升级（格式指纹换新，`user_version` 仍为 2）：** 新增 `cards` 投影表（DDL 进投影指纹）并把 `KERNEL_VERSION` 升到 `m4.0.0` → 首启全量重建投影，重建后
`cards` 为空（v2 / M3 存量没有卡片数据，不导入）。历史 `waiting` run 没有对应 `card.*` 事实，重建后无卡可答：启动对账对「`waiting` 且无 open 卡」的 run
补`run.host_settled{cancelled}`（reason 写明卡片缺失），避免永久「执行中」；有 open 卡的保持等待。

**M18 升级（内置阶段，`KERNEL_VERSION` = `M18.0.0`）：** `workflow_stages` 追加 `builtin` 列（可空，`CHECK` 只认四个键）。启动顺序在
`ensureProjection()` 之后加一步 `store.ensureBuiltinStages()`：按名认领历史阶段（「待办 / 已阻塞 / 已完成 / 已取消」）、补建缺的内置阶段、把位置归一到规范顺序，
全部写成`stage.created` / `stage.updated` 事实（作者 `host/reconcile`）。幂等：已经是规范形态时零事实；重建投影与增量结果一致。

**M34 升级（验收归属口径变更，`KERNEL_VERSION` = `M34.0.0`）：** `workflow_stages` 删 `max_rounds` 列、`tasks` 删 `stage_fails`
列（12-step 物理重建，外键 OFF → 建临时表 → 拷行 → 删旧 → 改名；`max_rounds` 与 `stage_fails` 分别进 `LEGACY_STAGE_COLUMNS`
/`LEGACY_TASK_COLUMNS`，表里还有就重建一次），`KERNEL_VERSION` 递增触发首启全量重建投影。存量归一走**内核纯函数**（`normalizeStage` / `legacyExits`），
不额外写事实、不需要启动步骤：

- **非闸门阶段的 `acceptance` 清空**：`normalizeStage` 看到 `judge === null` 就把验收条目归一成空数组——验收只属于闸门阶段，执行阶段留着的条目一律作废。
  重放老事实与读新库得到同一个形状（幂等）。
- **`exits` 里的 `{do:'retry'}` 归一成 `{do:'await'}`**：`legacyExits` 里统一过滤，`await` 是有意的保守选择（不替用户猜目标阶段）。
- 历史 `tasks.stage_fails` 随列删除丢弃，不迁去别处（它只服务已删除的自动重跑）。
- 判定阶段若无验收条目，行为与 M32 一致（`pass` 只要有一条全 0 的 `checks`）。

**M57 升级（不挂 run 的停机卡，`KERNEL_VERSION` = `M57.0.0`）：** `cards.run_id` 去掉 `NOT NULL`（仍然
`REFERENCES runs(id) ON DELETE CASCADE`）。进入「会喊人」阶段（`notifyOnPark`）开的停机卡没有「正在等的
那一轮」，此前只能塞空串，而空串既不是 NULL 也不指向存在的 run，写入撞外键 → 整个 `task.move` 失败
（`FOREIGN KEY constraint failed`）。`needsCardsRebuild` 按「`run_id` 列还带 NOT NULL」识别老表并整表
重建（与 M55 的 `kind` CHECK 重建同一条路径，幂等）；老事实里的空串由 `normalizeCard` 折成 null；
这类卡没有 run 可级联，删任务时由投影层按 `task_id` 联删，客户端失效表相应让 `task.removed` 一并失效
`cards.open` / `cards.byRun`。

## IPC 契约（M5：三动词）

契约定义在 `packages/core/protocol/src`（命令/视图/推送）与 `packages/contract/api/src/index.ts`，preload 只暴露
`window.workbench`；renderer 禁止直接 import electron/fs/child_process。**旧 `window.aiWorkflow`
命名空间与 `src/shared/ai-workflow-api.ts` 已删除**（AI 工作流 app 的读写在三动词上完成）。

### `runtimes.list()`

- **M5 走法**：`query('runtimes.all')`

### `runtimes.statuses()`

- **M5 走法**：`query('runtimes.statuses')`

### `runtimes.detect()`

- **M5 走法**：`query('runtimes.detected')`（宿主视图，只读）

### `runtimes.executors()`

- **M5 走法**：`query('runtimes.executors')`（宿主视图，只读）

### `runtimes.models(id)`

- **M5 走法**：`query('runtimes.models', { runtimeId })`（宿主视图）

### `runtimes.default-workdir`

- **M5 走法**：`query('runtimes.default-workdir')`（宿主视图，无参数；`workdir` 留空时执行器实际用的绝对路径）

### `system.dependencies`

- **走法**：`query('system.dependencies')`（宿主视图，无参数；每次现场探测 Node.js / Git / GitHub CLI 的安装与登录状态，不落库、不含 token）

### `runtimes.create/update/remove`

- **M5 走法**：`dispatch({ type:'runtime.create' | 'runtime.update' | 'runtime.remove', commandId, ... })`

### `runtimes.probe(id)`

- **M5 走法**：`dispatch({ type:'runtime.probe', commandId, id })`（宿主探测 → 落 `runtime.probed`）

### `agents.*`

- **M5 走法**：`query('agents.all')` + `dispatch({type:'agent.create' | 'agent.update' | 'agent.remove'})`

### `workflows.*`

- **M5 走法**：`query('workflows.all')` + `dispatch(workflow.*)`

### `tasks.list(workflowId)`

- **M5 走法**：`query('tasks.byWorkflow', { workflowId })`

### `tasks.create/moveToStage/archive/remove`

- **M5 走法**：`dispatch({type:'task.create' | 'task.move' | 'task.archive' | 'task.remove'})`（
  `task.create.input.projectId` 必填，M10；`task.archive` 可逆，`{ archived: false }` 取消归档，M53）

### `projects.list()`

- **M5 走法**：`query('projects.all')`

### `tasks.listByProject(projectId)`

- **M5 走法**：`query('tasks.byProject', { projectId })`；没有项目的任务走 `query('tasks.unassigned')`（M10）

### `projects.create/update/remove`

- **M5 走法**：`dispatch({type:'project.create' | 'project.update' | 'project.remove', commandId, ...})`

### `pickFolder()`

- **M5 走法**：`window.workbench.pickFolder()`（宿主原生目录选择器；取消返回 `null`）

### `runs.listByTask(taskId)`

- **M5 走法**：`query('runs.byTask', { taskId })`

### `runs.events(runId)`

- **M5 走法**：`query('run.events', { runId })`

### `cards.open()`

- **M5 走法**：`query('cards.open')`

### `cards.answer(cardId, index)`

- **M5 走法**：`dispatch({type:'card.answer', commandId, cardId, optionIndex, via:'ui'})` → `value` 是回答后的卡

### `chat.listConversations()`

- **M5 走法**：`query('conversations.byProject', { projectId })` / `query('conversations.unassigned')`（M11：按当前项目取；
  `conversations.all` 仍在，供跨项目解析）

### `chat.listMessages(cid)`

- **M5 走法**：`query('messages.byConversation', { conversationId })`

### `chat.createConversation`

- **M5 走法**：`dispatch({type:'chat.create', commandId, agentId, projectId})` → `value` 是新对话（`projectId` 省/null = 默认目录）

### `chat.send(cid, content)`

- **M5 走法**：`dispatch({type:'chat.send', commandId, conversationId, content})`

### `chat.removeConversation`

- **M5 走法**：`dispatch({type:'chat.remove', commandId, conversationId})`（宿主先取消活跃 run）

### `chat.cancel(cid)`

- **M5 走法**：`dispatch({type:'chat.cancel', commandId, conversationId})`

### `chat.archiveConversation(cid, archived)`

- **M5 走法**：`dispatch({type:'chat.archive', commandId, conversationId, archived})`（缺省归档；不删消息/run）

### `chat.onEvent(cb)`

- **M5 走法**：`subscribe(handler)` 的 `{kind:'stream' | 'stream-end'}`（过滤 `conversationId`）

### `onChanged(cb)`

- **M5 走法**：`subscribe(handler)` 的 `{kind:'facts', seq, types}`（按类型失效、按需重取）

- 所有写命令带 `commandId`；宿主 `commands` 表按事实区间回放，重复提交不重复产事实（reject 不缓存）。
- `runtimes.create` 的 `RuntimeInput`：`name` 必填，其余可省略。`executorKey` / `command` / `profile` 的缺省值由宿主按所选执行器插件 manifest
  补齐（未指定 key 取注册表首项，未知 key 给可读错误），`argsTemplate` 缺省为空串；创建前按补齐后的配置探测，失败不落库。
- `RuntimeExecutorChoice = { key, label, command, profile }`（顺序即 `registry.executors` 顺序）；`DetectedRuntime`
  形状见「检测（detect）」。宿主视图只读：不写库、不发失效。
- renderer 侧统一经 `shell/kernelStore`（先订阅后 `kernel.seq` 快照、按 seq 续传、失效重取、单订阅）；
  看板「执行中」读 `tasks.executing`，不再逐任务推导。聊天流旁路只做实时显示，事实才是数据源。
- 契约新增**不得**改动 `WorkbenchApi` 的形状；新增能力走新命令 + 新视图，不恢复具名 RPC。
