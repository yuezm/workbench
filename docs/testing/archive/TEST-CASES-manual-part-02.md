---
type: reference
status: archived
---

# 测试用例目录：手动验收清单（感官/系统行为，无法自动化）（TC-AIW-106 – TC-AIW-121）

> 返回 [TEST-CASES-manual.md](./TEST-CASES-manual.md)

## 手动验收清单（感官/系统行为，无法自动化） · 第二册

### TC-AIW-106

- **验证点**：提示词按「整段文案」组织（2026-11-11）：段内文案一律写成**一整段模板字面量**（`interruptRuleText` 形态），不拆成逐行字符串
  `join('\n')`——`interruptRuleText` 首行即标题、首尾不带换行（拼进提示词不多出空行），回执块说明 / 反馈记录 / 阶段要做什么 / 验收 / 闸门判定 / 回答续接 / later 复查同样整段输出；
  跨段装配仍用整段列表 + `SECTION_SEPARATOR`（空段整段消失、不留空行），`taskPrompt` / `chatPrompt` 的逐字文案与段序全部不变（既有黄金用例零改动通过）

- **层级**：单元

- **来源**：kernel/prompt.test.ts + kernel/decide.test.ts

### TC-AIW-107

- **验证点**：覆盖率补口（服务端，2026-11-11）：①`review.export` 的宿主三道判空各给可读拒绝（报告不存在：带 `reportId` 与「（最新）」两种文案 / 任务不存在 / 任务未归属项目或项目行已删）；
  ②终态归档回填对脏目录逐条跳过（线程缺 `runs`、run 目录空、`meta.json` 坏 JSON 或 `runId` 非字符串、缺流水），坏项既不进索引也不产生 `output.md`；③回执缺
  `output`（评审正文与本轮正文两条路径）按空正文处理，归档表头在任务·阶段·智能体全查不到时写「-」，`threadId` 缺省归空串、`startedAt` 缺省用 `createdAt` 参与排序；④老数据归一：
  `acceptance_json` 空串读成 `[]`、阶段负载缺 `acceptance` 写回 `'` 的等价空数组、`reviews.byTask` 同 rev 按 id 稳定排序、
  `workflow.stage-metrics` 对零 run 阶段给 0；⑤缺省口径三处：阶段没声明验收→无未达条目、阶段没配轮次→按默认 1 轮、本轮无 sessionId→沿用 `resumeSessionId`，
  两轮都没有→不带；⑥人工跳转留痕的自然去向（`null` = 完成、阶段已不存在 = 未知阶段），再次执行时「任务没有当前阶段」给 conflict 且零事实；⑦待修复清单与导出文档对「条目无位置 / 报告无判定 /
  已处置轮次」的渲染；⑧回执 `addresses[].disposition` 非法取值被枚举先拒；⑨`main/tray.ts` 的 @2x 图标注册、缺 @2x 不注册、图标全失败只 warn 不阻断；⑩GIF 解码超
  `MAX_DECODED_BYTES` 提前停止、多 block 帧与 2 字节 FCS

- **层级**：单元

- **来源**：`host/commands.test.ts` + `host/artifacts.test.ts` + `host/store/{views,projection-apply}.test.ts` +
  `host/receipt-tool.test.ts` + `main/{run-approvals,index,tray}.test.ts` +
  `kernel/{thread-context,review,decide.run,decide,decide.rerun}.test.ts` + `protocol/validate.test.ts`

### TC-AIW-108

- **验证点**：覆盖率补口（客户端，2026-11-11）：①六个受控弹窗（智能体 / 项目 / 任务 / 运行时 / 规则 / 工作流定义）Esc 与 × 关闭都收口到 `onCancel`（不提交、不保存），
  工作流定义弹窗关闭后弹窗消失而工作流行仍在；②换工作流后起始阶段按 `stageIdAfterWorkflowChange` 保留或回空串；③激活工作流 / 选中智能体已不在清单时下拉回落 placeholder（不假装选中，
  仍可选到其它项）；④非 `Error` 抛出（宿主抛字符串）在页面错误条、列内提示与评审导出处按字符串展示；⑤评审判定证据退出码 0 走成功色、非 0 走警告色；⑥导出成功但结果缺 `path` 时只显示「已写入」、不留
  undefined；⑦「重新执行」按钮文案按 `rerunStageLabel` 退化「当前阶段」；⑧`SelectContent position="popper"` 的宽度贴合与可选性；⑨默认目录列内快速新建落
  `projectId: null`；⑩运行环境无 `scrollIntoView` 时审批卡定位兜底

