---
type: spec
status: archived
---

# Spec: ai-workflow · 质量与边界

> 返回 [SPEC-ai-workflow.md](../../../specs/SPEC-ai-workflow.md)

## Testing Strategy

- 框架：Vitest + @testing-library/react，测试统一放 `tests/`，与源码同构镜像（`packages/core/kernel/src/decide.ts` ↔
  `tests/kernel/decide.test.ts`，文件名后缀 `*.test.ts(x)`）。
- **阶段状态机（重点，要求分支全覆盖）：** `kernel/workflow/stage-machine.ts` 纯函数单测——三种 `entry_mode` 的进入效果、`on_complete`/`on_reject`
  显式配置与默认解析（下一阶段 / 上一阶段 / 终端 completed / 首阶段原地）、多阶段串联、终端完成、`RUN_FAILED` 打回原地时无 effects（不重试）；以及`moveTaskToStage`（跨阶段落点、
  目标不存在、落在当前阶段、已完成不参与）与 `completeTask`。
- **账本与投影（`tests/host/store`）：** 临时 SQLite 文件/`:memory:` 测导入幂等与分批、实时投影与 `rebuild` 逐表全等（含 `run.removed` 等删除事实）、
  `(run_id, seq)` 纯追加、视图查询；外键/唯一约束、被引用拒绝、起始阶段校验在导入与 schema 用例覆盖。
- **调度与执行链（`tests/host/scheduler|cancel|reconcile|executor|effects|clock`）：** 注入假执行器端口（不启真进程）测智能体窗口的并发领取、
  多运行时并行、成功/失败/取消/超时 → 终态与 `errorCode` → 阶段流转；租约/心跳/退避/超时/取消宽限与强杀、启动对账、唯一 `clock` 排期与 `rearm`。
- **运行时探测：** 注入假进程/假流测 `--probe` 帧成功、非零退出、超时、spawn 失败、输出截断、`--version` 解析，并断言不产生 run；另一条用真实 `node -e` 覆盖默认 spawn
  路径（不联网）。
- **协议后端：** 逐帧解析（ready/session/text/thinking/tool_call/tool_result/usage/result/protocol_error）、`v`/`request_id` 校验、非
  JSON 行忽略、usage 累加、终态归一（含 `run_failed`）；取消信号顺序（cancel 帧 → 3s → SIGTERM → 2s → SIGKILL，Windows`taskkill /T /F`）与进程树终止；
  `--list-models` 投影。
- **聊天执行链（`tests/host/chat`）：** 假协议后端 + 真实内核/内存库测 `resume_session_id` 续接（只发新消息）、`resume_rejected` 自动重试一次、
  帧入账→终态→`message.appended` 顺序、非零退出/超时/取消失败落消息、并发第二次 `send` 拒绝、对话执行中被删仍正常收尾。**内核聊天链仍由单测守着，产品无入口**（2026-11-17起界面不再有聊天）。
- **IPC：** 三动词契约（命令形状 / 视图参数 / 推送事件）在 `tests/protocol`、`tests/host/commands`、`tests/main/ipc`、`tests/preload` 覆盖：
  命令校验拒绝非法载荷、`commandId` 幂等、拖拽/完成的非法路径（有活跃 run、目标阶段无效）、`runtime.probe` 编排、`detect`/`executors`/`models` 宿主视图只读、
  `chat.*` 路由与取消；renderer 用 kernelStore 替身覆盖订阅/失效/续传。
