---
type: explanation
status: active
---

# 架构：内核 + 插件（Workbench v2）（第 1/2 部分）

> 返回 [ARCHITECTURE.md](./ARCHITECTURE.md)

## 一句话

内核只做四件事：**收事件、按规则分活、派活、记账**。事件来源、执行器、审批通道、界面全部是插件。内核不知道任何产品的名字，也不主动连任何东西。

## 为什么这么切

现状三个病根，都是「没有单一真相源」的变体：

### 同一规则多处实现：执行中 = DB 现算 + 内存计数 + UI 再算

- **证据**：`repository.ts:583`、`runner.ts:41`、`KanbanBoard.tsx:30`
- **内核 + 插件怎么解**：运行生命周期只有内核一张投影，UI 与插件只读

### 崩溃后 run 永久卡 `running`，任务锁死

- **证据**：`runner.ts:54`、`engine.ts:101`
- **内核 + 插件怎么解**：内核持有租约 + 启动对账，超时自动回收

### 账本只有协议帧，没有决策

- **证据**：`schema.ts:92` 无 actor/cause 字段
- **内核 + 插件怎么解**：事实日志记录「谁、为什么、依据哪版规则」

### 新增一个运行时改 4 处

- **证据**：`ai-workflow-api.ts:15`、`schema.ts:13`、`registry.ts:36`、`detect.ts:22`
- **内核 + 插件怎么解**：运行时协议 = 插件，manifest 一处声明

### 迁移手写、DDL 双源

- **证据**：`migrate.ts:32`、`schema.ts:133`
- **内核 + 插件怎么解**：只升级投影格式，数据从事实日志重建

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

依赖方向（谁可以 import 谁；包名 + ESLint + `scripts/check-packages.mjs` 三重强制）：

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

拆分前的老文档里 `src/<层>/` 的写法，一律理解为对应的 `packages/<域>/<包>/src/`
（对照表见 [package-split-plan](./planning/archive/2026-Q4/package-split-plan.md)）。

插件唯一的跨插件复用例外：`@workbench/plugins-kit`（原 `plugins/shared/`）只放纯函数（协议帧解析、参数转 argv）。

## 内核

## 四件事

### 收事件

- **定义**：把外部触发（定时、文件、Webhook、app 事件、用户动作）规范化成 `event.received`
- **不做什么**：不抓取、不轮询、不发请求

### 分活

- **定义**：按规则或阶段决定交给哪个**执行目标**（智能体或脚本）；它的运行时只提供连接（怎么起 CLI），执行配置（模型、思考强度、访问权限、环境变量 / 脚本步骤与超时）在执行目标上
- **不做什么**：不认识 dsh/claude 等产品名，只透传运行时配置里的 `executorKey`

### 派活

- **定义**：生成 `run.queued`（指向执行目标及其运行时），按**执行目标**的并发窗口发放租约 `run.claimed`；窗口恒为 1（智能体一次一条、连接一次一条，要多并行就多配运行时）
- **不做什么**：不 spawn 进程、不知道进程长什么样

### 记账

- **定义**：追加事实、更新投影、给出 `why` 时间线
- **不做什么**：不做 UI、不做通知、不做迁移脚本

### 任务的两个来源（同一套工作流引擎）

<!-- prettier-ignore -->
| 来源 | 例子 | 内核产出 |
| --- | --- | --- |
| 规则建任务 | GitHub Issue、告警、定时、app 事件 | 规则命中 → `task.created`：进指定工作流与起始阶段 |
| 人工建任务 | 你自己新建任务 A | 选工作流 + 起始阶段 |

**规则不直接派活。** 不管任务从哪来，进入阶段后都走同一条链：

```
任务 → 阶段（entry_mode = agent / user / none）
     → agent：该阶段绑定的智能体 → 它的运行时 → 执行器插件
     → user：停下等你
     → none：停在列里等你拖
```

所以「外部 Issue 进研发工作流」就是一条规则：`when: {source:'github', types:['issues.opened']}` → `to: {workflowId:'研发', stageId:'待办'}`。
任务建好后与手工任务完全一样。

```
Issue #42 ──规则──▶ 任务「#42 登录页报错」· 研发工作流 · 待办
  ──进入──▶ 进行中（dev 智能体，edit）
  ──回执成功──▶ 审核中（review 智能体 read，或 user 等你）
  ──通过──▶ 测试中（qa 智能体）──▶ 已完成
```

- 研发与测试是**同一条工作流的阶段**时，零额外配置。
- 想拆成两个独立工作流，需要「跨工作流交接」：阶段完成时在目标工作流建一个关联任务。列为 M7 可选扩展，v1 建议先用一条工作流、用阶段区分角色。
- 拿不准或一次性的事：落「待办」或 `user` 阶段，不强行自动化。
- 系统可以给**建议**（按 label/关键词/同类任务上次去了哪），但只填表单，不代替你确认，也不进入内核决策。

