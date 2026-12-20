---
type: spec
status: active
---

# Spec: ai-workflow · 运行时

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 运行时（v2，2026-11-03 重做）

> 对齐 Multica：运行时 = **一条连接**——执行器插件（`executorKey`）+ 启动方式 + 健康结论；进程间用版本化 JSONL 协议通信，健康由插件探测给出。M3
> 起执行器全部是插件（`packages/plugins/executor-`），新增协议只改插件目录 + registry 一行。M27 起**执行配置（模型 / 思考强度 / 访问权限 / 工作目录
> /环境变量）属于智能体**，运行时不再携带。旧实现（`command` + 空格分隔 `args` + `promptMode` + 探测真跑一次 prompt）已删除，不保留兼容字段。

### 运行时模型

### `executorKey`

- **说明**：执行器插件键：决定「怎么调起一轮」，不决定派给谁；取值必须是插件注册表里的已注册 key，缺省取注册表首项

### `command`

- **说明**：启动命令：命令名或绝对路径；缺省由所选执行器插件 manifest 提供（dsh 默认 `dsh`，command 默认为空待填）

### `profile`

- **说明**：启动 profile；dsh 用它选 `--stdio` / `--probe`，其它执行器可为空串；缺省同样来自 manifest

### `argsTemplate`

- **说明**：`command` 执行器的参数模板（JSON 数组文本，≤20 项、单项 ≤500 字符；空串 = 无参数）；占位符白名单
  `{model}`/`{effort}`/`{cwd}`/`{context}`/`{prompt}`（值来自智能体执行配置）

### `enabled`

- **说明**：停用（连接坏了 / 先不想用）后不再派发执行

### `lastProbe`

- **说明**：最近一次探测结论（见下）；从未探测为 `null`

- 契约中 `RuntimeInput` 除 `name` 外均可省略。`executorKey` / `command` / `profile` 由 IPC 入口按所选执行器插件 manifest 补齐（未指定 key
  取注册表首项）；其余默认 `argsTemplate=''`、`enabled=true`。**内核不写任何产品默认值**。

- 新增运行时协议不改内核、宿主或 UI：写一个执行器插件（`packages/plugins/executor-<id>/`）并在 `packages/plugins/registry/src/index.ts` 加一行，即可被
  `runtimes.executors()` 列出、被 detect 汇总、被配置选中并跑通一轮。

- 命令解析：命令名扫 PATH + 常见全局目录；带路径分隔符的按路径处理，找不到即失败（不做模糊回退）。Windows 下 `.cmd`/`.bat` 经 `cmd.exe /c <脚本> <参数...>` 固定包装、
  `shell:false`。

- 凭据：沿用本机 CLI 已有的登录态，**不把任何 token 存进数据库**。

### 智能体执行配置（M27）

### `permissionMode`

- **说明**：`read-only` / `workspace-write` / `danger-full-access`；派活时映射成 `run.access`（**闸门阶段例外：至少 `full`**，见「调度」），
  执行器再折成 CLI 参数 / `DSH_PERMISSION_MODE`。沙箱只管文件写入：越界修改先被拒，工具随后可申请提权；stdio 传输**没有人工审批往返**，提权请求由桥接层自动回`allowed-once`。
  任务详情用 `run.approvals` 把会话日志里的提权记录读出来供事后复核

### `model`

- **说明**：provider/model 形式 id；`null` = CLI 默认模型

### `reasoningEffort`

- **说明**：思考强度；`null` = 模型默认

### `maxConcurrent`

- **说明**：同一智能体同时最多跑几条 run（1–8，默认 1）；`pickClaims` 的智能体窗口按它算

### `workdir`

- **说明**：执行工作目录；任务有项目时用项目文件夹，其次这里，`null` = 宿主默认目录（`WORKBENCH_WORKDIR` > `~/.workbench`，解析结果见宿主视图
  `runtimes.default-workdir`）

### `env`

- **说明**：追加给子进程的环境变量（键值对象，≤32 项；键必须匹配 `^[A-Za-z_][A-Za-z0-9_]*$`，值 ≤1000 字符）。宿主基线不变，执行器把它铺进 spawn env；权限与会话类变量不被它覆盖

- 契约中 `AgentInput` 的执行配置都可省略：`permissionMode=workspace-write`、`model/reasoningEffort/workdir=null`、
  `env={}`。

