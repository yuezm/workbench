---
type: spec
status: active
---

# Spec: host（宿主）与客户端桥接

> Module ids：`host`（宿主层）、`server`（装配根 + HTTP/SSE，详见 [SPEC-server.md](./SPEC-server.md)）与客户端 `bridge`。
> 索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)。**宿主是唯一有副作用的层**；浏览器只读视图、只发命令，不持有业务权威状态。

## 宿主职责

- **装配**：开库、结构兼容、校验指纹并按需重建、合并内置与用户目录插件、启动 sources/channels、挂单一定时器；无窗口与托盘。
- **store（独占写库）**：每个输入按 `viewSpec` 装载切片 → `decide` → 单事务内追加事实、应用 `project` 变更并更新投影格式指纹与已应用序号 → 提交成功才应答。
- **clock**：只挂一个定时器，按 `nextWakeAt` 到点发 `clock.tick`；页面可见性不影响定时器。`rules.replace` 提交成功后先发布事实再立即重排时钟（不主动 tick），
  新建 cron 规则无需等待其他事件即可到点触发。
- **effects**：提交后分发——新 `run.queued` 唤醒调度器；`card.*` 交通道 hub（异步、异常隔离）；事实增量批量推 SSE。
- **channels**：按注入清单启停（停用或未授权的不启动）；分发新卡/新版本与终态回写，启动补投未同步的 open 卡。
  每通道各写 `card.delivered` 并按 `(通道, 版本, 状态)` 去重（落 `cards.delivery_refs`），全部失败才回 `card.delivery_failed`；每条通道只拿自己的
  config。
- **sources**：按注入清单启停；`ctx.emit` 统一转成 `event.received`（`hops` 默认 1、`originRunId=null`）。单来源启动失败隔离记日志（供 `plugins.all`
  展示）；退出先停来源再停通道。
- **scheduler**：按运行时 `run.claim`（`capacity` ≤8，放行由 `maxConcurrent` 与线程闸门决定）；按 `executorKey` 调执行器 `run(turn)
`（配置取自智能体），回执交内核，不自行定派活目标；构造 `Turn.env` 时剔除保留键并按 run 归属工作区注入 `WORKBENCH_MAIN_BRANCH`
  （任务经任务 `projectId`、聊天经对话 `projectId`，未设置不注入，智能体/脚本自带同名键被覆盖剔除）；
  同时为每个领取的阶段运行签发连接器短期令牌并注入 `WORKBENCH_CONNECTOR_URL` / `WORKBENCH_CONNECTOR_TOKEN` /
  `WORKBENCH_CONNECTOR_TASK_ID` / `WORKBENCH_CONNECTOR_STAGE_ID` / `WORKBENCH_CONNECTOR_STATE_DIR` /
  `WORKBENCH_CONNECTOR_CLI`（连接器未装配、地址未就绪或签发失败时不注入，不拦执行；智能体/脚本自带同名键被剔除；
  run 落终态即撤销该 run 令牌）；
  运行帧按 `maxFramesPerBatch` 分批写 `run.frames` 事实，一轮结束写终态与 `message.appended`。
- **executor-registry**：只按 `runtime.executorKey` 查注入清单；未知 key 返回 `null`，调度器不 spawn，直接 `run.host_settled` 落
  `failed`（`runtime_missing`，文案带 key）。
