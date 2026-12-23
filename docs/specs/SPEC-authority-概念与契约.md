---
type: spec
status: active
---

# Spec: authority · 概念与契约

> 返回 [SPEC-authority.md](./SPEC-authority.md)

## 概念

authority 只回答四件事：事件该不该进入规则匹配（准入）、任务凭什么做到哪（授权）、语义上属于哪条规则（研判）。
身份认证、HTTP/SSE、卡片投递、界面布局与进程管理不属于本域，由宿主与插件负责。

- **来源身份（identity）**：`{ kind: 'human'|'bot'|'system', id: string, addressed: boolean }`。
  `id` 是来源内稳定标识；`addressed` 表示直接点名，手工与系统事件恒为 `true`。
- **强度（strength）**：`explicit`（明确请求）或 `inferred`（推断候选）。
- **依据（basis）**：`addressed`（名单内点名）、`followup`（名单内未点名）、`table`（准入表判定）、`bot`（机器人名单）、`manual`（人工/系统）。
- **接受模式（mode）**：`off` 只接 explicit；`observe` 允许 inferred 进入但只记 `wouldAccept`；`auto` 允许 inferred 自动接单。
- **准入表单元格**：`explicit` / `inferred` / `ignore`。
- **授权（Mandate）**：任务执行的凭据，含 `scope`（`workflowId`/`stageId`/`projectId`/`access`/`maxRuns`/`maxTokens`/`expiresAt`）与
  `strength`、`basis`、`policyVersion`、`ruleIds`、`by`、`grantedAt`、`revokedAt`、`revokedReason`、`legacy`。
  `scope.access` 是运行权限上限（`read` / `edit`），运行期只收紧不放宽；`maxRuns`、`maxTokens`、`expiresAt` 当前固定为 `null`（不限）。
- **研判（Assessment）**：含 `id`、`eventId`、`policyVersion`、`ruleIds`、`decision`（`accept` / `ignore`）与 `verdicts`。
  另有 `wouldAccept`、`via`；`verdicts` 每项含 `ruleId`、`match`、`evidence`。

## 命名纪律

- 判定「产出是否达标」用 `acceptance` / `judge`；判定「事件该不该接、任务凭什么做」用 `admission` / `mandate`。
  两套判定不共用事实、不互相兜底。
- 执行配置 `permissionMode` / `access` 来自智能体与阶段；`mandate.scope.access` 只是它的上限。

## Authority 配置与版本

`Authority` 作为规则集的可选块 `RuleSetRow.authority` 随 `rules.replace` 整批替换，不单独成表；版本号即 `rulesVersion`。

<!-- prettier-ignore -->
| 字段 | 约束 |
| --- | --- |
| `mode` | `off` / `observe` / `auto` |
| `sources` | ≤32 条，`id` 唯一（≤64 字符）；每条含 `allowed`（≤200 条）、`bots`、`receiveAll`、`admission` |
| `admission` | 准入表五格（见 [准入授权与研判](./SPEC-authority-准入授权与研判.md)「准入表」） |
| `assessorAgentId` | 智能体 id 或 `null`（不做语义研判） |
| `assessBatch` | 1–20 的整数（缺省 8） |
| `assessWindowMs` | 0–60000 的整数（缺省 5000） |

准入拒绝不是命令错误：它写成 `event.denied` 事实入账审计，不抛错、不打断来源。

## 输入

- `event.received`：外部来源（`webhook` / `github` / `feishu`）的 `identity` 必填；`manual` / `app` / 回执派生省略时归一为
  `{ kind:'system', id:'unknown', addressed:true }`。形状非法按 `invalid_input` 拒收。
- `rules.replace`：`authority` 省略表示保持当前配置；传 `null` 表示清除并回到兼容模式；传对象按 `normalizeAuthority` 归一。
- `task.stop`：停止任务运行，并撤销该任务的授权（`reason='stop'`）。
- `run.claim`：领取前对候选 run 所属任务的授权做重校验（见「准入、授权与研判」）。

## 事实

payload 字段以协议事实类型为准：

<!-- prettier-ignore -->
| 事实 | payload 关键字段 | 投影与效果 |
| --- | --- | --- |
| `event.received`（扩） | 原字段 + `identity: EventIdentity` | 事件记录写入 `identity` |
| `event.admitted` | `eventId, ruleId, strength, basis, mode, policyVersion` | 仅审计；建任务仍由 `task.created` 表达 |
| `event.denied` | `eventId, ruleId, reason, policyVersion` | 仅审计；与规则停用的 `event.skipped` 区分 |
| `mandate.granted` | `mandate`（整行） | 写 `mandates`（一任务取最新授予） |
| `mandate.revoked` | `mandate`（整行，含 `revokedAt` / `revokedReason`） | 更新 `mandates` 与任务授权标记 |
| `mandate.revalidated` | `mandateId, taskId, ok, reason, policyVersion` | 仅审计；`ok=false` 同批另产 `mandate.revoked` |
| `assess.decided` | `assessment`（整行） | 写 `assessments`（一事件取最新） |

- `event.denied.reason` 枚举：`not-listed` / `mode-off` / `bot-not-listed` / `no-rule` / `assess-failed`。
- `mandate.revoked` 的 `revokedReason` 枚举：`stop` / `revalidate` / `policy`；当前内核实际产出前两种。

`authority.current` 返回：`mode`、`sources`、`assessorAgentId`、`assessBatch`、`assessWindowMs`、`policyVersion`（无配置时
`mode='compat'`）。

## 视图

| 视图                | 参数         | 返回                                                           |
| ------------------- | ------------ | -------------------------------------------------------------- |
| `authority.current` | 无           | 当前 Authority 配置字段；无配置时 `mode='compat'` 并给兼容缺省 |
| `mandates.byTask`   | `{ taskId }` | 该任务最新一条 `Mandate` 或 `null`                             |
| `run.approvals`     | `{ runId }`  | 会话日志里的提权记录，按请求时刻升序最多 50 条；非事实投影     |

## 兼容与约束

- **兼容模式**：规则集无 `authority` 块时不做准入判定、不产 `event.admitted` / `event.denied`，事件按原规则匹配建任务。
  无准入模式时状态视图的 `mode` 显示 `compat`。
- **存量任务**：不补发 `mandate.granted`；存量事件缺少 `identity` 时归一为 `system / unknown / true`，不伪造发起者；
  存量会话提权日志不转成事实。
- **只读审计与重建**：授权与研判投影随事实日志全量重建。演进顺序固定为先归一旧 payload（`normalizeIdentity` / `normalizeAuthority` 等）再改存储结构。
- **预算**：内核规模受 `scripts/check-kernel-budget.mjs` 约束；准入、授权、研判函数不读时钟、文件、网络或模型，时间与版本由调用方传入。
