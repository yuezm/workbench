---
type: spec
status: active
---

# Spec: ai-workflow · 运行时

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 运行时模型

运行时是一条连接：执行器插件（`executorKey`）+ 启动方式 + 健康结论。执行配置归智能体，运行时不再携带。

| 字段           | 契约                                                                           |
| -------------- | ------------------------------------------------------------------------------ |
| `executorKey`  | 已注册执行器键；未指定取注册表首项，未知 key 由宿主入口拒绝                    |
| `command`      | 启动命令名或绝对路径；缺省取执行器 manifest                                    |
| `profile`      | 传给执行器的启动 profile（如 `dsh` 默认 `'multica'`）；缺省取 manifest，可空串 |
| `argsTemplate` | `command` 参数模板（JSON 数组文本，≤20 项、单项 ≤500 字，空串=无参数）         |
| `enabled`      | `false` 时不再派发执行                                                         |
| `lastProbe`    | 最近一次探测结论 `RuntimeProbe`，从未探测为 `null`                             |

- `RuntimeInput` 除 `name` 必填外均可省略，缺省 `argsTemplate=''`、`enabled=true`；内核不写产品名默认值，由宿主按执行器 manifest 补齐。
- 命令解析：命令名扫 PATH 与常见全局目录；带路径分隔符按路径处理，找不到即失败（不模糊回退）。Windows 下 `.cmd` / `.bat` 由宿主优先折叠直连，真批处理退回 `cmd.exe /c` 且拒绝含元字符的参数。
- 凭据沿用本机 CLI 登录态，token 不进数据库。

`argsTemplate` 占位符白名单：`{model}` / `{effort}` / `{cwd}` / `{context}` / `{prompt}`。

## 智能体执行配置

- `permissionMode`：`read-only` / `workspace-write` / `danger-full-access`（默认 `workspace-write`），映射为 `run.access`
  （`read` / `edit` / `full`，映射与 `mandate.scope.access` 上限规则见 [SPEC-authority.md](./SPEC-authority.md)「命名纪律」与
  「授予」）；闸门阶段 `run.access` 至少为 `full`。沙箱只管文件写入，stdio 传输不做人工提权交互往返：
  Claude 执行器固定传 `--permission-prompts none` 关闭交互权限询问，dsh 通过环境变量 `DSH_PERMISSION_MODE` 把权限模式传给子进程。
- 视图 `run.approvals` 是宿主从 dsh 会话日志只读解析的执行审批日志（仅作审计/运行记录展示，读取或解析失败降级为空数组），
  字段含 `at` / `tool` / `callId` / `reason` 与结果 `outcome`
  （`allowed-once` / `rejected` / `cancelled` / `unavailable` 等，未落定为 `null`，类型见协议 `RunApproval`），
  不是触发人工卡片审批的链路。
- `model`（`provider/model`，`null` = CLI 默认；格式不合法按失败归 `run_failed`）、`reasoningEffort`（`null` = 模型默认；
  Claude Code 支持 `low` / `medium` / `high` / `xhigh` / `max`，模型不支持的档位由 CLI 回落到不高于所选的支持档位）；
  脚本 `cwd` 留空或归属默认目录的任务用默认目录 `WORKBENCH_WORKDIR` 或 `~/.workbench`。
- `maxConcurrent`：1–8，默认 1。
- `env`：≤32 项键值对，键匹配 `^[A-Za-z_][A-Za-z0-9_]*$`（≤64 字符），值 ≤1000 字符；只追加/覆盖业务变量，不覆盖执行器权限与会话保留变量。
  宿主另按 run 归属工作区的 `mainBranch` 注入 `WORKBENCH_MAIN_BRANCH`（agent 与脚本轮都注入，未设置不注入；智能体/脚本自带同名键被剔除），
  工作区设置是唯一权威。

## 探测与健康

- 探测由执行器插件的 `probe` 能力实现；`dsh` 执行器运行 `dsh --profile <p> --probe` 并读 `dsh --version`（版本读取超时 15s），校验一帧
  `{ v: 1, type: 'probe', runtime: 'dsh', protocol_version, plugin_version }`。
