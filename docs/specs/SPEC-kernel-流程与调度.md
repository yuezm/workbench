---
type: spec
status: active
---

# Spec: kernel · 流程与调度

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)

## 阶段语义（不变）

沿用 `packages/core/kernel/src/scopes/workflow/stage-machine.ts` 的全部规则（见 `SPEC-ai-workflow-柔性工作流.md`「阶段状态机（核心规则）」）：

- `entry_mode` = `none` / `agent` / `script` / `user`；每次进入阶段都重新触发进入效果。
- **脚本阶段（M40）**：`entry_mode='script'` 时阶段带内联脚本 `script = { runtimeId, command, args, cwd, env, timeoutMs }`（`agentId`
  必须为空，二者互斥，保存时归一）。派活与智能体阶段同一条链路：产 `run.queued`，`agentId=null`、`script` 快照随 run 行落库、`access='full'`、
  `resumeSessionId=null`，提示词只有资料（任务 / 阶段说明 / 验收条目），不拼 Instructions 与模型。工作目录取「项目文件夹 > 脚本 cwd」，超时取「脚本 `timeoutMs`
  > 阶段`runTimeoutMs` > 全局缺省」。脚本窗口按连接 1 个。运行时不存在 / 脚本缺失 → 零事实（任务停在列里等人）。
- 自动流转只由 `run.succeeded` / `run.failed` 触发；打回目标解析后等于当前阶段时**零效果**、不重建 run。
- 人工拖拽落点即目标，不套用 `on_complete` / `on_reject`；有活跃 run（queued/claimed/waiting）时拒绝移动与完成。
- 「执行中」由内核投影现算，UI 与插件不得自行推导。
- 阶段 id 稳定：编辑工作流只发 `stage.created/updated/deleted`，不整表重建；删除用 tombstone，历史 run 的 `stageId` 不悬空。
- 有活跃 run 的工作流拒绝改阶段（改前后端校验同一规则）。
- 人工任务的分活入口：`task.create` 时选工作流与起始阶段；进入该阶段时按 `entry_mode` 决定交给阶段绑定的智能体（`agentId`）、停下等人、还是仅停留。任务本身不携带「派给谁」的指令，
  派发只来自阶段配置。
- **跨工作流派单（M29 取代 M7 交接两列；M50 话题统一）**：阶段按触发条件配派单（`StageHandoff = { on, workflowId, stageId, forwardOnly?, thread? }`，
  目标工作流不能是自身；目标阶段可空 = 目标首阶段）。任务离开该阶段且命中触发条件时，内核在目标工作流建一条关联任务：`origin='handoff'`、`handoffFromTaskId`
  /`handoffFromStageId` 指向来源任务与阶段、目标阶段为 `agent` 时同时产入口 run；**不回写来源任务**（不引入 `task.updated`）。**话题（M50）**：
  `thread`缺省`inherit` = 落回来源任务的话题（不再开新线程），`new` = 开 `source='handoff'` 的新隐式线程（留给独立事项）；
  归一收口`kernel/workflow/stage-handoffs.ts#handoffThreadOf`，投影两处 `normalizeStage` 补显式值。
  同一轮run只派一批（`tasks.handoff_from_run_id`）；链深上限 8（沿 `handoffFromTaskId` 回溯），超深/目标失效/已派过一律零事实。打回与删阶段重挂不触发；
  目标工作流/阶段在保存时校验（`workflow.create/update` reject）。
- **交接产物挂父任务（M25）**：交接任务同时写 `parentTaskId = 来源任务`，于是它进得进来源任务的子任务树与 `tasks.byParent`；但它**只有**在来源阶段显式配了
  `onChildrenSettled` 时才参与 rollup ——「一条交接产物把来源任务叫醒」不是 M7 的语义，老工作流行为逐字不变（`childrenSettledFacts` 的交接守卫）。配了
  `wake`的用法是「缺陷全修完 → 自动唤醒测试任务去回归」。`rootTaskIds` 相应按**线程内**判根：父任务不在本线程（交接产物）时它在自己的新线程里就是根。副作用是 `spawnDepth`
  沿`parentTaskId`回溯，交接产物因此继承来源任务的深度——一条 8 层交接链的末端任务不能再 spawn（两个预算在这个方向上叠加），这是刻意收紧而非 bug。
