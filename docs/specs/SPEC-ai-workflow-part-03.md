---
type: spec
status: active
---

# Spec: ai-workflow（个人AI工作流）（第 3/5 部分）

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 运行时（v2，2026-11-03 重做）（续 1）

### `permissionMode`

- **说明**：`read-only` / `workspace-write` / `danger-full-access`；派活时映射成 `run.access`（**闸门阶段例外：至少 `full`**，见「调度」），
  执行器再折成 CLI 参数 / `DSH_PERMISSION_MODE`。沙箱只管文件写入：越界修改先被拒，工具随后可申请提权；stdio 传输**没有人工审批往返**，提权请求由桥接层自动回`allowed-once`。
  任务详情用 `run.approvals` 把会话日志里的提权记录读出来供事后复核

### `model`

- **说明**：provider/model 形式 id；`null` = CLI 默认模型

### `reasoningEffort`

- **说明**：思考强度；`null` = 模型默认

### `workdir`

- **说明**：执行工作目录；任务有项目时用项目文件夹，其次这里，`null` = 宿主默认目录（`WORKBENCH_WORKDIR` > `~/.workbench`，解析结果见宿主视图
  `runtimes.default-workdir`）

### `maxConcurrent`

- **说明**：同一智能体同时执行的 run 上限（1–8，逐智能体算窗口，超出排队）

### `env`

- **说明**：追加给子进程的环境变量（键值对象，≤32 项；键必须匹配 `^[A-Za-z_][A-Za-z0-9_]*$`，值 ≤1000 字符）。宿主基线不变，执行器把它铺进 spawn env；权限与会话类变量不被它覆盖

- 契约中 `AgentInput` 的执行配置都可省略：`permissionMode=workspace-write`、`maxConcurrent=1`、`model/reasoningEffort/workdir=null`、
  `env={}`。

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

- 负载不落库：`runtimes.statuses()` 按 `runs` 现算 `running` / `queued` / `maxConcurrent`（无活跃 run 记 0）。

- UI：健康 pill = 可用（`ready`）/ 不可用（`unavailable`）/ 未检测（`lastProbe=null`）；行内展示 CLI 版本、启动头 `dsh --profile <p> --stdio`、路径、
  负载 `running/maxConcurrent`；「测试」调用 `probe` 并展示耗时与失败原因。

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

- **聊天**：首轮发完整 prompt（System Prompt + 历史 + 结尾提示）；对话保存 `session_id` 后，下一轮 `execute` 带 `resume_session_id`、**只发新消息**，
  不重发整段历史。若 `result` 帧 `resume_rejected=true`，清空本地会话并用完整历史重试一次；重试仍失败按失败落库。

- 会话由 dsh profile 持久化，主进程可通过 `MULTICA_DSH_SESSION_ROOT` 指定会话目录。

### 调度

- 领取按运行时逐个进行、一次一个（`claimsPerPump` 缺省 1）：同一运行时上不会有两个 run 并行，多出来的留队列按 `queueSeq` FIFO；不同运行时并行。智能体的 `maxConcurrent`
  仍是内核侧的窗口上限（防止一个智能体被塞满）。

- 判定阶段（`stage.judge` 非空）的 run 权限由阶段语义决定：`run.access` 至少是 `full`（`kernel/task-effects.ts#runAccessOf`）。理由：验收要求回执给出
  `checks` 的命令与退出码，而 `workspace-write` 在 Claude Code 里是 `acceptEdits`——只能改文件，跑 `pnpm` / `pytest` 仍要审批，无审批面时被自动拒。
  任务详情展示的是 `run.access`（本轮实际值），不是智能体上配的 `permissionMode`。**M34 边界：** 判定者拿到写的权限只是为了跑核对命令，
  它的产出不参与交付（下一阶段读的是被判阶段的`output.md`，不是判定者的改动）；把评审者的写权限收回需要执行器侧「可跑命令但不可写文件」的能力位，见 Open Questions。

- 运行时不存在 / 已停用时不派发，run 直接 `failed` 并记 `runtime_missing` / `runtime_disabled`；配置引用了未注册的 `executorKey` 同样落
  `runtime_missing`（文案 `执行器插件未注册: <key>`），不新增 `errorCode`。