- **并发上限**：`maxConcurrent`（1–8，默认 1）是智能体的执行配置；同一智能体同时最多跑 `maxConcurrent` 条 run，多出来的按 `queueSeq` FIFO 排队。

### 探测与健康

- `dsh` 插件内部：`dsh --profile <p> --probe` 输出**一帧**
  `{ v: 1, type: 'probe', runtime: 'dsh', protocol_version, plugin_version }`；配合 `dsh --version` 解析 CLI 版本（读取超时 15s）。

- 结论 = `RuntimeProbe` 并持久化到运行时行（`lastProbe`）：`state`（`ready` / `unavailable`）、`path`（可执行文件绝对路径，解析失败为 null）、
  `cliVersion`、`protocolVersion`、`pluginVersion`、`error`、`output`（诊断输出尾部，最多 4000 字符）、`elapsedMs`、`checkedAt`。

- `state=ready` 仅当 probe 帧合法、`v=1`、`protocol_version=1` 且 `runtime='dsh'`；否则 `unavailable` 并记 `error`：找不到可执行文件 / 启动失败
  / 探测超时（60s）/ 无 probe 帧（含非零退出）/ 协议版本不兼容。**帧结构、版本判定与 `runtime='dsh'` 校验全部归 `dsh` 插件内部**，宿主与内核只消费 `RuntimeProbe`，
  不认识产品名。

- 探测后端由运行时的 `executorKey` 选；`probe` 是插件可选能力，未提供时 `runtimes.create` / `runtimes.probe` 抛「执行器不支持探测」（`command` 插件即如此，
  它不提供 `detect` / `probe`）。

- **不产生 run、不调用模型**；`runtimes.detect` 只读（不写库），`runtimes.probe` 把结论写回 `lastProbe`。

- `runtimes.create`：先探测，失败抛错且**不落库**；`runtimes.update`：保存后重新探测并落库最新结论（探测失败不抛错）。

- 负载不落库：`runtimes.statuses()` 按 `runs` 现算 `running` / `queued`（无活跃 run 记 0）。

- UI：健康 pill = 可用（`ready`）/ 不可用（`unavailable`）/ 未检测（`lastProbe=null`）；行内展示 CLI 版本、启动头 `dsh --profile <p> --stdio`、路径、
  负载 `running / queued`；「测试」调用 `probe` 并展示耗时与失败原因。

### 检测（detect）

`runtimes.detect` 扫描本机已安装的 agent CLI，返回 `DetectedRuntime[]`。M3 起候选清单与扫描都在插件侧汇总，宿主不再维护白名单：

```ts
export interface DetectedRuntime {
  command: string // CLI 命令名，如 dsh / claude
  label: string // 展示名，如 "DeepSeek Harness"
  path: string // 可执行文件绝对路径
  executorKey: string // 对应执行器插件键；本机已装但无插件认领时为 ''
  supported: boolean // 插件注册表里是否存在该执行器（有插件即可接入）
}
```

- **来源**：各执行器插件的 `detect(ctx)`（`packages/plugins/executor-*/detect.ts`）只报自己能接入的命中；`executorKey` 与 `supported` 由
  `packages/plugins/registry/src/index.ts` 的 `detectAll` 汇总时回填，插件不自报。

- **汇总规则**：按 registry 的 `executors` 数组顺序**串行**调用；单插件超时 2 s、抛错只跳过该插件并记日志（整体不抛）；同一 `command` 被多个插件声明时先到先得并记一条 warn；输出按
  `packages/plugins/kit/src/cli-catalog.ts` 的候选顺序稳定排列。

- **扫描目录**（`sdk.process.scanDirs()`）：`process.env.PATH` 全部条目 + 常见全局安装目录（Windows：`%APPDATA%/npm`、`~/.local/bin`、
  `~/.claude/local`、`%ProgramFiles%/nodejs`；POSIX：`~/.local/bin`、`~/.npm-global/bin`、`~/.bun/bin`、`~/.claude/local`、
  `/usr/local/bin`、`/opt/homebrew/bin`）；不存在的目录跳过。

- **候选清单**（`cli-catalog.ts`，顺序即输出顺序）：`dsh`、`claude`、`hermes`、`codex`、`gemini`、`opencode`、`aider`、`cursor-agent`、
  `qwen`、`goose`、`crush`。没有插件认领的 CLI 仍列出（`supported:false`，`executorKey=''`）。

