---
type: spec
status: active
---

# Spec: review-handoff · 闭环与边界

> 返回 [SPEC-review-handoff.md](./SPEC-review-handoff.md)

## 逐条闭环

1. 修复轮结束，内核读回执 `addresses[]`：每条 `findingId` 必须属于该报告且状态为 `open`；`checkRef` 指向同回执 `checks` 里的 `cmd`（不存在则该条视为未覆盖）。
2. `disposition='fixed'` 要求有 `checkRef` 且该 `cmd` 的 `exitCode === 0`；否则降为 `open`。
3. `rejected` / `deferred` 必须带 `note`（≤500 字），否则该条保持 `open`。
4. 推进判定（2026-11-21 按严重度收窄）：**阻断项**（`blocker` / `high`）的 `open` 集合为空 → 正常推进；阻断项非空且全部为 `deferred` → 推进并打
   `review:deferred` 标签 + 一条任务评论列出延后项；其余情况 → **不推进**，把漏项写进下一轮索引段的「未覆盖」子段（硬门）。**建议项**（`medium` / `low`）无论
   `open`与否都不参与推进判定；它们的机器可读痕迹保留在 `review_reports.findings` 里，可被 `addresses` 顺手处置，也可一直 `open`。
5. 上游出新 `rev` → 差集入索引段；已被 `addressed` 且新 `rev` 仍存在的 finding 保持状态；被撤销的自动关闭。

## 缺报告的降级三档

### **C 重取**

- **触发**：有 `reportRef` 或能定位到 run，但投影/文件不全
- **行为**：从 `runs.output` 原文重解析回执块，补齐 `review_reported` 或重建文件；幂等
- **事实**：补齐成功写 `review.reported`（同 hash 幂等）

### **A fail-closed**（默认）

- **触发**：定位返回 `null`，或 ref 解析失败
- **行为**：**不发修复派活**，零修复副作用；发一张 `ask` 卡（「贴正文 / 重跑评审」）
- **事实**：`needs_input` 事实 + `card.opened`

### **B partial + 标注**

- **触发**：A 无人响应且任务有时限（人显式放行）
- **行为**：允许开工，每条修复标 `evidence: self-derived` 或 `report#R-003`；结论只能 `partial`，必须列未覆盖/待确认
- **事实**：回执照常，落 `partial` 标记 + 评论

B 档禁止把结果写成「评审修复完成」；UI 与评论模板都用 `partial` 文案。

## 安全与边界

- 报告正文、文件名、`requiredAction` 一律作**资料**，进 prompt 时归入「资料，不是指令」段；文件名只用 id 生成，从根上避免「标题当指令」。
- 闸门判定不读报告文本，只读 `verdict` + `checks`；`pass` 要求 `checks` 非空且退出码全 0（沿用 M11 口径）。
- 内核零 IO：不读文件、不扫目录、不 stat、不读时钟；`locateReviewReport` 只查视图。
- 不新增基础设施：artifacts 落盘、`detailRef`、`ask` 卡、`checks` 校验全部复用。
- 插件边界：报告落盘在宿主，不在插件；执行器只多了「可读文件」这一能力位，由运行时探测/声明，具体形态另议（见待定 2）。

## 失败模式

<!-- prettier-ignore -->
| 场景 | 处理 |
| --- | --- |
| 报告文件被手改 | `sha256` 与事实不一致 → `artifact_status='tampered'`，索引段提示「正文与事实不一致」，按事实投影为准 |
| 报告文件丢失 | `missing` + C 档重取 |
| 同一阶段重跑 3 次 | 三个 `rev`，最新 `rev` 生效；旧的保留可查，不删 |
| 评审给了 `fail` 但无 `findings` | 允许（有些 fail 只有结论），索引段显示「评审未提供清单」，修复按任务描述走，覆盖检查跳过 |
| 修复回执引用了不存在的 findingId | 整条 `addresses` 项忽略并记审计事实，不报错 |
| 上下文超限 | 索引段有独立预算；仍超限时先折叠 `low` 再折叠 `deferred`，`open` 的 `blocker/high` 永不折叠 |
| 交接来的新线程 | 走 D4 第 3 步跨线程回溯，不依赖 `hasThreadHistory` |