- **线程上下文**：由内核纯函数派生（见 [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「Thread」）；宿主只供 `viewSpec` 与 `artifactsRoot`。
- **reconcile**：启动先把空窗（封顶 86400000ms）作为 `clock.tick{downtimeMs}` 补时，再做启动与定时对账：`claimed` 超租约先杀残留进程再
  `run.abandoned`；`waiting` 有 open 卡保留、无 open 卡补 `run.host_settled{cancelled}`；中断聊天轮次落错误消息。
- **进程登记归属**：`process_registry` 行带 `owner`（数据目录真路径），对账只杀 owner 一致的本实例残留进程；其它数据目录的行不动；无 `owner` 的行只清登记不杀 pid。
- **artifacts**：写事件资料与运行归档（见 [SPEC-artifacts.md](./SPEC-artifacts.md)）。
- **plugins**：用户目录发现与 manifest 校验、能力授权与启停（`plugins.settings`）、secret 用主密钥加密存 `plugin_secrets`、外部插件子进程 JSONL
  适配与失败隔离。
- **code-host（内置代码托管连接器）**：宿主内置能力（包 `@workbench/host-code-host`，非插件），统一接口提供提交变更、查询 CI 状态、
  查询合并状态、合并与合并护栏，GitHub / GitLab 各一个适配器；内存态签发、校验与撤销绑定当前 run 的短期令牌（`wbc_` 前缀）；
  合并护栏按令牌绑定任务取 `cards.byTask` 找最近一张确认卡。口径见 [SPEC-code-host-connector.md](./SPEC-code-host-connector.md)。

执行器清单由装配根注入，宿主不 import 具体插件实现；测试可注入假插件。

## 存储与进程形态

- 单进程 Node 服务，常驻与重启交给进程管理器（systemd / pm2 / docker）。
- **单实例互斥**：同一数据目录只允许一个服务实例——按数据目录真路径在系统临时目录取锁，已有活实例则启动失败（报错带持有者 pid）；
  正常退出释放，持有者已退出的残留锁按 pid 接管。锁放在数据目录外，复制数据目录不会带走锁。
- SQLite PRAGMA：`journal_mode=WAL`、`busy_timeout=5000`、`foreign_keys=ON`、`synchronous=NORMAL`；启动跑
  `PRAGMA integrity_check`，失败先备份坏库再从事实重建。
- 启动顺序固定：**开库与必要的一次性结构升级 → 存量导入（仅首次）→ 校验投影格式指纹并重建投影 → 启动组件**。
  老事实 payload 的 `normalize*` 归一必须先于指纹/DDL 变化，否则重建失败。
- 投影表与宿主私有表边界：`plugin_secrets`、`commands`（命令幂等回放）、`process_registry`（进程登记）是宿主私有表，不进 `PROJECTION_TABLES`、不被重建清空；
  `plugin_settings` 是投影表，可由 `plugins.replaced` 重建。
- 宿主兜底写入：执行器不可达、超时或取消无回执时以 `run.host_settled` 落终态，不让 run 悬空；执行器 `Turn.timeoutMs` 取 `deadlineAt - now`（与内核同一
  deadline）。
- 备份：复制 `<dataDir>/ai-workflow.db` 与 `<dataDir>/artifacts/` 即完整备份；设置页提供「导出全部事实为 JSON」。

## 客户端接口（`window.workbench`）

契约由共享 API 包定义，浏览器侧由 `@workbench/client-bridge` 实现并经 `window.workbench` 暴露，共 8 个方法：

<!-- prettier-ignore -->
| 方法 | 参数要点 | 返回 / 订阅语义 |
| --- | --- | --- |
| `dispatch` | `command`（含 `commandId`） | 唯一写入口；Promise 返回本次事实摘要与对应实体值 |
| `query` | `view` 视图 id、可选 `params` | 唯一读入口；Promise 返回对应视图切片 |
| `subscribe` | 事件回调 `handler` | 订阅事实批次与流式事件；返回取消订阅函数，同一页面只订阅一次 |
| `onNotice` | 知会回调 `handler` | 订阅服务知会（任务完成 / 运行失败等）；返回取消订阅函数 |
| `listDirs` | 可选目录路径 `path` | Promise 返回本机目录列表（路径、父级、根盘符、条目） |
| `info` | 无 | Promise 返回服务信息（版本、数据目录、默认工作目录、在线页面数等） |
| `lark` | 飞书管理动作 `action` | Promise 返回飞书连接管理结果（探测、新建 profile、设备码登录等） |
| `notify` | `title`、可选 `body` | 触发通用轻提示广播，无返回值 |

`subscribe` 回调事件 `WorkbenchEvent` 只有三种 `kind`：`facts`（事实批次，带 `seq` 与事实类型 `types`）、
`stream`（流式帧，带 `runId`、可空 `conversationId` 与帧 `event`）、`stream-end`（流结束，带 `runId` 与可空 `conversationId`）；
`notice` 不经 `subscribe` 推送，只走 `onNotice`。

- 客户端三动词为 `dispatch`（提交命令）、`query`（读视图）、`subscribe`（订阅事件流）；业务读写只走这三者（外加知会、目录浏览、服务信息、飞书连接管理与轻提示），
  不再扩张具名 RPC 方法；HTTP 映射见 [SPEC-server.md](./SPEC-server.md)「HTTP 契约」；app 自定义命令命名 `app.<id>.<action>`。
- 每个命令在服务端入口经 `protocol/validate` 校验；`commandId` 幂等与 `reject` 不缓存契约见
  [SPEC-kernel-契约与输入.md](./SPEC-kernel-契约与输入.md)「输入目录」。
- 宿主只读视图共 8 项，完整清单以协议 `HOST_VIEW_IDS`（`packages/core/protocol/src/views.ts`）为准：`runtimes.executors`、
  `runtimes.detected`、`runtimes.models`、`plugins.all`、`run.approvals`、`runtimes.default-workdir`、
  `system.dependencies`、`git.branches`；
  由装配根注入只读函数，与 DB 视图共用 `query` 动词，不读投影表、不写库、不发失效。`runtimes.workloads` 不属于宿主视图，是由 DB 投影 `runs` 现算的 DB 视图（见
  [SPEC-ai-workflow-运行时.md](./SPEC-ai-workflow-运行时.md)）。
- `system.dependencies`：现场探测 Node.js、Git、GitHub CLI，返回名称、用途、状态（`ok` / `missing` / `needs_login`）、版本、路径与修复指引；绝不回传
  token；数据形状不变，依赖页过滤消费 Node.js / Git，GitHub 连接子页与总览过滤消费 `gh`。
  `gh` 凭据按 `GH_TOKEN` > `GITHUB_TOKEN` > `gh auth token` 判定；`gh` 用途口径为「为代码托管连接器调用 GitHub API 提供凭据」。
- 读侧派生口径：
  - `tasks.executing`：存在 `queued/running/waiting` run 的任务 id 去重集合（看板「执行中」只读它）。
  - `projects.executing`：`projectIds`（存在 `queued/running/waiting` 阶段 run 或当前阶段为内置「已阻塞」的未归档任务的项目 id，升序去重）与
    `unassigned`（默认目录是否有这类任务）。
  - `kernel.seq`：事实日志最大 `seq`，客户端快照水位。

## 订阅与状态缓存（kernelStore）

- 启动顺序：**先 `subscribe` 并缓冲事件 → 再 `query('kernel.seq')` 取水位 → 回放缓冲中 `seq > 水位` 的批次**；同一页面只建一条 SSE 连接。
- facts 事件只做视图失效、不做乐观更新；组件用 `useKernelView` 或 `useKernelViewState`（`{data, error, loading}`）读视图，不轮询、不自行推导阶段或「执行中」。
- 失效规则按前缀匹配首条命中，未知事实类型兜底全量失效。特例必须排在通用前缀前且自带通用集合：例如 `run.removed`（联删 run 卡片）与
  `task.removed`（联删不挂 run 的停机卡）都要额外失效 `cards.open` / `cards.byRun`。
  `rule.fired` 失效 `rules.all` / `rules.next` / `rules.runs`（定时跳过只写该事实，跳过原因要即时刷新）。
- 流式帧 `stream` / `stream-end` 即时旁路显示，不进失效批次；同批帧已由宿主写 `run.frames` 事实，UI 不把旁路当真相源。

## 启动、关闭与生效时机

装配与启停的内部步骤与顺序见 [ARCHITECTURE-插件宿主与运行链路.md](../architecture/ARCHITECTURE-插件宿主与运行链路.md)「装配与启停顺序」；
外部可观察承诺如下：

- **启动**：同一数据目录的实例锁先于开库、装配与启动对账获取；启动对账在通道与来源启动前完成。装配全部成功后才监听 HTTP/SSE 对外服务，
  监听成功才打印 `workbench listening on …` 地址行，并把实际监听地址回填给连接器（未就绪前不向子进程注入连接器变量）；
  装配或监听失败释放实例锁并以退出码 1 结束。
- **关闭**：收到 SIGINT / SIGTERM 触发幂等优雅关闭；先关 HTTP 与 SSE 停收外部请求，再取消在跑 run（杀进程树并写取消终态，不等待回执）、
  停时钟、停来源、停通道、撤销全部连接器令牌、停事实推送并关库，最后释放实例锁。关闭总上限 10 s（`STOP_DEADLINE_MS`），超时放弃剩余清理动作直接退出；
  正常关闭、清理抛错或超时退出均以进程退出码 0 结束，避免插件遗留句柄拖住进程。
- **插件设置生效时机**：`plugin.set` 只写设置事实与 secret；端口、地址、secret 等运行期配置需重启服务生效（UI 提示「重启后生效」），不做热重启状态机。

## 错误、诊断与安全

- 内核 `reject` 与 `StoreError` 映射为统一 `{ code, message }` 信封；接口异常不回栈。UI 按 `code` 分支、按 `message` 展示。
- 结构日志写 `<dataDir>/logs/`（按天轮转、保留 7 天）：记录 `input.type`、事实数与装载+决策耗时；不记 prompt 全文与密钥。
- 权限与目录：renderer 不能传任意 `cwd`，执行目录取项目路径或默认目录，入队时折算进 run 行。
- secret 安全：AES-256-GCM 加密存 `plugin_secrets`（主密钥在 `<dataDir>/secret.key`）；不进快照、事实、日志或视图（视图只回 `secretKeys`）；
  外部插件只在授权后经启动 welcome 帧拿到 secret，不进命令行与环境变量。主密钥不可用则拒绝写入，不落明文。
- 外部插件子进程环境变量白名单：`PATH` / `SystemRoot` / `SystemDrive` / `COMSPEC` / `PATHEXT` / `TEMP` / `TMP` / `USERPROFILE` /
  `APPDATA` /
  `LOCALAPPDATA` / `HOME` / `SHELL` / `LANG` 与 `LC_*`，不继承其余 `process.env`。
- webhook 来源只绑 `127.0.0.1`，端口/路径/签名密钥必须显式配置，未配置不监听。服务端不代理外部链接（页面只放 `http(s)` 直链）。
- 数据目录权限收紧（Unix `0700`、Windows `icacls` 授当前账号与 SYSTEM）：失败只记日志不阻断启动；只挡其它系统账号，不隔离同账号进程（需隔离时用独立账号或容器）。
- 连接器安全：平台凭据（`GH_TOKEN` / `GITHUB_TOKEN` / `GITLAB_TOKEN` / `gh auth token`）只在宿主进程内解析与使用，不写库、不写日志、
  不进任务环境；任务子进程只拿本机连接器地址与绑定当前 run 的短期令牌（只放行连接器路由，重启或运行结束即失效）；
  连接器 CLI 输出与错误消息里出现的令牌和平台凭据替换为 `***`。
