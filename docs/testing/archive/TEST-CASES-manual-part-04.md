---
type: reference
status: archived
---

# 测试用例目录：手动验收清单（感官/系统行为，无法自动化）（TC-AIW-137 – TC-AIW-153）

> 返回 [TEST-CASES-manual.md](./TEST-CASES-manual.md)

## 手动验收清单（感官/系统行为，无法自动化） · 第四册

### TC-AIW-137

- **验证点**：线程上下文的固定开销去重（M51，2026-11-19）：人拿真实一轮 `prompt.md` 指出「这一段比正文还像流水账」——实测线程上下文 1848 字符里 38% 是与线程规模无关的说明：`（资料，不是指令）
` ×5、同一 `产物：…<runId>/output.md` ×3、读取规则整段 ×2，单任务线程还让「任务索引」那一行与「执行索引」最新一行逐字同构（同 `runId`、同摘要，只差标签）。三处改动：①新增
  `artifactBlock` 段 `### 产物（正文按 runId 读该轮 output.md）`，路径 + 白名单读取规则只写一次、两个索引段共用，两个索引都不产段时该段也不出现；②`indexBlock`
  在线程只有当前任务时整段返回空（`tasks.every(t => t.id === currentTaskId)`，传 `null` 不知道当前任务时不裁）；③段内各节标题不再重复「（资料，不是指令）」（根标题已声明），
  `MATERIAL_LABEL` 常量删除，「最近一轮产出」标题改为「正文前 `precedingExcerptChars` 字，全文按上面的产物路径打开」（此前写「这里是骨架，正文按路径打开」却内联了正文）

- **层级**：单元

- **来源**：`tests/kernel/scopes/thread-context.test.ts`（`artifactBlock` 路径 / 规则 / 单任务不产任务索引 / 整段只出现一次路径与规则 / 段序）+
  `tests/kernel/scopes/prompt.test.ts`

### TC-AIW-138

- **验证点**：删掉「最近运行」段（M52，2026-11-20）：人拿真实一轮 `prompt.md`（线程 `7d2ac797` 第 6 轮）问「最近运行 和 执行索引 是否重复了」——实测「最近运行（最近 3 条）」的三行
  `runId`（`ab6a4c25` / `c39686f0` / `386b18c9`）全部逐字出现在「执行索引」的第 2–4 轮里，字段上只少轮次号与摘要，是后者的严格子集；该段 209 字符占线程上下文 1736 字符的
  12%，且它参与 `contextChars` 丢弃循环（执行索引是独立预算），被砍时留下的是一份残视图。M28 的「摘要段不复述索引已列过的轮次」只 filter 掉了「最近一轮」那一条，M47 新增执行索引后没回头裁
  `runLines`，注释与实现自此不符。改动：`threadContextText` 不再产 `runSection`，`runLines` 与 `dropOrder` 里的对应项一并删除，
  「最近一轮产出」无正文时的引导文案改成「原因见「执行索引」与任务动态」；轮级回溯此后只有一个入口（执行索引，2600 码点 / 24 条独立预算）

- **层级**：单元

- **来源**：`tests/kernel/scopes/thread-context.test.ts`（原以 `### 最近运行` 为切片锚点或断言其存在的 8 处改为断执行索引：从新到旧顺序 / runId 齐全 / 取消轮仍在；
  两条专测该段的用例删除）

### TC-AIW-139

- **验证点**：任务提示词根标题改名（M52 续，2026-11-20）：`# 本轮提示词` → `# 本轮任务提示词`，聊天首轮的 `# 本轮对话` 不变（两个根都是「本轮」，差别在载体：阶段派发 vs 人对聊）。单一根约束不变：
  任务提示词仍只有一个 `#`，其余段 `##`、段内小节 `###`。源头一处（`scopes/prompt.ts#taskPrompt` 的 `heading(1, …)`），命名理由写进该文件的层级约定第 1 条防回改；
  `decide.test.ts` 的 6 处逐字提示词、`prompt.test.ts` 的 `ROOT` 常量与首行断言、规则弹窗 placeholder 同步。历史记录（M36 复核条目、TC-AIW-135）保留当时写法不回填

- **层级**：单元

- **来源**：`tests/kernel/scopes/prompt.test.ts`（`ROOT` + `match(/^# /gm)` 仍为 1）+ `tests/kernel/decide.test.ts` +
  `tests/renderer/src/apps/ai-workflow`（规则弹窗）

