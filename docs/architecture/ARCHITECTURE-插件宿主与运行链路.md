---
type: explanation
status: active
---

# 架构：内核 + 插件 · 插件、宿主与运行链路

> 返回 [ARCHITECTURE.md](./ARCHITECTURE.md)

## 插件

四类插件统一目录与 manifest：

- **`source`**：把外部世界变成事件（manual、app 事件、Webhook、文件变化等）。接口 `start(ctx) → stop`。
- **`executor`**：协议适配，负责怎么调起并读回一轮，无状态、不是派活目标。内置 `dsh`、`claude`、`hermes`、`command`。
  接口 `probe` / `models` / `detect(ctx)` / `run(ctx, turn, io)`。
- **`channel`**：把卡片送到人面前并接回答案。内置应用内卡片（默认）、桌面通知、Webhook（单向出站）、飞书（经本机 `lark-cli`，只推需要拍板的卡）。
- **`app`**：界面插件，内置 `ai-workflow`，契约 `AppPlugin`（见
  [SPEC-plugins-接口-channel与app.md](../specs/SPEC-plugins-接口-channel与app.md)「app」）。

内部结构与装配方式：

- 定时（cron）不单独做 source 插件：规则里的 cron 由内核 `clock.tick` 派生事实；交付流水线是规则 + 智能体 + 项目配置的组合，不是新插件类型。
- 依赖边界（插件不互引、副作用只经 `@workbench/capabilities`）作为编码纪律维护，见 [RULE-coding.md](../rules/RULE-coding.md)。
- 注册表（`@workbench/plugins-registry`）是唯一静态注册点，数组顺序即 UI 下拉与 `detect` 顺序。宿主 `executor-registry` 只按
  `runtime.executorKey` 查注入清单，不 import 具体插件；未知 key 的兜底行为见 [SPEC-host.md](../specs/SPEC-host.md)
  （落 `failed` 终态、`runtime_missing`）。
- 内置插件编译期注册；用户目录外部插件（`source` / `channel`）以独立子进程 + JSONL 帧运行，宿主按能力授权下发 config / secret 并过滤环境变量。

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
- **传输**：三个动词 `dispatch` / `query` / `subscribe`（`protocol/http.ts` 的 `API_PATHS`），走同源 HTTP + SSE；浏览器唯一传输实现是
  `@workbench/client-bridge`（信封与错误形状见 `SPEC-server`）。
- **客户端**：`kernelStore` 先订阅后快照、按 `seq` 续传并失效重取（启动握手顺序见 `SPEC-host`）；只持有交互态（草稿、计时器、拖拽），不计算「执行中」。
- **运行帧**：执行器帧实时旁路给界面显示，同时按批写 `run.frames` 事实，`run_events` 可重建（分批上限见 `SPEC-kernel` 与 `SPEC-host`）。
- **Windows `.cmd` / `.bat` 两条 spawn 路径**（外部承诺见 channel 接口与 source/executor 接口 SPEC）：
  - 宿主通用 spawn（`packages/host/host/src/process.ts`）：垫片文本解析出引号包裹的 JS 脚本绝对路径时，折回 `node` + 脚本路径 + 原 args
    并以 `shell: false` 启动（不经 `cmd.exe`）；解析失败退回 `shell: true`。
  - `command` 执行器（`packages/plugins/executor-command/src/run.ts`）：不走 `shell: true`；含 `{prompt}` 的 `.cmd`/`.bat` 直接判失败；
    其余用 `cmd.exe /c` + 独立 argv（`shell: false`）启动。

## 一次运行的完整链路

```mermaid
sequenceDiagram
  participant S as source / UI
  participant H as host
  participant K as kernel
  participant E as executor 插件
  participant C as channel 插件
  S->>H: 事件（或用户命令）
  H->>K: decide(view, input, now, env)
  K-->>H: facts（含 run.queued）
  H->>K: commit（事实 + 投影同一事务）
  H->>E: afterCommit：有新活
  E->>K: run.claim（领租约）
  E->>E: spawn / 调 CLI / 读回执
  E->>H: run.receipt（含 ask/events/usage）
  H->>K: decide → facts
  alt 需要拍板
    K-->>C: card.opened
    C->>H: card.answer
    H->>K: decide → card.answered + run.queued(resume)
  else 跑完
    K-->>H: run.succeeded → 阶段流转事实
  end
  H-->>S: subscribe 推送事实增量
```

## 数据

- 单一 `ai-workflow.db`：`facts`（只追加）+ 投影表。投影表清单与字段以 `PROJECTION_TABLES` 和 schema 定义为准；
  事实 payload 与业务效果目录见 [SPEC-kernel-事实目录.md](../specs/SPEC-kernel-事实目录.md)。
