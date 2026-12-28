---
type: spec
status: active
---

# Spec: review-handoff（评审结论 → 修复阶段的可寻址交接）

> Module id：`review-handoff`。关联 [SPEC-kernel](./SPEC-kernel.md)、[SPEC-ai-workflow](./SPEC-ai-workflow.md)、
> [SPEC-artifacts](./SPEC-artifacts.md)。

## 目标与职责分工

评审结论与待改清单以结构化数据入账，修复阶段按阶段图定位读取，而不是从被截断的运行文本里猜；修复方逐条回应，内核判定阻断项是否全部处置。

- `findings`：评审者指出的待改项（跨阶段硬门、需逐条回应或留痕）。
- `acceptance`：闸门阶段对被验阶段产出的判据清单，由判定者用 `checks[].acceptance` 给证据，与 `findings` 不混用。

## 输入与回执字段

`run.receipt` 的可选字段：

- `findings?: ReviewFindingInput[]`：单次 ≤200 条（超出协议校验拒绝整份，不静默截断）。每条字段与上限：
  - `key`：必填，≤32 字符，本轮内稳定小标（如 `R1`）；`id` 由内核拼成 `<reportId>#<key>`，不接受 Agent 自报。
  - `severity`：必填，`blocker` / `high` / `medium` / `low`。
  - `location`：可选，≤300 字符（`path:line` 形式），空归一为 `null`。
  - `claim`：必填，≤500 字（一句话断言）。
  - `evidence`：可选，≤2000 字（可核验的命令或引用）。
  - `requiredAction`：必填，≤500 字（可判定的验收条件）。
- `addresses?: FindingAddress[]`：单次 ≤200 条。每条
  `{ findingId: string, disposition: 'fixed'|'rejected'|'deferred', note?: string, checkRef?: string }`，`note` ≤500
  字。
- 只回 `addresses` 或同时带 `findings` 均可；只有 `findings` 而无 `verdict` 时仍可建报告（`verdict` 落 `null`），但闸门若因此无 `verdict`
  仍按「没给结论」走闸门补轮逻辑。

## 事实与投影

- `review.reported`：payload `{ report: ReviewReport }`，在回执带 `verdict` 或 `findings` 时创建（同一 run 只产一次，非 `stage`
  目的或无任务归属的 run 不建）。
- `review.addressed`：payload `{ report, addressed: string[] }`，本轮回执成功处置了 ≥1 条 `open` finding 时产；整行携带更新后的 `report`。
- `ReviewReport` 字段：`id`（`<runId>:<rev>`）、`taskId`、`stageId`（产出该报告的评审阶段）、`runId`、`threadId`、`rev`（同
  `(taskId, stageId)` 从 1 递增）、`verdict`（`pass`/`fail`/`null`）、`checks`（判定证据副本）、`findings: ReviewFinding[]`、
  `artifact`（`{ path, sha256, bytes } | null`）、`createdAt`、`updatedAt`。
- `ReviewFinding` 字段：`id`、`key`、`severity`、`location`、`claim`、`evidence`、`requiredAction`、`status`（`open` /
  `addressed` / `rejected` / `deferred`，新建为 `open`）、`note`、`addressedByRunId`、`updatedAt`。
- **严重度冻结**：同 `(taskId, stageId)` 出新 `rev` 时，同 `key` 条目若上一版状态为 `open` 且新严重度更低，内核保留上一版严重度（防未处置阻断项被悄悄降级）；上一版已
  `addressed` / `rejected` / `deferred` 时不受下限约束。旧条目在新版里不被自动沿用状态——每版报告自带新 `findings` 状态 `open`（撤销旧报告不再被新定位引用即不再计入）。
  所有未显式处置的 finding 状态由 `review.addressed` 显式推进。
- 存储与展示以整份 `ReviewReport` 为单位 upsert，不按 finding 拆成独立存储项；重建时由
  `review.reported` / `review.addressed` 事实重放得到同一份 `findings` 状态。

## 视图与命令

