---
type: explanation
status: active
---

# 架构：内核 + 插件 · 边界与验收

> 返回 [ARCHITECTURE.md](./ARCHITECTURE.md)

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
7. 阶段语义（`SPEC-ai-workflow-柔性工作流.md`「阶段状态机（核心规则）」）一条不改；阶段 id 稳定、删除用 tombstone。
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

- **口径**：以[数据](./ARCHITECTURE-插件宿主与运行链路.md#数据)一节为准；`rules`/`plugin_config` 都从事实派生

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
