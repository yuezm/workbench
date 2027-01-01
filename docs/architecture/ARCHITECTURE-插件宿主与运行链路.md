---
type: explanation
status: active
---

# 架构：内核 + 插件 · 插件、宿主与运行链路

> 返回 [ARCHITECTURE.md](./ARCHITECTURE.md)

## 插件

四类插件统一目录与 manifest：

- **`source`**：把外部世界变成事件（manual、app 事件、Webhook、文件变化等）。接口 `start(ctx) → stop`。
- **`executor`**：协议适配，负责怎么调起并读回一轮，无状态、不是派活目标。内置 `dsh`、`claude`、`hermes`、`command`、`remote`
  （唯一清单与各执行器能力声明见 [SPEC-plugins-内置与扩展.md](../specs/SPEC-plugins-内置与扩展.md)「内置插件清单」）。
  `ExecutorPlugin` 接口中 `run(ctx, turn, io)` 为必填，`probe` / `models` / `detect` 为可选能力方法
  （签名与契约见 [SPEC-plugins-接口-source与executor.md](../specs/SPEC-plugins-接口-source与executor.md)「executor」）。
- **`channel`**：把卡片送到人面前并接回答案。内置应用内卡片（内置通道）、桌面通知、Webhook（单向出站）、飞书（经本机 `lark-cli`，
  只推需要拍板的卡）。
- **`app`**：界面插件，内置 `ai-workflow`，契约 `AppPlugin`（见
  [SPEC-plugins-接口-channel与app.md](../specs/SPEC-plugins-接口-channel与app.md)「app」）。

内部结构与装配方式：

- 定时（cron）不单独做 source 插件：规则里的 cron 由内核 `clock.tick` 派生事实；交付流水线是规则 + 智能体 + 项目配置的组合，不是新插件类型。
- 依赖边界（插件不互引、副作用只经 `@workbench/capabilities`）作为编码纪律维护，见 [RULE-coding.md](../rules/RULE-coding.md)。
- 注册表（`@workbench/plugins-registry`）是唯一静态注册点，数组顺序即 UI 下拉与 `detect` 顺序。宿主 `executor-registry` 只按
  `runtime.executorKey` 查注入清单，不 import 具体插件；未知 key 由宿主调度器兜底落 `failed` 终态，错误码取 `runtime_missing`
  （与 `remote` 未注入传输时的失败收口共用同一错误码，细则见 [SPEC-host.md](../specs/SPEC-host.md)「宿主职责」与
  [SPEC-plugins-内置与扩展.md](../specs/SPEC-plugins-内置与扩展.md)「内置插件清单」）。
- 内置插件编译期注册；用户目录外部插件（`source` / `channel`）以独立子进程 + JSONL 帧运行，宿主按能力授权下发 config / secret 并过滤环境变量。
- 代码托管连接器不是插件：它是宿主内置能力（包 `@workbench/host-code-host`，规格见
  [SPEC-code-host-connector.md](../specs/SPEC-code-host-connector.md)），由装配层创建连接器服务与令牌签发源，`api-http` 把五条连接器路由
  转交给它；任务子进程经 `WORKBENCH_CONNECTOR_*` 环境变量与连接器 CLI 调用，平台凭据只在宿主内解析与使用。
  「等CI」与「合代码」跨轮状态落在数据目录下 `connector-state/`（`WORKBENCH_CONNECTOR_STATE_DIR`）；连接器卡片常量与阶段说明
  由连接器能力导出（不在协议包，内核不依赖具体产品名与阶段文案）。

### 对象分层

<!-- prettier-ignore -->
| 层 | 是什么 | 例子 | 改它要写代码吗 |
| --- | --- | --- | --- |
| 代码层 | 内核、宿主、插件 | `kernel`、`host`、执行器插件、看板 app | 是 |
| 配置层 | 用户创建、事实记录的领域数据 | 智能体、运行时、工作流/阶段、规则 | 否，设置里改 |
| 状态层 | 系统产生的运行数据 | 任务、run、卡片、消息 | 否，自动产生 |

智能体与运行时是配置层（没有自己的行为代码），运行时里的 `executorKey` 才指向代码层执行器插件。
看板是代码层 app，只读 `tasks.byWorkflow`、发 `task.move` 等命令并渲染；能不能流转由内核决定。

## 宿主与客户端

