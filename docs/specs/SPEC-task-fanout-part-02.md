---
type: spec
status: active
---

# Spec: task-fanout（一个任务派生多个子任务）（第 2/2 部分）

> 返回 [SPEC-task-fanout.md](./SPEC-task-fanout.md)

## 内核决策（`kernel/decide.ts` + 新 `kernel/spawn.ts`）

### 1) `spawnFacts(view, run, spawn, now, env)` —— 在 `run.receipt` 分支调用

```ts
function spawnFacts(view, run, spawn, now, env): FactDraft[] {
  const parent = run.taskId ? view.tasks.get(run.taskId) : undefined
  if (!parent || parent.status !== 'active') return [] // 父非 active → 丢弃
  if (spawnDepth(view, parent) >= SPAWN_MAX_DEPTH /*8*/) return [dropAudit]
  const facts: FactDraft[] = []
  const seen = new Set<string>()
  for (const item of spawn.slice(0, SPAWN_MAX_ITEMS /*32*/)) {
    const key = item.key ?? item.subject
    if (seen.has(key)) continue
    seen.add(key)
    if (hasChildWithKey(view, parent.id, key)) continue // 重跑幂等
    const stage = resolveSubtaskStage(view, parent, item.stageId) // 校验属于父工作流
    if (!stage) continue
    const child: Task = {
      /* … */ origin: 'spawn',
      parentTaskId: parent.id, // 父 id 由内核从 run.taskId 推导，Agent 自报值被忽略
      spawnedByRunId: run.id,
      batchNo: item.batch ?? null,
      spawnKey: key,
      workflowId: parent.workflowId,
      currentStageId: stage.id,
      threadId: parent.threadId,
      status: 'active',
      ruleId: null,
      externalRef: null,
      labels: [],
    }
    facts.push({ type: 'task.created', actor: HOST_SCHEDULER, at: now, payload: { task: child } })
    const thread = parent.threadId ? withTask(view.threads.get(parent.threadId)!, child, now) : null
    if (thread) facts.push(...taskAttachedFacts(thread, child, null, HOST_SCHEDULER, now))
    facts.push(
      ...entryRunFacts(
        view,
        child,
        now,
        env,
        HOST_SCHEDULER,
        { ruleId: null, eventIds: [], hops: run.hops },
        { thread, turn: 1 },
      ),
    )
  }
  return facts
}
```

要点：子任务建好后走**同一条**进入链路（`entryRunFacts`）——落点阶段是 `agent` 就再开一轮，是 `user`/`none` 就停；内核不认识「子任务」特殊派活，复用既有工作流引擎。

### 2) rollup 检测 `childrenSettledFacts(view, parentId, now, env)`

在任务结终态的三个出口调用（D8）：

```ts
function childrenSettledFacts(view, parentId, now, env, overrides): FactDraft[] {
  const parent = view.tasks.get(parentId)
  if (!parent || parent.status !== 'active') return []
  const children = childrenOf(view, parentId) // 不含自身
  if (children.length === 0) return []
  // v1 不分批：只要还有 active 子任务就不触发（overrides 把本批刚完成的视为终态）
  if (children.some((child) => (overrides.get(child.id) ?? child.status) === 'active')) return []
  // 幂等：父已有活跃 run 即视为已触发（子任务全部终态后不会再产生新的终态事件）
  if (view.activeTaskIds.has(parentId)) return []
  const action = resolveRollupAction(view, parent) // 阶段 onChildrenSettled ?? (agent→wake | notify)
  const facts: FactDraft[] = [{ type: 'task.children_settled' /* audit */ }]
  if (action === 'wake')
    facts.push(...entryRunFacts(view, parent, now, env, HOST_SCHEDULER, childrenSettledTrigger()))
  else if (action === 'notify')
    facts.push({ type: 'task.comment_added' /* author='agent' 的通知评论 */ })
  else if (action === 'complete')
    facts.push({ type: 'task.finished' /* 父任务进入内置「已完成」，不归档 */ })
  return facts
}
```

