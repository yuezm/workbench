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

## 关键决策

- **内核与 server 同进程**：单机自用，HTTP 只做传输；保留 `decide` 纯函数以便未来拆进程。
- **规则存 DB 事实**：UI 编辑、事实记录，`rules.json` 只作导入导出，避免文件与 DB 双真相源。
- **插件隔离**：内置插件进程内调用保类型安全与效率；外部第三方插件走独立子进程 + JSONL 隔离。
- **语义事实 + 计算投影**：事实可读可审，重建为 O(事实数) fold；规模可控，不存 DB diff。
- **聊天共用 run 生命周期**（`purpose='chat'`）：避免重复执行引擎；界面无聊天入口，仅保留给历史数据与重建。