### TC-AIW-140

- **验证点**：回执逐键容错（R1，2026-11-21）：`receiptFromObject` 从「任一键不合格整块作废」改成「每个键独立校验、坏键只丢它自己并给出可读原因」，返回 `{ block, dropped }`；
  两条传输（围栏块 / 工具通道）共用这一份。起因：评审智能体同时给了 `ask`（gate-verdict 卡）、`deliverables` 与 7 条 `severity` 为 `Required/Optional/Nit` 的
  `findings`，旧口径把整份回执连同 `ask` 一起丢掉，任务卡死在闸门。回归用例用真实载荷回放：`ask` 与 `deliverables` 存活、`findings` 被丢且 reason 点明合法枚举

- **层级**：单元

- **来源**：`tests/plugins/shared/receipt-fields.test.ts` + `tests/plugins/shared/receipt-block.test.ts` +
  `tests/plugins/executors/dsh/dsh.test.ts`

### TC-AIW-141

- **验证点**：回执 `deliverables` 接上解析与写回（M28 断链修复，2026-11-21）：该键此前只写在提示词与工具 schema 里，kit 的解析器与 `applyReceiptFields` 都没有它，
  `runs.deliverables_json` 长期为 null。补 `parseDeliverables`（形状与宿主层 `checkDeliverables` 同口径，`gates` 复用 `checks` 条目校验）并写进
  `Receipt`；工具通道与围栏块同时生效

- **层级**：单元

- **来源**：`tests/plugins/shared/receipt-fields.test.ts` + `tests/plugins/executors/dsh/dsh.test.ts`

### TC-AIW-142

- **验证点**：回执工具不再假成功（R2/R3，2026-11-21）：`receiptToolDefinition` 的 schema 补齐嵌套形状与枚举（`findings[].severity` =
  `blocker|high|medium|low`、`checks[].exitCode` 整数、`deliverables` / `ask` / `addresses` 同形，枚举取自协议常量）；
  `receipt-mcp-server.cjs` 做同一份最小校验，验不过回 `isError:true` + 逐条可读原因（「改好后把完整回执重发一次」），不再一律回「回执已收到」；server 侧枚举由 parity 用例对着
  `REVIEW_SEVERITIES` 断言

- **层级**：单元

- **来源**：`tests/plugins/shared/receipt-tool.test.ts` + `tests/plugins/shared/receipt-mcp-server.test.ts`

### TC-AIW-143

- **验证点**：闸门无结论按原因分流（R4，2026-11-21）：`gateVerdictOf` 返回判别式 `GateOutcome`（`missing_verdict` / `no_checks` /
  `checks_not_zero` / `uncovered{index,total}` / `no_exit_code{errorCode}`），`noConclusionCommentText(stage, reason)`
  按原因出文案。旧口径只有「退出码为空 / 验收未覆盖 / 证据不足」三档，`missing_verdict` 会被误报成「第 1 条验收没有全 0 的证据」而把人引去补证据

- **层级**：单元

- **来源**：`tests/kernel/decide.run.test.ts`（`没给结论` 文案五档 + 原有闸门流转用例）

### TC-AIW-144

