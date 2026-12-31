---
type: index
status: active
---

# docs 路由（唯一入口）

> 本文件是 `docs/` 的**唯一入口**：回答任务读哪几份（§一）与改动写到哪个槽位（§二）。
> 是否写、写多深、体检阈值等文档规则统一见 [RULE-docs.md](./rules/RULE-docs.md)；现行行为契约的唯一真相源是 `docs/specs/`。

## 准入与选槽

写文档前先过 [RULE-docs.md](./rules/RULE-docs.md)：准入「先过四问」、槽位判据（「改掉它之后什么变了」）与写法阈值都在该文件，本文件不复述。

## 一、读：任务 → 最小读集

只读命中的那几份；大文件先看节标题再按节读。

<!-- prettier-ignore -->
| 任务 | 必读 | 按需（命中才读） |
| --- | --- | --- |
| 要不要写文档 / 怎么写 / 体检阈值 | `docs/rules/RULE-docs.md` | 本文件 §一、§二 |
| 编码与架构边界纪律 / 代码注释 | `docs/rules/RULE-coding.md` | 根 `AGENTS.md`、`CONSTRAINTS.md` |
| UI 设计方法、评审标准与交互层次 | `docs/rules/RULE-ui-design.md` | 具体视觉与组件编码规则读 `docs/rules/RULE-ui.md` |
| UI 基座、token 与组件编码规则 | `docs/rules/RULE-ui.md` | 设计层次与评审方法读 `docs/rules/RULE-ui-design.md`；主题偏好读 `SPEC-shell.md` |
| 进仓 / 跨模块 / 架构问题 | `docs/architecture/ARCHITECTURE.md` | 它链接的分册 |
| 改某模块行为或接口 | `docs/architecture/CAPABILITY-MAP.md` 定位对应 SPEC 母索引 | 命中的 SPEC 分册、关联 SPEC、ADR |
| 改行为或外部契约 | 现行 SPEC + `docs/rules/RULE-docs.md` 分档 | `CAPABILITY-MAP.md` 关联 SPEC |
| 改内部实现 / 运行链路 | `docs/architecture/ARCHITECTURE.md` | 命中的架构分册 |
| 改模块边界 / 新 app 或插件 | `docs/architecture/CAPABILITY-MAP.md` | 相关 SPEC、RULE-coding |
| 改质量底线 / 命令 / 阈值 | `CONSTRAINTS.md` | — |
| 写 / 改测试 | `docs/testing/TESTING-分层与命令.md` | `docs/testing/TESTING-假绿防护.md` |
| 查术语口径 | `GLOSSARY.md` | — |
| 翻某个决策的来历 | `docs/decisions/DECISIONS.md` | 命中的 ADR |

## 二、写：内容 → 槽位（唯一路由表）

<!-- prettier-ignore -->
| 槽位 | 收录 | 命名 | 生命周期 | 二级路由 |
| --- | --- | --- | --- | --- |
| `docs/specs/` | 外部行为契约：字段、默认值、错误码、状态机（不含源码路径/SQL） | `SPEC-<模块>.md` | 活体，行为变同次改 | `architecture/CAPABILITY-MAP.md` |
| `docs/architecture/` | 内部分层、模块职责与调用链（不抄 SPEC 数值） | `ARCHITECTURE*.md` 等 | 活体，结构变同次改 | `architecture/ARCHITECTURE.md` |
| `docs/rules/` | 编码、文档、UI 纪律（不含对外行为承诺） | `RULE-<主题>.md` | 活体，纪律变同次改 | — |
| `docs/templates/` | 文档模板，只供复制 | `<kind>.md` | 模板，不作现行口径 | — |
| `docs/decisions/` | 难逆、反直觉、有真取舍的决策 | `ADR-<主题>.md` | 冻结，只追加 | `decisions/DECISIONS.md` |
| `docs/testing/` | 测试边界、假绿防护与质量台账 | `TESTING-*.md` 等 | 策略活体 | `testing/TESTING.md` |
| `docs/agents/` | 工程技能仓库配置：issue 与领域文档 | `<kebab-case>.md` | 活体 | — |

- `docs/templates/` 只供复制，不作为现行事实来源；`docs/decisions/` 只在追溯来历或引用上版口径时打开，与现行 SPEC 冲突一律以 SPEC 为准。
- 槽位退役就清空目录、删表行并同批移走或删除文件，不留墓碑指针。跨会话或高风险任务的过程稿放 `.scratch/`，
  完成后把结论并进 SPEC、清理过程稿。

## 三、体检与文档细则

- 判定命令：`node scripts/check/doc-lint.mjs docs`；阈值表、分档规则与 SPEC 写法约束统一见 [RULE-docs.md](./rules/RULE-docs.md)。
