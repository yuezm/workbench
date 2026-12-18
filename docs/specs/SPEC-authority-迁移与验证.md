---
type: spec
status: active
---

# Spec: authority · 迁移与验证

> 返回 [SPEC-authority.md](./SPEC-authority.md)

## 兼容、重建与迁移

### 规则集无 `authority` 块

- **口径**：兼容模式：全部 explicit，行为等价 M45；`authority.current` 显示 `compat`

### 老 `event.received` payload 无 `identity`

- **口径**：归一为 `{kind:'system', id:'unknown', addressed:true}`，`events.identity_kind='system'`；**不伪造**真实发起者

### 存量任务（A1 前创建）

- **口径**：不补发 `mandate.granted`；`mandates` 无行，UI 标 `legacy`；`attention.revoked` 不对其触发

### 存量的 `run.approvals`（只读日志）

- **口径**：不迁移为事实（保持「导入不伪造因果」原则），仅后续新提权入账

### `KERNEL_VERSION`

- **口径**：升一档；投影表随之变化（清单见 `PROJECTION_TABLES`）；首启全量重建，历史行为由事实日志保留

### 契约演进顺序

- **口径**：先 `normalize*` 再改 DDL/契约（同 [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md#重建与指纹) 的教训）

## 约束与预算

- **纯度**：本域的四个文件不得出现 `node:*`、`Date.now`、`Math.random`、`fetch`、跨层 import；`tests/kernel/purity.test.ts` 的扫描范围扩到这四文件。
- **行数**：`scripts/check-kernel-budget.mjs` 定两个预算——`core/` ≤2000 行、单个 `scopes/<域>` ≤900 行、`decide.ts` ≤220 行；
  不设逐文件细表（`admission.ts` / `mandate.ts` / `assess.ts` 各自落在 `scopes/` 的 900 行上限内）。`decide.ts` 只加表项。
- **禁止**：新增配置表或配置文件（`authority` 只在 `rule_sets` 行内）；新增插件类型；在 `admit` 里调用模型；把 `assess` 结论直接写成 `task.created` 而不经
  `admission`/`mandate`。
- **性能**：`attention.open` 的装载 + 派生 p99 ≤ 8 ms（与「装载 + decide」同一预算口径）；单批研判 ≤20 条候选、≤80k 字符提示词。

## 错误

<!-- prettier-ignore -->
| code | 触发 |
| --- | --- |
| `invalid_input` | `identity` 缺失（外部来源）、`authority` 形状非法、`assessBatch` 越界 |
| `forbidden` | 非 owner 调 `approval.decide`；对已撤销任务派活 |
| `not_found` | `approvalId` / `mandateId` 不存在 |
| `conflict` | `approvalId` 已决、`card` 非 open、`turn` 或 `leaseId` 不匹配 |
| `unsupported` | 研判 run 的回执带 `events[]` / `ask[]` / `spawn[]` |

准入拒绝**不是**错误：它是 `event.denied` 事实（审计可见，不打断来源）。

## Authority 测试

### `tests/kernel/admission.test.ts`

- **覆盖**：模式矩阵每格一条（7 类 × 3 模式）；名单/机器人/receiveAll；兼容模式退化为 explicit；`identity` 缺失拒收

### `tests/kernel/scopes/mandate.test.ts`

- **覆盖**：授予范围计算（阶段/项目/权限上限）、`runAccessOf` 取交集、五种 basis 的重校验、`stop` 撤销、换版影响面、存量任务 legacy 不触发注意力

### `tests/kernel/scopes/assess.test.ts`

- **覆盖**：攒批与上限、覆盖校验（漏一条/多一条/证据缺失）、`via='failed'` 的重试与 `denied{assess-failed}`、observe 的 `wouldAccept`、研判 run 派生事件被拒

### `tests/kernel/attention.test.ts`（A4，未建）

- **覆盖**：五类排序、notice 不进入、同任务 ask 合并与 count、200 条截断、完成/已解卡片排除

### `tests/protocol/authority.test.ts`

- **覆盖**：`authority` 校验边界（名单条数、枚举、上限）、`identity` 白名单、事实 payload 全等

### `tests/host/approval.test.ts`（A4，未建）

- **覆盖**：范围内自动放行留痕、越界开卡并释放租约、拒绝回执行器、20 分钟超时按拒绝

### `tests/host/schema.test.ts`（扩）

- **覆盖**：22 表重建等价；老事实归一后 `events.identity_*` 为 `system`

### `tests/e2e/api-only.spec.ts`（扩）

- **覆盖**：「webhook 事件 → 无权 → 拒绝」与「有权 → 研判 → 接单 → 越界提权 → 卡片 → 放行」两条端到端

### `tests/kernel/purity.test.ts`（扩）

- **覆盖**：新四文件纯度扫描

**决策黄金测试不变式**：同一 `(view, input, now, env)` 重复决策结果全等；`attentionOf` 同输入同序；准入与研判都不读时钟（`now` 由边界传入）。

## 里程碑与验收

> 状态（2026-11-19）：**A1 / A2 / A3 已落地**（scopes/{admission,mandate,assess}.ts、mandates / ssessments 投影、
> uthority.current 视图、规则页授权编辑区）；**A4 未开工**——ttention.ts、ttention.open、ApprovalRecord / AttentionItem 全仓零实现，
> un-approvals.ts 仍是只读日志。

### **A1 准入**（约 2 周）

- **内容**：`authority.ts` 契约、`admission.ts`、`event.received.identity`、`event.admitted/denied`、`authority.current` 视图、
  规则页「授权」编辑区
- **验收**：模式矩阵 21 条用例全绿；兼容模式零行为变化（现有 e2e 一条不改仍过）；`pnpm verify:all` 全绿

### **A2 授权**（约 2 周）

- **内容**：`mandate.ts`、`mandates` 投影、`tasks` 两列、恢复前重校验、换版影响面 + 聚合通知、任务详情「授权」面板
- **验收**：任一任务能答五问（谁/凭哪条/什么强度/多大范围/哪版）；换版后 `policy.impacted` 列出受影响任务；存量任务标 legacy

### **A3 研判**（约 2–3 周）

- **内容**：`assess.ts`、`purpose='assess'` run、提示词段、`assessments` 投影、`assess.pending` 视图、observe 复盘清单
- **验收**：覆盖/证据校验用例全绿；研判 run 无法派生副作用；`observe` 期自动接单数 = 0

### **A4 注意力与提权**（约 1.5–2 周）

- **内容**：`attention.ts`、`attention.open` 视图、`AttentionPanel`、`approval.*` 事实与桥接改造、`run.approvals` 降级为证据
- **验收**：五类排序用例全绿；提权 100% 有事实；`notice` 不进顶部条；`pnpm verify:all` 全绿

每个里程碑的完成门槛固定：`pnpm verify:all` 全绿（含 `verify:guards` 的内核预算与 `verify:coverage` 的改动行）、新增测试文件进
`docs/testing/TEST-CASES.md`、`docs/testing/ACCEPTANCE.md` 补人工走查行、无新增第三方依赖。

## 不吸收的部分

<!-- prettier-ignore -->
| 明确不做 | 理由 |
| --- | --- |
| `dsh-superagent` 的 Engine / Store / Effects / 2s pass | 本仓已有事实日志 + 投影 + 租约 + 单定时器；换过去等于丢掉重建与纯度 |
| 它的 Thread / Subscription 模型 | 本仓线程已是状态实体（`threads` 投影 + 串行闸门 + 派生上下文） |
| 它的常驻主 Session 研判 | 改为 `purpose='assess'` 的一次 run，成本与打断都更低 |
| 它的面板与迁移脚本 | 只用信息架构；本仓迁移是 `format` 重建 |
| `agent-autoloop` 的 `rules.json` 文件源 | 规则只从 DB 事实来，避免双真相源 |
| 远端 worker / 多机领取 | 本域不引入新传输；`approval` 与失败恢复都在本机闭环 |
