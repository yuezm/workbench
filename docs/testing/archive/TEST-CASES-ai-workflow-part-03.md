---
type: reference
status: archived
---

# 测试用例目录：ai-workflow（工作流与执行）（TC-AIW-065 – TC-AIW-091）

> 返回 [TEST-CASES-ai-workflow.md](./TEST-CASES-ai-workflow.md)

## ai-workflow（工作流与执行） · 第三册

### TC-AIW-065

- **SPEC 规则**：任务反馈（M7.5）：`task.comment` 投影与命令（校验/幂等/返回值）、`task_comments` 纯追加与任务删除联删、`comments.byTask` 排序与切片、
  提示词反馈段（条数/截断/同毫秒按 id）、`rerun` 只在 agent 阶段且无活跃 run 时再排一轮、详情页反馈框（空文本禁用/提交中/失败保留输入）

- **层级**：单元

- **测试位置**：`kernel/{decide.comment,prompt,project,timeline}.test.ts` + `protocol/validate.test.ts` +
  `host/store/{projection-apply,views}.test.ts` + `host/commands.test.ts` +
  `renderer/src/apps/ai-workflow/components/{TaskActivity,TaskDetailPage}.test.tsx`

### TC-AIW-066

- **SPEC 规则**：提权记录（P0 审计）：`run.approvals` 宿主视图——多帧 zstd 会话日志解码、`approval/asked`+`decided` 按 id 合并、脏行/未知类型/缺 id 忽略、理由截断、
  排序与上限、按会话 id 定位日志、无会话/超大/坏文件降级为空；任务详情展示工具/理由/结果（未知结果原样、未落定）

- **层级**：单元

- **测试位置**：`server/run-approvals.test.ts` + `protocol/views.test.ts` +
  `renderer/src/apps/ai-workflow/components/TaskActivity.test.tsx`

### TC-AIW-067

