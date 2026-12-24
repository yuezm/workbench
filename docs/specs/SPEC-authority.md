---
type: spec
status: active
---

# Spec: authority（准入 · 授权 · 研判）

> Module id：`authority`。索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)。
> 纯内核域：无 IO、无时钟、无随机数、无网络、无产品名。

## 概念

authority 回答两件事：事件该不该进入规则匹配（准入）、任务凭什么做到哪（授权）。
身份认证、HTTP/SSE、卡片投递、界面布局与进程管理不属于本域，由宿主与插件负责。

- **来源身份（identity）**：`{ kind: 'human'|'bot'|'system', id: string, addressed: boolean }`。
  `id` 是来源内稳定标识；`addressed` 表示直接点名，手工与系统事件恒为 `true`。
- **强度（strength）**：`explicit`（明确请求）或 `inferred`（推断候选）。
- **依据（basis）**：协议枚举 `addressed` / `followup` / `table` / `bot` / `manual`；当前准入判定 `admit` 实际只产出其中四种
  （`addressed` 名单内点名、`table` 名单内未点名或名单外点名、`bot` 机器人按 `botAddressed` 格判定、`manual` 兼容模式或系统身份）。
  `followup` 只是协议与重校验保留的依据类型，当前 `admit` 不产出 `followup`。
- **接受模式（mode）**：`off` 只接 `explicit`；`observe` 与 `auto` 都允许 `inferred` 准入并按普通事件建任务。
  `observe` 当前只影响 `inferred` 准入放行口径，不启用「仅观察不建任务」的隔离语义（`Assessment.wouldAccept` 仅用于研判类型，运行链路未使用）。
- **准入表单元格**：`explicit` / `inferred` / `ignore`。
- **授权（Mandate）**：任务执行的凭据，含 `scope`（`workflowId`/`stageId`/`projectId`/`access`/`maxRuns`/`maxTokens`/`expiresAt`）与
  `strength`、`basis`、`policyVersion`、`ruleIds`、`by`、`grantedAt`、`revokedAt`、`revokedReason`、`legacy`。
  `scope.access` 是该任务授权的运行权限上限（枚举 `read` / `edit` / `full`），领活派单时只收紧不放宽（`narrowAccess`）；
  `maxRuns`、`maxTokens`、`expiresAt` 当前固定为 `null`（不限）。

权限上限折算映射（`runAccessOf` 与 `ACCESS_BY_PERMISSION`）：

<!-- prettier-ignore -->
| `permissionMode` | 非闸门阶段折算 `access` | 说明 |
| --- | --- | --- |
| `read-only` | `read` | 只读 |
| `workspace-write` | `edit` | 工作区可写 |
| `danger-full-access` | `full` | 完全访问 |

- 带验收闸门（`judge` 非空）的阶段折算时直接取 `'full'`（跑验收命令所需）；无绑定智能体时授权 `access` 取 `'read'`。
- 授权 `access` 不是另起一套权限：运行入队时 `run.access` 取阶段与智能体配置折算值和 `mandate.scope.access` 的较严值。
- **提权请求（Approval）**：区别于 `Mandate`（任务级授权凭据），`Approval` 指执行器运行期的工具权限请求；工作台 stdio 链路
  不做人工提权交互往返（Claude 传 `--permission-prompts none`，dsh 用 `DSH_PERMISSION_MODE` 配置策略），不产内核事实、不建审批卡；
  dsh 会话日志中的提权记录可通过宿主视图 `run.approvals` 只读复核（见「提权与注意力边界」）。
- **研判（Assessment）类型与投影表**：协议定义了 `Assessment` 行形状（`id`、`eventId`、`policyVersion`、`ruleIds`、
  `decision`（`accept` / `ignore`）、`verdicts`（`ruleId`/`match`/`evidence`）、`wouldAccept`、`via`）与 `assessments` 投影表，
  且 `Authority` 接受 `assessorAgentId` / `assessBatch` / `assessWindowMs` 配置；该类型为预留定义，当前链路不执行模型研判（见「研判边界」）。

## 命名纪律

- 判定「产出是否达标」用 `acceptance` / `judge`；判定「事件该不该接、任务凭什么做」用 `admission` / `mandate`。
  两套判定不共用事实、不互相兜底。