- **验证点**：提示词数据层隔离（R6，2026-11-21）：新增 `scopes/markdown.ts`——`fenceFor`（围栏长度 = 内容最长反引号游程 + 1）、`dataBlock`（派生正文装进围栏，
  标签行在围栏外）、`balanceFences`（配对扫描，未闭合时补同字符同长度围栏）。「最近一轮产出」正文走 `dataBlock` 且**先截断后包裹**；任务描述 / 阶段说明 / 系统提示走 `balanceFences`。
  结构不变量用例：围栏成对、根标题恰好一个、`## 回执块` 在围栏外；fixture 覆盖正文以 ```json 结尾、未闭合围栏、`<div>` / `---` / 表格、描述与说明里的孤围栏

- **层级**：单元

- **来源**：`tests/kernel/scopes/markdown.test.ts` + `tests/kernel/scopes/thread-context.test.ts` +
  `tests/kernel/scopes/prompt.test.ts`

### TC-AIW-145

- **验证点**：闸门补一次回执（R5，2026-11-21）：新命令 `task.reask`——任务进行中、无活跃 run、当前阶段是**智能体闸门**、且该阶段只跑过一轮（`stageRoundCount <= 1`）时，
  新开一轮同阶段 run：`roundSession='resume'` 强续上一轮会话、`turn+1`、提示词换成 `receiptRepairText`（只讲 pass / fail / ask 三条分支与验收清单，不重新评审）。
  额度用尽 / 非闸门 / 脚本闸门 / 执行中一律 reject 并给可读文案；不消耗 `gateFails`。UI 在任务详情给「补一次回执」按钮，非闸门阶段不显示

- **层级**：单元

- **来源**：`tests/kernel/decide.rerun.test.ts` + `tests/kernel/scopes/view-spec.test.ts` +
  `tests/protocol/commands.test.ts` + `tests/renderer/src/apps/ai-workflow/components/TaskDetailPage.test.tsx`

### TC-AIW-146

- **验证点**：dev 单实例保护（R9，2026-11-21）：`scripts/dev-port.mjs#portInUse` 在启动前探测 `WORKBENCH_PORT`，被占用时打印「很可能还有另一个 dev 实例」并
  exit 1，不进入 watch 循环——两份 dev 会共写数据目录与 `out/server`，先起的 server 抢不到端口、活着却不监听。端口 0 / 非正整数一律按「未占用」处理

- **层级**：单元

- **来源**：`tests/tools/dev-port.test.ts`

### TC-AIW-147

- **验证点**：任务阶段语义派生（M53 P1，2026-11-21）：协议新增 `TASK_PHASES` / `TaskPhase` / `taskPhaseOf`（阶段类别 → 待办/进行中/已完成/已取消，阶段缺失按未开始）
  与 `isTaskOver`；客户端 `model/task-phase` 提供 `stageOfTask` / `phaseOfTask`（按任务自己的工作流查阶段）。线程页徽标、任务详情页「阶段语义」行、子任务进度与徽标、
  看板卡片子任务统计四处改读阶段语义——停在「已完成」列的任务当场显示已完成，不再等归档。起因：线程 `0668c0f8` 里两张卡停在已完成列却显示「进行中」，其子任务进度停在 0/1

- **层级**：单元

- **来源**：`tests/protocol/entities.test.ts` + `tests/renderer/src/apps/ai-workflow/model/task-phase.test.ts` +
  `ThreadDetailPage.test.tsx` + `TaskDetailPage.test.tsx` + `KanbanBoard.test.tsx`

### TC-AIW-148

- **验证点**：完成与归档分离（M53 P2，2026-11-21）：`Task.status` 删除 → `archivedAt`（NULL = 仍在追踪）；新增事实 `task.finished`（`{task, outcome:
'done'|'cancelled'}`，进入内置「已完成/已取消」时与 `task.moved` 同批）与 `task.archived`；`task.complete` 删除 → `task.archive`（可逆、执行中拒绝、
  幂等）；线程收尾 / 子任务 rollup / 收卡 / 结局通知全部改挂 `task.finished`；守卫改判阶段语义（父任务挂子任务、rerun、reask、规则复用、迟到结算）；存储 `tasks.status` →
  `archived_at`（`status` 进 `LEGACY_TASK_COLUMNS`，旧库物理重建时 `completed` 行按 `updated_at` 折成归档时刻），`KERNEL_VERSION=m53.0.0`
  触发重建；UI 拆成「移到已完成」（`task.move`）与「归档 / 取消归档」（`task.archive`），看板与归档清单按 `archivedAt` 过滤。起因：同一个 `task.completed`
  既表示「做完了」又表示「不想跟了」，两条路径后果不对称（agent 跑完零收尾、人点完成连归档一起做）

- **层级**：单元

- **来源**：`tests/kernel/decide*.test.ts` + `tests/kernel/scopes/{project,threads,spawn,timeline,workflow/stage-machine}
.test.ts` + `tests/host/{schema,db,store/*}.test.ts` + `tests/renderer/src/apps/ai-workflow/components/{TaskDetailPa
ge,KanbanBoard,ArchivedTasksDialog}.test.tsx`

### TC-AIW-149

