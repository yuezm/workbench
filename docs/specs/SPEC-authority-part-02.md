---
type: spec
status: active
---

# Spec: authority（准入 · 授权 · 研判 · 注意力）（第 2/3 部分）

> 返回 [SPEC-authority.md](./SPEC-authority.md)

## 投影

### `mandates`（新）

- **列（除通用 id/timestamps）**：
  `task_id`、`scope_json`、`strength`、`basis`、`policy_version`、
  `rule_ids_json`、`by_json`、`granted_at`、`revoked_at`、
  `revoked_reason`、`legacy`
- **说明**：一任务一行（最新一次授予）；`legacy=1` 的存量任务在 UI 标「历史任务，无授权记录」

### `assessments`（新）

- **列（除通用 id/timestamps）**：`event_id, policy_version, rule_ids_json, verdicts_json, decision, would_accept, via`
- **说明**：一事件一行（最新一版）；`would_accept=1` 供 `observe` 期复盘

### `approvals`（新）

- **列（除通用 id/timestamps）**：`run_id, task_id, tool, reason, within_mandate, auto_allowed, decided, at`
- **说明**：一 `approvalId` 一行

### `events`（扩）

- **列（除通用 id/timestamps）**：`+ identity_kind, identity_id, addressed`
- **说明**：供准入视图与列表筛选；老行为 `system/unknown/1`

### `tasks`（扩）

- **列（除通用 id/timestamps）**：`+ mandate_id, mandate_strength`
- **说明**：看板与详情页免 join；`legacy` 任务两列为空