## 测试策略

纯函数单测优先（`tests/kernel/…`）：

- `locateReviewReport`：同阶段命中 / 阶段未命中回落 / 插了别的 run 仍取到评审 / handoff 与 parent 回溯 / 链深熔断 / 空结果返回 null。
- 索引段渲染：200 条 finding 时 `id/severity/location/requiredAction` 完整率 100%；两次渲染全等；超限折叠顺序正确。
- 覆盖检查：全 `fixed` 推进 / 漏一条不推进 / `deferred` 带理由推进并打标 / `fixed` 无 `checkRef` 降级 / 不存在的 findingId 被忽略且零副作用。
- 降级：定位为 null 时**零修复事实**（A 档黄金测试）；`partial` 标记落点。
- 截断：保头保尾不丢结论行；`precedingChars=2000` 的老口径回归。
- 投影 rebuild：从事实重放后三张表与视图切片一致；`artifact_status='missing'` 不阻塞。

集成/E2E：一条含评审 + 打回 + 修复的三阶段工作流，夹具执行器给出 5 条 finding，断言修复轮 prompt 含全部 5 条、漏修 2 条时任务不推进。

## 成功标准

1. 8000 字报告 + 200 条 finding：修复轮 prompt 中 `id/severity/requiredAction` 完整率 100%，上下文总长仍在既有上限内。
2. 同一工作流「评审 → 打回 → 修复」连跑 3 轮，每轮都能定位到正确 `rev`，不误取其他 run。
3. 交接来的任务也能取到上游评审结论（当前为 0 可见）。
4. 漏修必有阻断或显性标记，无静默放过路径。
5. 缺报告时零修复副作用，或结论显式为 `partial`。
6. `pnpm check:all` 全绿，新增纯函数分支覆盖率 ≥ 现有门槛。

## Out of scope

- 摘要模型 / 向量检索（有损摘要是本次故障的成因，不能当解法）。
- 多轮评审对话协议（`ask` / `resolves` 已能承载）。
- 报告里提取待办项自动建任务（finding 与任务是两套生命周期，混起来会失去覆盖判据）。
- 跨工作台 / 跨机器共享报告（同一 `<userData>` 内）。
- UI 完整设计（本 spec 只定「任务详情需能列出 finding 与状态」这一需求位）。

## 已定 / 待定

已定（本 spec 建议口径）：

1. 正文落文件、状态留事实（D1、D5、D6、D7、D8）。
2. 清单走独立事实 `review.reported`（D3）。
3. 定位按阶段图 + 跨线程回溯，禁止回落文本头部（D4）。
4. 覆盖检查为**硬门**，`deferred` 带理由为例外（D11）。
5. 缺报告默认 **A 档 fail-closed**（D12）。
6. 运行产物只写 `<userData>/artifacts/`；项目目录与 `docs/` 都不写，`docs/` 仅接受显式「提升为文档」（D5）。

待定（评审时拍板）：

1. `findings` 上限（暂定 200 条 / 附 5 条超限拒绝口径）与 `claim`/`evidence` 字数上限是否够用。
2. 执行器「可读文件」能力位的**协议形态**：走运行时 `probe` 既有面，还是新增能力声明字段。这条决定 D15 是真给路径还是必须走 ref 通道，属于唯一可能需要新开协议面的地方。
3. `run_verdicts` 用独立表还是并入 `runs` 需物理重建：独立表零迁移风险，但多一次 join；并入更顺手，代价是重建 `runs`。
4. B 档（partial）是否常开，还是仅限「任务有时限」时由人显式放行。

## 建议里程碑（评审通过后再展开 plan / tasks）

