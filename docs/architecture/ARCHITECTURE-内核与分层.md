---
type: explanation
status: active
---

# 架构：内核 + 插件 · 内核与分层

> 返回 [ARCHITECTURE.md](./ARCHITECTURE.md)

## 一句话

内核只做四件事：**收事件、按规则分活、派活、记账**。事件来源、执行器、审批通道、界面全部是插件。内核不知道任何产品的名字，也不主动连任何东西。

## 为什么切内核

- 状态只有一份投影：避免数据库现算、内存计数与 UI 各算一遍「执行中」；崩溃遗留的运行由租约超时与启动对账回收。
- 决策入账：事实日志记录谁、为什么、依据哪版规则，投影只是查询缓存。
- 协议即插件：新增运行时只加执行器插件与注册表一行，不改内核分支；升级只升级投影格式，数据从事实日志重建。

## 分层

```mermaid
flowchart TB
  subgraph 浏览器["浏览器（Web 客户端）"]
    shell["shell：顶部栏 + 插件槽 + kernelStore"]
    appA["app 插件：ai-workflow 看板/设置"]
    bridge["bridge：dispatch / query / subscribe（HTTP + SSE）"]
  end
  subgraph 服务进程["服务进程（node out/server/index.js）"]
    server["server：装配根 + HTTP/SSE + 鉴权 + 配置"]
    host["host：注入能力（DB/时钟/进程/通知/单定时器）"]
    kernel["kernel：decide / project / 事实日志 / 投影"]
    plugins["插件：source / executor / channel"]
  end

  shell --> bridge
  appA --> bridge
  bridge --> server
  server --> host
  host --> kernel
  plugins --> kernel
  host --> plugins
```

浏览器只经同源 HTTP + 一条 SSE 长连接访问服务；没有 IPC、没有窗口、没有安装包。

依赖方向（包名 + ESLint + `scripts/check-packages.mjs` 三重强制；编码边界纪律见 [RULE-coding.md](../rules/RULE-coding.md)）：

```
@workbench/kernel       ──▶ @workbench/protocol；不 import node:* / 时钟 / 随机数 / 网络
@workbench/capabilities ──▶ @workbench/protocol
@workbench/plugins-*    ──▶ @workbench/protocol + capabilities + plugins-kit；不 import host / 其它插件
@workbench/host         ──▶ kernel + protocol + capabilities + plugins-registry；不 import server / 前端
@workbench/host-store   ──▶ kernel + protocol（唯一写库点）
@workbench/api-http     ──▶ host + protocol + host-frontend-static
@workbench/bundle-*     ──▶ 服务端全域（装配层）；闭包里不得出现前端包
apps/server             ──▶ bundle-base + bundle-web + api-http
@workbench/client-*     ──▶ protocol（仅类型）+ contract + client 内部；不 import 服务端 / Node 内置
apps/web                ──▶ client-* + protocol + contract
```

插件唯一的跨插件复用例外：`@workbench/plugins-kit` 只放纯函数（协议帧解析、参数转 argv）。

## 内核

### 四件事

- **收事件**：把外部触发（定时、Webhook、app 事件、用户动作）规范化为 `event.received`；内核自己不抓取、不轮询、不发请求。
- **分活**：按规则或阶段决定交给哪个执行目标（智能体或脚本）。运行时只提供连接（怎么起 CLI），执行配置（模型、思考强度、访问权限、环境变量 / 脚本步骤与超时）在执行目标上。
  内核只透传 `executorKey`，不认识具体产品名。
- **派活**：生成 `run.queued` 并按执行目标的并发窗口发租约 `run.claimed`（智能体 `maxConcurrent` 1–8 默认 1；脚本按连接 1 条；线程闸门另算）。内核不 spawn 进程。
- **记账**：追加事实、更新投影、给出 `why` 时间线；不做 UI、通知或手写迁移。

### 任务来源与阶段链

规则命中与人工新建走同一套工作流引擎：规则只建 `task.created`（指定工作流与起始阶段），不直接派活。进入阶段后按 `entry_mode` 分流：

