---
type: spec
status: active
---

# Spec: review-handoff（评审结论 → 修复阶段的可寻址交接）（第 1/2 部分）

> 返回 [SPEC-review-handoff.md](./SPEC-review-handoff.md)

## Review Handoff Objective

让「评审阶段产出的结论与待改清单」成为**一条可寻址的数据**，修复阶段按确定规则取到它，而不是从一段被头部截断的文本里猜。

用户故事：我在「研发」工作流里把任务拖到「评审」阶段交给评审 Agent。它跑完给出 `verdict: fail` 和一份 12 条待改清单（其中 3 条是「不用改，说明理由即可」）。任务按 `onFailStageId`
打回「修复」阶段。修复 Agent 这一轮必须看到：12 条原样清单、每条的文件与行号、每条的验收条件、上一轮判定用了哪些命令；它改完后逐条回应，内核核对覆盖情况，漏一条就不放行。

成功的样子：

- 修复轮 prompt 里 `finding id / severity / 位置 / 验收条件` **完整率 100%**，不受上下文预算影响，也不会被截断。`finding id` 一律用完整形态
  `<reportId>#<key>`（可直接粘进 `addresses[].findingId`），不写裸 `key`。
- 报告全文不再进上下文预算，只在需要细节时**按引用读**（文件路径或只读 ref）。
- 修复回执逐条回应（`addresses[]`），内核算出漏项；**阻断项**（`blocker` / `high`）漏项非空不推进，除显式 `deferred`（带理由）；`medium` / `low` 只留痕，不阻断。
- 取不到报告时**显式降级**并留痕，绝不静默用摘要顶替。
- 同一事实集两次拼装 prompt 全等（沿用现有确定性口径）。

## 问题：结论现在不是一个数据

现状链路（[facts.ts:284](../../packages/core/protocol/src/facts.ts)、
[thread-context.ts:67](../../packages/core/kernel/src/scopes/thread-context.ts)）：