- **验证点**：派单血缘与父子聚合拆开（M53 P3，2026-11-21）：派单产物不再写 `parentTaskId`（只留 `handoffFromTaskId/StageId/RunId`），重建时把
  `origin='handoff'` 的 `parentTaskId` 归一为 null；`spawn` 删掉「混有交接产物」的补丁守卫（handoff 不进 `childrenOf`，自然不参与 rollup）；
  线程页把派单产物平铺、不缩进、不打「子任务」徽标，行尾标「承接自 <标题>」；工作流编辑器新派单默认落目标流程第一个会派活的阶段（目标阶段选到不派活 / 终态时就地提示已于 2026-11-22 按需求去掉）。起因：线程
  `0668c0f8` 的三张流水线工单被画成父子树，且第三张落到「验收/待办」后从 14:11 一直停着

- **层级**：单元

- **来源**：`tests/kernel/scopes/{handoff,spawn,project}.test.ts` + `tests/kernel/decide.handoff.test.ts` +
  `tests/renderer/src/apps/ai-workflow/components/WorkflowEditor.test.tsx` +
  `tests/renderer/src/apps/ai-workflow/components/ThreadDetailPage.test.tsx`

### TC-AIW-150

- **验证点**：M53 复核修复（2026-11-22，五轴评审后的返工）：①归档清单弹窗按阶段语义渲染徽标（未开始/进行中/已完成/已取消，不再一律「已完成」）、文案改「已归档 N 个」；②`notices` 按
  `task.finished.outcome` 区分「任务完成 / 任务已取消」并给独立正文字段；③`terminalOutcomeOf` 收进 `@workbench/protocol/entities`（与
  `taskPhaseOf` 同源，走 `stageKindOf`），内核与 `handoff-warning` 共用，删掉两处 `builtin === 'done'` 字面量；④`task.archive{archived:
false}` 取消归档与双方向幂等补断言（此前零覆盖）；⑤`task.finished{outcome:cancelled}` 冻结用例（线程按结束归档 + 父任务 rollup，此前三处 cancelled 分支全裸）；
  ⑥`close` 出口不再产 `from===to` 的 `task.moved`；⑦`task.archive` 视图切片由 10 张收到 `tasks+runs`；⑧`batchTaskPhases`
  按落点阶段判「新建卡」（不再一律 todo）、`closeIfAllDone` 去掉类型断言、提示词任务树改用中文阶段语义；⑨换派单目标工作流时目标阶段落到新流程第一个会派活的阶段；⑩e2e 两条用例由机械替换的
  `task.archive` 改回 `task.move` 到内置「已完成」，`seed-handoff` / `seed-agent` 改读 `archived_at` / `current_stage_id`（`status`
  列已物理删除）。起因：首轮评审实测 `floor-guard` 在 HEAD 上红（两处 assertion-removed）、e2e 改成归档后派单与 rollup 都不会触发、取消任务会弹「任务完成」、归档清单仍硬编码「已完成」

- **层级**：单元 + e2e

- **来源**：`tests/kernel/{decide,decide.run}.test.ts` + `tests/host/notices.test.ts` + `tests/protocol/entities.test.ts`
  - `tests/renderer/src/apps/ai-workflow/components/{ArchivedTasksDialog,WorkflowEditor,KanbanBoard,TaskDetailPage}.te
st.tsx` + `tests/e2e/{handoff,spawn,gate-execution}.spec.ts`

### TC-AIW-151

- **验证点**：打断规则文案收成三节（2026-11-26，按人改稿）：`kernel/prompt.ts#interruptRuleText` 的小节从四个收成三个——「停下先问」更名「必须停下先问」并收到三类（① 自相矛盾、
  沿途发现严重 BUG、你正偏离原方案，原「不用问但要说」小节整段并入；② 不可逆或不可回滚；③ 口径缺失且猜错要返工），「越出当前阶段」「同一验收标准下连续两次没过」两类与「别问」里的「选项有明显优劣 → 选优先级高的」删除，
  原开篇「三种情况分开处理」拆进「别问」（能查能推的自己决定 / 多个合理选项自选一个并交代取舍）。段位置、段序、首尾形态不变（紧跟闸门判定、资料段之前；首行即标题、首尾不带换行），聊天轮不拼这段，行为仅文案。连带同步
  `tests/kernel/scopes/prompt.test.ts`（小节清单与逐条断言）、`docs/specs/SPEC-ai-workflow.md` 打断规则条目、
  `docs/planning/flexible-workflow-plan.md` D4 逐字文案

