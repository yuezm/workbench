---
type: spec
status: active
---

# Spec: authority · 准入、授权与研判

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
5. **事实落点**：有效结论写成 `assess.decided` 并更新 `assessments` 投影；研判本身不直接写 `task.created`。

## 提权与注意力边界

- 提权范围判定与注意力面板尚未提供独立内核命令；执行器权限拦截、审批挂起与卡片回答按
  [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」执行。