- **`tasks.origin`**（M7 扩为 `manual` / `rule` / `handoff`）：`origin='handoff'` 只由内核产，Agent 与 UI 不能指定。
- **阶段要干什么（M9；M36 收成小节）**：`workflow_stages.instructions`（空串 = 没写）。进到该阶段的任务，其提示词在阶段容器「`## 阶段：名称`」里多一个小节「`### 要做什么`」+
  原文（只去首尾空白、保留换行；原文里的标题按 `demoteHeadings` 对齐到「小节 + 1」，代码围栏内不动）；空/全空白时不产这一节。编辑时说明变化与其它字段一样按 `sameStage` 比较，
  变化才产`stage.updated`。
- **闸门（M11，M32 改为 `judge` + 出口表；M40 支持脚本判定）**：阶段可配 `judge = { maxFails }`（空 = 不是闸门；必须 `entry_mode='agent'` 或
  `'script'`，**判定者就是闸门阶段自己的执行目标**——它不实现任何东西，只验上一阶段产出；与被验阶段同一智能体时保存 reject，见下条）。`run.succeeded` 时读回执 `verdict`：`pass`走
  `exits.passed` 并清掉任务上「本闸门」那一项计数（`gateFailsByStage[stageId]`）；`fail` 未达 `maxFails` 走 `exits.failed` 并把本闸门计数 +1；
  `fail` 已达 `maxFails` **放行**走 `exits.passed`、任务打 `gate:degraded` 标签并追加一条 `task.comment_added`。**预算按闸门分开记（M56）**：
  `tasks.gate_fails` 存 `stageId → 连续未通过次数` 的 JSON 对象；某闸门 `pass` / 耗尽只清自己那一项，别的闸门通过不动它。这样「任一闸门
  fail→修复→从第一道闸门整链重跑（返工可能引入新问题，前面的闸门要重验）」时，各闸门仍能各自累计到自己的 `maxFails`；若用单一计数，后面闸门的失败会在前面闸门 `pass` 时被清零，永远到不了上限。
  `pass`必须至少一条`checks` 且退出码全为 0，否则按**没给结论**处理（任务原地停住，零事实）。`run.failed`（执行出错）走 `exits.errored` 且**不消耗**预算。
  判定未通过而离开不算`exitsForward`，不触发派单；人工拖拽落位清空全部预算。**脚本闸门**：结论取 `run.exitCode`（`0` = pass、非 0 = fail、`null` = 没给结论，
  不采信脚本自报的`verdict`）；**M42 起脚本是一串步骤**，`command` 执行器逐步 spawn 并实测每步退出码，`run.exitCode` = 首个非 0（全部跑完时），
  任一步超时/被杀/起不来→`null`（没给结论，停在原地不烧预算）。`command` 执行器把非 0 退出报成 `failed`/`exit_nonzero`，
  闸门阶段在结算时归一回`succeeded`（业务结论交给`verdict`），非闸门脚本阶段保持 `failed` 走 `errored`。**两条闸门共用一套证据口径（M41/M42）**：
  执行器按步骤产`checks[]`（`cmd` =步骤标签、`acceptance`=步骤上配的1基验收序号），脚本自报的 `checks` 被实测结果覆盖；退出码 0
  时要求各条`exitCode`全为0并按`acceptance: n` 逐条覆盖验收（证据里有非 0→ `fail`，漏覆盖→没给结论）；退出码 0且没有任何证据时退出码即全部结论。脚本闸门的验收条数不单独设限，
  但**保存时要求每条验收都有步骤指向它**（漏一条/指向不存在 →`workflow.create/update` reject），否则闸门永远拿不到那条证据。
  脚本 run 的并发窗口按**连接**（`runtimeId`）算、每连接 1 个，不同连接的脚本互不阻塞。
  **判定证据随run落库（M49）**：终态run行带`checks`（`runs.checks_json`，逐条`{cmd, exitCode, acceptance}`），
  任务详情据此显示「哪一步没过、对应哪条验收」；闸门原地停下（判定没给结论、任务没离开本阶段）时额外追加一条`task.comment_added`说明原因——**原因分五档（R4，2026-11-21）**：
  `missing_verdict`（回执里没有 verdict，
  也没有被接收的ask）/`no_checks`（给了pass但零证据）/`checks_not_zero`（pass但证据里有非0）/`uncovered`（第n条验收没被全 0 证据覆盖，
  带本轮证据条数）/`no_exit_code`（脚本闸门拿不到退出码，带errorCode）。旧口径只有后两档，且 `missing_verdict`会被误报成「第1条验收没有证据」，把人引到补证据上。

