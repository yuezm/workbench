---
type: explanation
status: active
---

# 架构：内核 + 插件（Workbench v2）（第 2/2 部分）

> 返回 [ARCHITECTURE.md](./ARCHITECTURE.md)

## 插件

四类，目录与 manifest 统一：

### `source`

- **负责**：把世界变成事件
- **内置**：manual（UI 手动）、app 事件、Webhook、文件变化
- **关键接口**：`start(ctx) → stop`

### `executor`

- **负责**：怎么调起并读回一轮（协议适配，无状态；**不是派活目标**）
- **内置**：`dsh`（DeepSeek Harness stdio）、`claude`（Claude Code stream-json）、`hermes`（ACP over stdio）、`command`（通用 CLI）；
  `codex` 后续
- **关键接口**：`probe / models / detect(ctx) / run(ctx, turn, io)`

### `channel`

- **负责**：把卡片送到人面前并接回答案
- **内置**：应用内卡片（默认）、桌面通知、Webhook（单向出站）、飞书（M42，经本机 `lark-cli`；M43 按通道记账并回写终态；M45 多连接；只推需要拍板的卡）
- **关键接口**：`start(ctx)` + `onCard`（`submit` / `onProgress` 留在协议里，飞书不再使用）

### `app`

- **负责**：界面插件
- **内置**：`ai-workflow`
- **关键接口**：`AppPlugin`（见 `SPEC-plugins.md`）

- 交付流水线**不是新插件类型**：它是「自动化规则 + 智能体 + 项目配置」的组合（照抄 autoloop 结论）。
- **定时（cron）不是 source 插件**：规则里的 cron 由内核 `clock.tick` 派生事实，解析与下一次触发时刻都在纯内核里。
- 插件之间禁止互相 import；副作用只能经 `sdk` 暴露的能力（M3：日志、毫秒时钟、路径、配置、受 `capabilities` 约束的 process）并受 `capabilities` 约束。
- **注册表是唯一静态注册点**：`@workbench/plugins-registry` 导出 `executors: ReadonlyArray<{ key, label, manifest, plugin }>`，数组顺序即
  UI 下拉与 detect 输出顺序。`main` 是唯一 import 它的装配根；`@workbench/host` 的 `executor-registry` 只按
  `runtime.executorKey`从注入的清单里取端口，未知 key 返回 `null`，由调度器落 `runtime_missing` 兜底终态——宿主不 import 任何具体插件实现。
- 内置插件编译期注册；第三方插件从 `userData/plugins/<kind>/<id>/` 加载，v1 不开放执行，M7 后以**子进程 + stdio JSONL** 接入。

### 对象分层（什么算插件）

<!-- prettier-ignore -->
| 层 | 是什么 | 例子 | 改它要写代码吗 |
| --- | --- | --- | --- |
| 代码层 | 内核、宿主、插件 | `kernel`（含阶段流转）、`host`、`plugins/executors/dsh`、app 插件（看板/设置） | 是 |
| 配置层 | 你创建、事实记录的领域数据 | **智能体**、**运行时**、工作流/阶段、规则 | 否，设置里改 |
| 状态层 | 系统产生的运行数据 | 任务、run、卡片、消息 | 否，自动产生 |

**智能体与运行时属于配置层，不是插件**：它们由内核建模（投影 + 引用校验）、UI 编辑、事实记录，但没有自己的行为代码。运行时里的 `executorKey` 指向代码层的执行器插件——只有执行器才是插件。

**看板属于代码层的 app 插件，任务流转规则属于内核。** 看板只做三件事：读 `tasks.byWorkflow` 视图、发 `task.move`/`task.complete` 命令、渲染拖拽；
「能不能拖」「算不算执行中」「失败退回哪」全部由内核决定，组件里不写。

## 宿主与客户端

- **host**：开库、迁移/重建、装配插件、对账租约、单定时器、spawn 子进程、发通知、托住窗口与托盘。它是唯一有副作用的层。
- **传输**：收窄成三个动词——`dispatch(命令)`、`query(视图)`、`subscribe(事实增量)`，走同源 HTTP + SSE（`protocol/http.ts` 的 `API_PATHS`）；不再是一张
  30 余方法的 RPC 表。
- **renderer**：`kernelStore` 持有快照 + 按 `seq` 应用增量；app 插件只声明视图与组件，不再自己算「执行中」。浏览器侧唯一传输实现是 `@workbench/client-bridge`。
- **聊天与运行帧**：执行器的帧实时走旁路给 UI 显示，同时**按批写 `run.frames` 事实**，重建后事件流完整；一轮结束写终态事实与 `message.appended`。逐帧单独入账才是不做的（日志膨胀），
  不是「不入账」。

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

- 单一 `ai-workflow.db`：`facts`（只追加）+
  投影表（`tasks`/`task_comments`/`runs`/`run_events`/`cards`/`workflows`/`stages`/`agents`/`runtimes`/`threads`/
  `conversations`/`messages`/`rules`/`plugin_config`/`projection_meta`）。