- **host**：唯一有副作用的层——开库、重建、装配插件、对账租约、单定时器、spawn 子进程、发通知。`server` 只做装配、传输、鉴权与进程生命周期。
- **传输**：客户端桥接口（`window.workbench` / `@workbench/client-bridge`）提供 `dispatch`、`query`、`subscribe` 三个方法；
  映射到 HTTP 时，`packages/core/protocol/src/http.ts` 的 `API_PATHS` 定义的是 `dispatch`（POST）、`query`（POST）两个动词路由
  与 SSE 事件流 GET 路由 `events`（`/api/events`），另有 `health`、`session`、`lark`、`notify`、`dirs` 等具名路由。
  `subscribe` 是客户端桥接方法而非 HTTP 路由（信封、鉴权与具名路由契约见 [SPEC-server.md](../specs/SPEC-server.md)「HTTP 契约」）。
- **客户端**：`kernelStore` 先订阅后快照、按 `seq` 续传并失效重取（启动握手顺序见 [SPEC-host.md](../specs/SPEC-host.md)
  「订阅与状态缓存（kernelStore）」）；只持有交互态（草稿、计时器、拖拽），不计算「执行中」。
- **运行帧**：执行器帧实时旁路给界面显示，同时按批写 `run.frames` 事实，`run_events` 可重建（分批上限见
  [SPEC-kernel-事实目录.md](../specs/SPEC-kernel-事实目录.md)「运行与卡片」与 [SPEC-host.md](../specs/SPEC-host.md)「宿主职责」）。
- **Windows `.cmd` / `.bat` 两条 spawn 路径**（外部承诺见
  [SPEC-plugins-接口-source与executor.md](../specs/SPEC-plugins-接口-source与executor.md)「接口」与
  [SPEC-plugins-接口-channel与app.md](../specs/SPEC-plugins-接口-channel与app.md)「接口」）：
  - 宿主通用 spawn（`packages/host/host/src/process.ts`）：垫片解析规则在 `@workbench/plugins-kit/cmd-shim`（纯函数）。支持折 `node` + JS 脚本、
    纯 `.exe` 及带安全固定参数前缀的 `.exe`（如 `claude.cmd`、`hermes.cmd`）；同时接管 `cmd.exe /c x.cmd`，真批处理回退 `cmd.exe /c`（`shell: false`）
    并拒绝含 cmd 元字符的参数。`.ps1` 由宿主包装为 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File`（`shell: false`）。
  - `command` 执行器（`packages/plugins/executor-command/src/run.ts`）：不走 `shell: true`；参数模板 `argsTemplate` 展开后含 `{prompt}`
    的 `.cmd`/`.bat` 直接判失败（批处理会被 `cmd.exe` 二次解析参数）；其余用 `cmd.exe /c` + 独立 argv（`shell: false`）启动，
    提示词缺省经 stdin 传给第一步（细则见
    [SPEC-plugins-接口-source与executor.md](../specs/SPEC-plugins-接口-source与executor.md)「回执通道：MCP 语义工具与脚本围栏」，
    参数展开见 [SPEC-ai-workflow-运行时.md](../specs/SPEC-ai-workflow-运行时.md)「运行时模型」）。

## 一次运行的完整链路

内核只处理输入（`Input = Command | HostInput`）并返回事实草稿；宿主负责把事实与投影同事务落库、提交 `run.claim` / `run.receipt`
等 HostInput，以及调用执行器和把卡片交给通道。下图区分了输入名与事实名：

```mermaid
sequenceDiagram
  participant S as Source / UI
  participant H as Host 与装配根
  participant K as Kernel decide
  participant E as Executor 插件
  participant C as Channel 插件

  S->>H: 外部事件 或 用户命令 dispatch
  H->>K: decide(view, Input, now, env)
  K-->>H: facts（如 event.received / task.created / run.queued）
  H->>H: store 同事务落 facts 与投影
  H->>E: afterCommit 后按窗口提交 run.claim 并调 run
  E-->>H: 返回 Receipt（内核入口为 HostInput run.receipt）
  H->>K: decide(view, run.receipt, now, env)
  K-->>H: facts（如 run.succeeded / card.opened）
  alt 需要拍板
    H->>C: 投递已落库事实对应的 open 卡
    C-->>S: 人作答后 UI 调桥接口 dispatch
    S->>H: dispatch(card.answer)（Command）
    H->>K: decide(view, card.answer, now, env)
    K-->>H: facts（card.answered + run.queued 等；带去向选项先结算等待 run 再按去向动任务）
  else 跑完
    H->>H: 落 run.succeeded 与阶段流转事实
  end
  opt 脚本轮回执 only later
    H->>K: decide(view, run.receipt, now, env)
    K-->>H: facts（run.queued，notBefore=later，脚本保留原 prompt 不续接）
  end
  H-->>S: SSE 事件流推送事实与视图失效通知