- **闸门补回执（R5，2026-11-21）**：闸门跑完但没给结论时，人可以点「补一次回执」（`task.reask`）。形态是**同阶段新开一轮 run**（复用同一 run 会让第二轮终态归档覆盖第一轮的
  `output.md`，评审正文就没了）：`roundSession='resume'` 强续上一轮会话、提示词换成 `receiptRepairText`（只讲补 `verdict` / `checks`，不重新评审），
  `turn+1`。额度按 `stageRoundCount` 判——该阶段只跑过一轮才允许；补过仍无结论就 reject（文案指路「重跑或人工处理」）。只对**智能体闸门**开放：脚本闸门的结论来自退出码，补回执没有意义。
  不消耗闸门预算、不打 `gate:degraded`。
- **硬门预算与阶段错误（M55，2026-11-24）**：评审阻断项（`blocker` / `high`）没逐条处置时，内核**自动补一轮**「只交 `addresses`」的回执，额度 `REPAIR_BUDGET = 3`；
  额度按 `repairRounds` 派生——同一份报告打回该阶段之后该阶段跑过几轮（锚点 `max(报告 createdAt, 任务 updatedAt)`，人把任务拖回阶段会推后锚点、预算重新计），不新增计数列。
  额度用尽或派不出活时**不再零流转地停住**：产 `stage.errored`（`reason` 区分「机器没交可机读结论」与「预算耗尽」）+ 同批
  `task.moved`把任务移进**内置「已阻塞」**（不读`exits.errored`——这条语义是「机器停了」，不是业务上没过）+ 一条任务评论（`author='system'`）
  - 一张 `kind='stall'` 停机卡。**不改 `run`终态**：
    这一轮 run是正常跑完的，失败的是「阶段能不能前进」，混进 `run.failed` 会把执行器成功率与失败文案都说错。停机卡与业务提问同口径打扰（系统通知 / IM 都投），但没有等的 run：
    回答只落`card.answered` +`card.resolved`（停止提醒），不续接任何 run；无人接手时 `clock.tick` 按 `STALL_REMIND_DELAYS_MS`（15min
    /1h/4h）把同一张卡 `version+1` 重推，`nextWakeAt`把下一档时刻算进去（否则宿主定时器再也不会醒）。`closeCardsOnFinish` 不收停机卡。
- **进入喊人（M55，`notifyOnPark`）**：非内置阶段可以打开 `notifyOnPark`，任务被移进它的那一刻（`task.moved`）在决策出口开一张 `kind='stall'` 的卡（标题「轮到你：
  〈阶段〉」），走系统通知 / IM 同一套打扰口径，点「我去处理」即停。只对**不派活**的阶段生效（`entryMode='user' | 'none'`）：会派活的阶段进入时已经有一轮 run，停机由静默哨兵负责；
  内置阶段恒为`false`（`normalizeStage` 与 `workflow.create/update` 两处归一）。默认关：人肉排队的提醒发多了，真正的停机告警就沉了。
  落地在`decide`出口（`parkNoticesOnEnter`），因此自动流转、人工拖拽、派单落点全都覆盖。