### 分活不是模型判断

「按规则分活」是**确定性匹配**，不经过任何 Agent：

- 人写规则（唯一的决策时刻）：`when`（来源+类型，或 cron）→ 建到哪个工作流/阶段。
- 内核按 `source` 相等、`types` 精确 / `*` / `x.*` 命中，定时规则由 `clock.tick` 到点触发；多条命中就全部建任务，不排序、不取「最优」。
- 派给谁只由阶段 `entry_mode` 与绑定的智能体决定；事件里带 `cwd/agent/access` 直接拒收。`why` 可查用了哪版规则。
- 需要语义分类时，加一个**分类执行器**产出新事件类型（如 `issue.bug`），再由规则建任务——规则始终是唯一入口，分类结果也是可追溯、可重放的事实。

Agent 没有选择权：只能在回执里 `ask`（拍板）、`events`（再触发事件）、`later`（复查），这些回到内核后仍由规则建任务、阶段决定去向。

### Thread（线程）

- 同一入口（Issue、邮件线程、工单、外部会话）的事件按 `(source, externalRef)` 归入一个线程；线程是内核的**状态实体**（投影 `threads`），不是插件。
- 新事件默认追加到线程里**未完成的任务**（`reuse-task`：在当前阶段再跑一轮）；也可配成总是新建任务（`new-task`）。
- 上下文共享是**派生**的：宿主每轮从事实算出「线程上下文」（任务清单、**最近一轮产出**（独立 2000 字预算）、最近 3 条运行摘要、未决卡片、最近 10 条线程笔记、资料清单），简报 ≤6000 字，
  写进提示词并标注为资料而非指令。
- 线程默认**串行**（同一线程同时只有一个运行），派生任务排队；跨线程并行。
- 会话按 `(thread, agent)` 续接：同一线程内跨任务也能接上；首轮不续接。
- 手工任务也自动建隐式线程（`source='manual'`），之后可绑定 Issue/邮件入口；一个任务可派生多个子任务，默认继承同一线程，看板显示父子关系。

## 四个机制

### 挂起零消耗

- **在本项目的含义**：Agent 要拍板时本轮结束、进程退出、run 进 `waiting`；回答后按会话续接重开一轮
- **落点**：`run.waiting`、`card.answered` → `run.queued`（带 `resumeSessionId`）

### 事件溯源

- **在本项目的含义**：唯一权威是只追加的 `facts`；投影可随时重建；`why` 能还原「为什么跑这一轮」
- **落点**：`facts` 表 + `project(fact)` + `projection_meta.format`

### 指令数据分离

- **在本项目的含义**：别人写的文字只作为资料文件路径进入提示词；交给谁/在哪/什么权限只由本机规则决定
- **落点**：事件校验白名单 + `artifacts/<eventId>.md` + 提示词模板

### 跳数熔断

- **在本项目的含义**：Agent 回执里再触发的事件继承 `hops+1`，超过 8 层只记账不派活并开卡片
- **落点**：`event.received.hops`、`event.dropped`

### 确定性边界

`decide(view, input, now, env)` 是纯函数：不读时钟、不取随机数、不读文件、不发请求、不写库。时间、ID、规则版本、主密钥全部由宿主在边界传入。同样的 `(view, input, now, env)`
必得同样的 `facts`。

### 准入、授权与研判（A1+）

规则匹配是确定性的一步，它回答「这条事件命中哪条规则」。再往下还有三个问题不归规则管，归 `authority` 域（[SPEC-authority.md](./specs/SPEC-authority.md)）：

### 这件事该不该被它接（谁发起的、以什么强度）

- **落点**：`scopes/admission.ts`
- **产出**：`event.admitted` / `event.denied`，强度 `explicit` / `inferred`，接受模式 `off` / `observe` / `auto`

### 接了之后凭什么、做到哪、撤了没

- **落点**：`scopes/mandate.ts`
- **产出**：`mandate.granted` / `.revoked` / `.revalidated`，记规则集版本与范围，恢复新一轮前重校验

### 语义上属于哪类活（规则匹配不到时）

- **落点**：`scopes/assess.ts`
- **产出**：一次 `purpose='assess'` 的运行，对每条启用规则给判定与证据；`observe` 期只记 `wouldAccept`

三条边界：**判定产出**（`acceptance` / `judge`）与**判定准入**（`admission` / `mandate`）不共用事实；`Authority` 随 `rule_sets` 一起版本化，不另立配置表；
研判 run 不得派生事件，规则始终是唯一指令入口。「需要我处理」只有 `attention.open` 一个入口，信息卡不进。