- **层级**：单元

- **来源**：`renderer/src/apps/ai-workflow/{AiWorkflowPage,components/{AgentDialog,ProjectDialog,TaskDialog,RuntimeDialog
,RuleDialog,WorkflowManager,WorkflowSwitcher,ApprovalCards,ReviewPanel,TaskDetailPage,WorkflowEditor},model/stage-dr
aft}.test.*` + `renderer/src/components/ui/select.test.tsx`

### TC-AIW-109

- **验证点**：工作台栏位与显示顺序（2026-11-12）：①工作台只有任务一栏（侧栏是项目 + 工作流、内容区是看板，没有会话清单与消息输入）；②设置 → 智能体 / 工作流整行拖拽调显示顺序（落点「占位」不是交换、
  拖动中源行半透明与落点行换底色、`dragleave` 只清自己那条高亮、拖到自己 / 没有拖拽源时不接落点），每行左侧抓手的 ↑ / ↓ 是键盘兜底（首尾各少一个方向、到头的按键不 `preventDefault`）；
  ③顺序是渲染层偏好（`model/entity-order.ts`，localStorage `workbench.agent-order` / `workbench.workflow-order`），不发命令、不进事实日志；
  读的时候命中顺序的在前、未登记（新建 / 残留已删 id）按视图原次序追加在后，坏 JSON / 非数组 / 重复 id 逐项丢弃；④同一份顺序被设置清单与工作台的工作流切换器共用（调完回工作台，默认看板跟着换）

- **层级**：单元

- **来源**：`renderer/src/apps/ai-workflow/{AiWorkflowPage,components/{AgentManager,WorkflowManager},model/entity-order}.
test.*` + `renderer/src/{lib/use-row-drag,components/ui/sort-handle}.test.*`

### TC-AIW-110

- **验证点**：拖拽排序（2026-11-12）：智能体清单、工作流清单、工作流编辑器的阶段序列不再挂行内箭头，改成整行拖拽——整行既是拖拽源也是落点（原生 HTML5 拖拽，`lib/use-row-drag.ts`，
  与看板任务卡同一套做法，不依赖 `dataTransfer`：`dragstart` 记住拖拽源、`dragover` 有源才 `preventDefault` 并高亮落点、`dragleave` 只清自己那条、`drop`
  只提交一次 `(from, to)` 并收尾）；落点语义是「占位」不是交换（`moveInEntityOrderTo` / `moveStageToIndex` 等价 `arrayMove`）；拖动中源行半透明、
  落点行换底色且不加边框（行高不跳）；键盘路径留在抓手 `components/ui/SortHandle`（聚焦后 ↑ / ↓ 挪一格，没传回调的方向不响应）；内置阶段的阶段行不可拖、也接不了落点，阶段重排仍同步重映射完成 / 出错
  / 闸门两侧下标，跨多行拖动与相邻交换共用 `moveStageToIndex`（`moveStageInList` 退成邻位特例，「目标指向被让位阶段时下标 ±1」的既有口径不变）

- **层级**：单元

- **来源**：`renderer/src/lib/use-row-drag.test.ts` + `renderer/src/components/ui/sort-handle.test.tsx` +
  `renderer/src/apps/ai-workflow/components/{AgentManager,WorkflowManager,WorkflowEditor}.test.tsx` +
  `renderer/src/apps/ai-workflow/model/entity-order.test.ts`

### TC-AIW-111

- **验证点**：看板列内顺序（2026-11-12）：列内按 `updatedAt` 倒序铺开——最近活动的在最上面，与归档清单同口径。视图 `tasks.byProject` 给的是创建升序，
  看板自己翻过来（`KanbanBoard` 的 `activeTasks` 排序），因此刚建好的、刚推进到本列的、刚改过的卡片先看到，老卡往下沉

- **层级**：单元

- **来源**：`renderer/src/apps/ai-workflow/components/KanbanBoard.test.tsx`