- **静默哨兵（M55 兜底）**：`clock.tick` 每次都扫一遍「没人管的任务」，命中就沿用同一套收口（`stage.errored{reason:'stalled'}` + 进「已阻塞」+ 停机卡 + 通知）。判据在
  `core/stall.ts`，四条同时成立才算：当前阶段是**会派活**的入口（`agent` / `script`，内置阶段与 `user` / `none` 不算）、没有 queued/running/waiting
  的run、没有开着的卡、最近一轮终态已静默 ≥ `STALL_SILENCE_MS`（10 分钟）。`next-wake` 把「最早该判停机的时刻」（`endedAt + 10min`）算进唯一唤醒——没有这一项，
  任务停住后宿主定时器再也不会醒。这一层不依赖任何已知失败路径：新增一条没想到的死路，也会在 10 分钟内变成一张停机卡。
- **验收归属（M34，取代 M21 验收续轮）**：`acceptance` 只允许出现在闸门阶段（`judge` 非空）；执行阶段带非空验收条目 → `workflow.create/update` 整份
  reject（`验收只能配在闸门阶段`）。执行阶段的 `run.succeeded` 不再读任何业务结论，直接走 `exits.done`；`maxRounds` / `tasks.stage_fails` / 出口`retry`
  全部删除，阶段内不再有自动续轮；提示词也不再产「本阶段第 N 轮（上限 M 轮）」段（`roundText` 删除），`stageRoundCount` 只留给会话策略（同阶段第 2 次起开新会话）。
  闸门阶段的`pass`需覆盖全部验收条目：每条验收要有至少一条 `exitCode=0` 的 `checks`（`acceptance: n` 1 基序号）指向它，未覆盖按**没给结论**处理（零事实、停在闸门、不消耗预算）。
  判定者与被验阶段同一智能体→ 保存时 reject。
- **人工跳转留痕（M22）**：`task.move` 的落点不等于本阶段自然去向（`on_complete` 解析结果）时，同批追加一条 `author='system'` 的 `task.comment_added`（「人工跳转：
  A → B（自然去向：C）」）；不改转移公式，只留痕。
- **闸门判定与 `run.status` 正交**：`status` 只表达「执行器跑完没有」，`verdict` 表达「业务上过没过」；两者缺一都不能推进闸门。

## 规则

```ts
export interface AutomationRule {
  id: Id
  name: string
  when: { source: string; types: string[] } | { cron: string }
  to: {
    workflowId: Id // 建任务到哪个工作流（与手工建任务同一套引擎）
    stageId?: Id // 起始阶段；缺省用该工作流首阶段
    task?: { titleFrom?: 'subject' | 'summary'; labels?: string[] }
    thread?: { keyFrom: 'subject' | 'externalRef'; onExisting?: 'reuse-task' | 'new-task' }
  }
  prompt?: string
  parallel?: number // 同规则并行数，默认 1
  merge?: 'subject' | 'none' // 默认：事件规则按 subject 合并
  enabled: boolean
}
```

**规则只建任务，不直接派活。** 任务进入阶段后由该阶段的 `entry_mode` 决定交给智能体、等人、还是停留——外部事件与手工任务因此走同一个工作流引擎。同一规则 + 同一 `externalRef` 只建一次任务；
后续事件合并到该任务（不重复建卡）。

匹配：`type` 支持精确、`*`、前缀 `x.*`；同一事件命中多条规则时全部建任务，**不经过模型、不排序、不取最优**；规则版本随 `rules.replaced` 递增，`task.created` 记录本轮
`rulesVersion`，`why` 据此还原依据。需要语义分类时由执行器产出新事件类型，再由规则建任务（分类器无权指定工作流/智能体/目录/权限）。

`cron` 是**内核规则**，不是 source 插件：解析、时区墙钟、下一次触发时刻全部在 `kernel/cron.ts`（纯函数）。夏令时策略：跳过的时刻不触发，重复的时刻只触发一次，停机错过只补最近一次。

**M6 实现口径：**