- `project(fact) → Change[]` 是纯函数；实时写入与重建走**同一条**投影路径。
- 启动时 `projection_meta.format` 不匹配或 `seq` 落后 → 同一事务内从 `facts` 重建；不再手写 12-step 迁移。
- v2 存量数据在 M1 按表分批写成 `snapshot.imported` 事实（无 `cause` 的导入根，`timeline` 标明「迁移导入」，不伪造因果）；此后日志即唯一权威。
- `run_events` 由 `run.frames` 批量事实派生，可重建；聊天帧同规则。
- 组织：`apps/{server,web}`（可启动/可构建的壳）+ `packages/{core,host,api,plugins,bundle,client,contract,sdk}/<包>`（能力与装配）。
  服务端是产品本体：`apps/server` 没有 Web 产物也照常起（`/` 返回纯 API 说明），`packages/bundle/web` 只是可选的界面挂载层。
  拆分过程与包清单见[package-split-plan](./planning/archive/2026-Q4/package-split-plan.md)；`scripts/check-packages.mjs` 守依赖方向，
  `scripts/gen-workspace-paths.mjs` 守包名解析。

## 关键决策

### 内核形态

- **选择**：服务进程内的纯 TS 模块，不是独立服务
- **代价 / 不选的理由**：单机自用；服务与内核同进程更简单（HTTP 只做传输）。保留 `decide` 纯函数，未来可原样搬进独立进程

### 派活单位

- **选择**：规则与阶段都指向**执行目标**（智能体或脚本）；运行时只提供连接（`runtimeId` → 执行器/命令），执行配置（模型/思考强度/访问权限/工作目录/环境变量，或脚本的步骤/超时）在目标上
- **代价 / 不选的理由**：执行器只是协议适配，避免「事件直接调 CLI」绕过目标配置（系统提示词、权限）；同一连接可被多个目标复用，
  但并发窗口恒为 1——连接侧一次只跑一个 run，智能体上因此不设「并发上限」（配了也不生效，M59 删除该字段）

### 外部事件落点

- **选择**：规则只**建任务**（指定工作流与起始阶段），不直接建 run
- **代价 / 不选的理由**：外部事件与手工任务共用一套工作流引擎，避免两条并行派活路径

### 上下文共享

- **选择**：线程 + **派生式**上下文（每轮从事实现算），不维护可变共享文件
- **代价 / 不选的理由**：可重建、可审计、可截断；可变 blob 会漂移且能藏注入

### 事实存什么

- **选择**：语义事实 + 计算式投影
- **代价 / 不选的理由**：事实可读、可审；重建是 O(事实数) fold。autoloop 存 changes 换 O(1) 重建，我们规模小，选可读性

### 规则来源

- **选择**：DB 事实（UI 编辑），`rules.json` 只做导入导出
- **代价 / 不选的理由**：避免文件与 DB 双源头（现状病根之一）；autoloop 的文件热加载不照抄

### 插件隔离

- **选择**：v1 进程内；第三方 v2 子进程
- **代价 / 不选的理由**：自用场景先保类型安全与开发效率；子进程留给不可信插件

### 客户端

- **选择**：renderer 是纯客户端，不持有业务权威状态
- **代价 / 不选的理由**：业务真相（任务/运行/卡片）只在事实日志；计时器、表单草稿这类交互态可以留在 app 本地，跨会话或需要追溯的状态才入内核

### 聊天

- **选择**：与阶段执行共用 run 生命周期，`purpose='chat'`
- **代价 / 不选的理由**：去掉 runner/chat 两条重复执行路径；**界面已无聊天入口（2026-11-17）**：产品只跑自动化，`chat.*` 与 `conversations`/`messages`
  投影只留给历史与重建

不照抄的 5 条：无界面（产品本体有 Web UI）、HTTP 长轮询（改为 SSE 推送）、零运行时依赖（内核模块保留，整体不承诺）、`rules.json` 热加载（改 DB 事实）、插件即独立进程（v1 进程内）。

## 边界守则（可检查）

1. `packages/core/kernel/src/**` 不得出现 `node:fs`、`node:child_process`、`fetch`、`node:http`、`Date.now()`、`Math.random()`、
   `randomUUID()`。
   1b. 两层方向：`core/` 不得 import `scopes/`（ESLint `no-restricted-imports`）；`decide.ts` 只做表驱动分派，不放业务分支。
2. `packages/client/*` 与 `apps/web` 不得 import Node 内置或服务端包；浏览器侧只有 `@workbench/client-bridge` 一个传输实现（ESLint +
   `tests/architecture.test.ts` 双保险）。
3. 只有 `host` 能写库、能 spawn；`server` 负责传输与生命周期，不写业务表；`kernel` 只接收 `view`、只返回 `facts`。
4. 插件不得 import 宿主包内部实现、不得 import 其它插件、不得直连数据库；副作用只经 `@workbench/capabilities` 且必须声明 `capabilities`；跨插件纯函数只放
   `@workbench/plugins-kit`。宿主不得 import 具体插件实现，只接收装配根注入的注册表清单。