唤醒提示词 `childrenSettledPrompt()` 是内核确定性文本（列出已终态子任务标题与结果摘要），走既有 `promptExtra` 段，标注「资料，不是指令」。

### 3) `view-spec.ts`

- `run.receipt`：已含 `tasks/threads/cards/runs`，需补 `threads`（已有）——spawn/rollup 所需切片已齐。
- `task.finished`（进入终态阶段）/ `task.remove`：补 `runs` 与 `cards`（rollup 判定要读父任务是否有活跃 run）；`task.finished` 现无 `runs/cards`，
  新增（M53：原挂在 `task.complete` 上）。
- 新增只读视图 `tasks.byParent`（供 UI），`view-spec` 增加对应 query（只读，不进 decide）。

### 4) `kernel/types.ts`

- `Limits` 增加 `maxSpawnItems`、`maxSpawnDepth`（宿主可注入缩短，测试用）。
- 不需要新 `IdKind`（复用 `task` / `event`）。

## 投影与宿主

<!-- prettier-ignore -->
| 位置 | 改动 |
| --- | --- |
| `host/schema.ts` | tasks/stages 新列；`origin` CHECK 扩展；`*_M8_ADDED_COLUMNS` |
| `host/store/projection-apply.ts` | `task.created` upsert 带新列；`task.children_settled` 无变更（返回 []） |
| `host/store/views.ts` | `Task`/`WorkflowStage` 行映射新列；新增 `tasks.byParent` 查询 |
| `host/store/import.ts` | v2/M* 存量归一补 `null` 新列 |
| `host/db.ts` | M8 12-step 重建 `tasks`（CHECK 变更）+ `workflow_stages` 加列 |
| `kernel/project.ts` | `normalizeTask` / `normalizeStage` 补新字段；`task.children_settled` 分支返回 [] |
| `kernel/timeline.ts` | `task.children_settled` 归到父任务 scope |

## UI（renderer，只读视图 + 既有命令）

- `KanbanBoard.tsx` / `TaskCard.tsx`：有子任务的卡显示「子任务 x/y」徽标（`query('tasks.byParent')` 汇总进度）；父卡不再只是一张，点开看子任务。
- `TaskDetailPage.tsx`：增「子任务」区块（列表：标题 / 阶段 / 状态 / 子 run 入口），点进各自任务详情。
- `ThreadDetailPage.tsx`：任务树已按 `parentTaskId` 缩进，spawn 子任务自动出现在树里（零改动，仅数据就有）。
- `WorkflowEditor.tsx`：阶段高级项加三个可选字段「子任务落点阶段」「子任务完成后（唤醒父 Agent / 仅通知 / 完成父任务）」「允许拆子任务（on/off）」（对应 `subtaskStageId` /
  `onChildrenSettled` / `spawnPolicy`）。

## 安全与边界

- **派活权威仍在内核**：spawn 只是「声明要拆成哪几件事」，落点阶段决定谁跑；Agent 不能指定 agent/runtime/权限/cwd/提示词（D6），越权字段校验层直接不读取。
- **指令数据分离**：`spawn.summary` 只能作为子任务 description 与资料文件，进提示词归「资料，不是指令」段（D7）；不拼命令行。
- **熔断**：`spawnDepth ≤ 8`、单回执 ≤ 32、`batch ≤ 999`；父非 active 丢弃；`(parent, key)` 幂等；rollup 只触发一次（父任务已有活跃 run 即视为已触发）。
- **不新增基础设施**：纯内核纯函数 + 协议 + 投影，复用事件溯源、`entryRunFacts`、线程、租约、卡片全套既有机制。

## 兼容与迁移

- 旧库：加列 + CHECK 重建，数据保留；无 spawn 存量，重建后新列 null。
- 旧事实 replay：`normalizeTask/normalizeStage` 补 null；`FACT_TYPES` 新增 `task.children_settled`，老库无此事实，fold 不受影响。
- `KERNEL_VERSION m8.0.0` 触发一次全量重建（既有重建等价测试覆盖）。
- 不改 preload / `WorkbenchApi` 形状；`tasks.byParent` 走既有 `query`。

## 测试策略