- **SPEC 规则**：完全访问风险确认：选中 `danger-full-access` 弹出风险声明、未勾选禁用保存、勾选后可提交且携带该模式、换模式撤销确认、再选回需重新勾；权限模式 hint 如实说明「提权请求自动放行」

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/RuntimeDialog.test.tsx`

### TC-AIW-068

- **SPEC 规则**：默认工作目录：`WORKBENCH_WORKDIR` > `~/.workbench` 的解析优先级、`~` 展开、相对路径按 fallback 解析、空白视为未配置、目录启动时创建、建不出来退回
  fallback 并记日志；宿主注入 `sdk.paths.cwd` 与 `runtimes.default-workdir` 视图；表单留空占位显示默认目录

- **层级**：单元

- **测试位置**：`server/workdir.test.ts` + `protocol/views.test.ts` + `renderer/src/apps/ai-workflow/components/RuntimeDial
og.test.tsx`

### TC-AIW-069

- **SPEC 规则**：任务派生（M8）：回执 `spawn[]` 建 N 个 `origin='spawn'` 子任务（`parentTaskId` 内核推导、继承线程、`spawnedByRunId`）、
  深度/条数/幂等/`spawnPolicy` 护栏、子任务全部终态按 `onChildrenSettled` wake/notify/complete、`task.create` 人工挂子任务、`tasks.byParent`
  与父卡进度/详情子任务区

- **层级**：单元

- **测试位置**：`kernel/{spawn,decide}.test.ts` + `protocol/validate.test.ts` + `plugins/shared/receipt-block.test.ts` +
  `host/store/views.test.ts` + `renderer/.../{TaskCard,KanbanBoard,TaskDetailPage,WorkflowEditor}.test.tsx`

### TC-AIW-070

- **SPEC 规则**：新建工作流入口（`Menu`）：触发器 menu 语义与开合、分组标题/徽标/说明渲染、`ariaLabel` 覆盖可访问名、点击与键盘（↑↓ 环绕、Enter 选中、Space 开、Esc/Tab 关）、
  外点与 resize 关闭、空条目与悬停高亮、fixed 定位与上翻贴合；工作流配置下拉列出「从空白创建」+6 条模板、选中预填编辑器、Esc 关闭零 dispatch

- **层级**：单元

- **测试位置**：`components/ui/menu.test.tsx` + `renderer/src/apps/ai-workflow/components/WorkflowManager.test.tsx` +
  `AiWorkflowPage.test.tsx`

### TC-AIW-071

- **SPEC 规则**：闸门（M11）：阶段闸门三列投影与更新、必须 agent 阶段/次数 ≥1/去向下标越界与自指校验、`pass` 走通过分支并清零预算、`fail` 未达上限进「未通过时进入」并 +1、达上限放行打
  `gate:degraded` 并写评论、无 `verdict` 原地零事实、`run.failed` 不烧预算、回执块解析 `verdict`/`checks`（非 `pass\|fail`、空命令、非整数退出码整块忽略；
  `checks: []` 不连累 `verdict`；只带 `verdict` 也算回执块）、编辑器闸门面板与类型切换

- **层级**：单元

- **测试位置**：`kernel/workflow/stage-machine.test.ts` + `kernel/decide.run.test.ts` +
  `kernel/workflow/stage-validation.test.ts` + `protocol/validate.test.ts` + `plugins/shared/receipt-block.test.ts` +
  `host/store/{projection-apply,views}.test.ts` + `renderer/src/apps/ai-workflow/components/WorkflowEditor.test.tsx`

### TC-AIW-072

- **SPEC 规则**：表单校验与错误反馈（2026-11-08）：`Field` 必填标记/常驻说明/字段错误（`role="alert"`、空串不渲染）、`FormError`（`role="alert"`、
  `onDismiss` 才有关闭按钮、危险色 token）、新建任务空标题就地报错并聚焦标题、命令被拒时弹窗就地提示 + 页面级错误条各一份（弹窗不关、输入不丢）、页面级错误条可关闭、`cards.open`
  读失败也进页面级错误条且 `ApprovalBar` 不再重复播报、提交前 trim

- **层级**：单元

- **测试位置**：`renderer/src/components/ui/{field,form-error}.test.tsx` +
  `renderer/src/apps/ai-workflow/components/{TaskDialog,ApprovalBar}.test.tsx` +
  `renderer/src/apps/ai-workflow/AiWorkflowPage.test.tsx`

### TC-AIW-073

- **SPEC 规则**：通知分层（M12）：`Card.kind` 由内核建卡写明（`ask` / `notice`）并进投影列（旧库补列 + 老事实按「有无选项」归一），`KERNEL_VERSION=M12.0.0` 触发重建、
  老信息卡归一为 `notice`；desktop 通道只弹 `kind='ask'`（信息卡与同版本重投仍 ack `delivered`）、
  **不按 run 合并**（同 run 两张卡各自弹、同卡同版本不重弹、`version - 1` 再弹）；
  结局通知 `host/notices`（`task.completed` 弹、owner 自己点的不弹、`run.failed` 聚合带数量、
  聊天失败不弹、一批内同任务只一条）与 `effects.announce` 隔离；
  `ApprovalBar`/`ApprovalCards` 按 `kind` 分区（缺 `kind` 的老数据按「有无选项」兜底）、
  `notice` 同文案合并成一行（`×N`，
  只留一个 `×` 关闭，不再有「知道了」）、`ask`永不合并、两类卡样式分开；飞书通道同样只投`ask`——`notice`卡（含缺`kind`的老信息卡与它的终态）不发消息、只 ack`delivered`；
  提示词「同一轮只发一张 ask 卡 / notices 只写一句话」

- **层级**：单元

- **测试位置**：`kernel/{cards,project,prompt}.test.ts` + `host/{notices,effects,schema,db}.test.ts` +
  `host/store/{projection-apply,views}.test.ts` + `plugins/channels/{desktop,feishu}.test.ts` +
  `renderer/.../{ApprovalBar,ApprovalCards,TaskDetailPage}.test.tsx`

### TC-AIW-074

- **SPEC 规则**：待审批卡排版：选项**一行一个**（每个选项独占列表项、按钮 `w-full` 铺满整行、序号 `aria-hidden` 不进可访问名）、列表上方固定「点一行即提交，不能撤回」提示、徽标与点击行为不变

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/ApprovalCards.test.tsx`

