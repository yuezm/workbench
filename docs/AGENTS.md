---
type: index
status: active
---

# docs 路由（唯一入口）

> 本文件是 `docs/` 的**唯一入口**：回答任务读哪几份（§一）与改动写到哪个槽位（§二）。
> 是否写、写多深、体检阈值等文档规则统一见 [RULE-docs.md](./rules/RULE-docs.md)；现行行为契约的唯一真相源是 `docs/specs/`。

## 规则

- 先过 [RULE-docs.md](./rules/RULE-docs.md)「先过四问」：能落成测试/类型/断言的先落成检查，前三问全否不建文档。
- 一个事实一个家：行为契约在 `docs/specs/`，内部结构在 `docs/architecture/`，开发纪律在 `docs/rules/`，三者不混写、不互抄。
- 判据存疑先只报不改；不放宽阈值让 lint 转绿。

## 一、读：任务 → 最小读集

只读命中的那几份；大文件先看节标题再按节读。

<!-- prettier-ignore -->
| 任务 | 必读 | 按需（命中才读） |
| --- | --- | --- |
| 要不要写文档 / 怎么写 / 体检阈值 | `docs/rules/RULE-docs.md` | 本文件 §一、§二 |
| 编码与架构边界纪律 | `docs/rules/RULE-coding.md` | 根 `AGENTS.md`、`CONSTRAINTS.md` |
| UI 视觉与组件编码规则 | `docs/rules/RULE-ui.md` | 涉及主题 token / 覆盖层契约时读 `docs/specs/SPEC-ui*.md` |
| 进仓 / 跨模块 / 架构问题 | `docs/architecture/ARCHITECTURE.md` | 它链接的分册 |
| 改某模块行为或接口 | `docs/specs/SPEC-<模块>.md` | 关联 SPEC、命中的 ADR |
| 改行为或外部契约 | 现行 SPEC + `docs/rules/RULE-docs.md` 分档 | 跨模块/高风险时再开变更提案 |
| 改内部实现 / 运行链路 | `docs/architecture/ARCHITECTURE.md` | 命中的架构分册 |
| 改模块边界 / 新 app 或插件 | `docs/architecture/CAPABILITY-MAP.md` | 相关 SPEC、RULE-coding |
| 改质量底线 / 命令 / 阈值 | `CONSTRAINTS.md` | — |
| 写 / 改测试 | `docs/testing/TESTING-分层与命令.md` | `docs/testing/TESTING-假绿防护.md` |
| 查术语口径 | `GLOSSARY.md` | — |
| 翻某个决策的来历 | `docs/decisions/README.md` | 命中的 ADR |

## 二、写：内容 → 槽位（唯一路由表）

<!-- prettier-ignore -->
| 槽位 | 收录 | 命名 | 生命周期 | 二级路由 |
| --- | --- | --- | --- | --- |
| `docs/specs/` | 现行外部行为契约与稳定不变量 | `SPEC-<模块>.md`（可带分册） | 活体，行为变同次改 | `architecture/CAPABILITY-MAP.md` |
| `docs/architecture/` | 内部分层、模块关系、运行链路与能力地图 | `ARCHITECTURE-<主题>.md` 等 | 活体，结构变同次改 | `architecture/ARCHITECTURE.md` |
| `docs/rules/` | 编码、文档、UI 的专项开发规则 | `RULE-<主题>.md` | 活体，纪律变同次改 | — |
| `docs/templates/` | 文档模板，只供复制 | `<kind>.md` | 模板，不作现行口径 | — |
| `docs/decisions/` | 难逆、反直觉、有真取舍的决策 | `NNNN-slug.md` | 冻结，只追加 | `decisions/README.md` |
| `docs/testing/` | 测试边界、假绿防护与质量台账 | `TESTING-<主题>.md` 等 | 策略活体 | `testing/TESTING.md` |
| `docs/agents/` | 工程技能仓库配置：issue 与领域文档 | — | 活体 | — |

- `docs/templates/` 只供复制，不作为现行事实来源；`docs/decisions/` 只在追溯来历或引用上版口径时打开，与现行 SPEC 冲突一律以 SPEC 为准。
- 槽位退役就清空目录、删表行并同批移走或删除文件，不留墓碑指针。跨会话或高风险任务的过程稿放 `.scratch/` 或
  按需建的 `docs/changes/`（见 `RULE-docs.md`），完成后把结论并进 SPEC、清理过程稿。

## 三、体检与文档细则

- 判定命令：`node scripts/doc-lint.mjs docs`；阈值表、分档规则与 SPEC 写法约束统一见 [RULE-docs.md](./rules/RULE-docs.md)。
