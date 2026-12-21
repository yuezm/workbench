---
type: plan
status: draft
---

# 计划：零人工分诊（档位）

> 2026-12-10。回答一个问题：需求五花八门、不可能入口先筛选，怎么让流程自己决定轻重。
> 关联：[SPEC-ai-workflow](../specs/SPEC-ai-workflow-柔性工作流.md)（柔性工作流 M19–M34）、
> [plan-acceptance-ownership](./archive/2026-Q4/plan-acceptance-ownership.md)（M34 验收归属）、
> [ARCHITECTURE](../specs/ARCHITECTURE.md)。

## 判断

分诊不能由人做。任务类型是语义判断，判错只能靠返工发现。

可机检的是**走错的代价越界程度**：不可逆、动受保护路径、波及面、有没有可验的验收条件。

结论：引入三档 `quick / standard / full`，由内核按上述信号决定，只升不降。

## 否掉的方案

**档位 → 选工作流**（快活走 work-A、重活走 work-B）。升档即换工作流，任务要迁移，
阶段 id 与历史对不上，还多出两套真相源。否。

采用**档位 → 同一条工作流内的流转过滤**：所有阶段同时存在，档位决定跳过哪些、必停哪些。
升档零迁移。

## 生效机制

三件事，缺一不可。

1. 阶段标 `minTier`：该阶段要求的**最低**档位。缺省 `quick`（所有档都能进）。
2. 流转时跳过 `minTier` 高于任务档位的阶段。内置阶段不过滤，恒可进入。
3. 升档判定发生在**结算之前**：`moveTask` 先按本轮回执抬档，再解析出口。
   顺序反了的话，硬信号命中的那一单已经跳过闸门了。

升档**不回溯**：已走过的阶段不重走。确实要补做闸门，人拖回阶段（M34 口径，
再来一轮只能人触发）。

## 档位与模板

<!-- prettier-ignore -->
| 档位 | 内容 | 人的位置 |
| --- | --- | --- |
| `quick` | 执行 → 结束 | 不看；出错才被叫 |
| `standard` | 执行 → 闸门（独立 agent 判定 + checks 证据） | 闸门放行后看一眼 |
| `full` | 执行 → 闸门 → 人工验收 | 每次必签 |

模板（`sop-templates.ts`）按新口径重配：执行阶段 `quick`、闸门 `standard`、
人工验收 `full`。**只改模板，不动存量工作流**，存量靠编辑器自己调。

## 档位来源

按优先级取最大值，入口分诊零人工。

<!-- prettier-ignore -->
| 序 | 来源 | 规则 |
| --- | --- | --- |
| 1 | 派生任务 | `handoff` / `spawn` 继承来源任务档位，不重新分诊 |
| 2 | 规则任务 | 规则 `defaultTier`，未配取工作流 `defaultTier` |
| 3 | 手工任务 | 工作流 `defaultTier`（缺省 `quick`） |
| 4 | 硬信号 | 命中即抬，**不受任何配置下调** |

模型不给档位。M34 已经证明自评会放水，档位比验收更容易放水，不能交给干活的那个 run。

## 硬信号

纯函数 `tierFloorFromSignals`，输入只有任务文本、标签、本轮回执、闸门计数。

<!-- prettier-ignore -->
| 信号 | 判据 | 抬到 |
| --- | --- | --- |
| 受保护路径 | 文本或回执 `files` 命中 `protectedPaths` | `full` |
| 不可逆动作 | 文本命中 `irreversibleWords` | `full` |
| 波及面 | 回执 `files` ≥ `fileLimit`，或跨 ≥3 个一级目录 | `full` |
| 缺验收条件 | 文本抽不出命令 / URL / 期望输出 / 「当…应…」 | `standard` |
| 闸门连败 | 任一 `gateFailsByStage` ≥ 1 | 抬一档 |
| 同因连败 | 闸门 `fail` 的 `findings[].key` 与上轮重复 ≥2 | 抬一档 |
| 执行连败 | 同阶段 `RUN_FAILED` ≥ 2 | 抬一档 |
| 拆解膨胀 | 本轮回执 `spawn` ≥ 3 | 抬一档 |

配置是全局一份 `Environment.tierRules`，缺省值写死在协议常量：`protectedPaths`
含 `migrations` / `schema` / `AppDefinition` / `preload`；`irreversibleWords`
含发布 / 上线 / 生产 / force push / 支付 / 删库 / 迁移；`fileLimit` 默认 10。

「同因连败」的指纹由调用方从 `review_reports` 算出后作为信号输入传入，
`tierFloorFromSignals` 仍是纯函数，不新增列。命中时提示词要求**换策略而不是重试**，
这一条比抬档本身更值钱：连续两轮同一原因，第三轮重试只会再失败一次。

抬档不替代打断规则。不可逆动作无论什么档位都先 `ask`，档位只决定要不要独立闸门
与人工验收——这两件事一个管「要不要问」，一个管「要不要另一个人验」，不能互相顶替。

## 软信号（唯一需要一次点击的地方）

agent 认为「这单比默认档重」时，用 `ask` 卡申请升档（`key: 'tier'`），不新增回执键。
人点一下即抬，不点按原档走。

