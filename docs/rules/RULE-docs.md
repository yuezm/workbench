---
type: reference
status: active
---

# 文档规则

> 约束写文档的人与 agent。本文是「要不要写、怎么写、写多深、体检阈值」的唯一规则正文；
> 任务 → 读哪份、内容 → 写到哪个槽位的路由入口是 [docs/AGENTS.md](../AGENTS.md)。

## 先过四问

1. 读完代码、类型与测试，称职工程师仍会误解预期行为吗？
2. 做错代价高，或要跨人、跨 agent、跨团队交接吗？
3. 这个约定会稳定数周以上，并影响后续改动吗？
4. 能改写成测试、类型、schema 或断言吗？

- 前三问全否：不建 docs 文件。验收写在任务条目、提交说明或测试名里。
- 第四问为是：先把约束落成可执行检查；只给推不出的意图、边界与取舍写文档。
- 前三问至少一项为是，且可执行约束覆盖不了：才按任务分档写进对应槽位。

## 一个事实只留一个家

判据是「改掉它之后什么变了」，按槽位对号入座：

- 外部行为承诺变了（字段、默认值、错误码、状态迁移、可观察结果）→ `docs/specs/`（写 WHAT；不含源码路径与 SQL 表结构）。
- 外部行为不变、内部组织变了（包分层、依赖方向、模块职责、调用链路、源码锚点）→ `docs/architecture/`（写 HOW 的结构；不抄 SPEC 数值表）。
- 系统行为没变、只是代码写得违规（import 边界、UI 类名纪律、文档写法）→ `docs/rules/`（约束写代码的人；不含系统对外行为承诺）。
- 为什么这么选、放弃了什么 → `docs/decisions/`（冻结 ADR，写 WHY；与现行 SPEC 冲突时以 SPEC 为准）。

行为不变量（如内核确定性、指令数据分离）若由测试断言，属于 SPEC；RULE 只写实现时的落点纪律。

<!-- prettier-ignore -->
| 文档 | 只回答 | 何时需要 | 何时退出 |
|---|---|---|---|
| 根 `AGENTS.md` | 每次会话必知的总红线、验证入口与指针 | 所有任务都会用到 | 每行精炼；细则移出到具体槽位 |
| `docs/specs/SPEC-*.md` | 当前对外行为与稳定不变量（WHAT） | 有长期读者，代码、类型与测试表达不了 | 行为变了同次更新；过时即删 |
| `docs/architecture/ARCHITECTURE*.md` | 内部分层、模块关系、调用链与代码锚点（HOW 的结构） | 结构跨多包、读代码难还原全貌 | 结构变了同次更新；模块删即删 |
| `docs/rules/RULE-*.md` | 编码、UI、文档等开发纪律（怎么写代码） | 约束写代码的人且机检覆盖不全 | 纪律失效即删；能机检的移进脚本 |
| `docs/decisions/ADR-*.md` | 为什么这样选、放弃了什么（WHY） | 难逆、反直觉、有真取舍，三条都满足 | 只追加；新 ADR 链接旧决策 |
| `docs/testing/` | 怎么验证、哪些只能人验 | 跨次复用的验证策略或人工边界 | 留策略；一次结果不留 |
| 任务条目、`tasks.md`、计划 | 怎么做、做完没有 | 跨会话、并行或交接才需要 | 完成即归档，不升级成规格 |

- 同一事实只有一处长期来源。别处需要时写链接，不摘抄、不复述、不改口径：架构文档引用 SPEC 的数值阈值而不抄数字，SPEC 不抄架构的源码路径。
- 现行模块与契约入口看 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)；不要在别的文档里再建总览。
- 注释、提交说明、测试名只指向契约，不承载契约；执行证据看测试与 CI，不另写文档。

## 按任务分档

<!-- prettier-ignore -->
| 任务 | 文档动作 |
|---|---|
| 单行修复、文案、无外部行为变化的内部重构 | 零文档；验收放任务条目、提交说明或测试名 |
| 意图清楚的常规行为变化 | 直接改对应 SPEC 与测试；只有评审需要时才写一行 delta |
| 有歧义、跨模块、跨会话或高风险 | 按需建 `docs/changes/<id>/`（proposal、delta，可选 design、tasks） |
| 新项目、多团队、长期外部契约 | 才值得维护多篇 `SPEC-*.md` 与能力地图 |

- `docs/changes/` 按需创建、不是每个任务的必经地：在途变更目录须有 `proposal.md` 与 `tasks.md`（doc-lint 机检）。
- 变更说明控制在一页：当前行为锚点、新行为、可观察验收、不变量、非目标。
- `design.md` 只写内部方案、取舍、迁移或回滚；代码里已能读出的实现步骤不抄。
- `tasks.md` 只记任务与进度。交付后把有效契约并入 SPEC，清理过程稿或移入 `changes/archive/`（归档任务须全部勾选）。

