---
type: explanation
status: active
---

# 架构：任务派生与完成汇聚（task-fanout）

> 行为契约见 [SPEC-task-fanout-模型与协议.md](../specs/SPEC-task-fanout-模型与协议.md)；母索引见 [ARCHITECTURE.md](./ARCHITECTURE.md)。
> 本文记录当前内部结构、数据与调用链锚点。

## 组件与调用链

- **协议**：`packages/core/protocol/src/inputs.ts::SpawnTask` 与 `Receipt.spawn` 定义输入；
  `packages/core/protocol/src/validate.ts::checkReceipt` 调 `checkSpawnTask` 做白名单校验；
  `packages/core/protocol/src/entities.ts::Task` 与 `WorkflowStage` 带子任务字段；
  `packages/core/protocol/src/facts.ts::TaskChildrenSettledPayload` 定义审计事实负载；`views.ts` 登记 `tasks.byParent`。
- **回执解析**：`packages/plugins/kit/src/receipt-fields.ts::parseSpawnList` 解析回执块 `spawn` 字段；整组非法只丢弃该键并记入 receipt
  issues。
- **内核**：`packages/core/kernel/src/scopes/spawn.ts::spawnFacts` 与 `childrenSettledFacts` 是纯决策函数。
  `commands/run.ts` 在 `run.receipt` 调派生并对同批完成事实循环触发汇聚；`commands/task.ts` 在进终态阶段或删除时调汇聚。
- **宿主与投影**：`packages/host/store/src/views.ts::readTasksByParent` 按 `parent_task_id` 过滤并按创建时间与 rowid 排序；`schema.ts`
  持久化新列。
- **客户端**：`KanbanBoard.tsx` 聚合子任务进度给 `TaskCard.tsx`；`TaskDetailPage.tsx` 读 `tasks.byParent`；
  `ThreadDetailPage.tsx` 按 `parentTaskId` 缩进任务树；`WorkflowEditor.tsx::hasRelayDetail` 只对智能体阶段露出三项配置。

## 数据与事实

- 任务派生字段：`parentTaskId`、`spawnedByRunId`、`batchNo`、`spawnKey`，`origin` 含 `'spawn'`；对应列 `parent_task_id`、
  `spawned_by_run_id`、`batch_no`、`spawn_key`。
- 阶段配置字段：`subtaskStageId`、`onChildrenSettled`、`spawnPolicy`（入 `StageInput` 与阶段相等比较），对应列 `subtask_stage_id`、
  `on_children_settled`、`spawn_policy`。
- 建子任务复用 `task.created`；审计事实 `task.children_settled` 负载为 `parentTaskId`、`childIds`、`batchNo`（当前 `null`）、`action`，
  不写业务表，效果由同批 `run.queued`、`task.moved`、`task.finished`、`task.archived` 或 `task.comment_added` 表达。
- `tasks.byParent` 入参 `{ taskId }` 返回直接子任务 `Task[]`，整棵子树由客户端组装。人工 `task.create` 带 `parentTaskId` 时写
  `origin='manual'`，
  继承父项目与线程（父无项目落默认目录，无线程建隐式线程）。

## 派生流程

1. `spawnFacts` 只取 `run.taskId` 为父；父不存在、阶段已结束、`spawnPolicy === 'off'` 或深度达上限（缺省 8）直接返回空事实。
2. 深度沿 `parentTaskId` 回溯（根为 0），有环或超过 64 次回溯提前停止；单次只处理 `spawn` 前 `maxSpawnItems`（缺省 32）项。
3. 幂等键 `item.key ?? item.subject`：同次调用内重复键跳过，同父已有同 `spawnKey` 子任务跳过。
4. 落点优先级：父工作流内有效的显式 `stageId` → 父阶段有效 `subtaskStageId` → 父当前阶段 → 工作流按 `position` 的首阶段；无落点跳过该条。
5. 子任务继承 `workflowId`、`projectId`、`threadId`；标题去空白截 200 码点、摘要截 2000 码点，写 `origin='spawn'` 与血缘字段。
6. 产 `task.created`（有线程时追加线程挂接事实），再走公共 `entryRunFacts` 按落点阶段决定是否排运行；不过规则引擎、不跨工作流。

## 汇聚流程

1. 触发点：任务进终态阶段、`task.remove`、以及 `run.receipt` 结算产生的 `task.finished` 批；同批阶段变化经 `batchTaskPhases` 与 `overrides` 计入。
2. 进入条件（全满足，否则空事实）：父存在且未结束；至少一个直接子任务；所有直接子任务阶段已结束（或被标结束/`removed`）；父无活跃 run；
   父无 `status='open'` 且 `key='children-settled'` 的卡。
3. 动作 `resolveRollupAction`：当前阶段 `onChildrenSettled` 优先；未配置时智能体入口取 `wake`、其余取 `notify`；每次先写一条
   `task.children_settled` 审计事实。
4. `wake`：经 `entryRunFacts` 再排一轮，`promptExtra` 列最多 20 个子任务标题并标注资料；父阶段不能派活或缺运行时只留审计。
5. `complete`：找父工作流 `builtin='done'` 阶段产 `task.moved` + `task.finished{outcome:'done'}`；找不到则产 `task.finished` +
   `task.archived` 兜底。
6. `notify`：产 `task.comment_added`（作者 `system`，正文截 2000 码点），不改阶段与运行。`run.receipt` 级联循环最多 8 轮，按父任务 `rolledUp` 去重。
7. 首次汇聚唤醒父任务后，新活跃 run 阻止同批重复触发；只有再次新增子任务并全部结束才形成新一轮汇聚。

## 边界与测试锚点

- 父任务 id、工作流、项目、线程不取自 Agent 自报，未知字段忽略；`childrenOf` 含 spawn 与人工挂接的直接子任务，交接任务血缘（`handoffFrom*`）不进本汇聚。
- 主要验证：`tests/kernel/scopes/spawn.test.ts`、`tests/kernel/scopes/spawn-branches.test.ts`、`tests/e2e/spawn.spec.ts`。