重建与指纹照 [SPEC-kernel-part-04.md](./SPEC-kernel-part-04.md#重建与指纹) 执行。
**顺序铁律**：先加 `normalizeIdentity` / `normalizeAuthority` /
`normalizeMandate`（读旧 payload 补缺省），再改 DDL 与契约；颠倒会让老库首启重建失败。`KERNEL_VERSION` 升一档即触发全量重建；
投影表清单以`PROJECTION_TABLES`（`packages/core/kernel/src/core/types.ts`）为准，当前 21 张。

## 视图

<!-- prettier-ignore -->
| 视图 | 参数 | 内容 |
| --- | --- | --- |
| `attention.open` | 无 | `AttentionItem[]`，见 §注意力分级。**唯一**「需要我」入口 |
| `mandates.byTask` | `{ taskId }` | 授权整行 + 校验结论（是否仍成立、为什么） |
| `authority.current` | 无 | 当前 `mode`、各来源名单/准入表、研判智能体、`policyVersion`、`wouldAccept` 近 7 天计数 |
| `assess.pending` | 无 | 待研判候选（`assessWindowMs` 内攒着的事件），供 UI 解释「为什么还没接单」 |

`VIEW_IDS` 当前 47 项（`packages/core/protocol/src/views.ts`）；`attention.open` 与 `assess.pending` 尚未落地（见「里程碑」A4）。每个新视图必须在
`viewSpec` 里声明最小切片（`attention.open` 落成时只装 `cards`/`runs`/`tasks`/`mandates`/`approvals` 的活跃行，`tasks` 用索引切片，不全表）。

## 模式矩阵

行是事件类别（由身份 × 是否点名 × 名单决定），列是 `mode`。`explicit` 在所有模式下都成立；差异只在推断候选。

<!-- prettier-ignore -->
| 事件类别 | off | observe（建议缺省） | auto |
| --- | --- | --- | --- |
| 名单内 · 点名 | 接单（explicit） | 接单（explicit） | 接单（explicit） |
| 名单内 · 未点名（receiveAll） | `event.denied{mode-off}` | 候选 → 研判 → 只记 `wouldAccept` | 候选 → 研判 → 接单 |
| 名单外 · 点名 | `event.denied{not-listed}` | 同上（inferred） | 同上（inferred） |
| 名单外 · 未点名 | `event.denied{not-listed}` | `event.denied{not-listed}` | 同上（inferred） |
| 机器人（在 bots 名单） | `event.denied{mode-off}` | 只记 `wouldAccept` | 候选（inferred） |
| 机器人（不在名单） | `event.denied{bot-not-listed}` | 同左 | 同左 |
| 手工 / 系统（`manual` / `app`） | 接单（explicit, basis=manual） | 同左 | 同左 |

**兼容模式**：规则集没有 `authority` 块时，上表退化为「全部接单（explicit, basis=manual）」，即今日行为；统计视图显示 `mode='compat'`，提示「准入未开启」。

## 准入表

- 作用域按来源定义：`webhook`（每个 webhook 端点）、`github`（issues / pull_request / comment / ci 四类）、`feishu`（每个会话：仅 @ / 全部消息）、
  `app`（每个 app 事件类型）、`manual`（不参与准入）。
- 单元格缺省值见类型契约注释；`listedUnaddressed` / `unlistedUnaddressed` 仅在 `receiveAll=true` 时生效，否则一律按「点名」格判定（与 SPEC-kernel
  的「事件必须点名」口径一致）。
- 准入表属于 `authority` 块，随 `rules.replaced` 一次提交；**新增来源必须显式列入 `sources`**，未列入的来源在非兼容模式下按 `not-listed` 拒绝并记
  `event.denied`。

## 授权生命周期

```
（事件准入通过）──grant──▶ active ──stop──▶ revoked(stop)
                            │ ──revalidate 失败──▶ revoked(revalidate)
                            │ ──换版后 basis 不再成立──▶ revoked(policy)
                            └──任务完成──▶ active（授权随任务保留，供追溯；不再派活）
存量任务 ──不补发──▶ legacy
```

### 授予

- **口径**：只在 `task.created` 的同一批事实里；范围取规则目标（工作流/阶段/项目）+ 智能体权限上限；`maxRuns` / `maxTokens` / `expiresAt` 缺省 null（不限）

### 撤下

- **口径**：只有三种：`task.stop`（人）、恢复前重校验失败、换版后 basis 不再成立。任务完成**不**撤销

### 恢复前重校验

- **口径**：新一轮 `run.claim` 之前判：来源仍在 `sources`、规则仍启用、`basis` 仍成立（见下表）、未过期、未超 `maxRuns` / `maxTokens`。失败 →
  `mandate.revalidated{ok:false}` + `mandate.revoked` + 该任务后续输入转 `event.denied{no-mandate}`

### 换版

- **口径**：逐条算影响，只对受影响任务产事实与一条聚合通知（`policy.impacted`）；**不中止在跑的 run**，下一轮领取时按新版本校验

### 手工任务

- **口径**：`basis='manual'`，撤销只有人；重校验恒过

### 暂停/停用规则

- **口径**：等价 `mode='off'` + 对应规则停用：已授出的授权在下次领取时按新版本重校验

`basis` → 重校验条件（缺一不可）：

<!-- prettier-ignore -->
| basis | 重校验要求 |
| --- | --- |
| `addressed` | 该身份仍在 `allowed` |
| `followup` | 该身份仍在 `allowed`，或来源策略的 `unlistedAddressed='explicit'` |
| `table` | 今天同一类别单元格仍给出 ≥ 原强度 |
| `bot` | 该机器人仍在 `bots` 名单，且 `mode='auto'` |
| `manual` | 恒过 |

## 研判契约

1. **攒批**：候选（准入为 `inferred` 且未被拒绝的事件）按来源攒批，最多 `assessBatch` 条或等满 `assessWindowMs`，同来源同时只有一个研判 run。
2. **执行**：`purpose='assess'`、`hops=0`、智能体 = `authority.assessorAgentId`（null → 跳过研判，直接按模式记 `wouldAccept` 或接单）。提示词由
   `scopes/prompt.ts` 新增 `# 研判（本轮只做判定，不做工作）` 段生成，段内只有：启用的规则清单（id + 名称 + 说明）、候选事件字段（**已校验**的 type/subject/link）、资料文件路径。
   规则说明是用户写的配置文本，事件正文只以资料文件出现。
3. **回执**：只接受 `assessments[]`，每条形如 `{ ruleId, match, evidence }`；`asked/notices/events/spawn/later/verdict` 一律拒收并记
   `run.receipt_rejected`。
4. **校验**（`assessmentOutcome`）：必须覆盖当前启用的**每条**规则恰好一次；`match=true` 必须带非空 `evidence`；顺序不限。任一不满足 → `via='failed'`，该批不接单，
   候选按 `notBefore` 重试一次，二次失败记 `event.denied{assess-failed}`。
5. **结论**：`decision='accept'` 需至少一条 `match=true`；`observe` 下强制 `decision='ignore'` 且 `wouldAccept=true`，UI
   在规则页显示「本来会接」清单。
6. **副作用禁令**：研判 run 不得产生 `task.created`、`run.queued`、`event.received`；断言由 `event.denied{no-rule}` 兜底（命中不到规则也算不接单）。
7. **预算**：研判 run 计入 `usage.*`，按 `assessorAgentId` 单独可见；`usage.byAgent` 新增一行 `purpose='assess'` 维度，便于看「研判一个月花了多少」。

## 提权

1. 执行器遇到需提权的工具调用 → 桥接层改为**先问宿主**（不再恒回 `allowed-once`）→ 宿主发 `approval.request{runId, tool, reason}`。
2. 内核判定：`withinMandate = mandate.scope.access` 覆盖该动作 **且** 工具在 `autoAllow` 列表（随 `authority` 配置）**且** 授权未撤销未过期。
3. 范围内 → `approval.decided{allowed-once}` + 记事实，run 继续；**不打扰人但必须留痕**（今天 `run-approvals` 只读会话日志，正是「无声」的来源，这一步把它变成事实）。
4. 越界 → `card.opened{kind:'ask', key:'approval:<approvalId>'}` + `run.waiting`（释放租约与并发位，口径同 SPEC-kernel §审批）。人答「拒绝」→
   `approval.decided{denied}` + run 落 `blocked`（终态 `failed{errorCode:'approval_denied'}`），不留半改状态。
5. 卡片 20 分钟超时（`cards.ts` 现有规则）到点按「拒绝」处理，原因记 `timeout`。
6. 审计视图 `run.approvals` 保留（读会话日志），但**事实成为权威**；两者不一致时以事实为准，日志只作执行器侧证据。

## 注意力分级

`attentionOf(view)` 只做五类，`notice` 卡**永不进入**（信息卡留在任务详情与顶部条的次要区）。

<!-- prettier-ignore -->
|顺序|kind|来源|`why` 文案（确定性）|action|
|---|---|---|---|---|
|1|`ask`|`cards.status='open' && kind='ask'`|「等你回答：<卡标题>」|answer|
|2|`approval`|`approvals.decided IS NULL`（或已开卡待答）|「<工具> 超出授权范围，等你放行」|allow-deny|
|3|`revoked`|`mandates.revoked_at IS NOT NULL` 且任务未完成|「授权已撤（<原因>），后续输入不会再接」|renew|
|4|`blocked`|`runs.status='failed' && error_code IN ('approval_denied','run_failed')` 且任务未完成|「任务受阻，等你决定重试或放弃」|retry|
|5|`failed`|`runs.status='failed' && error_code='executor_lost'` 且在 24 h 内|「执行器失联，已停」|retry|

- 排序：kind 序 → `since` 升序 → `id`；同一任务多条 `ask` 合并为一条并带 `count`（UI 展开）。
- 上限 200 条，超出按顺序截断并在视图里给 `truncated: true`。
- 「不打扰」硬规则：`notice`、已 `resolved` 的卡、`task.finished` 的任务（M53：完成即任务进入终态阶段，不再等归档）、人自己点的完成，一律不进。

## 兼容、重建与迁移

### 规则集无 `authority` 块

- **口径**：兼容模式：全部 explicit，行为等价 M45；`authority.current` 显示 `compat`

### 老 `event.received` payload 无 `identity`

- **口径**：归一为 `{kind:'system', id:'unknown', addressed:true}`，`events.identity_kind='system'`；**不伪造**真实发起者

### 存量任务（A1 前创建）

- **口径**：不补发 `mandate.granted`；`mandates` 无行，UI 标 `legacy`；`attention.revoked` 不对其触发

### 存量的 `run.approvals`（只读日志）

- **口径**：不迁移为事实（保持「导入不伪造因果」原则），仅后续新提权入账

### `KERNEL_VERSION`

- **口径**：升一档；投影表随之变化（清单见 `PROJECTION_TABLES`）；首启全量重建，历史行为由事实日志保留

### 契约演进顺序

- **口径**：先 `normalize*` 再改 DDL/契约（同 [SPEC-kernel-part-04.md](./SPEC-kernel-part-04.md#重建与指纹) 的教训）

## 约束与预算

- **纯度**：本域的四个文件不得出现 `node:*`、`Date.now`、`Math.random`、`fetch`、跨层 import；`tests/kernel/purity.test.ts` 的扫描范围扩到这四文件。
- **行数**：`scripts/check-kernel-budget.mjs` 定两个预算——`core/` ≤2000 行、单个 `scopes/<域>` ≤900 行、`decide.ts` ≤220 行；
  不设逐文件细表（`admission.ts` / `mandate.ts` / `assess.ts` 各自落在 `scopes/` 的 900 行上限内）。`decide.ts` 只加表项。
- **禁止**：新增配置表或配置文件（`authority` 只在 `rule_sets` 行内）；新增插件类型；在 `admit` 里调用模型；把 `assess` 结论直接写成 `task.created` 而不经
  `admission`/`mandate`。
- **性能**：`attention.open` 的装载 + 派生 p99 ≤ 8 ms（与「装载 + decide」同一预算口径）；单批研判 ≤20 条候选、≤80k 字符提示词。

## 错误

<!-- prettier-ignore -->
| code | 触发 |
| --- | --- |
| `invalid_input` | `identity` 缺失（外部来源）、`authority` 形状非法、`assessBatch` 越界 |
| `forbidden` | 非 owner 调 `approval.decide`；对已撤销任务派活 |
| `not_found` | `approvalId` / `mandateId` 不存在 |
| `conflict` | `approvalId` 已决、`card` 非 open、`turn` 或 `leaseId` 不匹配 |
| `unsupported` | 研判 run 的回执带 `events[]` / `ask[]` / `spawn[]` |

准入拒绝**不是**错误：它是 `event.denied` 事实（审计可见，不打断来源）。
