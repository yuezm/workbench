---
type: explanation
status: active
---

# 架构：任务派生与完成汇聚（task-fanout）

> 行为契约（字段约束、落点优先级、幂等与汇聚规则、验收场景）见
> [SPEC-task-fanout.md](../specs/SPEC-task-fanout.md)；母索引见 [ARCHITECTURE.md](./ARCHITECTURE.md)。
> 本文只记录内部代码锚点与数据流链路，不复述 SPEC 中的规则阈值。

## 组件与代码锚点

- **协议层**：`packages/core/protocol/src/inputs.ts::SpawnTask` 与 `Receipt.spawn` 定义输入；
  `packages/core/protocol/src/validate.ts` 中 `checkReceipt` 调内部函数 `checkSpawnTask` 做白名单校验；
  `packages/core/protocol/src/entities.ts` 的 `Task` 与 `WorkflowStage` 携带子任务与汇聚配置字段；
  `packages/core/protocol/src/facts.ts` 的 `TaskChildrenSettledPayload` 定义审计事实负载；
  `packages/core/protocol/src/views.ts` 登记 `tasks.byParent`。
- **回执解析**：`packages/plugins/kit/src/receipt-fields.ts` 校验 `spawn` 字段（MCP `spawn_tasks` 与 `command` 围栏共用）；
  文本围栏下非法条目在解析期丢弃并降级为回执 issues，与协议期整组拒绝是两条不同入口（对应 SPEC「对外契约」）。
- **内核决策**：`packages/core/kernel/src/scopes/spawn.ts` 导出纯函数 `spawnFacts`（派生）、`childrenSettledFacts`（汇聚）与
  `resolveRollupAction`（动作推断）。
  触发挂在 `packages/core/kernel/src/scopes/commands/run.ts`（结算 `run.receipt` 时先派生，再对同批完成事实循环触发汇聚并叠加
  `batchTaskPhases` 覆盖）与 `packages/core/kernel/src/scopes/commands/task.ts`（任务进终态阶段或删除时触发汇聚）。
  子任务建单复用 `task.created` 与公共 `entryRunFacts`（`packages/core/kernel/src/scopes/task-effects.ts`），不走规则引擎。
- **宿主与投影**：`packages/host/store/src/views.ts` 内 `readTasksByParent` 按 `parent_task_id` 过滤排序；
  `packages/host/store/src/schema.ts` 持久化派生列。
- **客户端**（以下组件均位于 `packages/client/app-ai-workflow/src/components/`）：`KanbanBoard.tsx` 聚合进度给 `TaskCard.tsx`；
  `TaskDetailPage.tsx` 读 `tasks.byParent`；`ThreadDetailPage.tsx` 按 `parentTaskId` 缩进任务树；
  `StagePanel.tsx` 内 `hasRelayDetail` 只对智能体阶段露出子任务与汇聚配置（由 `WorkflowCanvasPage.tsx` 挂载）。

## 数据落点

- 任务派生字段 `parentTaskId` / `spawnedByRunId` / `batchNo` / `spawnKey` 与 `origin='spawn'` 落在 `tasks` 投影对应列；
  人工 `task.create` 挂接也写 `parentTaskId`，但 `origin` 记为 `'manual'`。
- 阶段配置字段 `subtaskStageId` / `onChildrenSettled` / `spawnPolicy` 随 `StageInput` 与阶段相等比较一起持久化。
- `task.children_settled` 是纯审计事实，不写业务表；实际效果由同批产出的 `run.queued`、`task.moved`、`task.finished`、
  `task.archived` 或 `task.comment_added` 表达——保证回放审计事实本身不会二次执行业务写。

## 内部链路要点

- **派生链**：`run.receipt` → `spawnFacts`（父上下文只取 `run.taskId` 回溯深度与幂等键）→ 逐条产 `task.created`（必要时带线程挂接事实）
  → `entryRunFacts` 决定落点阶段是否立即排运行。不跨工作流，因此工作流、项目、线程都能从父任务直接拷贝。
- **汇聚链**：终态/删除/回执结算统一汇入 `childrenSettledFacts` → 检查父任务活跃 run 与同键 open 卡防止重入 → 先落
  `task.children_settled` 审计事实 → 按 `resolveRollupAction` 分派 `entryRunFacts`（wake）/ `task.comment_added`（notify）/
  完成阶段迁移（complete）。多级父子在 `run.receipt` 内用有界循环逐层向上冒泡，并用本轮已产出的父任务终态标记去重。

## 验证锚点

- 内核单测：`tests/kernel/scopes/spawn.test.ts`、`tests/kernel/scopes/spawn-branches.test.ts`（派生、护栏与三种汇聚分支）。
- 端到端：`tests/e2e/spawn.spec.ts`（真实回执 → 子任务物化 → 汇聚）。