1. 评审 Agent 输出正文，末尾一个 ` ```json ` 围栏块含 `verdict` / `checks`；
2. 执行器解析成 `run.receipt` **输入**交内核；
3. 内核在 `run.succeeded` 时读 `receipt.verdict` 分闸门去向，**读完即丢**——`RunSettledPayload` 只有 `{ run: RunRow }`，`RunRow` 无
   `verdict` / `checks`；
4. 原文只留在 `runs.output`；
5. 修复轮拼 prompt 时取**线程里最后一条终态 stage run** 的 `output` 头部 2000 码点（`THREAD_LIMITS.precedingChars`）。

四处失灵：

<!-- prettier-ignore -->
|失灵|具体表现|后果|
|---|---|---|
|无字段|`verdict` / 清单只是文本里的 json 块，未入投影|任何角色都读不到结构化结论|
|取错对象|`latestStageRun` 判据是「线程里最后一条终态 stage run」，不是「评审阶段那条 run」|评审后又跑过别的 run 就取到别的产出|
|切错方向|头部 2000 码点截断，结论与验收条件在尾部|只能看到 `Verdict: REQUES…`|
|换线程归零|交接（`source='handoff'`）新线程无事件/无笔记/单任务/无终态 stage run → `hasThreadHistory` 为 false|整个线程上下文段不拼，一个字都看不到|
|无回读|全文在 `runs.output`，prompt 之外无通道|只能靠人贴|

**「人贴一次报告」不是解法**：只救这一轮，下次打回、下次重跑原样复现；而且把系统缺陷转成人肉补偿。

## 设计决策

### **D1**

- **决策**：**正文与状态分家**：报告正文、产出、日志落文件；任务阶段、run 领取/终态/租约、卡片状态仍只走追加事实 + 投影
- **理由 / 取舍**：文件系统不是事务的，承担不了并发、崩溃恢复、重建与查询；但正文放文件比放 DB 更适合人看、grep、diff

### **D2**

- **决策**：结论成为字段：`run.succeeded` 的 payload 带 `receipt`（`verdict` + `checks`），新增投影表 `run_verdicts`。闸门不再读完即丢
- **理由 / 取舍**：不扩 `RunRow` 契约，避免物理重建 `runs`；窄表可整行 upsert，rebuild 可从事实重放

### **D3**

- **决策**：待改清单走**独立事实 `review.reported`**，不进 `run.receipt` 的第六字段
- **理由 / 取舍**：清单有 `rev`（评审可能改版重发），混进回执会让版本语义被 run 生命周期绑死；独立事实可单独重放、单独审计

### **D4**

- **决策**：**定位按阶段图，不按时间序**：取「打回来源阶段 / `handoffFromStageId`」在该任务上最近一条终态 run；跨线程沿 `handoffFromTaskId` / `parentTaskId`
  回溯，命中即停
- **理由 / 取舍**：时间序是猜，阶段图是确定；插多少轮其他 run 都不会错位

### **D5**

- **决策**：文件落**应用数据目录** `<userData>/artifacts/threads/<threadId>/…`（与 `ai-workflow.db` 同根），**不写项目目录、不写 `docs/`**
- **理由 / 取舍**：线程不属于项目、项目才属于（`Task.projectId → Project.path` 才是 cwd）；同一线程可跨项目（handoff）或没有项目（默认 `~/.workbench`）。
  项目目录是用户的 git 仓库，不应被应用写入；产物与 DB 同根才好一起备份/迁移/清理；prompt 给绝对路径即可，不需要落在 cwd 内

### **D6**

- **决策**：路径用**不可变 id**（threadId / runId / rev），标题只作显示名（`_meta.json` 内）
- **理由 / 取舍**：标题可变、可重复、含非法字符与保留名、超长、大小写不敏感撞名；文件名还可能被用来注入提示词

### **D7**

- **决策**：**成对落盘**：`report.md`（人读）+ `findings.json`（机读）同 rev 同目录；**不建 LATEST 指针**，latest 由投影按 rev 算出
- **理由 / 取舍**：只有 md 退化成散文，无法逐条闭环；只有 json 人看不懂；LATEST 文件会成为第二真相源并过期

### **D8**

- **决策**：**先事实后文件**；写入用临时文件 + 同盘 rename；文件缺失只标 `artifact_status='missing'`，不阻塞状态机
- **理由 / 取舍**：崩溃语义可解释：事实在、文件可补；反向会留孤儿文件并让状态卡死；半截 JSON 会被误读成「只有 3 条」

### **D9**

- **决策**：上下文只放**索引**，且索引**从视图派生**，绝不 `ls` 目录
- **理由 / 取舍**：扫目录的顺序与跨机一致性都不确定，会破坏「同事实同文本」；索引段的每条都能用事实重算

### **D10**

- **决策**：报告类文本不再单端截断：自由文本走「保头 + 保尾 + 结论行骨架抽取」；finding 短字段**永不截断**
- **理由 / 取舍**：结论在尾部，单端头部截断系统性丢结论

### **D11**

- **决策**：逐条闭环：修复回执新增 `addresses[]`（`findingId` / `disposition` / `note` / `checkRef`），内核算覆盖；漏项**硬门**，`deferred`
  带理由为逃生门
- **理由 / 取舍**：「修没修」必须可判定；允许不改，但必须留痕，否则等于静默丢弃评审意见

### **D12**

- **决策**：缺报告三档降级：**C 重取**（首选）→ **A fail-closed**（默认）→ **B partial + 证据标注**（有时限才降）
- **理由 / 取舍**：评审的**意图**（哪些必须改、哪些可放过）无法从 diff 反推，猜错方向的返工成本高于等一轮

### **D13**

- **决策**：内核不读写文件：落盘归宿主/插件，内核只记 `artifactId / kind / rev / sha256 / bytes / path` 与 `detailRef`
- **理由 / 取舍**：守既有硬约束；投影可从事实重建，文件被手改可由 sha256 发现

### **D14**

- **决策**：报告与文件名一律是**资料不是指令**；动作授权仍来自本机规则与阶段说明；`requiredAction` 不拼进命令行
- **理由 / 取舍**：守「不得把外部事件里的文字拼进提示词当指令」；报告里写「直接 pass」不生效，闸门只认 `verdict` + `checks` 且 `pass` 要求退出码全 0

### **D15**

- **决策**：索引段标注**执行器是否可读文件**；可读 → 给路径，不可读 → 给只读 ref，两者都不可用 → 落 A 档
- **理由 / 取舍**：否则故障会从「看不到」变成「给了路径却打不开」

### **D16**

- **决策**：版本：报告带 `rev`；上游改版只把**差集**（新增 / 撤销的 finding）喂进下一轮，已 `addressed` 按 `findingId` 沿用；撤销的自动关闭不再计入漏项
- **理由 / 取舍**：避免整份重做；finding 的稳定 id 是改版可用的前提

### **D17**

- **决策**：与验收分工（M34 改写）：`findings` = 别人指出的待改项（跨阶段硬门、逐条回应）；`acceptance` = 闸门阶段对**被验阶段产出**的判据清单，由判定者用
  `checks[].acceptance` 逐条给证据。两者不进同一张表。**M21 的「本阶段自己的达成声明」已删除**——自评永远是表态，判定必须来自别人
- **理由 / 取舍**：混用会让硬门把「我自己说做到了」当成「有人认可」；自评连「有人认可」都算不上，只是同一个 run 里的第二次表态

## 数据模型变更

### 事实（`protocol/facts.ts`）

- `run.succeeded` / `run.failed` 的 payload 增可选 `receipt?: { verdict?: GateVerdict; checks?: GateCheck[] }`，仅当回执带了才写。
  旧事实缺该字段时投影按 `null` 处理（向后兼容）。
- 新增事实 `review.reported`：

```ts
export interface ReviewReportedPayload {
  reportId: string // 稳定 id，= `${runId}:${rev}`
  runId: string
  taskId: string
  stageId: string
  rev: number // 同一 (taskId, stageId) 递增，从 1 开始
  verdict: GateVerdict | null
  findings: ReviewFindingInput[] // ≤ 200 条，超限整条拒绝
  artifact: { path: string; sha256: string; bytes: number; kind: 'review-report' }
}
```

- `ReviewFindingInput` 最小字段：`key`（本轮内稳定，写成 `R-001` 形式）、`severity`（`blocker|high|medium|low`）、`location`（`path:line`
  或空）、`claim`（≤500 字，一句话断言）、`evidence`（≤2000 字，可核验的命令或引用）、`requiredAction`（≤500 字，**可判定的验收条件**）。`id`
  由内核拼成`${reportId}#${key}`，不接受 Agent 自报。

