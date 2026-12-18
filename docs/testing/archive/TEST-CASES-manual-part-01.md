---
type: reference
status: archived
---

# 测试用例目录：手动验收清单（感官/系统行为，无法自动化）（TC-MAN-005 – TC-AIW-105）

> 返回 [TEST-CASES-manual.md](./TEST-CASES-manual.md)

## 手动验收清单（感官/系统行为，无法自动化） · 第一册

### TC-MAN-005

- **验证点**：`pnpm build` 产物起的服务（`node out/server/index.js`）里知会与铃声正常

- **来源**：SPEC-shell Success Criteria 4

### TC-MAN-006

- **验证点**：添加 DSH 运行时（创建前探测可用）→ 建智能体 → agent 阶段真跑（stdio 协议）并回写事件流与输出

- **来源**：SPEC-ai-workflow Success 3

### TC-MAN-007

- **验证点**：重启工作台后运行时/智能体/工作流/任务/运行记录仍在（SQLite 落盘）

- **来源**：SPEC-ai-workflow Success 1

### TC-MAN-008

- **验证点**：看板拖拽换阶段与拖到「已完成」的手感与落点高亮（执行中卡片不可拖）

- **来源**：SPEC-ai-workflow Success 4

### TC-MAN-009

- **验证点**：规则页保存一条 cron 规则（如 `* * * * *` 每分钟）→ 到点自动在看板建任务并进入阶段执行；停用后不再触发

- **来源**：refactor-plan M6 验收

### TC-MAN-009b

- **验证点**：对真实 DSH 运行时点「测试」得到健康结论（CLI/协议版本、耗时）；改错命令后显示不可用与原因

- **来源**：SPEC-ai-workflow Success 7

### TC-MAN-012

- **验证点**：真 DSH 阶段执行触发回执块 `ask` → 顶部通知条只显示标题 → 点条目进任务详情、在页内作答 → 同会话续接成功；等待期无子进程

- **来源**：SPEC-kernel「审批（挂起零消耗）」

### TC-MAN-013

- **验证点**：新建任务不填标题点「创建」：出现红色必填错误并聚焦标题框（不是「点了没反应」）

- **来源**：SPEC-ui §11

### TC-AIW-090

- **验证点**：内置阶段（M18）：每个工作流恒有「待办 / 已阻塞 / 已完成 / 已取消」四个内置阶段（`builtin` 列），新建时缺的按默认值补齐、历史工作流按名认领（保留 id / 配置 / 任务）；名称、类别、
  位置由内核锁定（改名 / 换键 / 换 id 重建 / 终态交接分别给出可读拒绝），其余字段可改；顺序恒为 待办 → 用户阶段 → 已阻塞 → 已完成 → 已取消，`position` 随之归一

- **层级**：单元

- **来源**：`kernel/workflow/builtin-stages.test.ts` + `kernel/decide.test.ts` + `host/store/builtin-stages.test.ts`

### TC-AIW-091

- **验证点**：阶段类别与配色：`stageKindOf` 把内置键映射为 未开始 / 进行中 / 已完成 / 已关闭，自己添加的阶段一律「进行中」；看板列头按类别取色（灰 / 靛蓝 / 绿 / 红点）但只显示阶段名、不挂类别文案，
  编辑器阶段列表给内置项「内置」徽标并锁住名称、删除、移动

- **层级**：单元

- **来源**：`protocol/entities.test.ts` + `renderer/.../model/stage-kinds.test.ts` +
  `renderer/.../WorkflowEditor.test.tsx` + `KanbanBoard.test.tsx`

### TC-AIW-092

- **验证点**：默认流转与终态列：自动流转跳过「已阻塞」，最后一个用户阶段成功后进入「已完成」且任务仍 `active`；「已完成」再成功才归档；新任务默认落「待办」（不带 `stageId`），需要直接派活时显式传用户阶段

- **层级**：单元

- **来源**：`kernel/workflow/stage-machine.test.ts` + `kernel/decide.test.ts` + `host/scheduler.test.ts`

### TC-AIW-093

- **验证点**：删除任务（`task.remove`）：先逐条 `run.removed` 再 `task.removed`（评论 / 评审报告由投影层按 `task_id` 联删）；
  **线程内任务行删光时连线程一起删**（`thread.removed`，宿主清 `<artifacts>/threads/<threadId>/`），线程里还剩任务则线程保留、只按「是否全部结束」判
  `thread.closed{all-tasks-done}`；任务详情页**底部动作区**「删除任务」（位置与线程详情页动作区一致：左说明、右危险按钮）走确认弹窗（写明连带执行记录与线程可能一并删除），成功出栈回看板、Esc /
  取消只关弹窗、失败把原因贴内容区顶部且不出栈，删除进行中按钮禁用

- **层级**：单元

