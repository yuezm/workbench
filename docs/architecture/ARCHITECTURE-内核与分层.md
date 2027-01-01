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
    appA["app 插件：ai-workflow 看板/工作区切换/设置"]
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

依赖方向（包名 + ESLint + `scripts/check/packages.mjs` 三重强制；编码边界纪律见 [RULE-coding.md](../rules/RULE-coding.md)）：

```
@workbench/kernel       ──▶ @workbench/protocol；不 import node:* / 时钟 / 随机数 / 网络
@workbench/capabilities ──▶ @workbench/protocol
@workbench/executor-* / source-* / channel-*
                        ──▶ @workbench/protocol + capabilities + plugins-kit（部分插件用 kit）；不 import host / 其它具体插件
@workbench/plugins-registry
                        ──▶ 全部内置具体插件 + capabilities + plugins-kit + protocol（「插件不互引」的唯一静态装配例外）
@workbench/host         ──▶ kernel + protocol + capabilities + host-store + plugins-registry + app-events；不 import server / 前端
@workbench/host-store   ──▶ kernel + protocol（唯一写库点）
@workbench/host-code-host ──▶ protocol（代码托管连接器：适配器、服务、短期令牌、CLI；不依赖宿主与内核）
@workbench/api-http     ──▶ host + host-store + host-code-host + protocol + host-frontend-static
@workbench/bundle-*     ──▶ 服务端全域（装配层）；闭包里不得出现前端包
apps/server             ──▶ bundle-base + bundle-web + api-http
@workbench/client-*     ──▶ protocol + contract-api + app-events（按包所需）+ client 内部；不 import 服务端 / Node 内置
apps/web                ──▶ client-app-ai-workflow + client-shell
```

插件跨插件复用的例外是 `@workbench/plugins-kit`：集中放纯函数辅助逻辑（协议帧解析、argv 展开、回执块解析与执行器进程骨架等），
不声明 `@workbench/capabilities` 包依赖（`executor-kit.ts` 仅经 tsconfig paths 引用其类型，不引入运行时副作用）。
`host` 虽在 `package.json` 中声明 `@workbench/plugins-registry`，但具体执行器/通道实例与适配仍由装配根构造后注入 `host`。

## 内核

> 内核对外承诺的命令、事实、状态迁移与缺省数值以 [SPEC-kernel.md](../specs/SPEC-kernel.md) 四分册为准，
> 以及 [SPEC-authority.md](../specs/SPEC-authority.md) 与 [SPEC-task-fanout.md](../specs/SPEC-task-fanout.md) 中的内核域契约；
> 本节只解释内部职责切分与机制形态，不另立数值口径。

### 四件事

- **收事件**：把外部触发（定时、Webhook、app 事件、用户动作）规范化为 `event.received`；内核自己不抓取、不轮询、不发请求。
- **分活**：按规则或阶段决定交给哪个执行目标（智能体或脚本）。运行时只提供连接（怎么起 CLI），执行配置（模型、思考强度、访问权限、环境变量 / 脚本步骤与超时）在执行目标上。
  内核只透传 `executorKey`，不认识具体产品名。
- **派活**：生成 `run.queued` 并按执行目标的并发窗口发租约 `run.claimed`（并发窗口口径见
  [SPEC-kernel-流程与调度.md](../specs/SPEC-kernel-流程与调度.md)「领取与并发隔离」）。内核不 spawn 进程。
- **记账**：追加事实、更新投影、给出 `why` 时间线；不做 UI、通知或手写迁移。

### 任务来源与阶段链

规则命中与人工新建走同一套工作流引擎：工作流目标的规则只建 `task.created`（指定工作流与起始阶段），不直接派活。进入阶段后按 `entry_mode` 分流：

```
任务 → 阶段（entry_mode = agent / script / user / none）
     → agent：该阶段绑定的智能体 → 它的运行时 → 执行器插件
     → script：连接上的脚本步骤（argv），不经执行器插件
     → user：停下等人
     → none：停在列里等人拖
```

定时任务的智能体目标不建任务：`to: {agentId}` 的 cron 规则到点直接新建对话并入队 `purpose='chat'` 运行，
复用调度、租约、回执、卡片与用量链路；目标不可用时只记 `rule.fired{taskId:null}`。

跨工作流交接（`origin='handoff'`）在目标工作流建关联任务并回链来源；一次性或不确定的事落到「待办」或 `user` 阶段。系统建议只预填表单，不进内核决策。

### 分活不是模型判断

「按规则分活」是确定性匹配：按 `source` 与 `types`（精确 / `*` / `x.*`）匹配规则，cron 规则由 `clock.tick` 到点触发；
多条命中各自建任务、不排序；cron 智能体目标则直接新建对话并入队聊天运行，不建任务
（匹配细则见 [SPEC-kernel-流程与调度.md](../specs/SPEC-kernel-流程与调度.md)「规则」）。
研判类型虽已预留，但运行链路未接入语义研判，不存在「分类执行器产新事件类型回规则」的环节
（边界见 [SPEC-authority.md](../specs/SPEC-authority.md)「研判边界」）。
Agent 回执里的 `ask` / `events` / `later` 也回到内核按规则与阶段处理，没有直接改派权。

### Thread（线程）