```
任务 → 阶段（entry_mode = agent / user / none）
     → agent：该阶段绑定的智能体 → 它的运行时 → 执行器插件
     → user：停下等人
     → none：停在列里等人拖
```

跨工作流交接（`origin='handoff'`）在目标工作流建关联任务并回链来源；一次性或不确定的事落到「待办」或 `user` 阶段。系统建议只预填表单，不进内核决策。

### 分活不是模型判断

「按规则分活」是确定性匹配：按 `source` 相等、`types` 精确 / `*` / `x.*` 命中，cron 规则由 `clock.tick` 到点触发；多条命中全部建任务，不排序。
事件自报 `cwd` / `agent` / `access` 直接拒收；`why` 可查用了哪版规则。需要语义分类时由分类执行器产出新事件类型，再回到规则建任务；需要语义匹配规则本身时走 `authority` 研判。

Agent 回执里的 `ask` / `events` / `later` 也回到内核按规则与阶段处理，没有直接改派权。

### Thread（线程）

- 同一入口事件按 `(source, externalRef)` 归入 `threads` 状态投影；新事件默认追加到线程内未完成任务再跑一轮（`reuse-task`），也可配 `new-task`。
- 上下文是派生的：每轮从事实现算任务清单、最近一轮产出（独立 2000 字预算）、最近 3 条运行摘要、未决卡片、最近 10 条线程笔记与资料清单，简报 ≤6000 字并标注为资料。
- 线程默认串行（同一线程同时只有一个运行），跨线程可并行；会话按 `(thread, agent)` 续接，首轮不续接。
- 手工任务自动建隐式线程（`source='manual'`），可后绑定外部入口；派生子任务默认继承线程。

### 机制不变量

- **挂起零消耗**：Agent 需要拍板时本轮结束、进程退出、run 进 `waiting` 并释放租约；回答后按会话续接重开一轮（`run.waiting` → `card.answered` → `run.queued`）
  。
- **事件溯源**：唯一权威是只追加的 `facts`；`project(fact)` 是纯函数，投影可按 `projection_meta.format` 重建；`why` 可还原因果链。
- **指令数据分离**：外部文字只进资料文件与 `summary`；目标、目录与权限只来自本机规则与配置。
- **跳数熔断**：回执派生事件继承 `hops+1`，超过上限（默认 8）只记 `event.dropped` 审计与卡片，不派活。
- **确定性边界**：`decide(view, input, now, env)` 不读时钟、随机数、文件或网络；时间、ID、规则版本与密钥全由宿主在边界传入。同 `(view, input, now, env)` 必得同样
  `facts`。

### 准入、授权与研判

规则匹配之外，准入、授权与研判由内核 `authority` 域处理（契约见 [SPEC-authority.md](../specs/SPEC-authority.md)）：

- 准入：来源身份 × 准入表 × 接受模式 → `event.admitted` / `event.denied`。
- 授权：建任务同批授 `mandate.granted`，`task.stop` 或领取前重校验失败产 `mandate.revoked`。
- 研判：`purpose='assess'` 的一次运行产出规则匹配证据，`assess.decided` 入账；`observe` 期只记 `wouldAccept`。

`Authority` 随 `rule_sets` 一起版本化，不另立配置表；`acceptance` / `judge` 只判产出，与准入授权不共用事实。

## 规模与性能预算

- **内核规模**：`scripts/check-kernel-budget.mjs`（含注释）——`core/` ≤2000 行、单个 `scopes/<域>` ≤900 行、`decide.ts` ≤220 行，
  内核零第三方运行时依赖。
- **决策性能**：「装载 + `decide`」p99 < 8 ms（10 万事实、1 万任务规模），按 `viewSpec` 切片计量（`scripts/bench.mjs`）。
- **可靠性与重建**：强杀重启后投影与事实一致、无残留 `running`；10 万事实全量重建 < 5 s、启动增量 < 100 ms。
- **可追溯**：任一 run 能通过一条查询还原触发事件、规则版本、智能体、运行时、回执与阶段流转。
- **插件扩展成本**：新增运行时协议只加执行器插件 + registry 一行，`runtimes.executors()` 与 `detect` 自动纳入，kernel / host / server / 前端
  零改动。