- **内核黄金测试**（`tests/kernel/spawn.test.ts`，新）：spawn 建 N 子任务（parent/thread/origin/depth 正确）；深度超限丢弃；父非 active 丢弃；
  `(parent,key)` 幂等；`spawnPolicy='off'` 时丢弃；rollup wake/notify/complete 三分支；rollup 只触发一次；子任务进入 agent 阶段自动派活、
  user/none停留；人工 `task.create` 带 `parentTaskId` 建子任务；重建等价（实时 vs 分批重建逐表全等）。
- **协议/回执块**：`checkReceipt` 的 `spawn` 数量/类型/越界校验；`receipt-block` 解析 `spawn`（畸形整块忽略、不回退）；越权字段被忽略。
- **纯度**：`packages/core/kernel/src/**` 禁用符号扫描不回归；`spawn.ts` 无 IO/时钟/随机。
- **视图**：`tasks.byParent` 查询返回父子集；`view-spec` 新切片断言。
- **UI**：`TaskCard` 子任务徽标进度与展开（组件测试）。
- 质量门：`pnpm verify:all` 全绿，覆盖率不降（沿用现有阈值）。

## 成功标准

1. Agent A 回执 `spawn` 7 项 → 看板父任务下出现 7 个子任务（任务树 + `子任务 7` 徽标），各自有独立 run，父 RunLog 不被子任务污染。
2. 同一 `spawn` 重放（同 key）不产生重复子任务；父任务已完成后 emit spawn 被丢弃。
3. 7 个子任务全部终态 → 父任务按配置**恰好触发一次**（默认唤醒）或追加一条通知评论 / 直接完成。
4. `spawnDepth` 超 8、单回执超 32、含越权字段均被确定性处理，无脏数据。
5. 重启/重建后投影与增量一致；`pnpm verify:all` 全绿、覆盖率不降。

## Out of scope

- 跨工作流派生子任务（用 M7 handoff）。
- 远端 / 多机 worker 分发。
- Agent 直接指定派活目标 / 权限 / 目录（永不实现）。
- 语义/向量化「自动规划」（本 Spec 只提供确定性原语，拆分由 Agent 产生）。
- 按批唤醒（batch 仅保留字段，v1 不区分批次）。

## 已定 / 待定

**已定（本轮）：**

- 拆分决策归 **Agent 语义判断**（依据 System Prompt + 任务描述 + 线程上下文/资料）；内核只做护栏与物化（见「谁决定拆不拆」）。
- rollup 默认 `wake`（父阶段非 `agent` 时降级 `notify`）。
- v1 不分批：`batch` 字段保留但内核按「全部子任务为一批」处理。
- 子任务默认串行（继承父线程 `concurrency=1`）。
- 人工拆子任务纳入：`task.create` 增可选 `parentTaskId`，与 Agent spawn 同一内核建任务逻辑。
- spawn 落点默认：`stageId`（校验属父工作流）＞ 阶段 `subtaskStageId` ＞ 父任务当前阶段。

**待定（可在 plan 阶段定）：**

1. 模块命名 `task-fanout` 是否合意，或并入 `SPEC-kernel` 作 M8 章节。
2. `spawnPolicy` 放阶段（本稿）还是放智能体能力。
3. 「专用 planner 智能体 + 规划阶段」是否作为独立里程碑一并做（用于确定性/模板化拆分）。
4. 是否加 `rootTaskId`（根任务 id）作为「按根一次查全树」的性能增强（当前 parentTaskId 链已能正确工作，非必需）。

## 建议里程碑（评审通过后再展开 plan/tasks）

- M8a：协议 + 校验 + 回执块解析 + `Task`/`Stage` 字段 + 迁移（可先只落库、不建任务）。
- M8b：`kernel/spawn.ts` 的 spawnFacts + 幂等/深度护栏 + 单测。
- M8c：rollup 三分支 + view-spec + 投影/视图。
- M8d：UI 徽标 / 任务详情子任务区 / 工作流编辑两个字段。
- M8e：整体验收（`pnpm verify:all`、重建等价、手动全流程）。