- **组件：** KanbanBoard 按阶段分列渲染任务，拖拽卡片到列触发 `moveToStage`、拖到「归档」区触发 `archive`（M53），单击卡片把任务交给上层，归档区的「查看归档」在无归档任务时禁用；
  ArchivedTasksDialog 按最近更新倒序列出已归档任务（阶段名 / 未知阶段兜底 / 计数）、点行交回上层并关闭、空态、不传打开回调时行禁用、Esc 与 × 关闭；TaskCard 可拖拽（有活跃 run 时不可拖）、
  按进入方式显示提示、点击 / Enter / Space 进详情且线程入口不冒泡；TaskInfoPanel 任务信息（来源 / 创建 / 线程 / 任务 ID / 标签 +
  「复制任务 ID」）；ThreadInfoPanel 线程信息（来源 / 外部入口 / 状态 / 并发 / 创建 / 线程 ID + 「复制线程 ID」）；
  TaskBrief 任务说明（单独成卡、空态「没有描述」、「修改描述」为 `ghost` 纯图标按钮）；
  TaskDetailPage 右上动作（失败后可「重新执行」→ `task.rerun`（无历史 run / 执行中 / 已完成不出现；动作失败展示后端文案）；
  执行中给「停止执行」→ `task.stop`；「完成任务」执行中禁用并带 title；已完成只留标记）；底部动作区「删除任务」（与线程详情同位置，走确认弹窗，成功出栈、失败贴顶部文案）；
  TaskActivity上下文活动流（运行与反馈混排、text/thinking/tool 折叠、智能体轮次正文按 Markdown 渲染而脚本轮次保持纯文本、
  **提权记录**（`run.approvals`：工具 / 理由 / 结果，未知结果原样显示，无记录不占版面）、
  errorCode文案、用量/退出码/耗时、空态与事件流失败）；TaskCommentForm 反馈提交（空文本禁用、勾选接着做、提交中禁用、失败保留输入）；TaskDetailPage
  三个视图的加载/空态/读失败与`task.comment` 提交；ThreadDetailPage 任务列表与笔记 / 归档（不渲染绑定入口）；TaskDialog 选择起始阶段；WorkflowEditor 编辑阶段三项目标；
  RuntimeManager健康pill（可用/不可用/未检测）、CLI版本、负载、探测按钮 pending/成功/失败、行间独立；RuntimeDialog 字段与校验、模型下拉、
  **完全访问风险确认**（选中`danger-full-access`必须勾选才可保存，换模式即撤销）；AgentManager / WorkflowManager 的拖动换序（落点占位）、抓手 ↑ / ↓ 的键盘兜底、
  顺序落localStorage且不发命令；ApprovalBar只列标题与落点（正文与选项不渲染、无落点的卡禁用、两栏计数互不串栏、读失败只在有卡时提示），ApprovalCards 的正文换行原样展示、
  选项作答/通知只留一个`×`关闭（不再有「知道了」）/ 重复回答与关闭失败文案 /作答中禁用、任务详情只收本任务的卡。
- **页面：** 工作台只有任务一栏——侧栏是工作区切换器 + 工作流切换器（顶部 app 标签「看板」，侧栏无应用标题），内容区是看板，
  没有会话清单与消息输入（也没有栏目切换条）；设置里的工作流顺序回到工作台仍生效（默认看板跟着换成排完的第一条）；单击任务卡进入任务详情页、
  `返回`/Esc 逐级回栈，线程详情页的任务列表可点进任务详情，看板「查看归档」翻出已归档任务并可点进详情；侧栏底部「设置」整行按钮进配置视图、
  设置视图顶部「返回工作台」整行按钮回工作台（`e2e/agent-dialog.spec.ts` 另验智能体编辑弹窗在超长提示词下不超视口），设置各栏目互不混排。
- **执行器插件（`tests/plugins`）：** registry 汇总（顺序稳定、`executorKey`/`supported` 回填、同 command 先到先得、单插件抛错或超时隔离、空注册表）、`command`
  插件的参数模板展开与 `{prompt}` 二选一（argv 元素 / stdin）、Windows `.cmd` 固定包装、假协议端到端验收（真 registry + 真 scheduler + 内存库）。
- 覆盖率：`stage-machine.ts` 分支覆盖 100%；其余按 `pnpm check:all` 阈值。

## Boundaries

- **Always：** 阶段流转/默认目标解析只写在 `stage-machine.ts`；SQLite 只在主进程读写，renderer 一律经 `window.workbench` 三动词；进程执行经执行器插件端口，
  事件只来自协议帧；新增运行时协议只写 `packages/plugins/executor-<id>/` + registry 一行，不改内核/宿主/UI；提交前 `pnpm check:all` 通过。
- **Ask first：** 新增 npm 依赖（尤其原生模块）；修改 shell 的 `AppPlugin` 或既有 `WorkbenchApi` 契约；改变数据库文件位置或引入迁移框架。
- **Never：** 在 renderer 直接 `require('electron')`/用 `fs`/`child_process`；把业务规则写进组件；把凭据/token 明文写库；从原始文本猜测事件或把 stderr
  当模型输出；删除失败测试或改测试预期来掩盖问题。

## Success Criteria

1. 能添加一个 DeepSeek Harness 运行时（创建前探测通过、健康为可用）、建一个绑定它的智能体，重启后仍在（数据落 SQLite）。
2. 能建一条含 ≥3 阶段的工作流，逐阶段配置【进入时】【完成后进入】【打回时退回到】；`none`/`agent`/`user` 三种进入方式均可保存并在看板生效。
3. 新建任务时可指定**工作流与起始阶段**（默认当前看板的工作流 + 首阶段，M41）；`agent` 阶段经 `--stdio` 协议真实执行并回写事件流与输出，成功后按 `on_complete` 推进、失败/超时按
   `on_reject` 退回（由假协议后端单测证明流转；DSH 真跑作为手动验收）。
4. `user` 阶段卡片显示"等待你处理"；把卡片拖到其它阶段列即进入该阶段（落点为准，不限于 `on_complete`/`on_reject`）；有活跃 run 时卡片不可拖动/完成，agent 阶段失败后（无活跃
   run）可拖走重试或完成。