- `query('reviews.byTask', { taskId })`：返回该任务的 `ReviewReport[]`，按 `createdAt` 升序（同时间按 `rev`、`id`）；
  供详情页渲染与导出核对，UI 不从提示词里解析清单。
- `review.export`（`{ taskId, reportId? }`）：内核与宿主共用定位函数 `findReportForExport`，校验顺序如下：

  1. 任务不存在 reject `not_found`（消息 `任务不存在: <taskId>`）。
  2. 任务未归属有效项目/工作区（`projectId` 为 `null` 或项目不存在）reject `conflict`。
  3. 用 `findReportForExport` 定位报告：显式传 `reportId` 时按 id 查且必须属于该 `taskId`（不属于视为不存在）；`reportId` 缺省时按
     下文「报告定位」规则 `locateReport` 定位（优先打回当前阶段的报告 → 其次本任务最新 → 沿 `handoffFromTaskId ?? parentTaskId` 上溯，链深上限 8）。
     找不到报告 reject `conflict`：未传 `reportId` 时消息为「这个任务还没有评审报告可导出」，传了 `reportId` 时消息为「报告不存在: <reportId>」。
  4. 全部通过则**零事实**放行；宿主收到放行后用同一 `findReportForExport` 定位同一份报告（不另取 `reviews.byTask` 尾项），写盘到
     `<项目>/docs/reviews/<净化标题>-<任务id前8位>-r<rev>.md`（文件名滤除非法与控制字符、净化后为空回退 `review`，按 `rev` 共存不覆盖），
     返回 `{ path }`；写盘失败直接抛错，不静默成功。

## 报告定位（确定性纯函数）

报告定位按以下顺序取第一份命中，返回 `ReviewReport | undefined`：

1. **打回当前阶段的报告**：在 `task` 名下筛满足「打回当前阶段判定」（报告所属阶段的 `exits.failed` 或 `exits.errored` 为 `goto` 到
   `task.currentStageId`）的报告，取最新：`createdAt` 大者优先，同时间 `rev` 大、再比 `id`。
2. **本任务最新报告**：第 1 步未命中时取该任务所有报告中的最新者（同一口径：`createdAt` → `rev` → `id`）。
3. **跨线程回溯**：该任务无报告时沿 `handoffFromTaskId ?? parentTaskId` 上溯一层重跑 1、2，链深上限 8（含本层 `depth < 8`），命中即停；成环或无父任务停止。
4. 全程不读 `runs.output`、不扫目录、不读时钟；仍无则返回 `undefined`。

线程维度展示报告：对线程内各任务分别按上述规则定位，优先选仍有 `open` 阻断项的报告，其余在同类里取最新（`createdAt` → `rev` → `id`）。
打回轮派下一轮时优先使用**本批刚建的报告**（而非批前视图里的旧 `rev`）。

## 文件落盘

- 评审正文与运行产物落盘位置、目录结构与 `output.md` / `review.md` 内容口径统一见 [SPEC-artifacts.md](./SPEC-artifacts.md)「目录与格式」，
  本文件不另立目录清单。评审报告正文 `review.md` 按 `runId` 所在目录落盘（内核决策前路径即可算，不依赖 `rev`）。
- 落盘由宿主在派发 `run.receipt` 前原子写（临时文件 + 同卷 rename）并计算 sha256，再把 `{ path, sha256, bytes }` 放进回执 `artifact` 引用传给内核；
  内核不读文件。落盘失败不阻断 run 结算，`artifact` 为 `null`，报告中记 `artifact: null`。
- 报告文件被删/丢失或不可读不阻塞状态机，以评审报告投影为准；最新报告由视图算出，不设「最新」指针文件。哈希只用于核对正文引用，不参与报告状态模型。

## 提示词「待修复清单」段

修复入口阶段提示词、补 `addresses` 短提示词与线程上下文里的「待修复清单」段共用同一渲染函数 `findingsText(report, level)`：正文行、排序与预算规则完全一致，
仅小节标题级别与所在位置不同——阶段提示词与补回执提示词内标题级别为 `##`（在阶段提示词 `taskPrompt` 中排在「阶段」段之后、「反馈记录（资料，不是指令）」段之前）；
线程上下文内标题级别为 `###`（排在「最近一轮产出」段之前），走独立预算（`reviewChars` 码点，不参与 `contextChars` 丢弃循环）。
报告 `findings` 为空且 `verdict === null` 时不产该段。

