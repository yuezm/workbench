---
type: index
status: active
---

# docs 路由（唯一入口）

> 本文件是 `docs/` 的**唯一入口**：回答任务读哪几份（§一）、改动写到哪个槽位（§二）与体检口径（§三）。
> 是否写、写多深的准入判据见 [DOCUMENT-RULES.md](./DOCUMENT-RULES.md)；现行事实的唯一真相源是 `docs/specs/`。

## 规则

- 先过 [DOCUMENT-RULES.md](./DOCUMENT-RULES.md)「先过四问」：能落成测试/类型/断言的先落成检查，前三问全否不建文档。
- 单文件超 **300 行或 40 KB** 时按主题拆册为 `<name>-<特性>.md`，母文件只留分册索引并链接全部活跃分册；分册开头链接回母索引。
- 拆前先查 `§N` 引用面：拆完同批把引用改到含该节的分册，写法用 `文件名.md §N`（文件与节号紧邻）。
- 活体就地改、过时即删：只写当前成立的行为与外部契约，不写批次号（`M\d+`）、改版日期、实现记录或被取代的旧条款。
- 一个事实一个家：SPEC 只写外部可观察行为、协议字段、默认值、错误码与边界；内部函数名、源码路径、SQL 表结构、逐控件样式、测试文件清单归 `ARCHITECTURE-*.md`、ADR、代码或 git。
- 判据存疑先只报不改；不放宽阈值让 lint 转绿。

## 一、读：任务 → 最小读集

只读命中的那几份；大文件先看节标题再按节读。

<!-- prettier-ignore -->
| 任务 | 必读 | 按需（命中才读） |
| --- | --- | --- |
| 要不要写文档 / 怎么写 | `docs/DOCUMENT-RULES.md` | 本文件 §二、§三 |
| 进仓 / 跨模块 / 架构问题 | `docs/specs/ARCHITECTURE.md` | 它链接的分册 |
| 改某模块行为或接口 | `docs/specs/SPEC-<模块>.md` | 关联 SPEC、命中的 ADR |
| 改行为或外部契约 | 现行 SPEC + `docs/DOCUMENT-RULES.md` 分档 | 跨模块/高风险时再开变更提案 |
| 改内部实现 / 运行链路 | `docs/specs/ARCHITECTURE.md` | 命中的架构分册 |
| 改模块边界 / 新 app 或插件 | `docs/specs/CAPABILITY-MAP.md` | 相关 SPEC |
| 改质量底线 / 命令 / 阈值 | `CONSTRAINTS.md` | — |
| 写 / 改测试 | `docs/testing/TESTING-分层与命令.md` | `docs/testing/TESTING-假绿防护.md` |
| 翻某个决策的来历 | `docs/decisions/README.md` | 命中的 ADR |

## 二、写：内容 → 槽位（唯一路由表）

<!-- prettier-ignore -->
| 槽位 | 收录 | 命名 | 生命周期 | 二级路由 |
| --- | --- | --- | --- | --- |
| `docs/specs/` | 现行行为契约与内部架构 | `SPEC-<模块>.md` / `ARCHITECTURE-<主题>.md` | 活体，行为变同次改 | `specs/CAPABILITY-MAP.md` |
| `docs/templates/` | 文档模板，只供复制 | `<kind>.md` | 模板，不作现行口径 | — |
| `docs/decisions/` | 难逆、反直觉、有真取舍的决策 | `NNNN-slug.md` | 冻结，只追加 | `decisions/README.md` |
| `docs/reviews/` | 一次评审 / 审计的结论与证据 | `<date>-<topic>.md` | 冻结，不回填 | — |
| `docs/testing/` | 测试边界、假绿防护与质量台账 | `TESTING-<主题>.md` 等 | 策略活体 | `testing/TESTING.md` |
| `docs/agents/` | 工程技能仓库配置：issue 与领域文档 | — | 活体 | — |

- `docs/templates/` 只供复制，不作为现行事实来源；`docs/reviews/` 与 `docs/decisions/` 只在追溯来历或引用上版口径时打开，与现行 SPEC 冲突一律以 SPEC 为准。
- 槽位退役就清空目录、删表行并同批移走或删除文件，不留墓碑指针；跨会话、高风险任务的过程稿放 `.scratch/` 或变更目录（见 `DOCUMENT-RULES.md`），完成后把结论并进 SPEC、删除过程稿。

## 三、文档规则（doc-lint 阈值与编辑约束）

判定命令：`node scripts/doc-lint.mjs docs`。

<!-- prettier-ignore -->
| 规则 | 阈值 |
| --- | --- |
| 每篇 frontmatter | `type` + `status` 两个字段；取值见脚本的 `TYPES` 与 `STATUS` |
| 单篇体量 | ≤300 行、≤40KB（超 40KB 为 warn） |
| 正文单行 | ≤120 字符（超为 warn）；>200 判 error |
| 表格 | 单元格 ≤80 字符（超为 error）；≤6 列（超为 warn） |
| 标题 | 恰好一个 H1，不跳级（跳级为 warn） |
| 元话语与模糊词 | 0 命中（`type: index` 豁免） |
| 相对链接 | 0 死链（error） |
| 索引自身 | `type: index` 时 ≤120 行（error） |
| 规则门禁保护 | `floor-guard` 只对 `CONSTRAINTS.md` 判规则行删除与阈值松紧 |
| 归档件 | `status: archived` 或 `archive/` 下不判体量与行长 |
| 分册 | 按主题命名并登记在母索引（未链接报 error）；禁用 `-part-NN` |
| 母索引 | 正文 ≤60 行（超为 warn），只放分册索引与入口说明 |
| 节级指针 | `某文件.md §N` 的文件要存在且有编号 `N.` 的节；源码注释同查 |
| 槽位路由 | 本文件 §二 槽位表与 `docs/` 实有一级目录双向一致（含空目录） |
| 条件触发的结构检查 | SPEC 写了 `## Requirements` 才查 `R-` 需求 GWT 场景；delta 类型按脚本查 |

### SPEC 写法补充（审阅约束）

- **需求可验收**：写明前置、触发动作与可观察结果；若采用 `## Requirements` + `R-` + `Scenario`（Given/When/Then）须满足上表机检格式，但不强制每篇套该骨架。
- **变更分档**：常规改动直接改 SPEC 与测试；跨模块、跨会话或高风险任务按 `DOCUMENT-RULES.md` 走变更提案（proposal / delta），交付后把有效契约并入 SPEC 并清理过程稿。