理由：硬信号覆盖可机检的部分，剩下的正是判断力不足的部分——那种情况让人拍比让模型拍便宜。
这是「零人工分诊」，不是「零人工升档」。

## 契约变更

<!-- prettier-ignore -->
| 位置 | 变更 |
| --- | --- |
| `protocol/entities.ts` | `WORKFLOW_TIERS`；`Task.tier`（投影列） |
| `protocol/entities.ts` | `WorkflowStage.minTier`；`Workflow.defaultTier` |
| `protocol/entities.ts` | 事实 `task.tier_changed{from,to,signal,reason}`；命令 `task.tier` |
| `protocol/inputs.ts` | `task.tier` 输入（`tier` + `reason`） |
| `protocol/validate.ts` | 档位枚举；`minTier` 枚举；「每个档位至少有一个可进入的 agent 阶段」 |
| `protocol/views.ts` | `StageMetric` 加 `byTier`（该阶段各档的 runs / verdicts / asks） |
| `kernel/workflow/tier.ts`（新） | `TIER_ORDER` / `raiseTier` / `tierFloorFromSignals` / `firstEnterableStage` |
| `kernel/workflow/stage-machine.ts` | `applyExit` 的 `goto` 按档过滤；`moveTask` 先抬档再流转 |
| `kernel/workflow/stage-validation.ts` | `minTier` 结构校验 |
| `kernel/scopes/commands/task.ts` | `tierCommand`；`decide.ts` 命令表加一行 |
| `kernel/scopes/prompt.ts` | 新段「本轮档位」，在 `## 阶段` 内、`### 要做什么` 之前 |
| `host/store/src` | 失败指纹从 `review_reports` 派生进 `decide` 输入，不加列 |
| `host/store/src` | DDL 三列 + 投影 + 事实重放；`KERNEL_VERSION` → `M58.0.0` |
| `client/app-ai-workflow` | 阶段面板「最低档位」三选一；看板档位徽标；设置页 `byTier` 小表 |

## 里程碑与依赖

### M58 契约与投影

- 内容：三列 + `task.tier_changed` + 校验 + 视图字段
- 风险：低。`KERNEL_VERSION` 升 DDL 指纹，首启重建投影
- 回滚：恢复升级前 DB 备份（既有口径）

### M59 流转过滤

- 内容：`tier.ts` 纯函数 + `applyExit` 过滤 + `completeExits` 落点回退
- 关键：落点被过滤时**沿 position 往后找**，直到可进入阶段或内置「已完成」；
  找不到就进内置「已完成」，**绝不停住**（停住 = quick 任务永远走不完）
- 风险：中。这是唯一会改变流转结果的地方，需专测
- 回滚：`minTier` 全为 `quick` 时过滤恒不生效，等价于关闭

### M60 硬信号与升档

- 内容：`tierFloorFromSignals` + 结算前抬档 + `task.tier` 命令 + 升档留痕
- 风险：中。误抬档只会多此一步，代价可控
- 回滚：`tierRules` 清空即退化为「只看入口默认档」

### M61 提示词与界面

- 内容：「本轮档位」段 + 阶段面板三选一 + 看板徽标 + 详情升档历史
- 风险：低。老工作流无 `minTier` 时不出现档位段，提示词逐字不变

### M62 指标

- 内容：`StageMetric.byTier` + 设置页只读小表（各档 runs / `degraded` / 人工介入）
- 用途：用数据调 `minTier`，不靠争论。某档的介入率与别的档一样，说明这档白设了
- 风险：低。派生视图，删即复原

## 验收口径

- `pnpm check:fast` 绿；改动行覆盖率 100%。
- 老数据等价：全库 `minTier` 与 `defaultTier` 全为 `quick` 时，流转结果与今天逐字一致
  （`tests/kernel/workflow/stage-machine.test.ts` 加对照用例）。
- 落点回退专测：闸门阶段被过滤、其后的阶段也被过滤，任务进内置「已完成」而不是停住。
- 升档时序专测：本轮回执 `files` 命中受保护路径时，同一批流转**已经**按新档解析。
- 升档只升不降：连续两次不同信号只抬一次，已达 `full` 不再动。
- 同因连败专测：两轮闸门 `findings[].key` 相同即抬档，且提示词改判为「换策略」。

## 风险与对策

<!-- prettier-ignore -->
| 风险 | 表现 | 对策 |
| --- | --- | --- |
| 档位成偷懒许可 | `quick` 档 `degraded` 率高 | M62 指标看，抬 `minTier` 而不是加阶段 |
| 过滤后无处可去 | 任务卡在执行阶段 | 落点回退专测；兜底进内置「已完成」 |
| 存量行为突变 | 老任务突然跳闸门 | 存量阶段 `minTier` 一律 `quick`，改配才生效 |
| 硬词表误判 | 描述里出现「上线」但只是读文档 | 抬档只多一步，代价小；误判率高于 20% 再调词表 |
| 档位与闸门双重卡人 | 同一单被闸门和人工验收各拦一次 | `full` 档才有人工验收，`standard` 闸门放行即过 |