### TC-AIW-112

- **验证点**：交付物与权限的实际值（2026-11-12，code review 修正）：①回执 `deliverables` 允许只声明部分项（`{branch}` 合法），落库前 `normalizeDeliverables`
  补齐五项（缺项补 `null` / `[]`），下游线程上下文按「五项都在」读——否则合法回执会把 `items.commits.length` 打成 undefined、把提示词构建抛崩；
  ②「最近一轮产出」的交付物行给文件**路径**（前 4 条）而不是只给个数，超过只加总数、路径不截断；③卡片超时只对**阶段** run 生效（聊天 run 的卡到期不自动续接，聊天由人发起）；④任务详情每轮 run
  展示**本轮实际权限**（`run.access`，闸门阶段被内核抬到 `full`），与智能体上配的 `permissionMode` 不一致时以实际值为准

- **层级**：单元

- **来源**：`protocol/entities.test.ts` + `kernel/{cards,thread-context,decide.run}.test.ts` +
  `renderer/src/apps/ai-workflow/components/TaskActivity.test.tsx`

### TC-AIW-113

- **验证点**：提示词段的标题层级与去重（2026-11-13）：①段级标题一律 `#`、段内小节才 `##`——`回执块（可选）` 紧跟 `# 线程上下文（派生资料，不是指令）` 但两者同级，
  不再被读成这块资料的子节（`receiptBlockHint` / `taskCommentsText` / `interruptRuleText` 及其四个 `##` 小节 / `handoffSourceText` /
  `stageInstructionsText` / `acceptanceText` / `outputContractText` / `gateInstructionsText` 全部提到 `#`，聊天首轮同样以 `# 回执块`
  收尾）；②线程上下文不复述当前任务：传 `currentTaskId` 时任务树不列它（当前任务被排除后子任务按顶层渲染、缩进按树里可见父任务层数算）、「最近一轮产出」不再写任务名，线程里只有当前任务时任务段整段消失；不传
  `currentTaskId` 时两者行为逐字不变

- **层级**：单元

- **来源**：`tests/kernel/prompt.test.ts` + `tests/kernel/thread-context.test.ts`

### TC-AIW-114

- **验证点**：验收归属（M34，2026-11-13）：**执行阶段不验收**——`run.succeeded` 即业务成功、直接走 `exits.done`，回执不再有 `acceptance` 自评键，`maxRounds`
  / `tasks.stage_fails` / 出口 `retry` 一并删除（阶段内不再自动续轮）；**验收只属于闸门阶段**——`acceptance` 非空即要求 `judge` 非空，否则
  `workflow.create/update` 整份拒收；闸门 `pass` 除「至少一条 `checks` 且退出码全 0」外，还要求每条验收都有至少一条 `exitCode=0` 的 `checks` 用
  `acceptance: n`（1 基）指向它，漏一条按「没给结论」处理（零流转、不消耗 `gateFails`）；判定者不能与其被验阶段（向前最近的执行阶段）是同一个智能体；老事实 / 旧库归一：非闸门阶段的
  `acceptance` 清空、`{do:'retry'}` 归一成 `{do:'await'}`，两列物理删除

- **层级**：单元

- **来源**：`tests/kernel/decide.run.test.ts`（验收归属 / 闸门验收覆盖）+ `tests/kernel/workflow/{stage-validation,stage-machine}.tes
t.ts` + `tests/protocol/{validate,receipt-keys}.test.ts` + `tests/plugins/shared/{receipt-block,receipt-mcp-server}.
test.ts` + `tests/host/{schema,store/views}.test.ts` + `tests/renderer/src/apps/ai-workflow/components/{WorkflowEdit
or,WorkflowManager}.test.tsx`

### TC-AIW-115