- `project(fact) → Change[]` 是纯函数，实时写入与重建走同一条投影路径。启动时 `projection_meta.format` 不匹配或 `seq` 落后，
  在同一事务内从 `facts` 全量重建；不写多步手写迁移。表结构变更前必须先有旧事实 payload 的 `normalize*` 归一。
- `snapshot.imported` 用于早期存量数据导入（无 `cause` 的导入根）；此后日志即唯一权威。
- 组织：`apps/{server,web}` 是可启动壳，`packages/{core,host,api,plugins,bundle,client,contract,sdk}/<包>` 是能力与装配。
  服务端是产品本体，没有 Web 产物照常起（`/` 返回纯 API 说明）；依赖方向由 `scripts/check-packages.mjs` 守，包路径由 `scripts/gen-workspace-paths.mjs`
  守。

## 装配与启停顺序

外部行为承诺见 [SPEC-host.md](../specs/SPEC-host.md)「启动、关闭与生效时机」与 [SPEC-server.md](../specs/SPEC-server.md)。
代码锚点：

- `apps/server/src/lifecycle.ts`：进程入口、实例锁、HTTP 生命周期与总超时。
- `packages/bundle/base/src/index.ts`：`createWorkbench` 装配与 `shutdown` 清理。
- `packages/api/http/src/http.ts`：`closeServer` 关连接逻辑。

### 启动顺序

1. `lifecycle.ts`：读配置与解析 Web 目录（非回环无 token 抛 `ConfigError`）→ `acquireInstanceLock` 取实例锁（早于对账）→ 建事件流。
2. `bundle/base` `createWorkbench`：
   - 创建数据目录并收紧 ACL → 回填缺失 `output.md` → `openDatabase` 开库（结构与完整性检查）→ `createStore`。
   - `importLegacyIfNeeded` 导入存量（仅首次）→ `store.ensureProjection()`（指纹不符或落后则重建）→ `store.ensureBuiltinStages()` 补内置阶段。
   - 建会话根目录、解析默认工作目录，构造 `sdkHost`、执行器注册表、secret 加密与 `plugin_secrets`、网络能力。
   - 发现用户目录插件并与内置合并 catalog，解析通道/来源条目；建 `process_registry` 并执行启动对账 `reconcile`（含 `downtimeMs` 补时）。
   - 构造 `feed`、`effects`、`channels` 并 `channels.startAll()`（补投未同步 open 卡）；再 `sources.startAll()`。
   - 构造 `clock`、`scheduler`、宿主视图解析、`createCommandRouter` 与飞书管理面；最后 `scheduler.wake()` 唤醒遗留 `queued` run、`clock.start()`。
3. `lifecycle.ts`：`createWorkbench` 成功后 `startWebServer` 监听 HTTP/SSE（此时才对外收请求）→ 打印监听地址行 → 挂 SIGINT/SIGTERM。
   任一步骤抛错释放实例锁并向上抛（入口记退出码 1）。

### 退出顺序（SIGINT / SIGTERM，幂等）

`runServerEntry.stop` 用 `STOP_DEADLINE_MS = 10_000`（10 s）包裹 `server.stop()`；超时或清理异常不中止清理本身，只记录后继续走向出口 `process.exit(0)`：

1. `server.stop()`：并行发起 `web.close()`（`closeServer` 停收新连接、周期清扫空闲连接，3 s `CLOSE_GRACE_MS` 后强制断开所有连接）
   与 `events.close()`（显式关闭全部 SSE，否则 `server.close()` 等长连接会死锁），再 `await` HTTP 关闭完成。
2. `workbench.shutdown()`（`bundle/base`）：先 `scheduler.cancelAll()`（杀进程树写取消终态）与 `clock.stop()`，
   再依次 `sources.stopAll()` → `channels.stopAll()` → `feed.stop()` → `db.close()`。
3. `finally` 释放实例锁 `lock.release()`；外层到点或完成后显式 `process.exit(0)`，防插件残留句柄吊住进程。

## 关键决策

- **内核与 server 同进程**：单机自用，HTTP 只做传输；保留 `decide` 纯函数以便未来拆进程。
- **规则存 DB 事实**：UI 编辑、事实记录，`rules.json` 只作导入导出，避免文件与 DB 双真相源。
- **插件隔离**：内置插件进程内调用保类型安全与效率；外部第三方插件走独立子进程 + JSONL 隔离。
- **语义事实 + 计算投影**：事实可读可审，重建为 O(事实数) fold；规模可控，不存 DB diff。
- **聊天共用 run 生命周期**（`purpose='chat'`）：避免重复执行引擎；界面无聊天入口，仅保留给历史数据与重建。
