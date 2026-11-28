---
type: spec
status: active
---

# Spec: authority（准入 · 授权 · 研判 · 注意力）（第 1/3 部分）

> 返回 [SPEC-authority.md](./SPEC-authority.md)

## Authority Objective

给「谁可以让它干活、凭什么、做到哪、撤了没、什么时候该闭嘴」这五件事一个唯一实现，让它们和任务流转、调度、卡片一样只在内核定义一次：

- **准入（admission）**：一条外部事件该不该进入规则匹配，以什么强度进入。
- **授权（mandate）**：一个任务凭什么被允许做、范围多大、哪版策略、何时失效。
- **研判（assess）**：把「规则字符串匹配不到、需要语义判断」的那一步做成一次可审计的执行，产出证据。
- **注意力（attention）**：哪些事情真的需要人，按什么顺序出现，其余一律不打扰。

**非目标：** 身份认证与凭据（宿主 `auth`）、HTTP 与 SSE（`api-http`）、通道投递（插件 `channel-*`）、面板布局（`app-ai-workflow`）、
执行器进程管理（`plugins/executor-*`）。内核只产出事实与视图切片。

**来源：** `dsh-superagent-prototype` 的 Gate / Mandate / Assessment 语义，经事实日志落地；不引入它的 Engine、Store、Effects、轮询 pass 或面板实现。

## 命名纪律（先于一切）

仓库里已有三个近义词，本文的四类概念必须与之区分，代码里不得混用：

<!-- prettier-ignore -->
| 已有词 | 现义 | 落点 | 本文对应词 |
| --- | --- | --- | --- |
| `acceptance` | 阶段验收：产出是否达标 | `scopes/workflow/acceptance.ts` | **不重叠** |
| `judge` / `GateVerdict` | 判定阶段的结论（passed / failed） | `scopes/workflow/stage-machine.ts`、`entities.ts` | **不重叠** |
| `permissionMode` / `access` | 执行配置：能读、能改、能跑命令 | `entities.ts`（Agent） | `mandate.scope.access` 是它的**上限** |
| `approval` | 执行器的提权请求（今天只读审计） | `api/http/run-approvals.ts` | `approval.*`，升级为事实 |

规则：**判定「产出」用 acceptance / judge；判定「这件事该不该接、谁授权、做到哪」用 admission / mandate；判定「语义上属于哪一类活」用 assess。**

## 概念

<!-- prettier-ignore -->
| 概念 | 是什么 | 谁写 |
| --- | --- | --- |
| **来源身份（identity）** | 事件发起者在来源内的稳定标识与是否点名；`kind` 分 human / bot / system | source 插件 → 宿主 |
| **来源策略（SourcePolicy）** | 一个来源的允许名单、机器人名单、准入表 | 用户配置（规则集内） |
| **准入（admission）** | 身份 × 名单 × 准入表 × 接受模式 → `explicit` / `inferred` / 拒绝 | 内核纯函数 |
| **强度（strength）** | `explicit`（明确请求）/ `inferred`（推断候选） | 同上 |
| **接受模式（mode）** | `off` 不接推断 / `observe` 只记「本来会接」/ `auto` 允许自动接单 | 用户配置 |
| **授权（Mandate）** | 任务凭以执行的凭据：范围、强度、依据、策略版本、撤销状态 | 内核 |
| **研判（assess）** | 一次 `purpose='assess'` 的运行：对一批候选逐条启用规则给判定与证据 | 执行器回执 |
| **提权请求（approval）** | 执行器在运行中申请越过当前权限的动作 | 宿主观察 → 事实 |
| **注意力（attention）** | 需要人处理的事项集合（卡、提权、被撤授权、阻塞、失败） | 内核派生 |

## 类型契约

```ts
// packages/core/protocol/src/authority.ts
import type { Access, Id, Iso } from './entities'

export type SourceKey = 'manual' | 'app' | 'webhook' | 'feishu' | 'github'
export type IdentityKind = 'human' | 'bot' | 'system'

export interface ApprovalRecord {
  id: Id
  runId: Id
  taskId: Id
  tool: string
  reason: string
  withinMandate: boolean
  autoAllowed: boolean
  decided: 'allowed-once' | 'denied' | null
  at: Iso
}

export type AttentionKind = 'ask' | 'approval' | 'revoked' | 'blocked' | 'failed'

export interface AttentionItem {
  /** 稳定键：`<kind>:<cardId|runId|mandateId|taskId>` */
  id: string
  kind: AttentionKind
  since: Iso
  taskId: Id | null
  runId: Id | null
  cardId: Id | null
  title: string
  /** 一句话：为什么需要人（确定性文案，不含模型自由文本） */
  why: string
  action: 'answer' | 'allow-deny' | 'renew' | 'retry' | 'open'
}
```

`Authority` **不单独成表、不单独版本**：它作为 `RuleSetRow.authority` 的一个可选块随 `rules.replace` 整批替换。理由：任何第二份配置都等于第二个真相源，而
`rulesVersion` 已经是「凭什么」的唯一版本号，Mandate 记的就是它。

## 函数

### `admit(view, event, authority): Admission`

- **职责**：身份与来源策略 → 强度 / basis / 结论
- **约束**：纯；模式为 `off` 且非 explicit → 拒绝；来源无策略且兼容模式 → `explicit/addressed`

### `grant(view, taskId, admission, policyVersion): Mandate`

- **职责**：按命中的规则与任务阶段算出范围，发 `mandate.granted`
- **约束**：纯；范围缺省来自规则目标与智能体权限，越界字段按上限截断