- **验证点**：脚本阶段（M40，2026-11-13）：阶段类型加「执行脚本 / 脚本闸门」——选中后出现脚本块（运行时下拉**只列已启用的命令执行器**、**没有命令输入框**（命令只来自所选运行时，
  运行时命中的那条以说明文字只读展示；所选运行时自身没有命令时拦住保存并指出是哪条连接）、参数一行一个、工作目录、超时 5/10/30/60 分钟、环境变量一行一个 `KEY=VALUE`），脚本字段与智能体互斥（切换类型时清空对侧）；
  参数 / 环境变量输入框本地保留原文，逐字敲 `CI` 这类半行不会被格式化擦掉；保存后 `entryMode='script'`、`agentId=null`、`script` 原样提交（`runtimeId` /
  `command` / `args` / `cwd` / `env` / `timeoutMs`）；切回「智能体」时 `script` 归 `null`；「不交接 / 交给用户」的阶段同样归 `null`

- **层级**：单元

- **来源**：`renderer/src/apps/ai-workflow/components/WorkflowEditor.test.tsx` + `model/stage-script.test.ts`

### TC-AIW-116

- **验证点**：脚本轮执行与脚本闸门（M40，2026-11-13）：进入脚本阶段产 `run.queued`，`agentId=null`、`script` 快照随行、`access='full'`、
  `resumeSessionId=null`，提示词只有资料（任务 / 阶段说明 / 验收条目，不含系统提示词）；脚本缺失或运行时不存在 → 零事实（任务停住）；任务没有项目时工作目录回落脚本 `cwd`；调度器 `Turn` 的
  `args`/`env` 来自脚本（**命令不在 `Turn` 上**：可执行文件只由运行时 `runtime.command` 决定，`script_json` 快照里没有命令键）、`model`/`effort` 为空、
  超时取脚本自己的；`command` 执行器对 `turn.args` 逐项原样传参（不展开占位符）且空提示词不写 stdin；闸门结论取 `exitCode`（0 → passed、非 0 → failed 且结算归一回
  `succeeded`、`null` → 没给结论原地停；**M41 起退出码 0 时还可选自报 `checks` 逐条核对验收，见 TC-AIW-130**），非闸门脚本阶段的非 0 退出仍走 `errored`

- **层级**：单元

- **来源**：`kernel/decide.test.ts` + `kernel/decide.run.test.ts` + `host/scheduler.test.ts` +
  `plugins/executors/command/command.test.ts`

### TC-AIW-117

- **验证点**：脚本运行时可创建、脚本阶段不填「要干什么 / 验收 / 单轮超时」（M40 补口，2026-11-13）：`command` 执行器补 `probe`——只解析可执行文件与参数模板、不 spawn，空命令 /
  解析不到 / 模板非法都给 `unavailable` 与可读原因，`runtime.create` 因此能落库（此前一律 `unsupported`，一条「通用命令」运行时都建不出来）；`runtime.create`
  的参数模板进探测草稿并原样落库（不再被静默丢成空串）；运行时表单命令留空就地报必填并聚焦；编辑器里脚本阶段的运行时候选为空时给「去运行时页新建一条」的指路提示，保存前就地拦住没选 / 已停用或被删的引用（不落到协议层的
  `script.runtimeId必填`）；编辑既有脚本阶段时脚本配置原样回填；**执行脚本与脚本闸门都不展示「要干什么」「单轮超时」；脚本闸门另不展示「验收」（M41 起恢复，见 TC-AIW-130）**，保存时前两者归一成空

- **层级**：单元

- **来源**：`plugins/executors/command/probe.test.ts` + `plugins/registry.test.ts` + `host/commands.test.ts` +
  `renderer/src/apps/ai-workflow/components/{RuntimeDialog,WorkflowEditor}.test.tsx` + `model/stage-script.test.ts`

### TC-AIW-118

- **验证点**：通知的回写与锁定（M43，2026-11-14）：卡片行新增 `deliveryRefs`（按通道记 `{version, status, ref, at}`）与 `answeredByRef`，
  `card.delivered` 带 `channel`、`card.answer` 带 `byRef`；`card.answered` / `card.resolved` 也进通道 hub——发过这张卡的通道拿自己的 `ref`
  原地改口（飞书绿色「已记录：X」并去掉按钮、关闭转灰），从没发过的通道不打扰；点击只回报答案，渲染一律按内核送回的卡片状态；`answer` 返回 `{changed, status}`，旧消息（ref 对不上）与已 settled
  的卡不计入；`KERNEL_VERSION=M43.0.0` 触发重建，老行归一为空 refs / null

- **层级**：单元