## 前轮讨论项处置

<!-- prettier-ignore -->
| 讨论项 | 落在哪 | 处置 |
| --- | --- | --- |
| 阶段可跳过 | `minTier` 过滤 | 纳入，但只由档位定，agent 不能自己申请跳过 |
| 拆出多个窄工作流 | — | 改口：一条弹性流水线 + 档位过滤，不拆 |
| 同因连败检测 | 硬信号「同因连败」 | 本轮补入 |
| 不抄无阶段的调度器 | — | 已遵循（L2 闸门必须硬编码） |
| `byTier` 指标驱动收紧 | M62 | 纳入 |
| 四个可机检信号 | 硬信号表 | 纳入 |
| 打断规则提升为内核 | 硬信号 + `full` 档 | 部分：抬档是动作，`ask` 仍由打断规则管 |
| 默认最轻 + 只升不降 | 生效机制 | 纳入 |
| 首阶段产 `tier` 字段 | — | 改口：模型自评放水，改 `ask` 软信号 |
| 入口来源即分类 | 档位来源 1–3 | 纳入（`rule` / `defaultTier` 已覆盖三条入口） |
| 信息不足即退回 | `exits.errored → await` | 已具备，不新增机制 |
| 全局 `tierRules` | 硬信号配置 | 纳入 |

## 本计划不做

- 不做档位自动降级（只升不降，人可手动降）。
- 不做 agent 自选跳阶段（会绕开闸门，等价于自评）。
- 不引入 `promoteStageId` 之类的「升档后回溯落点」——补做闸门走人工拖回。
- 不让执行者自评档位。
- 不新建投影表（`tier` 是列，`byTier` 是派生视图）。
- 不改 `entryMode` 三态与出口表公式。

## 一句话

**入口零判断、信号定档位、流转按档过滤；档位只管跳不跳，不管怎么做。**

## 实施记录（2026-12-10）

### 已落地

- **M58 契约与投影**：`WORKFLOW_TIERS` / `Task.tier` / `Workflow.defaultTier` / `WorkflowStage.minTier`；
  事实 `task.tier_changed`；命令 `task.tier`；三列 DDL + 补列语句（`workflows` 首次获得补列机制）；
  三处归一（`kernel/project`、`host/store/projection-apply`、`host/store/import`）；`KERNEL_VERSION`
  升 `M58.0.0`。
- **M59 流转过滤**：`kernel/workflow/tier.ts`（`tierRank` / `enterable` / `firstEnterableStage`）；
  `applyExit` 的 `goto` 按档过滤并沿 position 回退，内置阶段恒可进入。
- **M60 硬信号与升档**：`tierFloorFromSignals`（4 类硬信号 + 4 类计数信号）；结算前抬档
  （`stageTransitionFacts` 先算档再 `moveTask`）；`consecutiveRunFails` / `spawnedChildren` 两个
  计数来源。
- **M61 提示词与界面**：`### 本轮档位` 段（档位不生效时整段消失）；阶段面板「最低档位」三选一
  （内置阶段不显示——它们不参与过滤）；看板卡片档位徽标（`quick` 不标，避免噪音）；
  六套 SOP 模板按入口模式自动标档（闸门 `standard`、人动手的阶段 `full`、其余 `quick`），
  模板不设工作流级默认档。
- **M62 指标**：`StageMetric.byTier`（固定三档，缺的补 0），设置 → 工作流页的「轮次」列下多
  一行按档拆分（`快 3 · 标 1`）。
- **测试**：`tests/kernel/scopes/workflow/tier.test.ts`、`tier-signals.test.ts`、
  `tests/kernel/scopes/prompt-tier.test.ts`、`tests/kernel/tier-raise.test.ts`，并补齐
  既有快照（三处归一字段、模板与编辑器的 `minTier`）。`pnpm check:fast` 与
  `pnpm check:coverage` 全绿，覆盖率四元组 100%（287 文件 / 4879 测试）。

### 未落地

- **「同因连败」信号**：需要从 `review_reports` 的 `findings[].key` 派生跨轮指纹。实测它是
  八条信号里唯一需要跨实体聚合的一条，与本轮信号同批做会把 `decide` 的输入面拉大一截。
  当前用「闸门连败 ≥1」近似（同一闸门连续没过就抬档），但识别不出「换了闸门还是同一个原因」。

### 与方案的偏离

1. 「缺验收条件」只在描述 ≥20 字时才判：空描述是信息不足（靠 `ask`），抬档救不了没写清的需求。
2. 「同因连败」未实现，见上。
3. `import.ts` 的两个归一去掉了 `?? 'quick'`：`openDatabase` 在导入之前必补齐列（NOT NULL
   DEFAULT），读到的一定是枚举值，留一个不可达分支只会让覆盖率撒谎。
4. 模板的档位按**入口模式**推断（`templateTier`），不逐个阶段标注：闸门 `standard`、
   `user` / `none` → `full`、其余 `quick`。模板也不设工作流级 `defaultTier`——入口默认档该由
   人按自己的仓库调，模板替他决定就把「分诊」换成了模板作者的判断。
