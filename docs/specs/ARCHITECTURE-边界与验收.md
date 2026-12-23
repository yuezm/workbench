---
type: explanation
status: active
---

# 架构：内核 + 插件 · 边界与验收

> 返回 [ARCHITECTURE.md](./ARCHITECTURE.md)

## 边界守则（可检查）

1. `packages/core/kernel/src/**` 不得出现 `node:fs`、`node:child_process`、`fetch`、`node:http`、`Date.now()`、
   `Math.random()`、`randomUUID()`。
   `core/` 不得 import `scopes/`（ESLint `no-restricted-imports`）；`decide.ts` 只做表驱动分派，不放业务分支。
2. `packages/client/*` 与 `apps/web` 不得 import Node 内置或服务端包；浏览器侧只有 `@workbench/client-bridge` 一个传输实现（ESLint +
   `tests/architecture.test.ts`）。
3. 只有 `host`（含 `host-store`）能写库、能 spawn；`server` 负责传输与生命周期，不写业务表；`kernel` 只接收 `view`、只返回 `facts`。
4. 插件不得 import 宿主内部实现、其它插件或直接连数据库；副作用只经 `@workbench/capabilities` 且声明 `capabilities`；
   跨插件复用只放 `@workbench/plugins-kit` 纯函数。宿主不 import 具体插件实现。
5. `viewSpec(input)` 必须声明投影切片，禁止全表装载；性能预算按「装载 + 决策」一起算。
6. 事件里的文字只能进资料文件与 `summary` 字段；`cwd` / `executor` / `access` 出现在事件里直接拒收；提示词不进命令行拼接（`{prompt}` 只占 argv 独立元素或走 stdin）
   。
7. 阶段语义按 [SPEC-ai-workflow-柔性工作流.md](./SPEC-ai-workflow-柔性工作流.md)「阶段状态机（核心规则）」执行；阶段 id 稳定、删除用 tombstone。
8. 单实例锁 + WAL + `integrity_check` + 事实导出为强制存储底线。

## 契约不变量

- **租约与迟到回执**：领取签发 `leaseId = runId:attempt`；回执必须匹配 `leaseId` 与 `turn`，否则丢弃并记 `run.receipt_rejected`。
  超时或失联由宿主以 `actor.host` 兜底写终态（`timeout` / `executor_lost`），迟到旧 attempt 回执不能覆盖终态。
- **`waiting` 不占租约与并发位**：进 `waiting` 即释放租约，回答后重新领取；审批卡默认不超时（具体超时策略见卡片规格）。
- **运行帧入账**：帧按批写 `run.frames` 事实（单批 ≤500），实时旁路只用于显示，`run_events` 可从事实重建。
- **cron 在内核**：解析与时区墙钟在 `kernel/cron`；夏令时跳过不补、重复只触发一次。
- **数据完整性**：单实例锁、WAL、启动 `integrity_check` 与只读事实导出始终开启。

## 验收与度量

- **内核规模**：`scripts/check-kernel-budget.mjs`（含注释）——`core/` ≤2000 行、单个 `scopes/<域>` ≤900 行、`decide.ts` ≤220 行，
  内核零第三方运行时依赖。
- **决策性能**：「装载 + `decide`」p99 < 8 ms（10 万事实、1 万任务规模），按 `viewSpec` 切片计量（`scripts/bench.mjs`）。
- **可靠性与重建**：强杀重启后投影与事实一致、无残留 `running`；10 万事实全量重建 < 5 s、启动增量 < 100 ms。
- **可追溯**：任一 run 能通过一条查询还原触发事件、规则版本、智能体、运行时、回执与阶段流转。
- **质量门**：`pnpm check:all` 全绿；覆盖率不低于基线；阶段状态机分支 100%。
- **插件扩展成本**：新增运行时协议只加执行器插件 + registry 一行，`runtimes.executors()` 与 `detect` 自动纳入，kernel / host / server / renderer
  零改动。

## 术语

- **事实（Fact）**：不可变的历史记录，唯一权威。
- **投影（Projection）**：从事实算出的可查询表，可丢可重建。
- **视图（View）**：内核决策或界面查询读到的投影切片。
- **智能体（Agent）**：配置层执行角色 = 派活目标 + 执行配置（模型、思考强度、访问权限、工作目录、环境变量、Instructions），绑定一个运行时。
  它是稳定配置身份，续接键 `(taskId, agentId)`、互斥、通道派活与用量归属都挂在它上面；不同于 CLI 进程每次启动建的会话对象。
- **运行时会话（Session）**：执行器一轮对话的对象（`sessionId` / `resumeSessionId`），只回答「聊到哪了」。
- **脚本（Script）**：阶段上内联的步骤序列（同一连接上的多组 argv）+ 工作目录 + 环境变量 + 超时 + 跑法，绑定运行时；不产提示词、不续会话、不派活，每步有退出码供闸门判定。
- **运行时（Runtime）**：一条连接——执行器 `executorKey`、启动命令、profile、参数模板、启用开关与最近探测结论；不含执行配置。
- **执行器（Executor）**：协议适配插件，只负责调起并读回一轮，不参与派活决策。
- **运行（Run）**：一次执行单元，`purpose` = `stage` 或 `chat`（历史兼容）。
- **卡片（Card）**：一次待拍板或通知事项，`open → answered/resolved`。
- **线程（Thread）**：同一入口的事件与任务共享的上下文容器，按 `(source, externalRef)` 归并。
- **租约（Lease）**：调度器代运行时领取 run 后的持有凭证，超时由内核回收。
- **跳数（Hops）**：事件被 Agent 再次派生的层数，上限默认 8。
