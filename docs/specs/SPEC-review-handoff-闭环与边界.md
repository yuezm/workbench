---
type: spec
status: active
---

# Spec: review-handoff · 闭环与边界

> 返回 [SPEC-review-handoff.md](./SPEC-review-handoff.md)

## 逐条处置（applyAddresses）

对 `locateReport` 定位到的报告（或刚产出的报告）应用回执 `addresses`（先按 `findingId` 去重、最多取前 200 条）：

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
  2. `reportTargetsStage` 为真：定位到的这份报告所属评审阶段的 `exits.failed` 或 `exits.errored` 指向当前任务所在阶段（`goto` 该 `stageId`）。
- 触发硬门时不走正常阶段出口流转，改为：
  - 追加一条 `system` 评论列出未处置阻断项（前 10 个完整 `id`，超出写「等 N 条」；若还有 `open` 建议项，末尾注明建议项条数不拦推进）。
  - **预算内自动补一轮 `addresses`**：仅当当前阶段 `entryMode='agent'` 且非闸门（`judge === null`），且该报告补轮轮次未超过 `REPAIR_BUDGET = 3` 时执行。
    补轮续接同会话（`resume`），用专门的短提示词要求只交 `addresses`（附当前报告清单，不重跑代码/验证）。若因阶段无可用智能体/运行时等原因未能派出 run，则走下方预算耗尽收口。
  - **补轮计数**：`repairRounds` = 该任务在当前阶段、`purpose='stage'` 且 `createdAt` ≥ `max(报告 createdAt, 任务 updatedAt)` 的 run 数；
    已跑轮数 `> REPAIR_BUDGET` 不再补（即报告落地后最多再跑 3 轮补回执）。人工拖回或移动任务更新 `updatedAt`，推后锚点、预算重新计。

## 阶段错误收口（stage.errored）

机器判定阶段走不动时不把正常结束的 run 改写成 `failed`，而是产阶段错误事实组：

- 触发场景：
  - `review_unaddressed`：评审补 `addresses` 轮预算耗尽，仍有未处置阻断项（或仍无法派活补轮）；
  - `budget_exhausted`：本份评审下补回执预算耗尽且已无阻断项的兜底归类（默认非阻断原因）；
  - `receipt_invalid`：智能体闸门补过一次回执仍无可用结论，或脚本闸门/其它情况缺结论且不可自动补；
  - `stalled`：静默哨兵发现停机（非内置 `agent`/`script` 阶段、未归档、无活跃 run、无任何 open 卡、最近终态 run 的 `endedAt` 距现在 ≥10 分钟）。
- 产出事实：`stage.errored`（含 `taskId`/`stageId`/`stageName`/`reason`/`reportId`/`findings` 等审计字段）、任务移到该工作流内置「已阻塞」
  （`task.moved`，清空 `gateFailsByStage`；已在「已阻塞」或无内置该列时不重复移但照样告警）、一条 `system` 评论（写明原因、已移「已阻塞」
  及「处理完把它拖回该阶段即可继续（补轮预算从拖回时刻重新计）」，相关报告附 `rev` 与 `id`）、一张 `kind='stall'` 停机卡（同一任务只留一张 open 停机卡）。
- 已结束（`done`/`closed` 类别）的任务不再触发阶段错误收口。
- 停机卡不挂等待中的 run（`runId` 可指向触发轮次或 `null`），人回答「我去处理」只产 `card.answered` + `card.resolved`（`reason='manual'`）停止提醒，不续接任何
  run；不会被 run/任务完成收卡逻辑收起。
- 提醒重推：`STALL_REMIND_DELAYS_MS = [15min, 1h, 4h]`，按卡的 `version`（首版已投，用 `version-1` 取下一档延迟）从 `updatedAt` 起算，到点产
  `card.updated`（`version+1`、`delivery='pending'`）触发通道重投；三档用完不再重推。`nextWakeAt`
  同时纳入下次提醒重推时刻与静默哨兵判停时刻（`最近 endedAt + 10min`），宿主 `clock.tick` 到点必醒。

## 缺报告与部分修复边界

- 定位不到报告（`locateReport` 返回 `undefined`）时：执行阶段没有 `addresses` 出口也不触发评审硬门，按普通阶段任务描述正常执行（不发明外部输入卡；外部输入阻塞一律走智能体回执 `ask`）
  。「从原文重解析补报告（C 档）」「强制 partial 结论标签（B 档）」不在现行内核契约中，不视为产品能力。
- 定位到报告但其阶段出口表并不把任务打回当前阶段（如任务已被人工拖去别的阶段）时：硬门不触发，`addresses` 仍可正常入账处置；提示词不强行加 `addresses` 硬门标题。
- 评审 `fail` 但 `findings` 为空且 `verdict` 存在时：建报告但清单为空，执行阶段硬门无阻断项可拦（按正常出口流转）；闸门自身按 `verdict='fail'` 走 `exits.failed`。
- 同一阶段重跑多次产生多个 `rev` 报告，旧 `rev` 保留可查不删；定位取 `rev` 最大的一份。

## 安全与非目标

- 报告正文、路径、`claim`、`requiredAction` 一律作**资料**，只进提示词的资料与清单段；`requiredAction` 不拼进命令行。文件名只用 `runId` / 净化标题 + 固定模板生成，
  不让外部文字直接当路径或指令。
- 闸门判定只认 `verdict` 与 `checks`（含 `pass` 全 0 退出码与验收覆盖要求），不读报告文本判 pass。
- 内核零 IO：不读文件、不扫目录、不 stat、不读时钟；落盘全归宿主。项目 `docs/` 只接受人显式触发的 `review.export`，绝不随 run 自动写入。
- 不在范围内：摘要模型/向量检索、多轮评审专用对话协议（由 `ask` 承载）、从 finding 自动建任务（与 `spawn` 生命周期不同）、跨机器共享报告。