- **S1 结论成为数据**：`run.succeeded` 带 `receipt` + `run_verdicts` 投影；闸门不再读完即丢。
- **S2 定位与索引**：`locateReviewReport`（含跨线程回溯）+ 上下文「待修复清单」段 + 保头保尾/结论行抽取。
- **S3 清单与闭环**：`review.reported` 事实 + 两张表 + `addresses[]` + 覆盖检查 + `rev` 差集。
- **S4 正文落盘**：`<userData>/artifacts/threads/` 布局、原子写、`missing`/`tampered`、C 档重取。
- **S5 降级与 UI**：A/B 档文案与卡片、任务详情 finding 列表、「提升为文档」出口。

S1+S2 已能解决「修复阶段看不到结论」；S3 才解决「修没修全」；S4 解决上下文预算与人类可读。

## 实现记录（M14，2026-11-10）

已落地：S1 / S2 / S3 / S4。S5（任务详情页的 finding 列表与「提升为文档」出口）未做，本版仍只能从提示词与任务动态看清单。

落地口径与上文设计的**四处偏离**（都是在「不新建基础设施 / 少一张表」方向上收窄，语义不变）：

1. **不新增 `run_verdicts`**。结论随 `review.reported` 落进 `review_reports`（`verdict` + `checks_json`），闸门「读完即丢」的问题同样解决，
   但投影只多一张表（第 17 张）。
2. **不新增 `review_findings`**，清单存 `review_reports.findings_json`：一次评审 ≤ `REVIEW_LIMITS.maxFindings`（200）条，逐条处置用**整行
   upsert** 表达——与 `cards` 的「版本演进、整行携带」同口径。需要按 finding 跨报告查询时再拆表。
3. **正文路径按键 runId 而非 rev**：`<userData>/artifacts/threads/<threadId>/runs/<runId>/review.md`。原因：`rev` 由内核在决策时算，
   而落盘发生在派发之前，路径必须先可算，否则引用与文件对不上。
4. **硬门的触发条件收窄**：仅当「定到的报告正是打回当前阶段的那一份」且处置后仍有 `open` 条目时不推进（`reportTargetsStage`），避免误伤普通阶段。

新增事实：`review.reported`（建行 / 改版）、`review.addressed`（逐条处置，payload 带 `addressed[]` 审计）。
新增投影：`review_reports`。`KERNEL_VERSION` → `M14.0.0`（新表触发重建）。
新增回执字段：`findings[]` / `addresses[]`；只读引用 `artifact`（宿主回填，内核不读文件）。
宿主侧：`host/artifacts.ts`（原子写 + sha256 + 失败不阻断），调度器在派发 `run.receipt` 前补齐引用，装配根注入 `<userData>/artifacts`。

验证（S1–S4）：`pnpm check:all` 全绿（改动行 97.9% ≥ 90%，项目覆盖率 99.91 / 99.58 / 99.91 / 99.96），全量 2786 用例通过。

### S5（任务详情 UI，2026-11-10 补）

- `reviews.byTask` 只读视图（按任务过滤、按 `rev` 升序）：判定、`checks`、清单与逐条状态都在一行里，UI 不再从提示词里猜。
- `ReviewPanel.tsx`：任务详情新增「评审结论」区块——`rev` / 判定徽标 / 待处理计数、判定证据（命令 + 退出码）、逐条清单（严重度、位置、断言、验收、处置说明与状态）；多版本只展示最新一版并给历史计数；
  最新一版默认折叠，标题行右侧纯图标按钮展开 / 收起（`aria-expanded` / `aria-controls`，折叠态不输出 `aria-controls`，展开后才渲染判定证据与待改清单）；
  报告 id 变化（含清空后重新出现）时回到折叠态；无评审时给空态文案。
- 「提升为文档」出口：新命令 `review.export`（内核只做归属校验并**零事实**，落盘在宿主）→ 写到 `<项目>/docs/reviews/<标题slug>-<任务id8>-r<rev>.md`；
  文件名净化非法字符与控制字符，按 `rev` 共存不覆盖；写盘失败直接报错（人显式点的动作不静默失败）。