- **层级**：单元

- **来源**：`tests/kernel/scopes/prompt.test.ts` + `tests/kernel/decide.test.ts`

### TC-AIW-152

- **验证点**：删任务 / 线程后通知条留死条目（2026-11-26，线上 bug）：人报「把任务或者线程删掉了后，顶部通知栏关不掉了，点了没反应，也删不掉」。投影侧没问题——卡片行随 `run.removed` 按
  `run_id` 级联删掉（库里 `cards` 已空），问题在浏览器侧失效表：`run.removed` / `task.removed` / `thread.removed` 都不失效 `cards.open` /
  `cards.byRun`，通知条继续渲染一份已不存在的卡片清单（点进去只有「任务不存在」，条上又没有关闭入口）。修复：失效表把通用 `run.*` 那份视图集合抽成 `RUN_VIEWS`，`run.removed` 单独一条排在
  `run.` 之前并多加两张卡片视图（前缀匹配取首条命中，所以必须前置且自带通用集合）。复现样本是 **停机卡**：`closeCardsOnFinish` 按设计不随 run 终态收停机卡，普通 ask / notice
  卡在删任务前已被取消流程关掉，复现不出来。回归：`kernelStore` 单测（`run.removed` 批次后 `cards.open` / `cards.byRun` 重取、`run.byId` 照旧）+ e2e 新建夹具
  `seed-stall`（真内核：失败一轮 → 时钟推进 11 分钟 → 静默哨兵开停机卡）与 `stall-card.spec.ts`（删任务后通知条整块消失、库里 0 行），并把失效表的判断反证过（不修时 e2e 红、修后绿）。
  **同轮修的运维噪声**：`node:sqlite` 的实验特性告警在每条启动日志前顶一行，`pnpm start` / `pnpm dev` / e2e 起服务统一加
  `--disable-warning=ExperimentalWarning`（README、SPEC-server、SPEC-shell 的命令同步）

- **层级**：单元 + e2e

- **来源**：`tests/renderer/src/shell/kernelStore.test.tsx` + `tests/e2e/stall-card.spec.ts` +
  `tests/e2e/helpers/seed-stall.ts`

### TC-AIW-153

- **验证点**：拖进「进阶段喊人」的阶段直接 500（M57，2026-11-26，线上 bug）：`notifyOnPark` 阶段被拖入时内核开停机卡，把 `runId` 写成空串，而 `cards.run_id` 是 `NOT
NULL REFERENCES runs(id)`——空串既不是 NULL 也不指向存在的 run，整条 `task.move` 以 `FOREIGN KEY constraint failed` 失败（实测复现），这个功能一用就炸。
  修复分三层：①**契约**：`Card.runId` 改为 `string|null`，文档写明「不挂 run」的语义与所有读侧必须先判空；②**内核**：`parkNoticesOnEnter` 传
  `null`（静默哨兵那条仍带真实 run id，时间线能回到那一轮），超时扫描 / 未决卡片段 / 时间线归属 / 通道上下文四处按 null 收口，`normalizeCard` 把老事实里的空串折成 null；③**存储**：
  `cards.run_id` 去 NOT NULL（`needsCardsRebuild` 按「run_id 还带 NOT NULL」识别老表整表重建，幂等），这类卡没有 run 可级联，删任务时由投影层按 `task_id` 联删，
  客户端失效表让 `task.removed` 一并失效 `cards.open` / `cards.byRun`（否则通知条留死条目，见 TC-AIW-152）。回归：内核 null 分支（问答卡按「运行不存在」拒绝 /
  超时扫描跳过 / 时间线只归卡片 / 线程上下文不列）、`normalizeCard` 空串归一、真库端到端（拖进阶段不抛错 → `run_id` 为 NULL → 增量与重建逐表全等 → 删任务后卡片清空且重建仍全等）、
  迁移用例（老表重建后放行 NULL、老行原样搬过去）、失效表用例

- **层级**：单元

- **来源**：`tests/host/cards-projection.test.ts` + `tests/host/db.test.ts` + `tests/host/card-context.test.ts` +
  `tests/kernel/scopes/{cards-branches,timeline-refs,thread-context,project-branches,stall}.test.ts` +
  `tests/renderer/src/shell/kernelStore.test.tsx`