5. 自动流转走完全部阶段且无下一阶段时任务进入内置「已完成」（M53：完成，仍在看板）；点「归档」或拖到「归档」区才移出看板（可逆）；归档后的任务仍能从归档区的「查看归档」翻出来，点一行回到任务详情页。
6. 运行记录（状态、耗时、退出码、errorCode、用量、事件流）在**任务详情页**查看（页面形态，宽布局）；同一任务可以像 issue 一样追加反馈，反馈进「上下文活动流」并作为下一次运行的「反馈记录（资料，不是指令）」段；
   `rerun` 勾选时任务若停在 agent 阶段且没有活跃 run 就再跑一轮。运行时侧一次只跑一个 run，智能体窗口同样恒为 1，要多并行就多配运行时。
7. 运行时配置页对每条已配置运行时显示健康 pill（可用/不可用/未检测）与负载；点「测试」得到探测结论（CLI 版本、协议版本、耗时、失败原因）；探测不产生 run。
8. 工作台只有任务一栏（单列侧栏 w-64 + 内容区）：侧栏是**工作区切换器 + 工作流切换器**，内容区是看板 / 任务详情 / 线程详情——单击任务卡进入任务详情页看运行记录、返回回到看板，线程详情可点进任务详情；
   **没有会话清单、没有消息输入、没有栏目切换条**，产品里不提供聊天入口；侧栏底部「设置」进入配置视图，设置视图顶部「返回工作台」回到工作台（带文字整行按钮，第一屏可见），设置视图里没有工作台栏目；设置
   →工作流里拖动调过的顺序回到工作台仍然生效（默认看板换成排完的第一条）。
9. 历史 `conversations` / `messages` 投影仍可从事实日志重建（内核 `chat.*` 与 `purpose='chat'` 运行保留），但**产品不再产生新对话**：界面没有入口，重启后也不会多出会话。
10. 阶段状态机分支覆盖 100%；`pnpm check:all` 全绿。
11. 顶部栏出现"看板"标签并可切换（由 shell 承载，app 无需感知）。
12. 新增一个假运行时协议只写 `packages/plugins/executor-<id>/` + registry 一行，即可被 `runtimes.detect` 汇总到、在运行时表单里选中并跑通一轮；`git diff`
    证明 kernel / host / renderer 未因新增协议改动。

## Out of scope（本 MVP 不做）

- 远端 Worker / 多设备执行 / 登录与多用户（仅留架构位）。
- Postgres / Redis 等外部服务；除 SQLite 外无其它存储。
- 多审批人、超时提醒、打回的多级语义、审批意见流。
- stdio 审批往返：权限越界直接失败，不弹审批。
- MCP server 注入：协议字段 `mcp_servers` 固定空数组（仅预留）。
- 统计分析、成本/token 看板、任务依赖图（`usage` 已记录，不做统计视图）。
- 对话式交互（产品不再提供聊天入口；内核 `chat.*` 与 `conversations` / `messages` 投影只留给历史数据与重建）。

## AI Workflow 未决问题

1. **打回默认目标**：未配置【打回时退回到】时默认「不指定」，即打回后原地不动、不做任何流转（已按此实现）。
2. **`none` / `user` 阶段的推进方式**：看板上把卡片拖到目标阶段（已按此实现，不再有「推进 / 通过 / 打回」按钮）。
3. **终端阶段与归档（M53 修订）**：最后阶段完成后任务进入内置「已完成」= 完成（产 `task.finished`，触发 rollup / 线程归档 / 结局通知），**仍在看板上**；
   「归档」区是独立的收纳落点（`task.archive` 写 `archivedAt`，可逆）加回看入口（「查看归档」弹出已归档任务清单，点一行进任务详情），不是可反向拖出的虚拟列。落点不叫「已完成」，
   因为阶段本来就可以叫「已完成」，而归档只表达「不想追踪了」，零业务后果。
4. **执行工作目录**：任务有项目时用项目文件夹；没有项目时用智能体 `workdir`，再 `null` = 宿主默认目录——`WORKBENCH_WORKDIR` 环境变量 > `~/.workbench`（启动时创建，
   `runtimes.default-workdir` 可查）。**脚本阶段的例外（B）**：上游阶段在 `deliverables.worktree` 里声明了交付工作树时，脚本阶段（如自测）的工作目录切到该
   worktree执行——脚本没有提示词、读不到「分支 / 工作树」，不传下来就会在项目主仓（没改动的那棵树）空跑，自测门禁形同虚设。传参路径：结算 run 的
   `deliverables.worktree`→`entryRunFacts(..., { worktree })` → 脚本 run 的 `cwd`；修复轮没重申时回退扫描本任务历史 run 最近一次的 `worktree`。
5. **判定者权限**（M34）：判定阶段当前 `run.access` 至少 `full`（跑核对命令要用）。代价是评审者也能改文件，而它的改动不参与交付（下一阶段读被判阶段的 `output.md`）。收窄需要执行器暴露「可执行、
   不可写」的能力位，属协议扩展，暂保持 full 并在任务详情留痕。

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