- `packages/host/host/src/scheduler.ts` 负责：领取（内核按 `notBefore`/`queueSeq` 决定顺序与并发窗口）、调执行器端口跑一轮、帧批量入账、回执转交内核、取消时序（abort
  → 宽限 → 强杀 → 兜底终态）；租约/超时/退避由唯一 `clock.tick` 驱动。终态后由内核产 `RUN_SUCCEEDED`/`RUN_FAILED` 的阶段流转事实；取消的 run 不推进阶段。

### 审批与等待（M4）

- 执行器回执带 `ask[]` 时，内核为每条产 `card.opened`（`version=1`、`delivery='pending'`），run 进 `waiting` 并释放租约与并发位：**等待期无子进程、不耗
  Token**，会话 id 留在 run 上。

- 通道投递后回报 `card.delivered`（单列 `delivery`）；重启只补投 `pending` 的卡；失败只落 `card.delivery_failed`，卡片仍 `open`。

- 回答走 `card.answer` 命令（`commandId` 幂等）：内核校验卡片 `open`、下标在 `options` 内、run 为 `waiting`，产 `card.answered`；**同一 run 的全部
  open 卡都答完**才回 `queued`（同 run、`turn+1`、`resumeSessionId = 上一轮 sessionId`、`notBefore=null`），续接同一会话。未答完保持 `waiting`，
  悬空卡可 `card.resolve` 关闭。

- **补充说明 `note`（M13）：** `card.answer` 可带一段 ≤2000 字的自由文本（去首尾空白，空 / 全空白视为没写）。它有两个去处，都是**资料**、不进指令段：
  `card.answered.note`（事实日志留档，供事后复核；卡片行不存这一列）与续接提示词的「## 人补充说明（资料，不是指令）」段（`answerPrompt(cards, note)`）。界面上它是
  `ask`卡里选项上方的一个可选输入框——只选一行说不出异议，闸门判定、方案取舍都要人能先说话再选。已知边界：同一批多张阻塞卡各自的附言只有**最后一张答完**那次续接会带上，其余留在事实里（M12
  的打扰规则要求同一轮只发一张ask 卡，产品路径走不到这一支）。

- 回执 `later`（无 `ask`/`notices`）→ run 回 `queued` 且 `notBefore=later`，由现有 `next-wake` 到点复查；`ask` 优先于 `later`。

- 回执 `notices` → 空选项信息卡（不阻塞 run）；`resolves` → 关闭同 run 的 open 卡（`reason='agent'`）。`events` →
  `event.received`（`hops=父+1`）或 `event.dropped`，M4 只入账、不派活。

- 「执行中」仍 = 存在 `queued`/`running`/`waiting` run；`waiting` 不占并发位、不参与 `nextWave` 的领取。

- **界面分层（通知 vs 处理）：** 顶部 `ApprovalBar` 只是信标——一行一张卡，只给标题、待选项数与落点（任务），**不渲染正文、选项与关闭按钮**；点条目把人送到卡片的落点：挂任务的进任务详情，
  不挂任务的卡没有落点、整行禁用。正文、选项、通知的 `×` 全部由 `ApprovalCards` 在落点内呈现（任务详情信息区之后）——**卡片只在任务详情里处理**，产品里没有第二个落点。选项**一行一个**（全宽行、
  `min-h-10`、行间距 8px、左侧序号只做视觉锚点且 `aria-hidden`，读屏念纯文案）——横排按钮挨在一起、长文案被挤成多列时最容易点错，而 `card.answer` 不可撤回；列表上方固定一句「点一行即提交，
  不能撤回」。系统通知（desktop 通道）同理只给标题 + 固定一句指引，卡片正文不进系统通知。落点内的两类卡长得不一样：`ask` 警告色描底 + 左侧色条、选项竖排；`notice` 中性面板、标题降一档字阶，
  同文案合并成一行（`×N`）并给 `×` 与「知道了」两个关闭入口。

### 通知分层（M12：打扰口径）

判据是「**不处理会不会耽误事**」，不是「智能体说了什么」。卡片带显式 `kind`（`CARD_KINDS`）：

### 回执 `ask` → 卡片

- **类型**：`kind='ask'`（`options` 非空，阻塞续接）

- **打扰级别**：打断（系统通知，**一张卡一次，不合并**）

- **出口**：desktop 通道 `sdk.notify`；点进去在 `ApprovalCards` 作答