- 执行配置 `permissionMode` / `access` 来自智能体与阶段；`mandate.scope.access` 只是它的上限。

## Authority 配置与版本

`Authority` 作为规则集的可选 `authority` 字段随 `rules.replace` 整批替换，版本号即 `rulesVersion`。

<!-- prettier-ignore -->
| 字段 | 约束 |
| --- | --- |
| `mode` | `off` / `observe` / `auto` |
| `sources` | ≤32 条，`id` 唯一（≤64 字符）；每条含 `allowed`（≤200 条）、`bots`、`receiveAll`、`admission` |
| `admission` | 准入表五格（见「准入表」） |
| `assessorAgentId` | 智能体 id 或 `null`（预留配置；当前不影响准入与建任务） |
| `assessBatch` | 1–20 的整数（缺省 8；预留配置） |
| `assessWindowMs` | 0–60000 的整数（缺省 5000；预留配置） |

准入拒绝不是命令错误：它写成 `event.denied` 事实入账审计，不抛错、不打断来源。

## 输入

- `event.received`：外部来源（`webhook` / `github` / `feishu`）的 `identity` 必填；`manual` / `app` / 回执派生省略时归一为
  `{ kind:'system', id:'unknown', addressed:true }`。形状非法按 `invalid_input` 拒收。
- `rules.replace`：`authority` 省略表示保持当前配置；传 `null` 表示清除并回到兼容模式；传对象按协议规则归一。
- `task.stop`：停止任务运行，并撤销该任务未撤销的授权（`reason='stop'`），不区分授予来源（不特指人工授权）。
- `run.claim`：领取前对候选 run 所属任务的授权做重校验（见「恢复前重校验」）。

## 事实

payload 字段以协议事实类型为准：

<!-- prettier-ignore -->
| 事实 | payload 关键字段 | 投影与效果 |
| --- | --- | --- |
| `event.received`（扩） | 原字段 + `identity`（来源身份，payload 字段） | `identity` 仅随事实传递供准入；`events` 投影表不落 `identity` |
| `event.admitted` | `eventId, ruleId, strength, basis, mode, policyVersion` | 仅审计；建任务仍由 `task.created` 表达 |
| `event.denied` | `eventId, ruleId, reason, policyVersion` | 仅审计；与规则停用的 `event.skipped` 区分 |
| `mandate.granted` | `mandate`（整行） | 该任务最新一条授权 |
| `mandate.revoked` | `mandate`（整行，含 `revokedAt` / `revokedReason`） | 更新任务最新授权与撤销标记 |
| `mandate.revalidated` | `mandateId, taskId, ok, reason, policyVersion` | 仅审计；`ok=false` 同批另产 `mandate.revoked` |
| `assess.decided` | `assessment`（整行） | 写入 `assessments` 投影（预留类型，当前运行链路不产出） |

- `event.denied.reason` 协议枚举：`not-listed` / `mode-off` / `bot-not-listed` / `no-rule` / `assess-failed`；
  当前内核准入拒绝实际只产出前三种（`no-rule` 与 `assess-failed` 无运行时产出方），拒绝事实的 `ruleId` 恒为 `null`。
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
- **只读审计与重建**：授权投影随事实日志全量重建；`assess.decided` 若历史事实中存在仍会投影进 `assessments` 表（当前运行链路不产生该事实）；
  旧事实中的身份与 Authority 配置先归一为现行字段再参与投影。
- **确定性**：准入与授权判定均为纯函数，不读时钟、文件、网络或模型；时间与规则版本由调用方传入。

## 准入表

判定顺序固定为：兼容模式 → 身份是否为 system → 来源是否有策略 → 机器人名单 → 是否点名与 `receiveAll` → 选单元格。

- 作用域按来源配置：各来源按 `sources` 里的 `id` 匹配 `event.source`；兼容模式或 `identity.kind='system'`（含 `manual` / `app` / 回执派生归一后的身份）
  一律按 `explicit`、basis `manual` 放行。
- 非兼容模式下，来源未列入 `sources` 即拒绝（`not-listed`）。
- 未点名事件（`addressed=false`）：只有 `receiveAll=true` 才看 `listedUnaddressed` / `unlistedUnaddressed` 格，
  否则一律拒绝（`not-listed`）。