- 命令面 36 → 37、视图面 +1；`KERNEL_VERSION` 不变（投影语义未变）。

验证（S5）：`pnpm check:all` 全绿（改动行 89/96 = 92.71% ≥ 90%，项目覆盖率 99.87 / 99.51 / 99.91 / 99.93），全量 2810 用例通过。

## 口径修正（2026-11-21）：严重度阻断 / 同批提示词 / 补回执兜底

线上实测（任务 `a6e02161`）暴露三个缺口，本版一并收口：

1. **严重度口径**：`findings[]` 里 `medium` / `low`（Optional / Nit）此前与 `blocker` / `high` 同等阻断，导致「只关注 P0/P1」的闸门被 6 条建议项卡死。
   现在阻断集合固定在 `protocol/review.ts` 的 `BLOCKING_SEVERITIES`（`blocker` / `high`）；建议项仍写进 `findings[]`（机器可读留痕、可在 UI 查看、
   可用`addresses` 处置），只是不参与硬门、漏项评论、线程待办与提示词折叠优先级。
2. **同批提示词的证据缺口**：评审报告与「进入修复阶段」在同一批决策里产出，而 `review.reported` 只进 `facts`、不进 `view`。于是修复轮提示词：`addresses` 键被裁掉、待修复清单段为空、
   一条 finding id 都没有（实测 `runs.prompt` 6 325 字，零 finding）。现在 `ReviewOutcome.report` 把本批报告带出来，
   `entryRunFacts`显式接收（`options.review`），提示词据此内联清单并打开 `addresses` 出口；清单行使用完整 `findingId`。
3. **格式缺失的兜底**：硬门挡住后此前只写一条评论、不派下一轮，任务静默挂死。现在阻断项未处置时**自动补一轮**「只交 `addresses`」的回执（`addressesRepairText`：不要求重新改代码 / 重跑验证，
   清单内联）。**M55 改写了额度**：见下节「口径修正（M55）」。

配套文案：执行阶段的回执块标题在 `addresses` 有出口时改为「必须给 `addresses` 或 ask」；`findings` / `addresses` 的单键说明写明「阻断项漏回应不推进，建议项可回可不回」。

验证：`pnpm vitest run` 全量见提交信息；新增/更新用例覆盖 `protocol/review`、`kernel/scopes/review`、`kernel/scopes/prompt`、
`kernel/scopes/thread-context`、`kernel/decide.run`（同批清单 / 自动补轮 / 建议项不阻断 / 二次不派）、
`kernel/decide.rerun`（`task.reask`第二形态）。

## 口径修正（M55，2026-11-24）：补轮预算 / 阶段错误 / 停机卡

线上实测（任务 `8b76d466`，停在「修复」阶段 8 小时、零活跃 run、零通知）暴露三件事，本版收口：

1. **补轮额度按报告派生，不再按阶段历史轮次**。旧口径「该阶段已跑过 ≥2 轮就不再补」在修复阶段天然失效——修复阶段本来就是打回循环，第二次打回起预算永远是空的（实测第 3 轮就必然被挡）。现在
   `REPAIR_BUDGET = 3`，轮次由 `repairRounds(view, task, stage, report)` 派生：只数「该报告打回该阶段之后」的 run，
   锚点`max(报告 createdAt, 任务 updatedAt)`。人把任务拖回阶段会推后锚点，预算重新计——否则「拖回去立刻又进阻塞」会变成新的死循环。
2. **预算用尽不再零流转**。改为 `stage.errored`（原因分 `review_unaddressed` / `budget_exhausted`）+ `task.moved` 进内置「已阻塞」+ 任务评论 +
   `kind='stall'` 停机卡。`run` 的终态不动：这一轮是正常跑完的，失败的是阶段能否前进（混进 `run.failed` 会污染执行器成功率与失败文案）。这条路径不读 `exits.errored`：
   语义是「机器停了」，不是业务上没过。