- 规则集是单行投影 `rule_sets`（`id='current'`：`version` / `replacedAt` / `rules`），整批替换、版本 +1、非法整批拒绝且旧版继续生效；cron 触发记录进
  append-only 的 `rule_fires`（`ruleId/version/scheduledFor/firedAt/taskId`），`MAX(scheduled_for)` 是下一轮 cron 基线。
- 事件入口三处统一匹配：宿主输入 `event.received`（source 插件 / 测试注入）、`app.event` 命令（app 插件）、回执 `events[]` 派生事件；同一事件命中多条规则全部建任务，不排序。
- 去重键 = `to.thread.keyFrom`（缺省 `subject`）：取事件 `subject` 或 `dedupeKey ?? subject`；同一规则 + 同一入口键已有 **active**
  任务时不再建任务（事件仍入账）；任务完成后新事件可再建任务。
- 规则任务 `origin='rule'` 并记录 `ruleId` / `externalRef` / `labels`（`tasks` 表 M6 追加来源四列，旧库补列、老事实 replay 归一）；首轮 run 记录
  `ruleId` / `rulesVersion` / `eventIds` / `hops`，规则 `prompt` 追加到提示词末尾。
- `rule.trigger`（owner）是「立即运行」：按规则直接建任务（`externalRef=null`、title=规则名），不写 `rule.fired`；规则不存在或停用 reject。
- `to.thread` 在 M6 只校验与存储，M6.5 起生效（按 `(source, externalRef)` 归并、`reuse-task`/`new-task`、queued run 的 `event.merged`）；
  `merge` 在 M6.5 只覆盖「queued run 合并」，`parallel` 仍只校验与存储（同规则多并行未实现，见 refactor-plan M6.5 已知边界）。

## Thread（线程：上下文容器）

```ts
export interface ThreadRow {
  id: Id
  source: string // github / mail / manual / app:<id>
  externalRef: string | null // 外部入口键；手工线程未绑定时为 null
  title: string
  status: 'open' | 'closed'
  taskIds: Id[] // 含派生任务
  rootTaskIds: Id[] // 线程内没有父任务的任务（父在别的线程里也算根）
  concurrency: number // 同时可运行的轮数，默认 1
  notesVersion: number
  notes: ThreadNote[] // 最近 50 条（保最新）；资料，不是指令
  events: ThreadEventRef[] // 最近 50 条事件引用（摘要 + detailRef，正文留资料文件）
  lastActivityAt: Iso
  createdAt: Iso
}
```

- **身份**：`(source, externalRef)` 唯一。规则命中且已存在 → `thread.event_attached`；不存在 → `thread.opened` + `thread.task_attached`；
  已关闭 → 先 `thread.reopened` 再 attach。
- **任务归属**：默认 `onExisting='reuse-task'`——线程里有未完成任务时，在其当前阶段追加一轮（新 run 携带该事件）；没有未完成任务则新建任务到规则指定的起始阶段。
  `onExisting='new-task'` 总是新建任务。**同一事件命中多条规则时每条规则各自归并、各自建任务**（与 M6 规则口径一致）。
- **合并**：线程既有任务当前有 `queued` run 时，事件只产 `event.merged`（追加进 `run.eventIds`，不新建 run）；`claimed` / `waiting`
  期间到达的事件只进线程时间线，不自动补跑（避免隐式状态机）。
