---
type: spec
status: active
---

# Spec: ai-workflow（个人AI工作流）（第 4/5 部分）

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 运行时（v2，2026-11-03 重做）（续 2）

### 回执 `notices` → 卡片

- **类型**：`kind='notice'`（`options` 空，不阻塞）

- **打扰级别**：只知会（**不发系统通知**，应用内同文案合并）

- **出口**：`ApprovalBar` 的「通知」栏 + 落点内 `×` 整组关闭；IM 通道（`feishu`）**不发消息**、只 ack 送达

### 内核建卡（阶段走不动，M55）

- **类型**：`kind='stall'`（要人接手，不挂等的 run）

- **打扰级别**：打断（与 `ask` 同口径；无人接手按梯度重推）

- **出口**：desktop / feishu 都投（`needsAnswer` 认 `stall`）；回答=「我去处理」并关掉提醒

### `task.finished`（宿主/智能体推进 / 人拖到终态列）

- **类型**：事实

- **打扰级别**：查看级（一条结局通知）

- **出口**：`host/notices` → `sdkHost.notify`

### `run.failed`（终态失败，`taskId` 非空）

- **类型**：事实

- **打扰级别**：查看级（一条结局通知，多个任务失败合并带数量）

- **出口**：同上

### `stage.errored`（M55：阶段走不动，任务进「已阻塞」）

- **类型**：事实

- **打扰级别**：打断（一条停机通知 + 一张 `kind='stall'` 卡）

- **出口**：`host/notices` → `sdkHost.notify`；卡走 desktop / feishu，无人接手时按 15min / 1h / 4h 重推

### 人在 UI 里自己点的完成（`actor.kind==='owner'`）

- **类型**：事实

- **打扰级别**：不通知

- **出口**：只写事实与活动流

### （历史）聊天轮次失败（`run.failed` 且 `taskId===null`）

- **类型**：事实

- **打扰级别**：不通知

- **出口**：聊天轮不产生界面入口，宿主仍不弹系统通知

### 过程、假设、未核验清单、前置条件

- **类型**：正文文字

- **打扰级别**：不通知

- **出口**：回复正文 / 任务活动流

打扰收敛的三条机制：

1. **卡片级去重，不按 run 合并**：desktop 通道对「同一张卡的同一个 `version`」只弹一次（重启补投、通道重放不再打扰），卡片原地更新（`version + 1`，问题变了）照弹——`ask`
   是一个个独立的决定，两张卡就是两次打扰；`notice` 从不弹系统通知。被跳过的卡照常 ack `delivered`（投影即送达，跳过通知不算投递失败）。

2. **应用内合并只给通知**：`ApprovalCards` / `ApprovalBar` 把「同落点 + 同标题 + 同正文」的 `notice` 合并成一行（`×N`，一个 `×` 整组关闭）；`ask` 永远一张一条，
   不合并。

3. **回执口径约束**：提示词要求「同一轮只发一张 `ask` 卡承载同一决策的全部待定项」，`notices` 只写会改变人判断的一句话——噪音在上游就被砍掉。

4. **结局通知不重复**：一批事实里同一任务只产一条；失败按任务去重后聚合，标题带数量。

5. **卡随结束收起**：run 落终态（成功 / 失败 / 取消）或任务完成后，内核在决策出口把它名下还 `open` 的卡统一 `card.resolved{reason:'cancelled'}`——信息卡不阻塞，
   任务一结束就不该再出现在「待审批 / 通知」里（`kernel/cards.closeCardsOnFinish`）。

6. **IM 通道只推「需要你拍板的卡」**：`feishu` 通道只投 `ask` 卡，且只投仍 `open` 的；`notice` 卡不落成一条消息（工作台里已经能看到它，再发一张卡就是重复打扰），任何状态都只 ack
   `delivered`。终态只改「这条连接确实发过」的那条消息，没发过的卡照旧 ack、不在飞书里凭空多一张。工作台不做聊天——飞书不订阅入站消息、不派活、不回帖进展。老数据缺 `kind` 的按「没有选项」判为信息卡，
   两处通道各自兜底同口径。

`kind` 的判据由内核建卡时写明（`kernel/cards.ts`）。M12 改了 `cards` 的投影列，`KERNEL_VERSION` 随之递增到 `M12.0.0`——不递增就不会重建，
`ALTER TABLE ... DEFAULT 'ask'` 会把 M12 之前的**信息卡全部写成 ask**，界面上表现为「通知混进待审批、没有关闭按钮」。
老事实重建时按「`options`是否为空」归一（`kernel/project.normalizeCard`）；渲染层另有一层同口径兜底（`apps/ai-workflow/model/cards.ts`），
宿主没升级时也不会把通知塞进待审批。

## IPC 契约（M5：三动词）

契约定义在 `packages/core/protocol/src`（命令/视图/推送）与 `packages/contract/api/src/index.ts`，preload 只暴露
`window.workbench`；renderer 禁止直接 import electron/fs/child_process。**旧 `window.aiWorkflow`
命名空间与 `src/shared/ai-workflow-api.ts` 已删除**（AI 工作流 app 的读写在三动词上完成）。

### `runtimes.list()`

- **M5 走法**：`query('runtimes.all')`

### `runtimes.statuses()`

- **M5 走法**：`query('runtimes.statuses')`

### `runtimes.detect()`

- **M5 走法**：`query('runtimes.detected')`（宿主视图，只读）

### `runtimes.executors()`

- **M5 走法**：`query('runtimes.executors')`（宿主视图，只读）

### `runtimes.models(id)`

- **M5 走法**：`query('runtimes.models', { runtimeId })`（宿主视图）

### `runtimes.default-workdir`