- **命中判定**：Windows 命中 `<cmd>.exe|.cmd|.bat|.ps1` 任一（npm 全局装的是 shim）；POSIX 命中同名且有可执行位（`mode & 0o111`）。同一命令多处命中取 PATH
  中靠前者。

- **零副作用**：不 spawn 任何进程、不读版本号，只读文件系统；`runtimes.detect` 不写库、不发 changed。

- **UI 三态**：已添加过的命令显示「已添加」并禁用；`supported=true` 显示「使用」打开新建表单并预填 `label`/`command`/`executorKey`（名称与现有运行时重名时改为
  `label (command)`）；`supported=false`（本机已装但无插件认领）显示「不支持」并禁用，原因放按钮 title。检测只影响表单预填，不新建运行时记录。

### 执行协议（`dsh` 插件：`dsh --profile <p> --stdio`，JSONL v1）

以下帧全部由 `dsh` 执行器插件解析，宿主只经 `ExecutorIO` / `Receipt` 收数据。

- 每个 run 启动一个子进程：`dsh --profile <p> --stdio`；stdin / stdout 逐行 JSON，stderr 只保留尾部用于诊断。

- stdin 帧：

### `execute`

- **内容**：
  `{ v: 1, type: 'execute', request_id, cwd, prompt, model?, reasoning_effort?, resume_session_id?, mcp_servers: [] }`

### `cancel`

- **内容**：`{ v: 1, type: 'cancel', request_id }`

- stdout 帧 → 事件 / 结果：

<!-- prettier-ignore -->
| 帧 | 处理 |
| --- | --- |
| `ready` | 校验 `runtime='dsh'`；不产生事件 |
| `session` | 记 `session_id`（供聊天续接），并发一条 `status` 事件（`running`） |
| `text` | 追加 `RunEvent{type:'text'}`，并计入 run.output |
| `thinking` | 追加 `RunEvent{type:'thinking'}`，不并入 output |
| `tool_call` | 追加 `RunEvent{type:'tool_call'}`（tool/callId/input） |
| `tool_result` | 追加 `RunEvent{type:'tool_result'}`（tool/callId/output/isError） |
| `usage` | 累加到 `run.usage`（input/output/cacheRead/cacheWrite） |
| `result` | 终态（见「终态归一」），可带 `resume_rejected` |
| `protocol_error` | 记协议错误，终态归 `protocol_error` |
| `models` | 仅 `--list-models` 使用，run 流中不出现 |

- 校验：帧 `v` 必须为 `1`（否则记 `protocol_error`）；带 `request_id` 的帧必须匹配当前请求，不匹配则忽略。未知帧类型忽略；非 JSON 行忽略（不产生事件、不致命、不计数）。

- 事件**只来自协议帧**，不从原始文本猜测；stderr 不作为模型输出。

- `execute` 的 `model` 为 `{ provider, id }`（由运行时 `provider/model` id 解析；格式不对直接失败并归 `run_failed`）；`reasoning_effort`
  仅在配置非空时发送。

- `mcp_servers` 当前固定空数组（协议预留，不做 MCP 注入）。

### 取消、超时与进程树

- 取消：先写 `cancel` 帧 → **3s** 宽限 → `SIGTERM` → **2s** 后 `SIGKILL`；Windows 用 `taskkill /T /F` 杀进程树（POSIX 按进程组发信号）。

- 超时：默认 **30 分钟**（`RUN_TIMEOUT_MS`，契约未暴露配置项）→ 走与取消相同的终止流程，终态 `timeout`。

- 子进程无法启动或 execute 帧写不进去 → `spawn_failed`；异常退出 → `exit_nonzero`；始终没有 `result` 帧 → `no_result`；未收到 `ready` 就退出 →
  `protocol_error`。

### 终态归一

### succeeded

- **`run.status`**：`succeeded`

- **`errorCode`**：null

### failed

- **`run.status`**：`failed`

- **`errorCode`**：`spawn_failed` / `exit_nonzero` / `run_failed` / `protocol_error` / `no_result` / `runtime_missing`
  / `runtime_disabled` / `executor_lost`

### cancelled

- **`run.status`**：`cancelled`