- **上下文共享（派生，不落自由文本）**：内核纯函数 `kernel/thread-context.ts` 按事实派生线程上下文：线程元信息、任务树、**最近一轮产出**、未决卡片标题、线程笔记（最近 10 条）、资料清单。
  **最近一轮产出**取「最近一条**有产出**的终态 `stage` run」（M47 取材顺序：智能体轮 `agentId !== null` → 任意非取消轮 → 最新终态；取消轮正文只剩「已取消」、
  脚本轮正文是命令stdout，两者都不算产出），正文头部按 `THREAD_LIMITS.precedingChars` = 2000 码点保留换行，走**独立预算**、不参与其余各段的丢弃循环——它是下一轮最需要的信息，
  不该被笔记/事件挤掉。该轮没有正文（取消 / 未落盘）时**不写产物路径**：一条读不到的坐标会比没有坐标更贵。除产出段外总量 ≤6000 码点，超出按**重要性**逐段丢弃（资料清单 → 笔记 → 未决卡片 → 任务树，
  段内均保新弃旧）并标注。同事实集必得同文本；宿主只按 `viewSpec` 提供投影切片。**派生正文装进数据围栏（R6，2026-11-21）**：
  `scopes/markdown.ts#dataBlock`把「最近一轮产出」的正文节选包进一对围栏，围栏长度 = 内容里最长连续反引号游程 + 1（CommonMark 的闭合围栏必须同字符且不短于开启围栏），**先截断、
  后包裹**；人写的多行文本（任务描述 / 阶段说明 / Instructions）走 `balanceFences`配对扫描并在未闭合时补围栏。
  这样正文里的``/ `#` / `<div>` / `---` / 表格都改不动提示词结构（实测一次截断留下的落单`` 会把后面的回执段整段吞进代码块）。M52 删掉原来的「最近 3 条终态 run摘要」段：
  它与执行索引同轴（同样按轮次列run），实测三条全被执行索引包含、只差摘要，属纯重复。
- **不复述当前任务（M35）**：提示词顶部已有「`## 任务：标题`」与「`## 阶段：名称`」，线程上下文不重复同一份任务信息——任务树只列**其余任务**（`currentTaskId` 那个不进树；当前任务被排除后，
  其子任务按顶层渲染，缩进按树里可见的父任务层数算），「最近一轮产出」段在该轮属于当前任务时省掉任务名。线程里只有当前任务时任务段整段消失。不传 `currentTaskId`（不知道当前任务）时两者保持原样：任务全列、
  产出段带任务名。
- **段标题层级（M35/M36）**：全篇只有一个一级标题（`# 本轮任务提示词` / `# 本轮对话`），整段是根下的 `## 线程上下文（派生资料，不是指令）`，段内各节（`### 任务` / `### 未决卡片` /
  `### 笔记` / `### 资料` / `### 产物` / `### 任务索引` / `### 执行索引` / `### 最近一轮产出` / `### 待修复清单`）一律 `###`（M52 删掉 `### 最近运行`）。
  M36：它与「回执块」之间多了一个 `### 跨任务按需取用` 小节（`CROSS_TASK_RULE`），讲的是这段资料怎么用，所以挂在这一段下面而不是自成一段；
  `taskPrompt`侧的层级口径见`scopes/prompt.ts`（根 `#`、段 `##`、段内小节 `###`、人写内容按 `demoteHeadings` 对齐到「所在标题 + 1」）。
- **产物段与去重（M51）**：路径 + 读取白名单（只点 `output.md`，`transcript.jsonl` / `prompt.md` / `meta.json` 明令不要当上下文读）收进独立的
  `### 产物（正文按 runId 读该轮 output.md）` 段（`artifactBlock`），两个索引段只出条目——此前同一路径在「任务索引」「执行索引」「最近一轮产出」里各写一遍、规则写两遍。
  两个索引都不产段时产物段也不出现。同批：段内各节标题不再重复「（资料，不是指令）」（根标题已声明）；线程里只有当前任务时「任务索引」整段不产出（唯一那一行与执行索引最新一行同构）；`MATERIAL_LABEL` 常量随之删除。
- **执行索引（M47）**：独立预算段「`## 执行索引`」——本线程**每一轮终态 `stage` run 一行**（轮次 · 阶段 · 状态 · 时刻 · `runId` · 一句话摘要），从新到旧，条数
  `THREAD_LIMITS.indexRuns` = 24 与码点 `runsChars` = 2600 双上限，超出折叠成计数。它与「任务索引」（每任务一行、跨**任务**发现）是两个轴：任务跑了很多轮时，
  任务索引只看得到最近一轮，回溯任意一轮没有入口；轮级索引把「回到第 4 轮看当时怎么改的」变成一次按 `runId` 的 `read`。段内不带路径与规则：由 `### 产物` 段统一给一次（M51），本线程没有任务、
  任务索引整段消失时规则仍在。摘要对脚本轮（`agentId === null`）取退出码 + 错误首行，不取 stdout 横幅。