- **来源**：`kernel/decide.thread.test.ts` + `kernel/decide.run.test.ts` + `host/store/thread-remove.test.ts` +
  `renderer/src/apps/ai-workflow/components/TaskDetailPage.test.tsx` + `AiWorkflowPage.test.tsx`

### TC-AIW-094

- **验证点**：设置视图出口与弹窗尺寸（2026-11-10）：工作台视图的「设置」是侧栏底部整行按钮（图标 + 文字），设置视图的「返回工作台」在侧栏**顶部**、位于二级栏目之上（第一屏可见，不再是左下角小图标）；智能体 /
  运行时 / 项目 / 任务弹窗都有 `max-h-[85vh]` 与内部滚动，智能体弹窗头部与保存区固定、字段区自己滚，提示词框 `max-h-56` 自己滚——超长提示词（200 行）下弹窗整体仍在视口内、保存按钮可点并保存成功

- **层级**：单元 + E2E

- **来源**：`renderer/src/apps/ai-workflow/AiWorkflowPage.test.tsx` + `AgentDialog.test.tsx` + `e2e/agent-dialog.spec.ts`

### TC-AIW-095

- **验证点**：删智能体（`agent.remove`）被引用时由内核拒删：被工作流阶段引用 → conflict「智能体被工作流阶段「阶段名」引用，无法删除：先到「工作流」里把这个阶段换绑到别的智能体」；被对话引用 →
  conflict「智能体被 N 个对话引用（含已归档），无法删除：先删除这些对话，再回来删智能体」（**归档不算删除**，归档的对话仍占外键）；`agent.remove` 的视图切片补 `conversations`。真实
  store 回归：修复前同一条命令抛 SQLite `FOREIGN KEY constraint failed`、修复后是 `StoreError{code:'conflict'}` 且零事实零变更，删掉对话后同一智能体可正常删除

- **层级**：单元

- **来源**：`kernel/decide.test.ts` + `kernel/view-spec.test.ts` + `host/store/agent-remove.test.ts`

### TC-AIW-096

- **验证点**：阶段「验收」（M20）：acceptance 一条一句存成 JSON 列，归一去空 / 去重 / 截断 12×200；提示词段序为 阶段要做什么 → 验收 → 闸门判定 → 打断规则 → 资料段，
  空验收不产段（老工作流逐字不变）；验收条目**逐条原样**输出（不编号、不改写，用户自己写的编号 / 缩进 / 多行照原样保留，顺序即回执 `acceptance[].no`）；闸门阶段且验收非空时要求「每条验收在 checks
  里有命令与退出码，或说明为何无法机检」

- **层级**：单元

- **来源**：kernel/prompt.test.ts + kernel/workflow/acceptance.test.ts + protocol/validate.test.ts + host/schema.test.ts
  - renderer/.../WorkflowEditor.test.tsx

### TC-AIW-097

- **验证点**：阶段内多轮自修复（M21）：回执 acceptance[] 的 no 是 1 基序号，缺项 / 越界 / met 非真按未达；未全达且 (taskId, stageId) 的 run 数 < maxRounds
  时产一条自评评论 + 同阶段 run.queued（resumeSessionId = 本轮 sessionId）、任务不流转；轮数用尽只留评论、流转按原规则；run 失败不消耗轮次；阶段没声明验收则不续轮

- **层级**：单元

- **来源**：kernel/decide.run.test.ts + protocol/validate.test.ts

### TC-AIW-098

- **验证点**：人工跳转留痕与按引用交接（M22）：task.move 落点不等于本阶段自然去向（含回退、跳级）时同批追加 author=agent 评论「人工跳转：A → B（自然去向：C）」，原地拖动不留痕；
  配了产物目录时「最近一轮产出」段只给骨架 + output.md 绝对路径（precedingExcerptChars），没配时退回长摘要、老提示词逐字不变

- **层级**：单元

- **来源**：kernel/decide.handoff.test.ts + kernel/decide.test.ts + kernel/thread-context.test.ts

### TC-AIW-099

- **验证点**：阶段指标（M23）：workflow.stage-metrics 按阶段 position 给 runs / avgRounds / repairExhausted / degraded / asks /
  humanComments，全部由投影现算、不新增表；没有数据的阶段给 0，缺参数报 invalid_input；工作流页只列出真有数据的阶段，切换工作流时查询参数跟着换

- **层级**：单元

- **来源**：host/store/views.test.ts + protocol/views.test.ts + renderer/.../WorkflowManager.test.tsx

### TC-AIW-100

- **验证点**：回执块十二键接线（M14/M20/M21 补口）：`receipt-block` 解析 `findings` / `addresses` / `acceptance` 并写进
  `Receipt`——`findings` 小标重复 / 必填缺失整块忽略，`addresses` 的 `fixed` 缺 `checkRef`、`rejected`·`deferred` 缺 `note` 整块忽略，
  `acceptance` 的 `no` 非 1–12 整数或 `met` 非布尔整块忽略；空数组视为未提供（不连累同块其余键）；单独带其中一个键也算回执块；解析不改 `output` 与终态