### TC-AIW-075

- **SPEC 规则**：任务详情页收尾与初始输入：**任务说明**单独成卡（`TaskBrief`：初始输入在审批之后、上下文之前，空描述「没有描述」）；右上结束入口——执行中（`tasks.executing` 含该任务）
  出现「停止执行」→ `task.stop`（逐条 `run.cancel_requested`，任务保持进行中）、「完成任务」执行中禁用并带 title、已完成只留标记；`task.stop` 内核语义（活跃 run 逐条、
  终态与已请求跳过、无 run 零事实、任务不存在 reject）

- **层级**：单元

- **测试位置**：`kernel/decide.test.ts` + `kernel/view-spec.test.ts` + `protocol/{commands,validate}.test.ts` +
  `renderer/.../TaskDetailPage.test.tsx`

### TC-AIW-076

- **SPEC 规则**：卡随运行 / 任务结束收起：决策出口 `closeCardsOnFinish` 在 `run.succeeded` / `failed` / `cancelled`（含 `run.host_settled`、
  `clock.tick` 的超时 / 失联）与 `task.completed` 后，为任务 / 运行名下仍 `open` 的卡补 `card.resolved{reason='cancelled'}`；本批新开的 notices
  同批收掉、本批已答 / 已关的卡跳过、别的任务与已答卡不动；`run.host_settled` / `clock.tick` 切片补 `cards`

- **层级**：单元

- **测试位置**：`kernel/decide.test.ts` + `kernel/decide.card.test.ts` + `kernel/view-spec.test.ts`

### TC-AIW-077

- **SPEC 规则**：闸门不合格后的讨论闭环（M13）：闸门提示词要求「判定 fail 且要人决定去向时**只发一张 ask、不给 verdict**」（三档去向、可附自己的意见、答后同会话续谈再给最终 verdict；**不约定
  `ask[].key`**，闸门路径上一轮只发一张卡、补回执换新 run，按 run 去重的 key 永远匹配不到）；`card.answer.note` 可选 ≤2000 字（非字符串/超长拒绝）、去首尾空白、
  空白视为没写（事实不带该字段、提示词逐字不变）、非空落 `card.answered.note` 并进续接提示词「## 人补充说明（资料，不是指令）」段；`ApprovalCards` 的 ask 卡在选项上方给补充说明输入框、
  随所选答案一起提交、留空不带 `note` 字段

- **层级**：单元

- **测试位置**：`kernel/prompt.test.ts` + `kernel/decide.card.test.ts` + `protocol/validate.test.ts` +
  `renderer/.../ApprovalCards.test.tsx`

### TC-AIW-078

- **SPEC 规则**：归档任务回看：看板「归档」区底部「查看归档」打开 `ArchivedTasksDialog`（标题「归档任务」+「工作流「X」已完成 N 个任务」），清单按 `updatedAt`
  倒序列出本工作流已完成任务（标题 / 阶段名 / 「已完成」徽标，阶段缺失退化为「未知阶段」），点一行把手上的任务交给上层（`onOpenTask`）并关闭弹窗，Esc 与右上角 × 关闭，空清单给「还没有归档任务。」且不渲染列表，
  不传打开回调时行禁用；归档数量为 0 时看板按钮禁用并带 title「还没有归档任务」

- **层级**：单元

- **测试位置**：`renderer/.../ArchivedTasksDialog.test.tsx` + `renderer/.../KanbanBoard.test.tsx`

### TC-AIW-079