```

## 数据

- 单一 `ai-workflow.db`：`facts`（只追加）+ 投影表。投影表清单与字段以 `PROJECTION_TABLES` 和 schema 定义为准；
  事实 payload 与业务效果目录见 [SPEC-kernel-事实目录.md](../specs/SPEC-kernel-事实目录.md)。
- `project(fact) → Change[]` 是纯函数，实时写入与重建走同一条投影路径。启动时 `projection_meta.format` 不匹配或 `seq` 落后，
  在同一事务内从 `facts` 全量重建；不写多步手写迁移。表结构变更前必须先有旧事实 payload 的 `normalize*` 归一。
- `snapshot.imported` 用于早期存量数据导入（无 `cause` 的导入根）；此后日志即唯一权威。
- 组织：`apps/{server,web}` 是可启动壳，`packages/{core,host,api,plugins,bundle,client,contract,sdk}/<包>` 是能力与装配。
  服务端是产品本体，没有 Web 产物照常起（`/` 返回纯 API 说明）；依赖方向由 `scripts/check/packages.mjs` 守，
  包路径由 `scripts/build/gen-workspace-paths.mjs` 守。

## 装配与启停顺序

外部行为承诺见 [SPEC-host.md](../specs/SPEC-host.md)「启动、关闭与生效时机」与 [SPEC-server.md](../specs/SPEC-server.md)「装配与退出顺序」。
代码锚点：

- `apps/server/src/lifecycle.ts`：进程入口、实例锁、HTTP 生命周期与总超时；监听成功后把实际地址回填给连接器。
- `packages/bundle/base/src/index.ts`：`createWorkbench` 装配与 `shutdown` 清理（含连接器服务与令牌签发源、退出撤销全部令牌）。
- `packages/bundle/base/src/connector-wiring.ts`：把连接器令牌签发/撤销接到调度器的环境变量来源（地址未就绪时不签发）。
- `packages/host/code-host/`：`@workbench/host-code-host` 连接器服务、GitHub / GitLab 适配器、令牌与连接器 CLI 入口。
- `packages/api/http/src/http.ts`：`closeServer` 关连接逻辑；连接器路由只认连接器令牌。

### 启动顺序

1. `lifecycle.ts`：读配置与解析 Web 目录（非回环无 token 抛 `ConfigError`）→ `acquireInstanceLock` 取实例锁（早于对账）→ 建事件流。
2. `bundle/base` `createWorkbench`：
   - 创建数据目录并收紧 ACL → 回填缺失 `output.md` → `openDatabase` 开库（结构与完整性检查）→ `createStore`。
   - `importLegacyIfNeeded` 导入存量（仅首次）→ `store.ensureProjection()`（指纹不符或落后则重建）→ `store.ensureBuiltinStages()` 补内置阶段。
   - 建会话根目录、解析默认工作目录，构造 `sdkHost`、执行器注册表、secret 加密与 `plugin_secrets`、网络能力。
   - 发现用户目录插件并与内置合并 catalog，解析通道/来源条目；建 `process_registry` 并执行启动对账 `reconcile`（含 `downtimeMs` 补时）。
   - 构造 `feed`、`effects`、`channels` 并 `channels.startAll()`（补投未同步 open 卡）；再 `sources.startAll()`。
   - 构造 `clock`、`scheduler`、宿主视图解析、`createCommandRouter` 与飞书管理面；创建连接器服务与令牌签发源（令牌签发接调度器、
     `cardsOfTask` 接 `cards.byTask`），最后 `scheduler.wake()` 唤醒遗留 `queued` run、`clock.start()`。
3. `lifecycle.ts`：`createWorkbench` 成功后 `startWebServer` 监听 HTTP/SSE（此时才对外收请求）→ 回填连接器地址（`setConnectorUrl`）→
   打印监听地址行 → 挂 SIGINT/SIGTERM。任一步骤抛错释放实例锁并向上抛（入口记退出码 1）。

### 退出顺序（SIGINT / SIGTERM，幂等）

`runServerEntry.stop` 用宿主常量 `STOP_DEADLINE_MS` 限定停机总 deadline 包裹 `server.stop()`（外部承诺的关闭总上限见
[SPEC-server.md](../specs/SPEC-server.md)「装配与退出顺序」与 [SPEC-host.md](../specs/SPEC-host.md)「启动、关闭与生效时机」）；
超时或清理异常不中止清理本身，只记录后继续走向出口 `process.exit(0)`：

1. `server.stop()`：并行发起 `web.close()`（`closeServer` 停收新连接、周期清扫空闲连接，由常量 `CLOSE_GRACE_MS` 控制宽限期，
   到期强制断开所有连接）与 `events.close()`（显式关闭全部 SSE，否则 `server.close()` 等长连接会死锁），再 `await` HTTP 关闭完成。
2. `workbench.shutdown()`（`bundle/base`）：先 `scheduler.cancelAll()`（杀进程树写取消终态）与 `clock.stop()`，
   再依次 `sources.stopAll()` → `channels.stopAll()` → 撤销全部连接器令牌 → `feed.stop()` → `db.close()`。
3. `finally` 释放实例锁 `lock.release()`；外层到点或完成后显式 `process.exit(0)`，防插件残留句柄吊住进程。

## 关键决策

- **内核与 server 同进程**：单机自用，HTTP 只做传输；保留 `decide` 纯函数以便未来拆进程。
- **规则存 DB 事实**：UI 编辑、事实记录，`rules.json` 只作导入导出，避免文件与 DB 双真相源。
- **插件隔离**：内置插件进程内调用保类型安全与效率；外部第三方插件走独立子进程 + JSONL 隔离。
- **语义事实 + 计算投影**：事实可读可审，重建为 O(事实数) fold；规模可控，不存 DB diff。
- **聊天共用 run 生命周期**（`purpose='chat'`）：避免重复执行引擎；界面无聊天入口，仅保留给历史数据与重建。

## 语义回执工具的进程与文件边界

- **MCP server 本体在宿主层**：`packages/host/host/src/mcp-server.ts` 与纯契约 `packages/plugins/kit/src/mcp-tools.ts`，
  由 `vite.server.config.mts` 的 `buildMcpServerBundle` 经 `scripts/build/mcp-server-entry.mjs` 打包为单文件
  `out/server/workbench-mcp-server.cjs`，内联校验逻辑、不手抄 schema。
- **全局只声明启动命令**：服务启动时 `global-mcp.ts` 把 `command`/`args` 合并进 `~/.claude.json` 与 `~/.codex/config.toml`（不注入 env）。
- **run 上下文随 MCP 配置下发**：`scheduler.ts` 把 4 个 `WORKBENCH_*` 键（含暂存文件绝对路径与本轮工具白名单）写入 `Turn.mcpEnv`（不进 `Turn.env`）；
  执行器只把它们放进回执 MCP server 配置的 `env`，智能体主进程环境保持干净，避免测试子进程继承 `WORKBENCH_*` 误判为托管会话。
- **执行器只做配置透传**：Claude 插件拼 `--mcp-config` 与 `--allowed-tools`；dsh / hermes 插件只把 `turn.mcpEnv` 放进各自的
  MCP 配置结构，插件包本身不 import `node:fs`、不读写暂存文件、不解析回执。
- **提交点唯一**：暂存文件只在 run 返回 `succeeded` 时由调度器读入并用 `applyReceiptFields` 合并进 `Receipt`，
  随后走原有 `run.receipt` 命令一次事务提交（幂等、租约、`ask` 挂起与 `hops` 规则全部复用内核原逻辑）；其它终态与异常路径只删文件不合并。

## 连接器 CLI 的进程与文件边界

- **单文件产物**：`vite.server.config.mts` 与 `scripts/build/code-host-cli.mjs` 把连接器 CLI 打包为
  `out/server/workbench-code-host.cjs`（只外置 `node:*`），与服务入口同目录，随 `pnpm build` 产出。
- **路径注入**：装配层把该产物绝对路径交给令牌签发源（可用 `WorkbenchOptions.connectorCliPath` 覆盖，测试可指向临时构建产物），
  调度器写入 `Turn.env.WORKBENCH_CONNECTOR_CLI`；智能体指令引用 `$WORKBENCH_CONNECTOR_CLI` 而不硬编码仓库相对路径，
  脚本阶段步骤 `args` 是字面 argv，由工作流配置写实际路径。
- **调用边界**：CLI 只认 `WORKBENCH_CONNECTOR_URL` 与 `WORKBENCH_CONNECTOR_TOKEN`（绑定当前 run 的短期令牌，经 `Authorization` 头传递），
  不读平台凭据、不直连平台接口；平台调用全部回到宿主连接器服务，由宿主解析凭据并脱敏输出。