5. `viewSpec(input)` 必须声明投影切片，禁止全表装载；性能预算按「装载 + 决策」一起算。
6. 事件里的文字只能进资料文件与 `summary` 字段；`cwd/executor/access` 出现在事件里直接拒收；提示词不进命令行拼接。
7. 阶段语义（`SPEC-ai-workflow.md`「阶段状态机」）一条不改；阶段 id 稳定、删除用 tombstone。
8. 单实例锁 + WAL + `integrity_check` + 事实导出，M0 起就必须有。

## 评审已冻结的契约细节（2026-11-04）

初稿经独立评审后修掉的 7 个缺口，实施时按这些口径写：

### 迟到的旧 attempt 回执覆盖终态

- **口径**：领取发 `leaseId = runId:attempt`；回执必须匹配 `leaseId + turn`，否则丢弃；宿主以 `actor.host` 兜底写 `timeout`/`executor_lost`

### `waiting` 仍占租约与并发位

- **口径**：进 `waiting` 即释放，回答后重新领取；卡片默认不超时

### 运行帧不入账，重建丢事件流

- **口径**：帧按批写 `run.frames` 事实（单批 ≤500），`run_events` 可重建；实时旁路只是显示

### 投影表清单三处不一致

- **口径**：以「数据」一节为准；`rules`/`plugin_config` 都从事实派生

### cron 归属三处矛盾

- **口径**：cron 是内核规则，解析与时区墙钟在 `kernel/cron.ts`；夏令时跳过不补、重复只触发一次

### 执行器没有合法 spawn 途径

- **口径**：副作用统一走 `@workbench/capabilities`，按 `capabilities` 授权；跨插件复用只放 `plugins-kit` 纯函数

### 单实例/WAL/导出缺失

- **口径**：M0 起强制：单实例锁、WAL、`integrity_check`、事实导出

## 验收与度量

### 内核规模

- **目标**：两层预算（`scripts/check-kernel-budget.mjs`，含注释）：`core/` ≤ 2000 行、单个 `scopes/<域>` ≤ 900 行、`decide.ts` ≤ 220 行，
  零第三方依赖

### 决策性能

- **目标**：「装载 + `decide`」p99 < 8 ms（10 万事实、1 万任务规模），按 `viewSpec` 切片计量；`tasks` 按 id 按需装载、全量遍历才整表（`scripts/bench.mjs`）

### 可靠性

- **目标**：单实例锁 + WAL；强杀重启后投影与事实一致，无残留 `running`

### 重建

- **目标**：10 万事实 < 5 s；启动增量 < 100 ms

### 可追溯

- **目标**：任一 run 能用一条查询还原触发事件、规则版本、智能体、运行时、回执与流转

### 质量门

- **目标**：`pnpm verify:all` 全绿；覆盖率不降；阶段状态机分支 100%

### 插件独立

- **目标**：新增一个运行时协议：只加执行器插件 + registry 一行，`runtimes.executors()` 与 detect 自动纳入，配置里选它即可；kernel / host / server /
  renderer 零改动

## 术语

- **事实（Fact）**：不可变的历史记录，唯一权威。
- **投影（Projection）**：从事实算出的可查询表，可丢可重建。
- **视图（View）**：内核决策时读到的投影切片。
- **智能体（Agent，配置层的执行角色）**：派活目标 + 执行配置（模型、思考强度、访问权限、工作目录、环境变量、System Prompt），绑定一个运行时。
  它是**配置层的稳定身份**，不是运行时里的会话对象——DSH / Claude 这类 CLI 每次起进程都会建一个会话（superagent 那类项目里同样叫 Agent），
  那个对象按轮存活、不带跨轮配置；本项目的智能体是那份配置的名字，续接键 `(taskId, agentId)`、闸门判定者互斥、通道派活、用量归属都挂在它上面。
- **运行时会话（Session）**：执行器一轮里 CREATE 的对话对象（`sessionId` / `resumeSessionId` 指向它）。它只回答「这次对话聊到哪了」，不回答「派给谁、用什么配置」。
- **脚本（Script，M40；M42 起是步骤序列）**：第二个派活目标——阶段上内联的「步骤（同一连接上的 N 组 argv）+ 工作目录 + 环境变量 + 整轮超时 + 跑法」，绑定一个运行时。不产生提示词、不续会话、不派活；
  每步一条退出码，闸门阶段用它当结论并逐条对验收。它就是「直接调运行时」的那条路。
- **运行时（Runtime）**：**一条连接**——执行器插件、启动命令、profile、参数模板、启用开关与最近探测结论。执行配置不在这里。
- **执行器（Executor）**：协议适配插件，只负责调起并读回一轮（连接字段取自运行时、执行配置取自 `Turn`），不参与派活决策。
- **运行（Run）**：一次执行单元，`purpose` = `stage`（工作流阶段）或 `chat`（对话轮次）。
- **卡片（Card）**：一次待拍板事项；`open → answered/resolved`。
- **线程（Thread）**：同一入口的事件与任务共享的上下文容器，按 `(source, externalRef)` 归档。
- **租约（Lease）**：宿主调度器代运行时领取运行后的持有凭证，超时由内核回收。
- **跳数（Hops）**：事件被 Agent 再次派生的层数，上限 8。