- **`errorCode`**：`cancelled`

### timeout

- **`run.status`**：`failed`（timeout 计失败）

- **`errorCode`**：`timeout`

`result` 帧的 `status` 归一：`completed`/`succeeded`/`success` → succeeded；`cancelled`/`canceled`/`aborted` → cancelled；
`timeout`/`timed_out` → timeout；其余 → failed。

<!-- prettier-ignore -->
| `errorCode` | 含义 |
| --- | --- |
| `spawn_failed` | 子进程启动失败，或 execute 帧无法写入 |
| `exit_nonzero` | 进程非零退出且没有 `result` 帧 |
| `run_failed` | `result` 帧报失败但无更具体归类；后端抛错；模型 id 格式不对 |
| `timeout` | 执行超时（run 计 `failed`） |
| `cancelled` | 用户取消（run 计 `cancelled`） |
| `protocol_error` | 协议帧错误，或未就绪就退出 |
| `no_result` | 进程结束但没有终态结果 |
| `runtime_missing` | 运行时不存在（被删） |
| `runtime_disabled` | 运行时已停用 |
| `executor_lost` | 执行器/子进程失联，租约过期被回收（run 计 `failed`；M2 起） |

- `runs` 记录 `runtime_id`、`session_id`、`error_code`、`exit_code`、`duration_ms`、`usage`（列 `usage_json`）；运行事件另存
  `run_events`（`seq` 单调递增；`payload_json` 存事件其余字段；`output` = `text` 汇总）。

- 运行时被删后 `runs.runtime_id` 置空（历史记录保留）。

### 会话与续接

- **工作流任务**（M15）：会话键是 `(taskId, agentId)`。同一任务内的后续轮次（打回重做、反馈、`turn+1`）带 `resume_session_id` 续接；**换任务即新会话**，
  跨任务上下文靠提示词里的「任务索引」+ 产物路径按需读取，不共享对话历史。

- **聊天**：首轮发完整 prompt（Instructions + 历史 + 结尾提示）；对话保存 `session_id` 后，下一轮 `execute` 带 `resume_session_id`、**只发新消息**，
  不重发整段历史。若 `result` 帧 `resume_rejected=true`，清空本地会话并用完整历史重试一次；重试仍失败按失败落库。

- 会话由 dsh profile 持久化，主进程可通过 `MULTICA_DSH_SESSION_ROOT` 指定会话目录。

### 调度

- 领取按运行时逐个进行，`claimsPerPump` 缺省取 `claimCapacity`（8）作为单次上界；实际放行由内核按智能体的 `maxConcurrent`（1–8，默认 1）
  与线程闸门判定，多出来的留队列按 `queueSeq` FIFO。脚本 run 按连接固定 1 条。

- 判定阶段（`stage.judge` 非空）的 run 权限由阶段语义决定：`run.access` 至少是 `full`（`kernel/task-effects.ts#runAccessOf`）。理由：验收要求回执给出
  `checks` 的命令与退出码，而 `workspace-write` 在 Claude Code 里是 `acceptEdits`——只能改文件，跑 `pnpm` / `pytest` 仍要审批，无审批面时被自动拒。
  任务详情展示的是 `run.access`（本轮实际值），不是智能体上配的 `permissionMode`。**M34 边界：** 判定者拿到写的权限只是为了跑核对命令，
  它的产出不参与交付（下一阶段读的是被判阶段的`output.md`，不是判定者的改动）；把评审者的写权限收回需要执行器侧「可跑命令但不可写文件」的能力位，见 Open Questions。

- 运行时不存在 / 已停用时不派发，run 直接 `failed` 并记 `runtime_missing` / `runtime_disabled`；配置引用了未注册的 `executorKey` 同样落
  `runtime_missing`（文案 `执行器插件未注册: <key>`），不新增 `errorCode`。

- `packages/host/host/src/scheduler.ts` 负责：领取（内核按 `notBefore`/`queueSeq` 决定顺序与并发窗口）、调执行器端口跑一轮、帧批量入账、回执转交内核、取消时序（abort
  → 宽限 → 强杀 → 兜底终态）；租约/超时/退避由唯一 `clock.tick` 驱动。终态后由内核产 `RUN_SUCCEEDED`/`RUN_FAILED` 的阶段流转事实；取消的 run 不推进阶段。