- 机器人按 `bots` 名单先过滤（不在名单拒 `bot-not-listed`），在名单则看 `botAddressed` 格、basis 为 `bot`。
- 名单内点名看 `listedAddressed` 格、basis 为 `addressed`；名单内未点名、名单外点名分别看
  `listedUnaddressed` / `unlistedAddressed` 格，basis 均为 `table`。
- 单元格折算：`ignore` → `not-listed`；`explicit` → `explicit`；`inferred` → `off` 模式下拒绝（`mode-off`），其余模式放行 `inferred`。

## 模式矩阵

下表为缺省准入表（名单内点名 `explicit`、名单内未点名 `inferred`、名单外两格 `ignore`、机器人格 `inferred`）下的行为：

<!-- prettier-ignore -->
| 事件类别 | off | observe | auto |
| --- | --- | --- | --- |
| 名单内 · 点名 | explicit | explicit | explicit |
| 名单内 · 未点名（receiveAll） | 拒 `mode-off` | inferred | inferred |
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

- 外部事件入口授予：非兼容模式下，事件准入通过并建出新任务（`task.created`）的同一批事实里授予；`by` 为 `{ kind:'identity', source, identity }`，
  `strength` / `basis` 取准入结果。复用已有任务、回执派生事件建出的任务、派生或交接任务不自动补发。
- 定时与手动规则触发授予：启用 `authority`（非 `null`）时，cron 定时触发与 `rule.trigger` 手动触发（`implicitThreadTaskFacts`）
  新建任务也会授予 mandate；其 `strength='explicit'`、`basis='manual'`、`by={ kind:'manual', via:'ui' }`，重校验恒通过。
- `scope` 取任务当前 `workflowId` / `currentStageId` / `projectId`；`access` 按阶段 `judge` 与智能体 `permissionMode` 折算
  （无智能体时为 `read`，见「概念」折算表）。
- `policyVersion` 记当前规则集版本，`ruleIds` 记任务的 `ruleId`（无 `ruleId` 时为空数组）。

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

### 重校验与规则启停

`revalidateMandate` 只根据 `mandate` 自身字段与当前 `authority` 配置重校验，不读取规则列表，不因规则 `enabled` 启停而重校验或撤销 mandate。
规则启停只影响后续事件匹配建任务（停用时产 `event.skipped`）。前置条件：`legacy`、`by.kind === 'manual'`、
`authority === null` 或 `basis === 'manual'` 恒通过；
其余分支先要求 `by.source` 仍存在于 `sources`（来源被移除即失败），再按 `basis` 判定：

<!-- prettier-ignore -->
| basis | 重校验要求 |
| --- | --- |
| `addressed` | 该身份仍在 `allowed` |
| `followup` | 在 `allowed`，或 `unlistedAddressed === 'explicit'`（协议保留分支，`admit` 不产出） |
| `table` | 按当前 `admit` 重新判定仍放行，且强度不低于原强度（`explicit > inferred`） |
| `bot` | 该身份仍在 `bots` 名单，且 `mode === 'auto'` |

## 研判边界

- 协议与内核包含预留的研判类型、`assess.decided` 事实与 `assessments` 投影表，但 `decide` 命令分派与 `run.receipt` 结算链路
  当前均不派发 `purpose='assess'` 运行、不消费研判回执；模型回执写 `assessments` 键不属于协议 `RECEIPT_KEYS` 白名单，
  不会进入结算也不会触发建单或忽略。
- 外部事件准入通过后直接进入规则匹配建任务，不存在「先研判再决定接不接」的运行时环节；`assessorAgentId` 等配置字段可保存与读取，但不改变该行为。

## 提权与注意力边界

- 提权请求（Approval）按现行执行器参数处理：stdio 无人工提权确认往返（Claude 传 `--permission-prompts none`、dsh 用 `DSH_PERMISSION_MODE`），
  工作台桥接层不代替人回答提权、不产事实、不落投影表；dsh 会话日志中的 `approval/asked` / `approval/decided` 记录由视图 `run.approvals`
  只读解析供审计（最多 50 条，`reason` 截断至 500 字符，`outcome` 为日志记录值如 `allowed-once` / `rejected` 或未落定 `null`），读取失败降级为空数组。
- 执行器 `ask` 挂起与卡片回答（区别于上述提权请求）按
  [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」执行；注意力面板不消费独立的内核提权命令。