- **层级**：单元

- **来源**：plugins/shared/receipt-block.test.ts + kernel/prompt.test.ts

### TC-AIW-101

- **验证点**：回执键单一真相源与按阶段裁剪（M24）：`protocol/receipt-keys` 一处定义键集合、口径、形状示例与上限；文案表 / 解析白名单 / `validate` 校验三处逐键一致（漂移即红）；
  `taskReceiptKeys` 只保留本轮有出口的键——挂线程加 `notes`、闸门加 `verdict`/`checks`/`findings`、声明验收加 `acceptance`、定位到评审报告时加
  `addresses`，顺序恒按 `RECEIPT_KEYS`；`taskPrompt` 用裁剪结果拼末尾段，聊天轮用更短的 `CHAT_RECEIPT_KEYS`

- **层级**：单元

- **来源**：protocol/receipt-keys.test.ts + kernel/prompt.test.ts + kernel/decide.test.ts + host/chat.test.ts

### TC-AIW-102

- **验证点**：回执的工具通道（M24）：`receipt-tool` 认 `workbench.receipt` / `mcp__workbench__receipt`（其余名字与坏参数一律不认），工具 schema 的键与
  `RECEIPT_KEYS` 同源；dsh / hermes 收到回执工具调用即把参数写进回执，与文本围栏块同时存在时工具优先、工具不生效时退回文本块，`tool_call` 帧照常进事件流；server 是独立 stdio
  进程（initialize / tools/list / tools/call / 未知方法 -32601 / 非法行丢弃）；注入默认关（`WORKBENCH_RECEIPT_TOOL=1` + 脚本存在才给，找不到自动退回文本通道）
  ，ACP / dsh 两种注入形状

- **层级**：单元

- **来源**：plugins/shared/{receipt-tool,receipt-mcp-config,receipt-mcp-server}.test.ts + host/receipt-tool.test.ts +
  plugins/executors/{dsh,hermes}/*.test.ts

### TC-AIW-103

- **验证点**：交接产物挂父任务与 rollup 门控（M25）：`handoffFacts` 建的任务写 `parentTaskId = 来源任务`（进子任务树 / `tasks.byParent`），
  但**只有**来源阶段显式配了 `onChildrenSettled` 时才参与 rollup——未配置时 `childrenSettledFacts` 零事实（老工作流行为不变），配 `wake`
  时全部交接任务结终态唤醒来源任务并产一条入口 run；混有 `origin='spawn'` 子任务时按原口径；`withTask` 的 `rootTaskIds` 按线程内判根（父任务在别的线程里的交接产物仍是本线程的根）

- **层级**：单元

- **来源**：kernel/handoff.test.ts + kernel/decide.handoff.test.ts + kernel/spawn.test.ts + kernel/threads.test.ts

### TC-AIW-104

- **验证点**：测试 / 缺陷两套 SOP 模板（M25）：`testing-qa` 压成「测试设计 → 执行测试 → 缺陷定级 → 回归验证 → 验收确认」（前四段交给 agent、最后一段等人），执行测试带
  `spawnPolicy='agent'` 与 `maxRounds=2`，缺陷定级带 `onChildrenSettled='wake'` 且完成后进回归验证，回归验证是闸门（`maxFails=2`、未过回缺陷定级）；
  `testing-issue` 为独立的四阶段流（定位复现 → 修复 → 修复评审（闸门）→ 回归确认），修复阶段验收里不出现「已验证」、关单权留在人工确认；模板字段落草稿时 `spawnPolicy` /
  `onChildrenSettled` 透传、`maxRounds` 只在模板给了才写键（老模板草稿形状逐字不变）

- **层级**：单元

- **来源**：renderer/.../model/sop-templates.test.ts

### TC-AIW-105

- **验证点**：打断规则固定文案改写（2026-11-11，按人改稿）：`interruptRuleText` 分节为「自己决定 / 停下先问 / 别问 / 怎么问 / 不用问但要说」——能查能推的自己决定、
  有多个合理选项的选一个并交代取舍；四类停下先问（不可逆或不可回滚 / 口径缺失且返工贵 / 越出当前阶段 / 同一验收连续两次没过）；反向判据与提问格式同段给出；段位置与段序不变（紧跟闸门判定、资料段之前），聊天轮不拼这段；
  「一轮只发一张 `ask`」不写在本段，由回执块 `ask` 键口径约束（2026-11-26 改稿见 TC-AIW-151：小节收成三个、四类 → 三类）

- **层级**：单元

- **来源**：kernel/prompt.test.ts + kernel/decide.test.ts