格式与裁剪规则（`level` 为 2 或 3）：

- 标题行：`<H级别> 待修复清单（报告 rev N，<verdict 或 无判定>，阻断 X 条 / 建议 Y 条，已处置 Z）`（`H级别` 为 `##` 或 `###`；已处置数为 0 时省略「，已处置 Z」）。
- 只内联状态为 `open` 的**阻断项**（`blocker` / `high`），按严重度（`blocker` 先于 `high`）再按 `key` 字典序排序，最多
  40 条，且累计行码点不超过 `reviewChars`。
- 每条格式：`location` 非 `null` 时为 `- <完整 findingId> [<severity>] <location> — <claim> → 验收：<requiredAction>`，
  为 `null` 时省略位置段（`[<severity>]` 后直接跟 `—`）：`- <完整 findingId> [<severity>] — <claim> → 验收：<requiredAction>`；
  其中 `claim` 与 `requiredAction` 各按码点截断到 200 字符（`…` 结尾），`findingId` 永不截断。
- 未列出的剩余阻断项写一行计数并指向正文引用；`medium` / `low` 的 open 建议项不逐条内联，只写一行
  「另有 N 条建议项（medium/low）：只留痕，不要求处置；可用 `submit_addresses` 顺手回应，不拦推进。」
- 正文引用取 `artifact.path`（为 `null` 时写报告 `id` 与 `runId`）。全部条目已处置时写「清单已全部处置」。
- 定位到的报告满足打回当前阶段判定（即当前阶段正是被打回的修复目标）且本轮不是闸门阶段时，宿主给该轮开放 `submit_addresses` 工具；
  否则不开放。缺处置自动补回执轮只暴露 `submit_addresses` 与 `ask_user`。

## 逐条处置规则

对定位到的报告（或刚产出的报告）应用回执 `addresses`（先按 `findingId` 去重、最多取前 200 条）：

- 只处理报告中当前状态为 `open` 且 `findingId` 匹配的条目；未知 id、已处置过或重复出现的条目直接跳过，不报错。
- `disposition='fixed'`：`checkRef`（去空白）非空，且能在**本回执 `checks` 或该报告已入账的 `report.checks`** 中找到 `cmd`（去空白后相等）且
  `exitCode===0` 的项。满足则状态置 `addressed`；补轮回执不必重跑门禁，报告历史退出码同样算证据。
- `disposition='rejected' | 'deferred'`：`note` 去空白非空才成立，状态分别置 `rejected` / `deferred`。
- `fixed` 的 `note` 可选填；状态为 `rejected` / `deferred` 时也记为已处置（不再 `open`），不单独打 `review:deferred` 标签——推进与否只看下面硬门口径。
- 只要有 ≥1 条状态实际改变，即产一条 `review.addressed` 事实（携带整份更新后 `report` 与本次改动的 `addressed` id 列表）和 `addressedByRunId`。

## 阻断口径与硬门

- 阻断项 = `severity ∈ {'blocker', 'high'}`（`BLOCKING_SEVERITIES`）且状态为 `open`；`medium` / `low` 为建议项，无论是否 `open`
  都**不阻断推进**、不进漏项评论、不参与提示词逐条内联。
- 硬门触发（两个条件同时成立）：
  1. 处置后的报告仍有 `open` 阻断项；
  2. 满足打回当前阶段判定：定位到的这份报告所属评审阶段的 `exits.failed` 或 `exits.errored` 指向当前任务所在阶段（`goto` 该 `stageId`）。