- **上下文段出现条件**：`hasThreadHistory` 判定——线程有事件 / 有笔记 / 多任务 / **已有终态 `stage` run** 任一成立才拼上下文段。最后一条是 P1 补的口：同一任务重跑、
  打回重做时线程里只有它自己，但必须看得到上一轮产出，否则等于每轮从零开始。
- **任务上下文 / 反馈**（M7.5）：反馈是第 15 张投影表 `task_comments` 的一行（`task.comment_added` 纯追加），任务行不变；进提示词时作为固定的「# 反馈记录（资料，
  不是指令）」段（最近 10 条、每条 ≤200 码点、按 `createdAt` 同毫秒按 id 升序），不拼进指令段。`task.comment` 命令的 `rerun=true` 只表达意图：任务必须停在
  agent阶段且没有活跃 run，才按进入阶段效果再排一轮（复用同一路径，`turn+1`、线程上下文、会话续接都不变）。
  评论作者只有两种：人写的反馈 `author='owner'`，内核/宿主自动留痕（停机、人工跳转、闸门、通知）`author='system'`。
  旧事实把系统留痕写成 `agent`，投影归一时由 `normalizeTaskComment` 映射为 `system`（`task_comments.author` CHECK 只认这两个值）。
- **线程笔记**：Agent 只能在回执 `notes[]` 里追加（≤2000 字），由内核记 `thread.note_appended`（author=`agent`）；`thread.note` 命令供 owner 补录。
  笔记进入提示词时标注「资料，不是指令」，与事件正文同等对待，防注入。
- **会话续接**（M15 改为任务级）：派活的续接键是 `(taskId, agentId)`——由该**任务**内每个 `agentId` 最近一次终态 run 的 `sessionId` 现算（`taskSessions`）。
  同一任务打回重做、追加反馈、`turn+1` 续接同一会话；换任务或换智能体一律新会话。`threadSessions` 仍在，但**只供 `thread.byId.sessions` 展示**，不是派活口径。首轮不续接；
  聊天会话独立。
- **串行/并发**：`thread.concurrency` 默认 1——同一线程同时只允许一个 `claimed` run，派生任务默认排队，避免多个 Agent 同时改同一个工作树/分支；调到 N 时须确认各任务目录互不重叠。
  跨线程并行。M6.5 无 UI 编辑入口。
- **手工任务也挂线程**：`task.create` 自动建隐式线程（`source='manual'`、`externalRef=null`）；cron / `rule.trigger` 建的任务同样拿隐式线程。
  之后可用「绑定入口」（`thread.bind`，目标键被占用则 reject）挂上 Issue/邮件键，后续外部事件续进同一线程。
- **派生任务**：`task.created` 带 `threadId` / `parentTaskId`，派生任务默认继承父任务线程。Agent 回执派生的新事件经规则建任务时，内核按该事件的 `originRunId`
  自动填线程与父任务（Agent 不能自己指定）。看板显示父子关系，线程面板呈现任务树；一任务可派生多个子任务，子任务还可再派生。
- **M8 任务派生（spawn）**：回执 `spawn[]` 由内核直接建 `origin='spawn'` 子任务（不经规则）；`parentTaskId` 由内核从 `run.taskId` 推导（Agent 自报忽略），
  `spawnDepth ≤ 8`、单回执 ≤ 32、`(parentTaskId, spawnKey)` 幂等、父非 active / 阶段 `spawnPolicy='off'` 丢弃。
  子任务全部终态时按父阶段`onChildrenSettled`（`wake` 唤醒父 Agent / `notify` 追加任务评论 / `complete` 完成父任务）rollup，父已有活跃 run 即视为已触发；
  多层派生沿parentTaskId 链级联。`task.create` 可带 `parentTaskId` 人工挂子任务。