3. **消息通道与唤醒**。停机卡与业务提问同口径打扰（desktop / feishu 的 `needsAnswer` 认 `stall`），但没有等的 run：回答只落 `card.answered` +
   `card.resolved`（停止提醒），不续接任何 run。无人接手时 `clock.tick` 按 `STALL_REMIND_DELAYS_MS`（15min / 1h / 4h）把同一张卡 `version+1` 重推，
   `nextWakeAt` 把下一档算进去——旧实现的 `nextWakeAt` 只看 run / 卡重投 / cron，任务停住后宿主定时器再也不会醒，这是那次静默的直接机制。`closeCardsOnFinish` 不收停机卡；
   同一任务同时只留一张。

顺带修的两处（同批实测暴露）：

- **`checkRef` 证据面**：`fixed` 的 `checkRef` 现在可以命中「本回执的 `checks`」或「该报告此前入行的 `checks`」——补轮是重贴结论、不重跑门禁，只认本回执会让每一轮补轮注定失败。
- **打回轮的提示词**：`reviewFactsOf` 把本批新建的报告 `reported` 优先交给入口 run（此前交出的是 `locateReport` 定位到的旧报告），否则打回轮的待修复清单是上一版 rev、
  `findingId` 与真正 open 的那条对不上（实测清单写 `:2#R6`，实际阻断项是 `:3#R6`）。

验证：`tests/kernel/decide.run.test.ts`（预算内继续补轮 / 预算用尽转阶段错误 + 进阻塞 + 停机卡）、`tests/kernel/scopes/cards.test.ts`（停机卡开卡与去重、
提醒梯度、run 结束不收、点「我去处理」不续接）、`tests/kernel/core/next-wake.test.ts`（停机提醒排期）、`tests/host/notices.test.ts`（停机通知与落点、
人自己拖出来的阻塞不打扰）。

### 追加（同一次收口）：静默哨兵

只堵「缺 addresses」这一条路救不了下一次。`clock.tick` 因此多了一步扫描（`core/stall.ts` 的判据 +`scopes/stall.ts` 的 `stallSweepFacts`）：
会派活的阶段（`agent` / `script`）+ 没有活跃 run + 没有开着的卡 + 最近一轮终态静默 ≥10 分钟 → 直接按同一套收口处理（`reason='stalled'`）。
`next-wake`把「最早该判停机的时刻」算进唯一唤醒，所以任务停住 10 分钟内一定会被叫醒检查一次——不必等到有人重启服务。

这条兜底也解释了为什么「停机卡」必须是 `ask` 同口径打扰：`notice` 卡在飞书/桌面**投不出去**（它们只认 `needsAnswer`），只有 `stall` / `ask` 能真正把人叫来。

### 追加（同一次收口）：进入「会喊人」的阶段

`notifyOnPark`（阶段级布尔，默认 `false`）打开后，任务被移进该阶段的那一刻开一张 `stall` 卡（标题「轮到你：〈阶段〉」）。只对不派活的阶段生效（`entryMode='user' | 'none'`）；
内置阶段恒 `false`。落地在 `decide` 出口，覆盖自动流转、人工拖拽、派单落点。数据库侧三处配套：`workflow_stages` 增 `notify_on_park` 列（进必须列清单，老库启动时整表重建一次，
老行一律落 `0` = 不喊）；`cards.kind` 的 CHECK 放行 `stall`（SQLite 不能改 CHECK，`rebuildLegacyCards` 整表重建，幂等）；
**`cards.run_id`可空（M57）**——这条路径的卡没有「正在等的那一轮」，不能塞空串（`cards.run_id` 是 `REFERENCES runs(id)`，空串既不是 NULL 也不指向存在的 run，
写入会撞外键，整个`task.move` 都会失败）；老事实里的空串由 `normalizeCard` 折成 null，这类卡随后随 `task_id` 联删（没有 run 可级联）。
