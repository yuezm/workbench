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
`summary?`（≤200 字）、`detail?`（全文，由宿主落资料文件）、`link?`、`dedupeKey?`。
不得携带 `cwd` / `agent` / `runtime` / `access` / `prompt`。

内置 `webhook` 来源经 `sdk.net.listen` 只绑 `127.0.0.1`，要求 POST + 配置路径 + 时间戳窗口 + HMAC-SHA256 验签，通过后 `ctx.emit`；
验签失败返回 4xx 且零事件；未配置 secret 或端口时不监听（返回空操作 dispose 并记日志）。manual 与 app 来源分别走 `rule.trigger` 与 `app.event` 命令，不是独立进程。

### executor

`ExecutorPlugin` 接口：

- `probe?(ctx: ExecutorContext): Promise<RuntimeProbe>`：连接可用性探测（运行时创建前、`runtime.probe` 与表单测试使用），判据由插件自定：
  `dsh` 跑 `--probe` 帧、`claude` 校验 `--help` 必需参数、`command` 只解析可执行文件与参数模板（不 spawn）。
- `models?(ctx): Promise<RuntimeModelOption[]>`：可选模型列表。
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
| `cwd` | 执行目录：项目路径 > 智能体 `workdir`（脚本取脚本 cwd）> 空串（宿主用 `sdk.paths.cwd` 兜底） |
| `steps?` / `runAll?` | 脚本步骤 argv 与是否跑完（false 为首个非 0 停） |
| `access, model?, effort?, env?` | 权限（映射自 `permissionMode`）、模型、思考强度、环境变量（覆盖式合入基线，不清空） |
| `resumeSessionId?` / `fallbackPrompt?` | 续接会话 id，及续接被拒后带完整历史的重试提示词 |
| `timeoutMs, contextFile?, signal` | 超时（`deadlineAt - now`）、资料文件路径（非指令）、中止信号 |

`ExecutorIO` 提供 `emit(event: RunEvent)`（上报 text / thinking / tool_call / tool_result / status / usage 帧）、可选
`session(id)` 与 `process(pid)`（spawn 即报，供崩溃对账）。

`Receipt` 关键字段：`status: 'succeeded'|'failed'|'cancelled'`、**必须原样带回的** `leaseId` 与 `turn`，以及 `output?`、`sessionId?`、
`usage?`、
`errorCode?`、`error?`、`exitCode?`、`durationMs?`、`resumeRejected?`，加回执块字段（见下）。

## detect 汇总契约

- **零副作用**：只经 `sdk.process.scanDirs()` / `findInDirs()` 读本机，不 spawn、不读版本、不写库。
- **归属由汇总方填**：`DetectedRuntime` 的 `executorKey`（注册表 key）与 `supported`（注册表是否有该执行器）由汇总填，插件不自报。
- **顺序**：按 `executors` 数组顺序串行调用各插件 `detect()`；输出按候选清单（`cli-catalog`）稳定排序。
- **失败隔离**：单插件抛错或超时（默认 2 s）只跳过该插件并记日志，整体永不抛。
- **同名去重与未认领**：同一 `command` 被多个插件声明时先到先得，冲突记 warn 不抛；本机装了但无插件认领的 CLI 仍列出（`supported: false`）。

## 回执块解析与工具通道

执行器最终输出里取**最后一个 ` ```json ` 围栏块**：解析为 JSON 对象且含回执键之一才算回执块；解析只填 `Receipt` 字段，不改 `output` 原文、不改执行终态、不抛错。

回执键全集共 12 个（提示词、校验与解析共用同一份定义）：
`ask, notices, resolves, later, events, spawn, notes, verdict, checks, deliverables, findings, addresses`。

- **按键盘收**：整块非法（非 JSON、非对象、12 键全无）不成立；**单个键**校验不过只丢该键、其余键照常生效，丢弃原因记入 `dropped` 供工具通道回报。
  空数组或 `null` 视为未提供（如 `checks: []` 不连累同块 `verdict`）。已废弃的 `acceptance` 键忽略、不影响其它键。
- **数量与长度上限**：`ask` / `notices` / `resolves` / `events` / `notes` 各 ≤100 项，`findings` / `addresses` 各 ≤200 项，
  `spawn` ≤32 项，`checks` ≤32 条；
  `deliverables` 的 `commits` ≤20、`files` ≤40、`gates` ≤32；`options` ≤20 项；`title` ≤200 字，`text` / `evidence` ≤2000
  字，`summary` ≤200 字，
  `claim` / `requiredAction` / `note` ≤500 字，`key` ≤32 字。`ask` 的 `title` 与 `options` 非空、`later` 须为 ISO 时间、`verdict`
  只能是 `pass|fail`、
  `checks[].exitCode` 为整数且 `acceptance` 为正整数、`findings[].key` 不重复、`severity` 取 `blocker|high|medium|low`、
  `addresses[].disposition` 为 `fixed` 须带 `checkRef`、为 `rejected`/`deferred` 须带 `note`。
- 各执行器的回执归一都要走同一套字段解析：`dsh` 从 `result` 帧 `output` 解析，`command` 从 stdout 解析；漏接字段会导致对应能力（如 `verdict`/`checks` 或
  `findings`/`addresses`）断路。
  回执字段映射见 [SPEC-kernel-事实目录.md](./SPEC-kernel-事实目录.md) 与 [SPEC-task-fanout-模型与协议.md](./SPEC-task-fanout-模型与协议.md)。

工具通道（结构化回执）：

- 工具名白名单 `workbench.receipt` / `mcp__workbench__receipt`，其余名字不认；参数校验与文本围栏共用同一份逐键解析函数。
- MCP server 是独立 stdio 进程（只暴露 `receipt` 工具，不读文件不联网），由宿主解析启动配置随 `sdk.paths.receiptTool` 下发；默认开启，
  `WORKBENCH_RECEIPT_TOOL=0` 关闭。
- 两种协议的 MCP 配置元素形状不同：ACP 用 `{ type:'stdio', name, command, args, env:[{name,value}] }`；`dsh` 的 `mcp_servers` 用
  `{ transport:'stdio', name, command, args, env:{KEY:'value'} }`（键名 `transport` 而非 `type`，`env` 为对象而非数组）。
- 文本围栏与工具回执同时存在时**工具通道优先**；`tool_call` 帧照常写 `run.frames` 入账。

`command` 执行器参数展开：`argsTemplate`（JSON 数组文本，≤20 项、单项 ≤500 字符）展开为 argv，占位符白名单 `{model}` / `{effort}` / `{cwd}` /
`{context}` / `{prompt}`（未知占位符拒绝）；
含 `{prompt}` 时提示词只占独立 argv 元素、不写 stdin，否则只走 stdin。Windows `.cmd` / `.bat` 包装成
`cmd.exe /c <脚本> <参数...>`（`shell: false`），不做 shell 字符串拼接。
终态归一、`errorCode` 取值与取消时序见 [SPEC-ai-workflow-运行时.md](./SPEC-ai-workflow-运行时.md)。