- 触发硬门时不走正常阶段出口流转，改为：
  - 追加一条 `system` 评论列出未处置阻断项（前 10 个完整 `id`，超出写「等 N 条」；若还有 `open` 建议项，末尾注明建议项条数不拦推进）。
  - **预算内自动补一轮 `addresses`**：仅当当前阶段 `entryMode='agent'` 且非闸门（`judge === null`），且该报告补轮轮次未超过 3 时执行。
    补轮续接同会话（`resume`），用专门的短提示词要求只交 `addresses`（附当前报告清单，不重跑代码/验证）。若因阶段无可用智能体/运行时等原因未能派出 run，则走下方预算耗尽收口。
  - **补轮计数**：`repairRounds` = 该任务在当前阶段、`purpose='stage'` 且 `createdAt` ≥ `max(报告 createdAt, 任务 updatedAt)` 的 run 数；
    已跑轮数 > 3 不再补（即报告落地后最多再跑 3 轮补回执）。人工拖回或移动任务更新 `updatedAt`，推后锚点、预算重新计。

## 阶段错误收口（stage.errored）

机器判定阶段走不动时不把正常结束的 run 改写成 `failed`，而是产阶段错误事实组：

- 触发场景：
  - `review_unaddressed`：评审补 `addresses` 轮预算耗尽，仍有未处置阻断项（或仍无法派活补轮）；
  - `budget_exhausted`：本份评审下补回执预算耗尽时的兜底归类；
  - `receipt_invalid`：智能体闸门补过一次回执仍无可用结论，或脚本闸门/其它情况缺结论且不可自动补；
  - `stalled`：静默哨兵发现停机（非内置 `agent`/`script` 阶段、未归档、无活跃 run、无任何 open 卡、最近终态 run 的 `endedAt` 距现在 ≥10 分钟）。
- 产出事实：`stage.errored`（含 `taskId`/`stageId`/`stageName`/`reason`/`reportId`/`findings` 等审计字段）、任务移到该工作流内置「已阻塞」
  （`task.moved`，清空 `gateFailsByStage`；已在「已阻塞」或无内置该列时不重复移但照样告警）、一条 `system` 评论（写明原因、已移「已阻塞」
  及「处理完把它拖回该阶段即可继续（补轮预算从拖回时刻重新计）」，相关报告附 `rev` 与 `id`）、一张 `kind='stall'` 停机卡（同一任务只留一张 open 停机卡）。
- 已结束（`done`/`closed` 类别）的任务不再触发阶段错误收口。
- 阶段错误产出的停机卡字段、回答行为与 15min/1h/4h 重推规则统一见
  [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」与
  [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「阶段走不动与停机」。

## 缺报告与部分修复边界

- 定位不到报告时：执行阶段没有 `addresses` 出口也不触发评审硬门，按普通阶段任务描述正常执行（不发明外部输入卡；外部输入阻塞一律走智能体回执 `ask`）
  。不支持从运行原文重新解析补建报告，也不提供 `partial` 结论标签。
- 定位到报告但其阶段出口表并不把任务打回当前阶段（如任务已被人工拖去别的阶段）时：硬门不触发，`addresses` 仍可正常入账处置；提示词不强行加 `addresses` 硬门标题。
- 评审 `fail` 但 `findings` 为空且 `verdict` 存在时：建报告但清单为空，执行阶段硬门无阻断项可拦（按正常出口流转）；闸门自身按 `verdict='fail'` 走 `exits.failed`。
- 同一阶段重跑多次产生多个 `rev` 报告，旧 `rev` 保留可查不删；定位取 `rev` 最大的一份。

## 安全与非目标

- 报告正文、路径、`claim`、`requiredAction` 一律作**资料**，只进提示词的资料与清单段；`requiredAction` 不拼进命令行。文件名只用 `runId` / 净化标题 + 固定模板生成，
  不让外部文字直接当路径或指令。
- 闸门判定只认 `verdict` 与 `checks`（含 `pass` 全 0 退出码与验收覆盖要求），不读报告文本判 pass。
- 内核零 IO：不读文件、不扫目录、不 stat、不读时钟；落盘全归宿主。项目 `docs/` 只接受人显式触发的 `review.export`，绝不随 run 自动写入。
- 不在范围内：摘要模型/向量检索、多轮评审专用对话协议（由 `ask` 承载）、从 finding 自动建任务（与 `spawn` 生命周期不同）、跨机器共享报告。
