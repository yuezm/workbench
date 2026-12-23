---
type: spec
status: active
---

# Spec: authority（准入 · 授权 · 研判）

> Module id：`authority`。索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)。
> 纯内核域：无 IO、无时钟、无随机数、无网络、无产品名。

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

`Authority` 作为规则集的可选块 规则集行的 `authority` 字段 随 `rules.replace` 整批替换，；版本号即 `rulesVersion`。

<!-- prettier-ignore -->
| 字段 | 约束 |
| --- | --- |
| `mode` | `off` / `observe` / `auto` |
| `sources` | ≤32 条，`id` 唯一（≤64 字符）；每条含 `allowed`（≤200 条）、`bots`、`receiveAll`、`admission` |
| `admission` | 准入表五格（见「准入表」） |
| `assessorAgentId` | 智能体 id 或 `null`（不做语义研判） |
| `assessBatch` | 1–20 的整数（缺省 8） |
| `assessWindowMs` | 0–60000 的整数（缺省 5000） |

准入拒绝不是命令错误：它写成 `event.denied` 事实入账审计，不抛错、不打断来源。

## 输入

- `event.received`：外部来源（`webhook` / `github` / `feishu`）的 `identity` 必填；`manual` / `app` / 回执派生省略时归一为
  `{ kind:'system', id:'unknown', addressed:true }`。形状非法按 `invalid_input` 拒收。
- `rules.replace`：`authority` 省略表示保持当前配置；传 `null` 表示清除并回到兼容模式；传对象按协议规则归一。
- `task.stop`：停止任务运行，并撤销该任务的授权（`reason='stop'`）。
- `run.claim`：领取前对候选 run 所属任务的授权做重校验（见「恢复前重校验」）。

## 事实

payload 字段以协议事实类型为准：

<!-- prettier-ignore -->
| 事实 | payload 关键字段 | 投影与效果 |
| --- | --- | --- |
| `event.received`（扩） | 原字段 + `identity`（来源身份） | 事件记录携带 `identity` |
| `event.admitted` | `eventId, ruleId, strength, basis, mode, policyVersion` | 仅审计；建任务仍由 `task.created` 表达 |
| `event.denied` | `eventId, ruleId, reason, policyVersion` | 仅审计；与规则停用的 `event.skipped` 区分 |
| `mandate.granted` | `mandate`（整行） | 该任务最新一条授权 |
| `mandate.revoked` | `mandate`（整行，含 `revokedAt` / `revokedReason`） | 更新任务最新授权与撤销标记 |
| `mandate.revalidated` | `mandateId, taskId, ok, reason, policyVersion` | 仅审计；`ok=false` 同批另产 `mandate.revoked` |
| `assess.decided` | `assessment`（整行） | 该事件最新一条研判结论 |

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
- **只读审计与重建**：授权与研判视图随事实日志全量重建；旧事实中的身份与 Authority 配置先归一为现行字段再参与投影。
- **确定性**：准入、授权、研判判定均为纯函数，不读时钟、文件、网络或模型；时间与规则版本由调用方传入。

> 返回 [SPEC-authority.md](./SPEC-authority.md)

## 准入表

判定顺序固定为：兼容模式 → 身份是否为 system → 来源是否有策略 → 机器人名单 → 是否点名与 `receiveAll` → 选单元格。

- 作用域按来源配置：`webhook`、`github`、`feishu` 各自按 `sources` 里的 `id` 匹配 `event.source`；`manual` / `app` 或
  `identity.kind='system'` 一律 `explicit / manual` 放行。
- 非兼容模式下，来源未列入 `sources` 即拒绝（`not-listed`）。
- 未点名事件（`addressed=false`）：只有 `receiveAll=true` 才看 `listedUnaddressed` / `unlistedUnaddressed` 格，
  否则一律拒绝（`not-listed`）。
- 单元格折算：`ignore` → `not-listed`；`explicit` → `explicit`；`inferred` → `off` 模式下拒绝（`mode-off`），其余模式放行 `inferred`。

## 模式矩阵

下表为缺省准入表（名单内点名 `explicit`、名单内未点名 `inferred`、名单外两格 `ignore`、机器人格 `inferred`）下的行为：