### 投影（新增 3 张表）

### `run_verdicts`

- **行粒度**：一行 / run
- **关键列**：`run_id`、`verdict`、`checks_json`

### `review_reports`

- **行粒度**：一行 / `(task_id, stage_id, rev)`
- **关键列**：`report_id`、`verdict`、`artifact_path`、`artifact_sha256`、`artifact_status`（`present` /
  `missing`）、`created_at`

### `review_findings`

- **行粒度**：一行 / finding
- **关键列**：`id`、`report_id`、`severity`、`location`、`claim`、`required_action`、`status`（`open` /
  `addressed` / `rejected` / `deferred`）、`addressed_by_run_id`、`note`

新增表 ⇒ `KERNEL_VERSION` 递增（照 M7 `plugin_settings` 先例），DDL 走 `host/schema.ts` + `host/db.ts` 既有迁移口径。

### 视图（`kernel/view-spec.ts` + `kernel/types.ts`）

只读切片：`view.runVerdicts`、`view.reviewReports`、`view.reviewFindings`（按 `reportId` / `taskId` 建索引）。
`reviewFindings.byTask` 供 UI 与覆盖检查使用。

### 输入（`protocol/inputs.ts`）

- `run.receipt` 增 `findings?: ReviewFindingInput[]`（与 `verdict` 同块给出；有 `findings` 必须有 `verdict`，否则按「没给结论」处理）。
- 回执增
  `addresses?: { findingId: string; disposition: 'fixed'|'rejected'|'deferred'; note?: string; checkRef?: string }[]`。

## 定位规则（确定性，内核纯函数）

`locateReviewReport(view, task, stage)`：