- **M5 走法**：`query('runtimes.default-workdir')`（宿主视图，无参数；`workdir` 留空时执行器实际用的绝对路径）

### `runtimes.create/update/remove`

- **M5 走法**：`dispatch({ type:'runtime.create' | 'runtime.update' | 'runtime.remove', commandId, ... })`

### `runtimes.probe(id)`

- **M5 走法**：`dispatch({ type:'runtime.probe', commandId, id })`（宿主探测 → 落 `runtime.probed`）

### `agents.*`

- **M5 走法**：`query('agents.all')` + `dispatch({type:'agent.create' | 'agent.update' | 'agent.remove'})`

### `workflows.*`

- **M5 走法**：`query('workflows.all')` + `dispatch(workflow.*)`

### `tasks.list(workflowId)`

- **M5 走法**：`query('tasks.byWorkflow', { workflowId })`

### `tasks.create/moveToStage/archive/remove`

- **M5 走法**：`dispatch({type:'task.create' | 'task.move' | 'task.archive' | 'task.remove'})`（
  `task.create.input.projectId` 必填，M10；`task.archive` 可逆，`{ archived: false }` 取消归档，M53）

### `projects.list()`

- **M5 走法**：`query('projects.all')`

### `tasks.listByProject(projectId)`

- **M5 走法**：`query('tasks.byProject', { projectId })`；没有项目的任务走 `query('tasks.unassigned')`（M10）

### `projects.create/update/remove`

- **M5 走法**：`dispatch({type:'project.create' | 'project.update' | 'project.remove', commandId, ...})`

### `pickFolder()`

- **M5 走法**：`window.workbench.pickFolder()`（宿主原生目录选择器；取消返回 `null`）

### `runs.listByTask(taskId)`

- **M5 走法**：`query('runs.byTask', { taskId })`

### `runs.events(runId)`

- **M5 走法**：`query('run.events', { runId })`

### `cards.open()`

- **M5 走法**：`query('cards.open')`

### `cards.answer(cardId, index)`

- **M5 走法**：`dispatch({type:'card.answer', commandId, cardId, optionIndex, via:'ui'})` → `value` 是回答后的卡

### `chat.listConversations()`

- **M5 走法**：`query('conversations.byProject', { projectId })` / `query('conversations.unassigned')`（M11：按当前项目取；
  `conversations.all` 仍在，供跨项目解析）

### `chat.listMessages(cid)`

- **M5 走法**：`query('messages.byConversation', { conversationId })`

### `chat.createConversation`

- **M5 走法**：`dispatch({type:'chat.create', commandId, agentId, projectId})` → `value` 是新对话（`projectId` 省/null = 默认目录）

### `chat.send(cid, content)`

- **M5 走法**：`dispatch({type:'chat.send', commandId, conversationId, content})`

### `chat.removeConversation`

- **M5 走法**：`dispatch({type:'chat.remove', commandId, conversationId})`（宿主先取消活跃 run）

### `chat.cancel(cid)`

- **M5 走法**：`dispatch({type:'chat.cancel', commandId, conversationId})`

### `chat.archiveConversation(cid, archived)`

- **M5 走法**：`dispatch({type:'chat.archive', commandId, conversationId, archived})`（缺省归档；不删消息/run）

### `chat.onEvent(cb)`

- **M5 走法**：`subscribe(handler)` 的 `{kind:'stream' | 'stream-end'}`（过滤 `conversationId`）

### `onChanged(cb)`

- **M5 走法**：`subscribe(handler)` 的 `{kind:'facts', seq, types}`（按类型失效、按需重取）

- 所有写命令带 `commandId`；宿主 `commands` 表按事实区间回放，重复提交不重复产事实（reject 不缓存）。
- `runtimes.create` 的 `RuntimeInput`：`name` 必填，其余可省略。`executorKey` / `command` / `profile` 的缺省值由宿主按所选执行器插件 manifest
  补齐（未指定 key 取注册表首项，未知 key 给可读错误），`argsTemplate` 缺省为空串；创建前按补齐后的配置探测，失败不落库。
- `RuntimeExecutorChoice = { key, label, command, profile }`（顺序即 `registry.executors` 顺序）；`DetectedRuntime`
  形状见「检测（detect）」。宿主视图只读：不写库、不发失效。
- renderer 侧统一经 `shell/kernelStore`（先订阅后 `kernel.seq` 快照、按 seq 续传、失效重取、单订阅）；
  看板「执行中」读 `tasks.executing`，不再逐任务推导。聊天流旁路只做实时显示，事实才是数据源。
- 契约新增**不得**改动 `WorkbenchApi` 的形状；新增能力走新命令 + 新视图，不恢复具名 RPC。

## Code Style

同 shell（TS strict；组件 PascalCase、函数/变量 camelCase、常量 UPPER_SNAKE_CASE；命名导出）。核心风格——阶段流转是纯函数，返回新状态与待执行效果：

```ts
export type StageEffect =
  { type: 'createRun'; stageId: string; agentId: string } | { type: 'waitUser' } | { type: 'none' }

/** 纯函数：不读写库、不 spawn；由宿主执行返回的 effects */
export function moveTask(
  task: Task,
  event: StageEvent, // RUN_SUCCEEDED | RUN_FAILED（自动流转）
  workflow: WorkflowWithStages,
): { task: Task; effects: StageEffect[] }

/** 纯函数：看板拖拽 —— 落点即目标阶段，不套用 on_complete / on_reject */
export function moveTaskToStage(
  task: Task,
  stageId: string,
  workflow: WorkflowWithStages,
): { task: Task; effects: StageEffect[] }

/** 纯函数：拖到「归档」区 */
export function completeTask(task: Task): Task
```