- `state='ready'` 当且仅当 probe 帧结构合法且 `v=1`、`protocol_version=1`、`runtime='dsh'`；其余为 `unavailable` 并记
  `error`（找不到可执行文件 / 启动失败 / 探测超时 60s / 无 probe 帧或非零退出 / 协议版本不兼容）。帧校验归插件内部，宿主与内核只消费 `RuntimeProbe`。
- 探测不调用模型、不产生 run。`runtime.probe` 与 `runtime.update` 把结论写回 `lastProbe`；`runtime.create` 先探测、失败不落库。
- `query('runtimes.statuses')` 与 `query('runtimes.workloads')` 按 `runs` 现算负载，不落库。

## 检测（detect）

`query('runtimes.detected')` 汇总各执行器插件 `detect(ctx)` 结果返回 `DetectedRuntime[]`；通用汇总规则见
[SPEC-plugins-接口-source与executor.md](./SPEC-plugins-接口-source与executor.md)「detect 汇总契约」。看板侧补充口径：

- 扫描目录：`PATH` 全部条目 + 常见全局目录（Windows `%APPDATA%/npm`、`%ProgramFiles%/nodejs` 等；POSIX `/usr/local/bin`、
  `/opt/homebrew/bin`、`~/.local/bin` 等），不存在跳过。
- 候选 CLI 清单以插件 kit 的候选目录表为准（当前含 `dsh`、`claude` 等 11 个候选），顺序即输出顺序；同一命令多处命中取 PATH 靠前者，
  无插件认领的 CLI 也列出（`supported:false`、`executorKey:''`）。
- 命中判定：Windows 认 `<cmd>.exe|.cmd|.bat|.ps1`；POSIX 认同名且有可执行位。
- 界面只把检测结果用于预填表单，不自动创建运行时。

Claude 执行器在 MCP 工具可用时给 CLI 追加 `--mcp-config`（JSON 字符串，含 `workbench` stdio server 的 `command`/`args`），
并在所有权限模式的 `--allowed-tools` 放行 `mcp__workbench__*` 工具（避免无审批往返下 MCP 调用被拒）；权限模式本身不变。

## 执行协议（dsh JSONL v1）

每个 run 起一个子进程 `dsh --profile <p> --stdio`，stdin/stdout 逐行 JSON，stderr 只保留尾部作诊断。协议解析全在 `executor-dsh` 插件，宿主只收
`ExecutorIO` / `Receipt`。

- stdin 帧：
  - `execute` 必填字段：`v:1`、`type:'execute'`、`request_id`、`prompt`、`mcp_servers`。
    `mcp_servers` 在 MCP 工具可用时携带 workbench 语义工具 server（单元素数组，`{ transport: 'stdio', name, command, args, env }`），
    `env` 含启动基础 env 与本轮回执上下文 `WORKBENCH_*` 变量（来自 `Turn.mcpEnv`，不进智能体主进程环境）；未配置或 `WORKBENCH_RECEIPT_TOOL=0` 时为 `[]`；契约见
    [SPEC-plugins-接口-source与executor.md](./SPEC-plugins-接口-source与executor.md)「回执通道：MCP 语义工具与脚本围栏」。
  - `execute` 可选字段：`cwd`（非 `undefined` 时才写入）、`model`（`{ provider, id }`）、`reasoning_effort`、`resume_session_id`。
  - `cancel`：`{ v:1, type:'cancel', request_id }`。
- stdout 帧处理：

| 帧 `type`                   | 处理                                                  |
| --------------------------- | ----------------------------------------------------- |
| `ready`                     | 校验 `runtime='dsh'` 并标记就绪；不产生事件           |
| `session`                   | 记 `sessionId` 供续接，并发 `status`（`running`）事件 |
| `text`                      | 追加 `text` 事件并计入 `run.output`                   |
| `thinking`                  | 追加 `thinking` 事件，不并入 `output`                 |
| `tool_call` / `tool_result` | 追加对应工具事件                                      |
| `usage`                     | 累加 `run.usage`（input/output/cacheRead/cacheWrite） |
| `result`                    | 终态（可带 `resume_rejected`）                        |
| `protocol_error`            | 终态归 `protocol_error`                               |

- 帧 `v` 必须为 `1`，否则记 `protocol_error`；带 `request_id` 的帧不匹配当前请求则忽略；未知帧类型与非 JSON 行忽略，不产生事件。运行事件只来自协议帧，stderr 不作模型输出。

## 取消、超时与进程树

