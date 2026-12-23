---
type: explanation
status: active
---

# 架构：任务派生与完成汇聚（task-fanout）

> 行为契约见 [SPEC-task-fanout-模型与协议.md](../specs/SPEC-task-fanout-模型与协议.md)。
> 本文记录当前内部结构、数据与失败边界；目的、默认值语义与验收场景以规格为准。

## 组件与调用链

- **协议**：`packages/core/protocol/src/inputs.ts::SpawnTask` 与 `Receipt.spawn` 定义输入；
  `packages/core/protocol/src/validate.ts::checkReceipt` 调用 `checkSpawnTask` 做白名单校验；
  `packages/core/protocol/src/entities.ts::Task`、`WorkflowStage` 增加子任务字段；
  `packages/core/protocol/src/facts.ts::TaskChildrenSettledPayload` 定义审计事实负载；
  `packages/core/protocol/src/views.ts` 登记只读视图 `tasks.byParent`。
- **回执解析**：`packages/plugins/kit/src/receipt-fields.ts::parseSpawnList` 解析 Markdown 回执块里的
  `spawn` 字段；整组非法时只丢弃该键并记入 receipt issues，不影响同块其它键。
- **内核**：`packages/core/kernel/src/scopes/spawn.ts::spawnFacts` 与 `childrenSettledFacts` 是纯决策函数。
  `packages/core/kernel/src/scopes/commands/run.ts` 在 `run.receipt` 时调用派生；
  `commands/task.ts` 在任务进入终态阶段或删除时调用汇聚；`commands/run.ts` 对同批完成事实循环触发汇聚。
- **宿主与投影**：`packages/host/store/src/views.ts::readTasksByParent` 按 `parent_task_id` 过滤，
  按创建时间与 rowid 排序；`packages/host/store/src/schema.ts` 持久化任务与阶段的新列。
- **客户端**：`KanbanBoard.tsx` 从看板任务聚合子任务进度交给 `TaskCard.tsx`；
  `TaskDetailPage.tsx` 读 `tasks.byParent` 展示直接子任务；`ThreadDetailPage.tsx` 按 `parentTaskId`
  缩进展示任务树；`WorkflowEditor.tsx::hasRelayDetail` 只让智能体阶段露出三项配置。

## 数据与事实

- `Task` 的派生相关字段为 `parentTaskId`、`spawnedByRunId`、`batchNo`、`spawnKey`；`origin` 包含 `spawn`。
  落盘列为 `tasks.parent_task_id`、`spawned_by_run_id`、`batch_no`、`spawn_key`。
- `WorkflowStage` 新增 `subtaskStageId`、`onChildrenSettled`、`spawnPolicy`，并进入 `StageInput` 与
  阶段相等比较；对应列 `subtask_stage_id`、`on_children_settled`、`spawn_policy`。
- 复用 `task.created` 建子任务；新增审计事实 `task.children_settled`，负载为
  `parentTaskId`、`childIds`、`batchNo`（当前固定 `null`）、`action`。投影对该事实不写业务表，
  同批的 `run.queued`、`task.moved`、`task.finished`、`task.archived` 或 `task.comment_added` 表达效果。
- `tasks.byParent` 参数 `{ taskId }`，返回该任务的直接子任务 `Task[]`；整棵子树由客户端沿
  `parentTaskId` 组装。人工 `task.create` 带 `parentTaskId` 时写 `origin='manual'` 与父 id，
  继承父任务项目与线程；父任务无项目时落默认目录，父任务无线程时新建隐式线程。

## 派生流程

1. `spawnFacts` 的父任务只取 `run.taskId` 对应的任务；父不存在、阶段语义已结束、当前阶段
   `spawnPolicy === 'off'`、深度已达上限（缺省 8）时直接返回空事实。
2. 深度沿 `parentTaskId` 链回溯，根为 0；有环或超过 64 次回溯时提前停止。
   单次只看 `spawn` 前 `maxSpawnItems`（缺省 32）项。
3. 幂等键取 `item.key ?? item.subject`；同次调用内重复键跳过，同父任务已有同 `spawnKey` 子任务时跳过。
4. 落点由 `resolveSubtaskStage` 解析：父工作流内有效的显式 `stageId` 优先，其次父阶段有效的
   `subtaskStageId`，其次父当前阶段，最后按 `position` 取该工作流首阶段；没有落点则跳过该条。
5. 子任务继承父任务的 `workflowId`、`projectId`、`threadId`；标题去空白后截到 200 码点，
   摘要截到 2000 码点；写 `origin='spawn'`、`parentTaskId`、`spawnedByRunId`、`batchNo`、`spawnKey`。
6. 生成 `task.created`，有线程时追加 `withTask` / `taskAttachedFacts`，再走公共 `entryRunFacts`
   按落点阶段决定是否排独立运行；不调用规则引擎，不跨工作流。

## 汇聚流程

1. 触发点：任务进入终态阶段（`task.move` 到终态或运行驱动流转）、`task.remove`、以及
   `run.receipt` 结算产生的 `task.finished` 批。同批新增或完成的子任务阶段经 `batchTaskPhases`
   与 `overrides` 计入，不读取尚未投影的行。
2. 进入条件：父任务存在且阶段语义未结束；按 `parentTaskId` 找到至少一个直接子任务；每个子任务
   阶段语义已结束，或在 `overrides` 中被标为结束或 `removed`；父任务没有活跃 run；父任务没有状态为
   open 且 `key='children-settled'` 的卡。任一条不满足返回空事实。
3. 动作由 `resolveRollupAction` 计算：父任务当前阶段显式 `onChildrenSettled` 优先；未配置时
   智能体入口取 `wake`，其余取 `notify`。每次触发都先写一条 `task.children_settled` 审计事实。
4. `wake` 通过 `entryRunFacts` 再排一轮，`promptExtra` 是内核确定性文本，列出最多 20 个已完成
   子任务标题并标注为资料；父阶段不能派活或运行时缺失时只留审计事实，不产生运行。
5. `complete` 找父工作流的 `builtin='done'` 阶段：找到则产 `task.moved` 与
   `task.finished{outcome:'done'}`，父任务留在看板；找不到时产 `task.finished` 与 `task.archived` 兜底。
6. `notify` 产 `task.comment_added`，作者 `system`，正文为同类提示文本并截到 2000 码点；
   不改父任务阶段与运行状态。`run.receipt` 的级联循环最多 8 轮，按父任务 `rolledUp` 去重，
   覆盖孙子完成后逐层向上汇聚。
7. 首次汇聚唤醒父任务后，其新运行属于活跃 run，可阻止同一批完成再次触发；父任务再次出现新增
   直接子任务并全部结束时才会形成新的汇聚轮次。

## 约束与测试锚点

- 父任务 id、工作流、项目、线程不取自 Agent 自报；输入白名单只读规格列出的五项，未知字段被忽略。
- `childrenOf` 同时包含 spawn 与人工挂接的直接子任务；交接任务的血缘走 `handoffFrom*`，不进本汇聚。
- 批量字段仅入账，所有直接子任务按同一轮处理；跨工作流派生沿用交接能力，不扩展本能力的字段。
- 主要验证：`tests/kernel/scopes/spawn.test.ts`、`tests/kernel/scopes/spawn-branches.test.ts`、
  `tests/protocol/validate.test.ts`、`tests/plugins/shared/receipt-fields.test.ts`、
  `tests/e2e/spawn.spec.ts`、`tests/renderer/src/apps/ai-workflow/components/WorkflowEditor.test.tsx`。