- **来源**：`host/channels.test.ts` + `host/effects.test.ts` + `kernel/decide.card.test.ts` +
  `plugins/channels/feishu.test.ts` + `host/cards-projection.test.ts`

### TC-AIW-119

- **验证点**：（历史，已被 1.4.0 的只推拍板卡取代）飞书里发一句话就能派活（M44，2026-11-15）：通道端口升到 4，新增 `submit(text, ref)` 与 `onProgress`——hub
  读通道配置的「默认智能体」（id 或名称）建会话（`chat.create` + `chat.send`，幂等键 `channel:feishu:<平台消息 id>`，重投不派第二次），返回 `{accepted,
conversationId, receipt}`，没配 / 找不到 / 空消息 / 内核拒绝都回一句人话而不是沉默；内核给聊天轮终态补的那条 assistant `message.appended` 被翻成
  `ChannelProgress`（成功 reply / 失败 failed），**只发给提交这个会话的通道**；飞书侧只在配了默认智能体时才多挂一条 `event consume im.message.receive_v1`，
  只认私聊 + 可答复人名单内的纯文本（去 `@` 占位符、机器人自己的消息丢弃、图片/非 JSON 正文丢弃），回执与每轮进展用 `im +messages-reply` 挂在发起那条消息下面，超长截断

- **层级**：单元

- **来源**：`host/channels.test.ts` + `plugins/channels/feishu.test.ts` + `protocol/channels.test.ts`

### TC-AIW-120

- **验证点**：飞书接多个应用、和别的 agent 分开（M45，2026-11-15；连接里的 `agent` 字段已随 1.4.0 下线，下面按当时行为记录）：通道端口升到 5——`connections` 配置是一组连接（每条
  = 一个 `lark-cli` profile = 一个飞书应用 = 一个机器人），各有接收人与拍板人（「默认智能体」字段已随 1.4.0 的只推拍板卡下线）；每条连接自己发一条卡片、`ref` 聚合为 `{"<连接>":
"<message_id>"}`，点击只认「该连接当前版本那条消息」（别的消息 / 没发过的卡一律忽略），入站按连接的 `agent` 走 `submit` 第三参、没配智能体的连接不挂入站长连接，一条连接失败不拖累另一条；
  `SpawnOptions.envPatch` 剔除 `HERMES_HOME` / `OPENCLAW_HOME` / `LARK_CHANNEL`，`lark-cli` 落回本机默认工作区（不再和别的 agent
  抢同一应用的事件长连接）；设置页「飞书连接」面板独占 `connections` 键（通用表单不渲染它），经 `WORKBENCH_LARK_CHANNEL` 探测工作区 / 应用 / 身份 / 撞车（红条提示换应用），可新建
  profile（secret 只经 stdin）与设备码登录，并给开放平台「事件与回调」入口

- **层级**：单元 + 人工

- **来源**：`plugins/channels/feishu-multi.test.ts` + `host/lark-admin.test.ts` + `server/http.test.ts`（`/api/lark`）+
  `renderer/src/shared/bridge.test.ts` + `renderer/.../FeishuConnections.test.tsx` +
  `renderer/.../PluginsManager.test.tsx`

### TC-AIW-121

- **验证点**：只留第一次就得填的配置项（2026-11-15）：`ConfigField` 新增 `advanced`（`parseExternalManifest` 逐项校验：非布尔拒绝，解析后原样保留）
  ——设置页把标了它的字段收进「高级」，展开才渲染，**校验与保存仍按全部字段走**（隐藏的已存值照样随保存提交，不会被清空）；飞书 manifest 的常驻字段只剩「派给哪个智能体」，`lark` / `user` / `chat`
  / `answerers` 标 `advanced`，`connections` 不再进 manifest（只归连接面板写）；连接面板默认只要求「连接名 + 选择 profile」，智能体 / 接收人 / 群 /
  可答复人收进「高级」，「新建 profile + 登录」收进「接入一个新应用」（登录进行中强制摊开，避免收起后点不到「我已完成授权」）

- **层级**：单元

- **来源**：`protocol/plugin-host.test.ts` + `plugins/channels/feishu.test.ts` + `renderer/.../PluginsManager.test.tsx` +
  `renderer/.../FeishuConnections.test.tsx`