- **生命周期**：线程内所有任务（含派生）完成或删除 → `thread.closed(all-tasks-done)`；**线程内任务行被删光**则不归档而是 `thread.removed`（由 `task.remove`
  连带产出，与「删除线程」同口径，线程与执行记录一起消失）；`clock.tick` 对超过 14 天无活动的 open 线程记 `inactivity`；新事件到达自动 `thread.reopened`；
  `thread.close` 是人工归档（幂等）。关闭只影响 UI 归档与检索，不影响事实。`thread.remove` 才是删除：线程内没有活跃 run 时，逐条删执行记录（`run.removed`）→
  删任务行→`thread.removed`，线程与其执行记录一起消失（宿主另清 `<artifacts>/threads/<threadId>/`）。
- **跳数**：线程不重置 `hops`，回执派生事件仍按父 run +1 累计。

## 调度

### 领取

- **规则**：宿主按运行时发起；按 `notBefore` 升序、同序按 `seq` FIFO；智能体窗口 = `maxConcurrent`（1–8，默认 1，
  同一智能体在跑数 ≥ maxConcurrent 即跳过它的候选）；脚本按连接 1 条；`waiting` 不占位

### 租约

- **规则**：领取即 `leaseId = runId:attempt`、`leaseUntil = now + leaseMs`（M48 缺省 10 min，心跳 30 s）、
  `deadlineAt = now + 本次超时`（M26：阶段 `runTimeoutMs` 优先，否则 `limits.runTimeoutMs` = 60 min）；心跳续租；过期 →`run.abandoned`，
  `attempts+1`

### 超时

- **规则**：`clock.tick` 到 `deadlineAt` → `run.failed{errorCode:'timeout'}`（actor `{kind:'host',via:'timeout'}`），
  终止进程同取消时序

### 停机补时

- **规则**：宿主启动时把「最后一条事实 → 启动」的整机空窗 `downtimeMs` 交给 `clock.tick`（可选入参）：在跑 run 的
  `deadlineAt += downtimeMs`，只产 `run.lease_extended`；租约不续，随后照常过期 → `run.abandoned` 重领。停机时长不计入单轮超时预算。

### 迟到的回执

- **规则**：只接受 `leaseId` 与当前 `turn` 匹配的回执；旧 attempt 的回执直接丢弃并记 `run.receipt_rejected` 审计事实，**不覆盖终态**

### 宿主兜底

- **规则**：执行器不可达、超时或取消无回执时，由宿主发 `run.host_settled` 输入写终态（`timeout` / `executor_lost` / `cancelled`）

### 重试

- **规则**：退避 `backoffBaseMs × 2^(attempts-1)`，封顶 `backoffCapMs`（M48 缺省：15 s 起、60 s 封顶）；`attempts ≥ 3` → `run.failed` +
  开卡片通知

### 取消

- **规则**：内核只记 `run.cancel_requested`；终止进程由宿主按「cancel 帧 → 3 s → SIGTERM → 2 s → SIGKILL」执行，回执落终态

**单轮超时（M26）**：`run.claim` 时按 `run.stageId` 查阶段，阶段 `runTimeoutMs` 非空就按它算 `deadlineAt`，否则（阶段没配 / 阶段行查不到 / 聊天 run 没有阶段）用
`limits.runTimeoutMs`；执行器进程的超时由宿主取「`deadlineAt` 减当前时刻」传入，内核与进程不各留一套时限。

### 合并

- **规则**：仅 `queued` 可合并；`claimed`/`waiting` 期间的新事件排队为下一轮的独立事件，不静默丢弃

### 并发隔离

- **规则**：同一智能体同时最多 `maxConcurrent` 条（默认 1）；同一连接上的不同智能体各占各的窗口；脚本 run 按连接固定 1 条

### 线程并发

- **规则**：同一线程同时 `claimed` 数 ≤ `thread.concurrency`（默认 1）；超出排队，跨线程不受影响