线程把同一入口的多轮事件归并到同一上下文中，避免每轮新建孤立工单；上下文每轮由内核从事实现算而非持久化副本（字段预算与丢弃顺序见
[SPEC-kernel-流程与调度.md](../specs/SPEC-kernel-流程与调度.md)「Thread」）。线程内并发受 `thread.concurrency` 约束
（取值与缺省口径见 [SPEC-kernel-流程与调度.md](../specs/SPEC-kernel-流程与调度.md)「Thread」），跨线程并行；
会话按 `(task, agent)` 维度续接（`taskSessions` 是唯一续接来源，换任务或智能体即开新会话，`threadSessions` 仅供展示）；
手工任务通过隐式线程走同一模型，派生任务继承线程。

### 机制不变量

- **挂起零消耗**：等待人拍板时不占进程与租约，回答后按会话续接重开一轮（状态序列见 [SPEC-kernel-安全与重建.md](../specs/SPEC-kernel-安全与重建.md)）。
- **选项去向**：`ask` 卡片选项可带 `goto` / `retry` / `await` / `close` 去向；带去向的卡不过期，作答先结算等待 run 再按去向动任务
  （契约见 [SPEC-kernel-安全与重建.md](../specs/SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」与
  [SPEC-kernel-契约与输入.md](../specs/SPEC-kernel-契约与输入.md)「类型契约」）。
- **事件溯源**：唯一权威是只追加的 `facts`；`project(fact)` 是纯函数，投影可按 `projection_meta.format` 重建；`why` 可还原因果链。
- **指令数据分离**：外部文字只进资料文件与 `summary` 数据段；目标、目录与权限只来自本机规则与配置。
- **跳数熔断**：回执派生事件继承并递增 `hops`，超过上限只记审计不派活（上限口径见
  [SPEC-kernel-安全与重建.md](../specs/SPEC-kernel-安全与重建.md)「跳数熔断」与
  [SPEC-kernel-契约与输入.md](../specs/SPEC-kernel-契约与输入.md)「类型契约」）。
- **确定性边界**：`decide(view, input, now, env)` 不读时钟、随机数、文件或网络；时间、ID、规则版本与密钥全由宿主在边界传入。同 `(view, input, now, env)` 必得同样
  `facts`。

### 准入与授权

规则匹配之外，准入与授权由内核 `authority` 域处理（契约见 [SPEC-authority.md](../specs/SPEC-authority.md)）：

- 准入：来源身份 × 准入表 × 接受模式 → 准入通过或拒绝事实。
- 授权：建任务同批授予授权（mandate），任务停止或领取前重校验失败时撤销。
- 研判：`assessments` 投影表与 `assess.decided` 类型已预留，但当前运行链路不派发 `purpose='assess'` 运行、不产出研判事实
  （见 [SPEC-authority.md](../specs/SPEC-authority.md)「研判边界」）。

`Authority` 随 `rule_sets` 一起版本化，不另立配置表；`acceptance` / `judge` 只判产出，与准入授权不共用事实。

## 内核端口与投影编码

内核端口 `KernelPort`（定义在 `packages/core/kernel/src/core/types.ts`）是宿主唯一依赖的内核门面：

<!-- prettier-ignore -->
| 端口方法 | 签名 | 职责与返回语义 |
| --- | --- | --- |
| `decide` | `decide(view, input, now, env): Decision` | 纯决策，拒绝走 `reject` 字段返回而不抛异常（结构见下） |
| `project` | `project(fact): Change[]` | 把单条事实映射为投影行变更；`Change` 为 `{ table, key, row }`，删除行时 `row = null` |
| `viewSpec` | `viewSpec(input): ProjectionTable[]` | 声明该输入需装载的投影表集合，宿主据此做切片装载而非全表装载 |
| `nextWakeAt`（可选） | `nextWakeAt(view, now, env): Iso \| null` | 返回 `now` 之后最近的下次唤醒时刻（租约/超时、`notBefore`、cron、卡片排期、提醒等） |

`Decision` 结构为 `{ facts: FactDraft[], reject?: { code: Reason, message: string } }`；`nextWakeAt` 无到期项或未注入时返回 `null`。
实时写入与全量重建对每条事实都调用同一个 `project(fact)` 生成 `Change[]` 交给投影写入器应用。

## 规模与性能预算

- **内核规模**：行数预算由 `scripts/check/kernel-budget.mjs` 机检并接入 `pnpm check:guards`（含 `core/` 合计、`scopes/` 单文件与 `decide.ts`
  的行数上限），具体阈值数字以脚本常量为准，此处不抄；内核零第三方运行时依赖。
- **性能基线测量**：`scripts/perf/bench.mjs` 是手工基线测量工具，输出实测读数（表格或 `--json`），无 CI 阈值断言、非门禁。
  默认造数规模 `FACTS = 100_000` 条事实、`TASKS = 5_000` 个任务（可用 `--facts` / `--tasks` 覆盖），采样次数默认 `SAMPLES = 200`。
  输出指标包括：「装载 + decide」p50/p99（`decideP50Ms` / `decideP99Ms`）、「装载 + tick」p50/p99（`tickP50Ms` / `tickP99Ms`）、
  全量重建耗时（`rebuildMs`）与投影最新时的启动增量耗时（`startupMs`）及库体积（`dbBytes`）。
- **可靠性与重建**：强杀重启后投影与事实一致、无残留 `running`（行为不变量，由测试与对账保障；重建与启动耗时看上方实测读数，不设未机检毫秒承诺）。
- **可追溯**：任一 run 能通过一条查询还原触发事件、规则版本、智能体、运行时、回执与阶段流转。
- **插件扩展成本**：新增运行时协议只加执行器插件 + registry 一行，`runtimes.executors()` 与 `detect` 自动纳入，kernel / host / server / 前端
  零改动。