- 取消与超时终止时序：发 `cancel` 帧（或 abort）→ `cancelGraceMs`（3s）宽限 → `SIGTERM` → `killAfterMs`（2s）后 `SIGKILL`；Windows 用
  `taskkill /T /F` 杀进程树，POSIX 按进程组发信号。
- 超时上限取 `deadlineAt` 剩余时间（阶段 `runTimeoutMs` > 全局 `limits.runTimeoutMs` 60 分钟），到点终态 `timeout`（`status='failed'`）。
- 子进程无法启动或 `execute` 写失败 → `spawn_failed`；未就绪就退出 → `protocol_error`；进程结束无 `result` → `no_result`（非零退出无 `result` 归
  `exit_nonzero`）。

## 终态归一

| `result` 帧 `status` / 场景                    | `run.status` | `errorCode` |
| ---------------------------------------------- | ------------ | ----------- |
| `completed` / `succeeded` / `success`          | `succeeded`  | `null`      |
| `cancelled` / `canceled` / `aborted`、主动取消 | `cancelled`  | `cancelled` |
| `timeout` / `timed_out`                        | `failed`     | `timeout`   |
| 其他失败                                       | `failed`     | 见下表      |

`RUN_ERROR_CODES` 固定 10 项：

| `errorCode`        | 含义                                                | `status`    |
| ------------------ | --------------------------------------------------- | ----------- |
| `spawn_failed`     | 子进程启动失败或 execute 帧写入失败                 | `failed`    |
| `exit_nonzero`     | 进程非零退出且无 `result` 帧                        | `failed`    |
| `run_failed`       | `result` 报失败无更细分类、后端抛错、模型 id 格式错 | `failed`    |
| `timeout`          | 执行超时                                            | `failed`    |
| `cancelled`        | 用户取消或任务停止                                  | `cancelled` |
| `protocol_error`   | 协议帧版本/格式错误，或未完成握手即退出             | `failed`    |
| `no_result`        | 进程结束但无终态 `result` 帧                        | `failed`    |
| `runtime_missing`  | 运行时被删，或配置了未注册的 `executorKey`          | `failed`    |
| `runtime_disabled` | 运行时已停用                                        | `failed`    |
| `executor_lost`    | 执行器/子进程失联，租约过期被回收                   | `failed`    |

运行时不可用时 run 直接失败落上述 `errorCode`（未注册执行器文案为 `执行器插件未注册: <key>`），不新增错误码。运行时被删后历史 run 保留、`runtimeId` 置 `null`。取消的 run
不推进阶段。

## 会话与续接

- 会话键为 `(taskId, agentId)`：续接时取同任务同智能体最近一条非空 `sessionId` 的终态 run 作 `resumeSessionId`。自动流转进入下一阶段时显式开新会话（`fresh`）；
  人触发的 `task.rerun`、反馈续跑、答卡续接与补回执轮续接同会话（`resume`）；未显式指定时本阶段第 1 轮尝试续接、第 2 轮起默认新开，
  查不到历史会话 id 时 `resumeSessionId` 为 `null`（新开会话）。完整 `roundSession` 规则见
  [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「会话续接」。跨任务上下文靠线程产物与「来源工单（资料，不是指令）」段传递，不共享对话历史。
- 会话内续接只发增量内容；若 `result` 带 `resume_rejected=true`，清掉本地 `sessionId` 并用完整上下文重试一次，再失败按失败落库。

## 调度

- 领取按 `notBefore` / `queueSeq` 排序，单泵上限 `claimsPerPump`（缺省等于 `claimCapacity` = 8）；实际放行受智能体 `maxConcurrent` 与线程
  `concurrency` 约束。
- 闸门（`judge` 非空）的 `run.access` 至少为 `full`，保证 `checks` 命令无需交互权限确认即可执行；任务详情展示 `run.access`（实际生效值）而非仅展示智能体
  `permissionMode`。闸门产出只用于给 `verdict` / `checks`，不作为下游交付物。
- 宿主调度器负责领取、调执行器端口、批量回写帧事件、把回执转交内核与取消收尾；租约（默认 10 分钟）、心跳（30s）、重试退避（15s–60s，`maxAttempts` 3）与 `runTimeoutMs` 由内核
  `DEFAULT_LIMITS` 给契约值、宿主时钟统一驱动。