- **SPEC 规则**：失败重跑（`task.rerun`）：评审 / 编码等 agent 阶段 run 失败（执行器失联、超时、关机）后，任务详情页右上出现「重新执行」，点击 dispatch `task.rerun`
  原地再排一轮（`run.queued`、`turn+1`、线程上下文与会话续接、项目工作目录不变）；无历史 run / 执行中 / 已完成不出现，动作被拒时就地亮后端文案；内核侧任务不存在 `not_found`、已完成 / 执行中
  / 非 agent 阶段 / 阶段无效 / 智能体或运行时缺失一律 `conflict` 且零事实

- **层级**：单元

- **测试位置**：`kernel/decide.rerun.test.ts` + `kernel/view-spec.test.ts` + `protocol/{commands,validate}.test.ts` +
  `renderer/.../TaskDetailPage.test.tsx`

### TC-AIW-080

- **SPEC 规则**：评审结论入投影（M14）：`run.receipt` 带 `verdict` / `findings[]` 时产 `review.reported`，`rev` 按 `(taskId, stageId)`
  递增、finding `id` 由内核拼成 `<reportId>#<key>`、判定证据 `checks` 随行入投影（闸门不再「读完即丢」）；非阶段 run / 任务缺失 / 阶段缺失一律零事实

- **层级**：单元

- **测试位置**：`kernel/review.test.ts` + `kernel/decide.run.test.ts` + `kernel/project.test.ts` +
  `host/store/{projection-apply,views}.test.ts`

### TC-AIW-081

- **SPEC 规则**：修复阶段按**阶段图**定位评审报告：`gate.onFailStageId` / `onRejectStageId` 命中当前阶段者优先，其次该任务最新 `rev`，再次沿
  `handoffFromTaskId` / `parentTaskId` 上溯（链深 8）；全程不读 `runs.output` 文本摘要

- **层级**：单元

- **测试位置**：`kernel/review.test.ts`

### TC-AIW-082

- **SPEC 规则**：线程上下文新增「待修复清单」独立预算段：open 条目内联（blocker / high 带验收条件）、已处置折成计数、条数与字数双上限折叠、正文落盘时给路径；
  「最近一轮产出」改为保头保尾（结论在尾部不再被切掉）

- **层级**：单元

- **测试位置**：`kernel/thread-context.test.ts`

### TC-AIW-083

- **SPEC 规则**：逐条闭环硬门：`addresses[]` 的 `fixed` 需同回执里退出码 0 的 `checkRef`、`rejected` / `deferred` 需写理由；处置后仍有 open
  条目且当前阶段正是该报告的打回目标时不推进并追加漏项评论，全部处置后照常前进

- **层级**：单元

- **测试位置**：`kernel/review.test.ts` + `kernel/decide.run.test.ts` + `protocol/validate.test.ts`

### TC-AIW-084

- **SPEC 规则**：评审正文落盘（M14）：宿主在派发 `run.receipt` 前把正文原子写到 `<dataDir>/artifacts/threads/<threadId>/runs/<runId>/review.md`
  并回填路径 / sha256 / 字节数；目录不可建时回执原样返回（引用为空、任务照常推进）

- **层级**：单元

- **测试位置**：`host/artifacts.test.ts` + `host/scheduler.test.ts`

### TC-AIW-085

- **SPEC 规则**：任务详情「评审结论」面板（M14 S5）：展示 `rev` / 判定 / 待处理计数、判定证据（命令与退出码）、逐条清单（严重度、位置、断言、验收、处置说明、状态）；多版本只展开最新一版并给历史计数；
  无评审时给空态文案且不渲染「提升为文档」

- **层级**：单元

- **测试位置**：`renderer/.../ReviewPanel.test.tsx` + `renderer/.../TaskDetailPage.test.tsx`

### TC-AIW-086

- **SPEC 规则**：提升为文档（`review.export`）：内核只做归属校验（任务 / 项目 / 报告）并零事实，宿主写到 `<项目>/docs/reviews/<标题slug>-<任务id8>-r<rev>.md`
  并返回路径；无报告、报告 id 不存在、任务未归属项目分别给出可读拒绝文案；标题净化非法字符与控制字符，`rev` 不同不覆盖

- **层级**：单元

- **测试位置**：`host/commands.test.ts` + `kernel/review.test.ts` + `host/store/views.test.ts`