### `revoke(mandate, reason, at): Mandate`

- **职责**：撤销（人工停止 / 重校验失败 / 策略变化）
- **约束**：纯；已撤销幂等返回同值

### `revalidate(view, mandate): { ok, reason }`

- **职责**：恢复新一轮前、以及换版时校验授权是否仍成立
- **约束**：纯；按 `basis` 分支（见 §授权生命周期）

### `assessmentOutcome(verdicts, rules, mode): Assessment`

- **职责**：校验「每条启用规则恰好一次 + 证据齐备」，折算结论
- **约束**：纯；缺覆盖或缺证据 → `via='failed'`，不接单

### `assessBatch(pending, authority, now): Candidate[]`

- **职责**：攒批、去重、上限截断
- **约束**：纯；同事件只进一批，批内按 `receivedAt` 升序

### `attentionOf(view): AttentionItem[]`

- **职责**：派生需要人的事项并排序
- **约束**：纯；分类规则只在这里，宿主只装切片

### `runAccessOf(agent, mandate): Access`

- **职责**：运行期权限取交集
- **约束**：纯；供 `task-effects` 折算 `run.access`

**单写入者不变**：以上函数只被 `decide` 的 handler 调用，只产出 `FactDraft[]`；写库仍只在宿主一次事务里。`decide.ts` 只加三行表项，不放业务分支（`decide.ts` ≤220
行预算）。

## 输入

### `event.received`（扩字段）

- **来源**：source 插件 / 回执派生 / app
- **前置校验**：`identity` 必填：`webhook` / `github` / `feishu` 缺失即拒收；`manual` / `app` / 回执派生缺省
  `{kind:'system', id:'unknown', addressed:true}`
- **事实**：原事实 + `identity`；随后按准入结论产 `event.admitted` 或 `event.denied`

### `rules.replace`（扩字段）

- **来源**：owner（规则页整批保存）
- **前置校验**：`authority` 可选块：模式枚举、来源 id 唯一、名单 ≤200 条、单元格枚举、`assessBatch` 1–20、`assessWindowMs` 0–60000
- **事实**：`rules.replaced`（版本 +1）；省略 `authority` = 保持现值；显式 `null` = 清除（回兼容模式）；换版时对在跑任务逐条产 `mandate.revalidated`

### `run.receipt`（`purpose='assess'`）

- **来源**：执行器插件
- **前置校验**：`assessments[]` 形状校验；**禁止 `events[]` / `ask[]` / `spawn[]`**（研判 run 不得派生副作用）；`leaseId` + `turn` 匹配
- **事实**：`assess.decided` + 终态事实；被拒时 `run.receipt_rejected{reason}`

### `approval.request`

- **来源**：宿主（执行器桥接转交）
- **前置校验**：run 属于该任务、`approvalId` 未出现过
- **事实**：`approval.requested`；范围内 → 同时 `approval.decided{allowed-once}`；越界 → `card.opened` + `run.waiting`

### `approval.decide`

- **来源**：owner（UI）或通道回答
- **前置校验**：`approvalId` 存在且未决、run 处于 `waiting`
- **事实**：`approval.decided{allowed-once|denied}` + 续接 `run.queued`（deny 时 run 落 `blocked`）

### `task.stop`（扩语义）

- **来源**：owner
- **前置校验**：同现状
- **事实**：现有 `run.cancel_requested` + 新增 `mandate.revoked{reason:'stop'}`

## 事实

新增 9 类，扩展 1 类；每条仍遵守「一行事实 → 一行投影」。

### `event.received`（扩）

- **payload 关键字段**：原字段 + `identity: EventIdentity`
- **投影**：`events` 增 3 列（§投影）

### `event.admitted`

- **payload 关键字段**：`eventId, ruleId, strength, basis, mode, policyVersion`
- **投影**：—（审计；匹配与去重仍由 `task.created` 表达）

### `event.denied`

- **payload 关键字段**：
  `eventId, ruleId | null, reason: 'not-listed'|'mode-off'|'bot-not-listed'|'no-rule'|'assess-failed', policyVersion`
- **投影**：—（审计；与「规则停用」的 `event.skipped` 严格区分）

### `mandate.granted`

- **payload 关键字段**：`mandate: Mandate`（整行）
- **投影**：`mandates`

### `mandate.revoked`

- **payload 关键字段**：`mandate: Mandate`（整行，`revokedAt/Reason` 已填）
- **投影**：`mandates` + `tasks.mandate_*`

### `mandate.revalidated`

- **payload 关键字段**：`mandateId, taskId, ok, reason, policyVersion`
- **投影**：—（审计；`ok=false` 同时产 `mandate.revoked{reason:'revalidate'}`）

### `assess.decided`

- **payload 关键字段**：`assessment: Assessment`（整行）
- **投影**：`assessments`

### `approval.requested`

- **payload 关键字段**：`approval: ApprovalRecord`（整行，`decided=null`）
- **投影**：`approvals`

### `approval.decided`

- **payload 关键字段**：`approval: ApprovalRecord`（整行，`decided` 已填）
- **投影**：`approvals`

### `policy.impacted`

- **payload 关键字段**：
  `version, taskIds: string[], kinds: ('rule-changed'|'rule-removed'|'requester-unlisted'|'mode-narrowed')[]`
- **投影**：—（审计；驱动一条聚合通知）

事实名总数以 `FACT_TYPES`（`packages/core/protocol/src/facts.ts`）为准，当前 71 项。`FACT_TYPES`、`FactPayloads`、`validate.ts`
的命令名/输入名白名单三处同步，缺一处即编译期失败。