## 编辑与写法约束

- 活体就地改、过时即删：只写当前成立的内容，不写批次号、改版日期、实现记录或被取代的旧条款。
- 不建改造史、复盘史、`HISTORY-*.md` 类文档：某年某月合并了哪些文件、改版做了什么，一律查 `git log` / 提交说明。
  即使用户口头要求「记下来方便以后查」，也只能写进任务条目、提交说明或 `.scratch/`；确有取舍的决策写成 ADR。
  唯一例外是登记在 `doc-rules.json` `historyFiles` 的历史台账（如 `CONSTRAINTS-HISTORY.md`），不得照它的样子新增 `history` 文件。
- ADR 命名 `ADR-<主题>.md`：不带数字编号，`<主题>` 用小写英文 kebab-case 短语；
  清单登记在 `docs/decisions/DECISIONS.md`。
- `docs/` 下的文档面向 Agent 而非人浏览仓库，**不用 `README.md` 作索引或说明文件**（lint 报 `readme-in-docs`）；
  目录清单/入口按 `ARCHITECTURE.md`、`DECISIONS.md` 这类主题名命名并标 `type: index`。
- 三类真相源不混写：SPEC 只写外部可观察行为、协议字段、默认值、错误码与边界；
  内部函数名、源码路径、SQL 表结构写进 `docs/architecture/`；编码纪律写进 `docs/rules/`。
- 单文件超 **300 行或 40 KB** 时按主题拆册为 `<name>-<特性>.md`，母文件只留分册索引并链接全部活跃分册；分册开头链接回母索引。
- 拆前先查节级指针引用面：拆完同批把引用改到含该节的分册，写法用 `文件名.md §N`（文件与节号紧邻）。
- SPEC 需求可验收：写明前置、触发动作与可观察结果；若采用 `## Requirements` + `R-` + Given/When/Then 骨架须满足机检格式，不强制每篇套骨架。
- 判据存疑先只报不改；不放宽阈值让 lint 转绿，不靠空壳文档或删失败测试转绿。

## 体检阈值

判定命令：`node scripts/doc-lint.mjs docs`（任何 error 或 warn 都会非零退出，「与基线一致」不算通过）。
脚本管结构、命名与红线，行为真伪由代码、测试与行为验证回答。

<!-- prettier-ignore -->
| 规则 | 阈值 |
|---|---|
| 每篇 frontmatter | `type` + `status` 两个字段；取值见脚本的 `TYPES` 与 `STATUS` |
| 单篇体量 | ≤300 行（error）；≤40KB（warn） |
| 正文单行 | ≤120 字符（error；代码块、归档件不计） |
| 表格 | 单元格 ≤80 字符（error）；≤6 列（warn） |
| 标题 | 恰好一个 H1（error），不跳级（跳级 warn） |
| 元话语与模糊词 | 0 命中（error；`type: index`、代码块与归档件豁免） |
| 相对链接 | 0 死链（error） |
| 索引自身 | `type: index` 时 ≤120 行（error） |
| 规则门禁保护 | `floor-guard` 守 `CONSTRAINTS.md` 与本表、`doc-lint` BUDGET、`doc-rules.json` 防删除/放松 |
| 归档件 | `archived` 仅限 `archive/` 内；`history` 仅限 `historyFiles` 登记文件 |
| 槽位文件名 | 匹配 `doc-rules.json` `slotFilePatterns`（如 `rules/` 只准 `RULE-*`） |
| 禁用 README | `docs/` 下不建 `README.md`（error；面向 Agent，索引按主题命名如 `DECISIONS.md`） |
| 架构不抄数值 | `architecture/` 非「预算/性能」H2 节不得写时长或「默认/缺省 N」 |
| 分册 | 登记在 `doc-rules.json` 的族按 `<family>-<主题>` 命名并链接在母索引；禁用 `-part-NN` |
| 母索引 | 正文 ≤60 行（warn），只放分册索引与入口说明 |
| 节级指针 | `某文件.md §N` 的文件要存在且有编号 `N.` 的节；源码注释同查 |
| 槽位路由 | `docs/AGENTS.md` 的写槽位表与 `docs/` 实有一级目录双向一致（含空目录） |
| 变更与 SPEC 结构 | delta 的 target 在 `docs/specs/`；SPEC 写了 `## Requirements` 才查 `R-` 与 GWT 场景 |

- 不得以 `doc-lint` 已覆盖为由放宽人工判据；脚本未覆盖的部分由评审照守。