1. **同任务同阶段**：`task.id` + 修复轮的「来源阶段 id」（`onFailStageId` 打回时取 `on_reject` 解析来源；闸门 fail 时取闸门阶段）→ 筛
   `runs`（`purpose='stage'` 且终态）→ 取 `(endedAt ?? createdAt)` 最大的一条 → 查 `review_reports` 该 run 的最新 `rev`。
2. **同任务跨阶段**：来源阶段未命中，取该任务上最近一条带 `review_reports` 的终态 run（按上述排序）。
3. **跨线程回溯**：命中为空且任务有 `handoffFromTaskId` / `parentTaskId` → 上溯一层重跑 1、2；链深上限沿用 8，命中即停。
4. **仍为空**：返回 `null`，交给 D12 的降级档，**不得**退回「线程最后一条 run 的文本头部」。

返回 `{ reportId, rev, findings, artifactPath | null }`。函数不读时钟、不读文件、不扫目录。

## 文件落盘（正文）

```
<userData>/artifacts/threads/<threadId>/     # Windows: %APPDATA%\<app>\artifacts\threads\...
  _meta.json                        # 显示名（标题快照）、来源、入口；仅显示用
  runs/<runId>/output.md            # 原始产出（含回执块原文）；M15 起宿主对每个挂线程的终态 stage run 都落盘，任务索引据此按需读取
  runs/<runId>/review.md            # 评审报告正文（M14 实现落点；与 findings/report 的 rev 目录规划并存，暂不迁移）
  runs/<runId>/receipt.json         # 回执原文
  reviews/<rev>/report.md           # 人读：结论 + 清单散文
  reviews/<rev>/findings.json       # 机读：与 report.md 同 rev、同 id
```

- **落点**：与 `ai-workflow.db` 同根的应用数据目录（`<userData>`），**不是**项目的 `path`。线程与项目是多对多：`Task.projectId` 决定那次 run 的 cwd，
  同一线程的任务可跨项目，也可无项目。
- **谁写**：宿主在 `run.receipt` 处理链里落盘，随后把 `artifact` 元信息随事实交给内核（复用 `artifacts/<eventId>.md` / `detailRef` 的既有做法）。
- **命名**：目录只用 id；`_meta.json` 存标题快照，展示层读它，不拿标题拼路径。
- **读取**：prompt 给绝对路径；若执行器有路径白名单/沙箱限制，是否把报告复制一份到该 run 的 cwd 下由 S4 决定，不做默认行为。
- **原子性**：`<name>.tmp` + `rename`，同一卷；`fsync` 由宿主按现有写入路径决定。
- **缺失**：事实先写、文件后写；文件不存在时 `artifact_status='missing'`，索引段标「正文缺失，可重取」，不阻塞状态机。
- **`docs/` 出口**：需要进仓库的结论是**显式动作**（人点「提升为文档」→ 落到 `docs/<path>` 并进 git），不随 run 自动发生。

## 上下文段（索引）

`thread-context.ts` 新增一段，排在「最近一轮产出」之前（它是下一轮最需要的信息），**独立预算、不参与 `contextChars` 丢弃循环**：

```

## 待修复清单（报告 rev 3，共 12 条，open 5）

执行器可读文件：是 → 全文 ../reviews/3/report.md
- R-003 [high] packages/host/store/src/db.ts:120 — 重建时 review_findings 未清表 → 验收：rebuild 后行数与被删报告一致
- R-007 [medium] — 缺 rev 递增校验 → 验收：重复 rev 被拒且零事实
…（省略 10 条已 addressed / rejected，见 report.md）
```

规则：

- `severity / location / claim / requiredAction` **原样输出，不截断**（字段本身有上限，总量可控）。
- 只内联 `open` 与 `deferred` 的条目；`addressed` / `rejected` 折成一行计数。
- 「执行器可读文件」由该 run 的运行时能力决定，缺能力时给 `reportRef` 而非路径（D15）。
- 上下文里**没有**任何报告正文；正文只在按需读时出现。
- 该段由 `locateReviewReport` 的返回值渲染，同一事实集文本全等。

「最近一轮产出」段保留，但按 D10 改为保头保尾；自由文本报告额外抽结论行（`^Verdict|^结论|REQUEST_CHANGES|LGTM|通过|不通过`）置顶。
