---
type: spec
status: active
---

# Spec: review-handoff · 契约与数据

> 返回 [SPEC-review-handoff.md](./SPEC-review-handoff.md)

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
- 投影只写一张表 `review_reports`（整行 upsert `ReviewReport`），不建 `run_verdicts` 或 `review_findings` 分表。重建时由
  `review.reported` / `review.addressed` 事实重放得到同一份 `findings` 状态。

## 视图与命令

- `query('reviews.byTask', { taskId })`：返回该任务的 `ReviewReport[]`，按 `rev` 升序；供详情页渲染与导出核对，UI 不从提示词里解析清单。
- `review.export`（`{ taskId, reportId? }`）：内核校验任务存在、归属工作区（`projectId` 非空且项目存在）、报告存在（`reportId` 缺省时取该任务最新报告，不取
  `locateReport`），通过则**零事实**放行；宿主写盘到 `<项目>/docs/reviews/<净化标题>-<任务id前8位>-r<rev>.md`（文件名滤除非法与控制字符，按 `rev` 共存不覆盖），返回
  `{ path }`。失败 reject：任务或报告不存在 `not_found`，未归属工作区或无报告可导 `conflict`；写盘失败直接报错。

## 报告定位（确定性纯函数）

`locateReport(view, task)` 按以下顺序取第一份命中，返回 `ReviewReport | undefined`：

1. **打回当前阶段的报告**：在 `task` 名下筛 `reportTargetsStage`（报告所属阶段的 `exits.failed` 或 `exits.errored` 为 `goto` 到
   `task.currentStageId`）的报告，取 `rev` 最大（同 `rev` 比 `createdAt`、再比 `id`）。
2. **本任务最新报告**：第 1 步未命中时取该任务所有报告中的最大者。
3. **跨线程回溯**：该任务无报告时沿 `handoffFromTaskId ?? parentTaskId` 上溯一层重跑 1、2，链深上限 8（含本层 `depth < 8`），命中即停；成环或无父任务停止。
4. 全程不读 `runs.output`、不扫目录、不读时钟；仍无则返回 `undefined`。

线程维度展示报告 `reportForThread`：对线程内各任务分别 `locateReport`，优先选仍有 `open` 阻断项的报告，其余在同类里取最新（`rev` → `createdAt` → `id`）。
打回轮派下一轮时优先使用**本批刚建的报告**（而非批前视图里的旧 `rev`）。

## 文件落盘

- 评审正文与运行产物落 `<artifacts>/threads/<threadId>/runs/<runId>/`（`<artifacts>` = `<dataDir>/artifacts`，不在项目仓库目录里）：
  - `output.md`：挂线程的终态 stage run 原始文本产出。
  - `review.md`：评审报告正文（按 `runId` 路径，内核决策前路径即可算，不用 `rev` 拼目录）。
  - `receipt.json`：回执原文。
  - 线程根 `_meta.json`：显示名快照与元信息。
- 落盘由宿主在派发 `run.receipt` 前原子写（临时文件 + 同卷 rename）并计算 sha256，再把 `{ path, sha256, bytes }` 放进回执 `artifact` 引用传给内核；
  内核不读文件。落盘失败不阻断 run 结算，`artifact` 为 `null`，报告中记 `artifact: null`。
- 报告文件被删/丢失或不可读不阻塞状态机，以 `review_reports` 投影为准；没有「LATEST」指针文件，最新报告由视图算出。投影层无 `tampered` 状态——哈希校验仅用于核对正文引用（当前状态模型只保留
  `artifact` 路径与哈希值，不做 `artifact_status` 列）。

## 提示词「待修复清单」段

`findingsText` 是修复入口提示词与线程上下文「待修复清单」共用的同一渲染源（确定性，同报告同文本），排在「最近一轮产出」之前、走独立预算（`THREAD_LIMITS.reviewChars = 4000` 码点，
不参与 `contextChars` 丢弃循环）。

格式与裁剪规则：

- 标题行：`### 待修复清单（报告 rev N，<verdict 或 无判定>，阻断 X 条 / 建议 Y 条，已处置 Z）`（已处置数为 0 时省略该项）。
- 只内联状态为 `open` 的**阻断项**（`blocker` / `high`），按严重度（`blocker` 先于 `high`）再按 `key` 字典序排序，最多
  `REVIEW_LIMITS.promptFindings = 40` 条，且累计行码点不超过 `reviewChars`。
- 每条格式：`- <完整 findingId> [<severity>] <location> — <claim> → 验收：<requiredAction>`；其中 `claim` 与 `requiredAction`
  各按码点截断到 200 字符（`…` 结尾），`findingId` 永不截断。
- 未列出的剩余阻断项写一行计数并指向正文引用；`medium` / `low` 的 open 建议项不逐条内联，只写一行「另有 N 条建议项（medium/low）：只留痕，不要求处置；可用 `addresses` 顺手回应，
  不拦推进。」
- 正文引用取 `artifact.path`（为 `null` 时写报告 `id` 与 `runId`）。全部条目已处置时写「清单已全部处置」。
- 定位到的报告 `reportTargetsStage` 为真（即当前阶段正是被打回的修复目标）时，执行阶段提示词回执块打开 `addresses` 出口并把标题改为「回执块（必须给 `addresses` 或 ask）」；
  否则回执块不含 `addresses`。