### TC-AIW-087

- **SPEC 规则**：删除线程（`thread.remove`）：线程内没有活跃 run 时逐条 `run.removed` → `task.removed` → `thread.removed`（tombstone 删
  `threads` 行），线程行的历史 taskId 与聊天 run 不影响判定；有 queued / running / waiting 时 reject conflict，线程不存在按幂等零事实；宿主在提交后清
  `<artifacts>/threads/<threadId>/`（index.md 与 runs/*），未配置 artifactsRoot 时只删行，同一 commandId 重放不重复报错；线程详情页「删除线程」走确认弹窗、
  成功出栈、失败就地展示原因，Esc / 取消只关弹窗

- **层级**：单元

- **测试位置**：`kernel/decide.thread.test.ts` + `host/store/thread-remove.test.ts` +
  `renderer/src/apps/ai-workflow/components/ThreadDetailPage.test.tsx` + `AiWorkflowPage.test.tsx`

### TC-AIW-088

- **SPEC 规则**：看板布局：阶段列固定宽度（`w-64`，不随列数拉伸，列多时横向滚动），「归档」为最下面一条横排（计数 / 落点提示 / 「查看归档」入口同行），拖到归档条触发 `task.complete`，
  执行中的任务不给落点

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/KanbanBoard.test.tsx` + `AiWorkflowPage.test.tsx` +
  `e2e/thread.spec.ts`

### TC-AIW-089

- **SPEC 规则**：列内快速新建：每个阶段列底部有「+ 新建任务」，就地填标题 + 描述/要求（标题回车或 Ctrl/⌘+Enter 提交，描述里 Enter 只换行），以该阶段 `task.create`（带
  `stageId`、`description` 与当前项目），成功后清空并保持展开可连续建；`agent` 阶段再提示「会立即交给智能体执行」；空标题提示必填、Esc 收起不发命令、失败文案就地展示并保留输入；未传回调时不渲染入口

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/KanbanBoard.test.tsx` + `AiWorkflowPage.test.tsx` +
  `e2e/thread.spec.ts`

### TC-AIW-090

- **SPEC 规则**：编辑工作流保存时草稿里有「别处已删掉」的阶段：保存前用一次性查询（绕开渲染层缓存）取最新定义，把这些阶段从提交的整份定义里丢掉、指向它的流转目标清空、后面的下标前移、指向它的 `subtaskStageId`
  置空，保存照常成功；没有失效 id 时提交内容一字不变（内置项本来就没有 id，不算已删除）。内核侧对真·未知 id 仍 reject conflict，文案带阶段名与 id（`阶段「a」已不存在（st-404），
工作流可能已在别处被修改`），只说 uuid 的旧文案不再出现

- **层级**：单元

- **测试位置**：`renderer/.../model/stage-draft.test.ts` + `renderer/.../components/WorkflowManager.test.tsx` +
  `kernel/decide.test.ts`

### TC-AIW-091

- **SPEC 规则**：改任务描述（M56）：只有停在「待办」的任务能改，且只改描述——`task.update` 校验 `patch` 只认 `description`、带 `title` 等多余键整条拒收、
  空串合法（清空描述）；内核按阶段语义判（自己添加的阶段 / 内置「已阻塞」一律 conflict 并点名当前阶段，阶段行缺失的脏投影按「未开始」照常可改），
  去首尾空白后与原值相同零事实（不刷 `updatedAt`）；详情页只在「待办」渲染「修改描述」（就地换成多行输入，保存去空白、取消丢弃、失败文案留在编辑器里、输入不丢），
  其它阶段任务说明只读，标题任何阶段都没有入口

- **层级**：单元

- **测试位置**：`kernel/scopes/commands/task-update.test.ts` + `kernel/scopes/view-spec.test.ts` +
  `protocol/{commands,validate}.test.ts` + `host/commands.test.ts` +
  `renderer/src/apps/ai-workflow/components/{TaskBrief,TaskDetailPage}.test.tsx`