<!-- prettier-ignore -->
| 事件类别 | off | observe | auto |
| --- | --- | --- | --- |
| 名单内 · 点名 | explicit | explicit | explicit |
| 名单内 · 未点名（receiveAll） | 拒 `mode-off` | inferred（记录用） | inferred |
| 名单外 · 点名 | 拒 `not-listed` | 拒 `not-listed` | 拒 `not-listed` |
| 名单外 · 未点名（receiveAll） | 拒 `not-listed` | 拒 `not-listed` | 拒 `not-listed` |
| 机器人（在 `bots`） | 拒 `mode-off` | inferred | inferred |
| 机器人（不在 `bots`） | 拒 `bot-not-listed` | 拒 `bot-not-listed` | 拒 `bot-not-listed` |
| 手工 / 系统 | explicit | explicit | explicit |

`admission` 单元格可由配置改为 `explicit` / `inferred` / `ignore`；注意未列 `sources` 或名单外点名在缺省格下不会仅凭 `mode` 放行。

## 授权生命周期

```
事件准入通过并新建任务 ──▶ active ──task.stop──▶ revoked(stop)
                               └── run.claim 重校验失败 ──▶ revoked(revalidate)
存量任务 ──不补发授权（无 mandates 行）──▶ 不触发授权重校验
```

### 授予

- 只在非兼容模式下、外部事件建出新任务（`task.created`）的同一批事实里授予；复用已有任务、派生或交接任务不自动补发。
- `scope` 取任务当前 `workflowId` / `currentStageId` / `projectId`；`access` 取阶段判定与智能体 `permissionMode` 交集上限（无智能体时为
  `read`）。
- `policyVersion` 记当前规则集版本，`ruleIds` 记命中的规则。

### 撤下

- 实际触发撤下的路径：`task.stop`（记 `reason='stop'`）与 `run.claim` 前重校验失败（记 `reason='revalidate'`）。
- 已撤销的授权幂等保持原值，不重复改写 `revokedAt`。任务完成不撤销授权（只保留追溯，不再因此派活）。
- 领活时若任务存在授权且 `revokedAt` 非空，直接跳过、不发放租约。

### 恢复前重校验

在 `run.claim` 领取前执行；失败时先产 `mandate.revalidated{ok:false}`，再产 `mandate.revoked{reason:'revalidate'}`，该 run 本轮不被领取。

### 换版

- 规则集换版本身不在当批中止在跑 run，也不立即产 `policy.impacted`；影响在下次 `run.claim` 重校验时体现。

### 手工任务

- 当 `mandate.by.kind === 'manual'`、`basis === 'manual'`、兼容模式（`authority === null`）或 `legacy` 授权时，重校验恒通过。

### 暂停/停用规则

规则启用状态通过 `table` 依据的重校验与事件匹配体现；`bot` 依据还要求当前 `mode='auto'`。

`basis` → 重校验条件（按来源仍存在于 `sources` 为前提，来源被移除即失败）：

<!-- prettier-ignore -->
| basis | 重校验要求 |
| --- | --- |
| `addressed` | 该身份仍在 `allowed` |
| `followup` | 该身份仍在 `allowed`，或来源准入表 `unlistedAddressed === 'explicit'` |
| `table` | 按当前 `admit` 重新判定仍放行，且强度不低于原强度（`explicit > inferred`） |
| `bot` | 该身份仍在 `bots` 名单，且 `mode === 'auto'` |
| `manual` | 恒过 |

## 研判契约

1. **执行形态**：研判运行 `purpose='assess'`、`hops=0`，使用 `authority.assessorAgentId` 指定的智能体（`null` 时不发起研判）。
   权限上限收紧为 `read`。
2. **回执边界**：研判回执只接受 `assessments[]`（每条 `{ eventId, verdicts: [{ ruleId, match, evidence }] }`）；
   不得携带 `events` / `ask` / `spawn` 等派生副作用字段。
3. **结论折算（`assessmentOutcome`）**：必须对每条启用规则恰好给一条判定（漏给、多给或给停用规则都判 `coverage` 失败）；
   `match=true` 必须有非空 `evidence`（≤300 字，否则判 `evidence` 失败）；无启用规则判 `empty` 失败。校验失败时 `ok=false`，不生成接单结论。
4. **通过时的结论**：存在 `match=true` 且 `mode='auto'` 时 `decision='accept'`、`via='assessor'`；其余（含 `observe`）
   `decision='ignore'`，
   `mode !== 'auto'` 且命中时 `wouldAccept=true`。
5. **事实落点**：有效结论写成 `assess.decided` 并更新最新研判视图；研判本身不直接写 `task.created`。

## 提权与注意力边界

- 提权范围判定与注意力面板尚未提供独立内核命令；执行器权限拦截、审批挂起与卡片回答按
  [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」执行。
