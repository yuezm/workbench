---
type: spec
status: active
---

# Spec: plugins · 接口：source 与 executor

> 返回 [SPEC-plugins.md](./SPEC-plugins.md)

## 接口

### source

`SourcePlugin` 接口为 `start(ctx: SourceContext): Promise<() => void>`。`SourceContext` 提供：

- `sdk: Sdk`、`signal: AbortSignal`（停止时 abort，插件须在 dispose 中释放资源）。
- `emit(event: RawEvent): void`：唯一事件入口，宿主转成 `event.received`（`hops` 缺省 1、`originRunId=null`）后交内核准入与规则匹配。

`RawEvent` 字段：`source`（来源标识）、`type`（事件类型，如 `issues.opened`）、`subject`（事项标识，用于合并）、
`summary?`（≤200 字）、`detail?`（可选长文本，类型校验通过）、`link?`、`dedupeKey?`、`identity?`（发起者身份）。
当前宿主透传与内核入账均**不落资料文件、不自动生成 `detailRef`**：`receiveExternalEvent` 重组事件字段时不读取 `detail`，
`detailRef` 只取输入外层显式传入值（来源 `ctx.emit` 路径未传则为 `null`），安全约束见
[SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「指令数据分离」。
`cwd` / `agent` / `runtime` / `access` / `prompt` 等派活字段不在 `RawEvent` 契约内，携带不会生效（见
[SPEC-plugins-内置与扩展.md](./SPEC-plugins-内置与扩展.md)「插件安全与权限不变量」）。

内置 `webhook` 来源经 `sdk.net.listen` 只绑 `127.0.0.1`，要求 POST + 配置路径 + 时间戳窗口 + HMAC-SHA256 验签，通过后 `ctx.emit`；
验签失败返回 4xx 且零事件；未配置 secret 或端口时不监听（返回空操作 dispose 并记日志）。manual 与 app 来源分别走 `rule.trigger` 与 `app.event` 命令，不是独立进程。

### executor

`ExecutorPlugin` 接口：

- `probe?(ctx: ExecutorContext): Promise<RuntimeProbe>`：连接可用性探测（运行时创建前、`runtime.probe` 与表单测试使用），判据由插件自定：
  `dsh` 跑 `--probe` 帧、`claude` 校验 `--help` 必需参数、`command` 只解析可执行文件与参数模板（不 spawn）。
- `models?(ctx): Promise<RuntimeModelOption[]>`：可选模型列表。`dsh` 走 `--list-models`、`hermes` 走 ACP 目录、`claude` 返回内置官方别名
  （`opus` / `sonnet` / `haiku` / `fable` / `opusplan`，附五档思考强度，不 spawn CLI）；目录外的模型仍可手填 `provider/model`。
- `detect?(ctx: DetectContext): DetectedRuntime[] | Promise<DetectedRuntime[]>`：只读扫描本机候选，不绑运行时。
- `run(ctx, turn: Turn, io: ExecutorIO): Promise<Receipt>`：宿主领取后调用一轮；插件不轮询、不自行领活。

`ExecutorContext` 为 `{ runtime: Runtime, sdk: Sdk }`：`runtime` 只提供连接（`executorKey` / `command` / `profile` /
`argsTemplate` / 启用），执行配置在 `Turn` 上。

`Turn` 关键字段：

<!-- prettier-ignore -->
| 字段 | 含义 |
| --- | --- |
| `runId, leaseId, turn, purpose` | 运行 id、租约凭证（`runId:attempt`）、轮次、用途（`stage` / `chat`） |
| `prompt` | 内核拼好、宿主传入的提示词（脚本阶段为资料文本） |
| `cwd` | 执行目录：项目路径 > 脚本 cwd > 空串（宿主用 `sdk.paths.cwd` 兜底） |
| `steps?` / `runAll?` | 脚本步骤 argv 与是否跑完（false 为首个非 0 停） |
| `access, model?, effort?, env?, envUnset?` | 权限（映射自 `permissionMode`）、模型、思考强度、环境变量（覆盖式合入基线，不清空）、继承宿主环境时须剔除的键名 |
| `resumeSessionId?` / `fallbackPrompt?` | 续接会话 id，及续接被拒后带完整历史的重试提示词 |
| `timeoutMs, contextFile?, signal` | 超时（`deadlineAt - now`）、资料文件路径（非指令）、中止信号 |

`Turn.env` 另含宿主按 run 归属工作区注入的 `WORKBENCH_MAIN_BRANCH`（工作区 `mainBranch` 非空时；智能体/脚本自带同名键被剔除），
以及代码托管连接器的 `WORKBENCH_CONNECTOR_URL` / `WORKBENCH_CONNECTOR_TOKEN` / `WORKBENCH_CONNECTOR_TASK_ID` /
`WORKBENCH_CONNECTOR_STAGE_ID` / `WORKBENCH_CONNECTOR_STATE_DIR` / `WORKBENCH_CONNECTOR_CLI`（未装配或签发失败时不注入；
智能体/脚本自带同名键被剔除；口径见 [SPEC-code-host-connector.md](./SPEC-code-host-connector.md)）。

`Turn.envUnset` 是宿主要求从继承环境里剔除的键名（平台凭据，如 `GH_TOKEN` / `GITHUB_TOKEN` / `GITLAB_TOKEN`）；
四个执行器启动阶段子进程时以 `envMode:'inherit'` 继承宿主环境，并把 `envUnset` 转成 `envPatch.unset`，
使平台凭据不进入阶段子进程；未给 `envUnset` 时执行器缺省剔除同一组平台凭据键。

`ExecutorIO` 提供 `emit(event: RunEvent)`（事件 `type` 只取 `status` / `text` / `thinking` / `tool_call` / `tool_result`；
token 用量经回执 `Receipt.usage` 入账，不经 `RunEvent` 上报）、可选 `session(id)` 与 `process(pid)`（spawn 即报，供崩溃对账）。

`Receipt` 关键字段：`status: 'succeeded'|'failed'|'cancelled'`、**必须原样带回的** `leaseId` 与 `turn`，以及 `output?`、`sessionId?`、
`usage?`、
`errorCode?`、`error?`、`exitCode?`、`durationMs?`、`resumeRejected?`，加回执块字段（见下）。

## detect 汇总契约

- **零副作用**：只经 `sdk.process.scanDirs()` / `findInDirs()` 读本机，不 spawn、不读版本、不写库。
- **归属由汇总方填**：`DetectedRuntime` 的 `executorKey`（注册表 key）与 `supported`（注册表是否有该执行器）由汇总填，插件不自报。
- **顺序**：按 `executors` 数组顺序串行调用各插件 `detect()`；输出按候选清单（`cli-catalog`）稳定排序。
- **失败隔离**：单插件抛错或超时（默认 2 s）只跳过该插件并记日志，整体永不抛。
- **同名去重与未认领**：同一 `command` 被多个插件声明时先到先得，冲突记 warn 不抛；本机装了但无插件认领的 CLI 仍列出（`supported: false`）。

## 回执通道：MCP 语义工具与脚本围栏

回执字段全集共 12 个（校验与合并共用同一份 `RECEIPT_KEYS`）：
`ask, notices, resolves, later, events, spawn, notes, verdict, checks, deliverables, findings, addresses`。

- **按键盘收**：`receiptFromObject` 对合法块产出非空字段；**单个键**校验不过只丢该键并记入 `dropped`，
  空数组或 `null` 视为未提供。已废弃的 `acceptance` 键忽略、不影响其它键。
- **数量与长度上限**：`ask` / `notices` / `resolves` / `events` / `notes` 各 ≤100 项，`findings` / `addresses` 各 ≤200 项，
  `spawn` ≤32 项，`checks` ≤32 条；`deliverables` 的 `commits` ≤20、`files` ≤40、`gates` ≤32；`options` ≤20 项；
  `title` ≤200 字，`text` / `evidence` ≤2000 字，`summary` ≤200 字，`claim` / `requiredAction` / `note` ≤500 字，`key` ≤32 字。
  `ask` 的 `title` 与 `options` 非空、`later` 须为可解析 ISO 时间、`verdict` 只能是 `pass|fail`、
  `checks[].exitCode` 为整数且 `acceptance` 为正整数、`findings[].key` 不重复、`severity` 取 `blocker|high|medium|low`、
  `addresses[].disposition` 为 `fixed` 须带 `checkRef`、为 `rejected`/`deferred` 须带 `note`。
  `ask[].optionActions` 可选：与 `options` 等长（每项 `null` 或 `{do, stage?}`），`do` 取
  `goto` / `retry` / `await` / `close`，`goto` 须带非空阶段名（≤100 字），其余动作不接受 `stage`；
  缺省或 `null` 按无去向；不合法只丢 `ask` 键（整个 `ask` 字段）。

### MCP 语义工具（模型回执主通道）

- **12 个语义工具**：一个工具只写一类回执字段，工具名固定为：
  - `ask_user`（写 `ask`，本轮多次调用只留最后一次；可选 `optionActions` 与 `options` 等长，给选项附去向：
    `goto` 阶段名 / `retry` 原地重跑 / `await` 原地等待 / `close` 结束归档，带任何去向的卡不过期）、
    `create_notice`（`notices` 追加去重）、`resolve_cards`（`resolves` 追加去重）
  - `schedule_recheck`（`later`，后写覆盖）、`emit_event`（`events` 按内容去重）、`spawn_tasks`（`spawn` 累加，超上限截断）
  - `add_note`（`notes` 追加去重）、`pass_gate`（设 `verdict=pass` 并替换 `checks`）、`fail_gate`（设 `verdict=fail` 并清空 `checks`）
  - `report_deliverables`（`deliverables` 覆盖）、`report_findings`（`findings` 覆盖）、
    `submit_addresses`（`addresses` 按 `findingId` 后写覆盖）
- **参数校验前置到 MCP server**：每次 `tools/call` 在 MCP server 进程内映射为回执键并调用完整校验；
  `pass_gate` 额外强制 `checks` 非空数组且每条 `exitCode === 0`。不合法时不写文件，立即回 `isError=true` 与具体原因供模型本轮修正；
  合法时原子合并写入本轮专属暂存 JSON 文件，回「已暂存，本轮正常结束时提交给工作台生效」。
- **本轮暂存、宿主统一提交**：MCP server 不连数据库、不改内核状态。宿主把 4 个上下文变量
  `WORKBENCH_RUN_ID` / `WORKBENCH_LEASE_ID` / `WORKBENCH_MCP_TOOLS` / `WORKBENCH_MCP_STAGED_FILE` 写入 `Turn.mcpEnv`，
  只注入回执 MCP server 配置的 `env`，不注入智能体主进程环境；智能体自身 env 里的同名保留键被剔除，防伪造且不污染子进程测试。
  run 结束且回执 `status === 'succeeded'` 时，宿主读取暂存文件合并进 `Receipt` 走一次 `run.receipt` 事务提交；
  非成功终态或异常丢弃暂存字段；任何终态都删除暂存文件。
- **非托管会话保护**：MCP server 检测不到非空 `WORKBENCH_RUN_ID` 或 `WORKBENCH_MCP_STAGED_FILE` 时，
  `tools/list` 返回空数组，`tools/call` 一律回 `isError`（用户在普通终端开 `claude` / `codex` 不会看到或误调工作台工具）。
- **按轮裁剪工具**：脚本轮（`agentId` 为 `null` 或配了 `script`）不开放工具；规则触发的聊天 run
  （`purpose='chat'` 且 `ruleId` 非空，无人值守且无任务/界面落点）只读轮不开放工具、非只读轮只开放 `emit_event`
  （不开放 `ask_user` / `create_notice` / `resolve_cards` / `schedule_recheck` / `spawn_tasks` / `add_note`；
  即使走脚本围栏通道带回这些字段，内核也剥离并强制按 `status` 落终态，`emit_event` 派生的 `source` 加 `derived:` 前缀）；
  `run.access === 'read'` 隐藏 `schedule_recheck` / `emit_event` / `spawn_tasks`；
  挂线程的非 `chat` run 加 `add_note`；`stage` run 加 `report_deliverables`；
  闸门阶段（`purpose === 'stage'` 且 `judge` 非空）加 `pass_gate` / `fail_gate` / `report_findings`；
  非闸门 `stage` 且存在打回本阶段的评审报告时加 `submit_addresses`；
  补回执轮收敛为闸门 `pass_gate`/`fail_gate`/`report_findings`/`ask_user` 或评审
  `submit_addresses`/`ask_user`（规则触发的聊天 run 不适用，仍按无人值守口径）。
- **全局注册托管**：workbench 服务启动时把 MCP server 的 `command`/`args` 合并写入 `~/.claude.json` 的
  `mcpServers.workbench` 与 `~/.codex/config.toml` 的 `[mcp_servers.workbench]`（只改这一项，其余配置与注释保留；写失败只记日志不阻断启动）。
  全局配置不写 `env`，run 上下文只由本轮 MCP server 配置的 `env` 携带（不靠子进程环境继承）。
  `WORKBENCH_GLOBAL_MCP=0` 关闭全局写入，`WORKBENCH_RECEIPT_TOOL=0` 整体关闭 MCP 工具。
- **各执行器接入**：Claude 通过 `--mcp-config` 传入启动 JSON（`env` 来自 `Turn.mcpEnv`）并在 `--allowed-tools` 放行全部
  `mcp__workbench__*` 工具；`dsh` 在 `execute` 帧 `mcp_servers` 携带 `{ transport:'stdio', name, command, args, env }`
  （`env` 只透传 `tool.env` 与 `Turn.mcpEnv` 上下文键）；`hermes` 在 ACP 建会话帧的 `mcpServers` 携带
  `{ type:'stdio', name, command, args, env:[{name,value}] }`（同样来自 `Turn.mcpEnv`）。
  三者都**不再解析正文 ` ```json ` 围栏、不再从 `tool_call` 帧偷听回执参数**；`tool_call` 事件照常入账供审计。
- **只读标注与 Plan 模式放行**：全部 12 个工具声明 `annotations: { readOnlyHint: true, destructiveHint: false }`，
  描述注明只暂存回执、不改代码或外部系统，使 Claude `read-only`（映射 `--permission-mode plan`）轮也能调用回执工具。
- **知会卡留存**：`create_notice` 产生的 `notice` 卡不随 run 落终态或任务完成自动收起，由人在界面手动关闭。

### 文本围栏回执（仅 `command` 脚本执行器）

仅 `command` 执行器保留从最终输出解析**最后一个 ` ```json ` 围栏块**的兼容通道：解析规则同上（按键盘收、单键容错），
填入 `Receipt` 字段、不改 `output` 原文。`claude` / `dsh` / `hermes` 不解析正文围栏。
字段映射见 [SPEC-kernel-事实目录.md](./SPEC-kernel-事实目录.md) 与 [SPEC-task-fanout.md](./SPEC-task-fanout.md)。
`command` 执行器参数与提示词展开（`argsTemplate` 的 JSON 数组格式、项数/单项上限与占位符白名单见
[SPEC-ai-workflow-运行时.md](./SPEC-ai-workflow-运行时.md)「运行时模型」，未知占位符拒绝）：

- **非脚本轮**：`argsTemplate` 逐项做占位符内替换（不拆分 argv）。含 `{prompt}` 时提示词只替换进对应 argv 元素、不写 stdin；
  不含 `{prompt}` 时提示词只写 stdin、不进 argv。
- **脚本轮**：按 `steps` 逐项传 `step.args`（不展开占位符），提示词（若非空）只写第一步 stdin。
- **Windows `.cmd` / `.bat` 拒绝 `{prompt}`**：可执行路径解析为 Windows 路径且后缀为 `.cmd` / `.bat` 时，若参数模板含 `{prompt}`，
  不 spawn 子进程，直接返回 `status='failed'`、`errorCode='run_failed'`，错误文案要求移除 `{prompt}` 让提示词改走 stdin
  （防 `cmd.exe` 二次解释提示词里的命令行元字符）。
- **Windows `.cmd` / `.bat` 包装**：不含 `{prompt}`（或走 stdin）时，执行器以 `cmd.exe /c <脚本绝对路径> <参数...>`（`shell: false`）交给宿主；
  宿主先尝试按垫片规则折叠直连（JS 脚本或 `.exe` 目标），折叠成功则不经过 `cmd.exe`；真批处理折叠失败时保留 `cmd.exe /c` 执行，
  但参数若含 `"` `&` `|` `%` `^` `<` `>` 或换行会被宿主拒绝（抛错后归一为 `spawn_failed`），避免被 `cmd.exe` 二次解释或拼接执行。

终态归一、`errorCode` 取值与取消时序见 [SPEC-ai-workflow-运行时.md](./SPEC-ai-workflow-运行时.md)。
