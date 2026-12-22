---
type: index
status: active
---

# docs 路由（唯一入口）

> 本文件是 `docs/` 的**唯一入口**：只回答两件事——这次任务读哪几份（§一）、这次改动写到哪个槽位（§二）。
> 槽位内部细分交给各槽位的二级路由；现行事实的唯一真相源是 `docs/specs/`，其余槽位只引用、不复述。

## 规则

- 单文件超 **300 行或 40 KB** 时按特性拆册为 `<name>-<特性>.md`，母文件只留索引；分册名写主题。
- 母索引只放「特性 | 分册 | 覆盖」表与入口说明，不复述契约；分册以 H1 开头并链接回母索引。
- 拆前先查 `§N` 引用面：拆完同批把引用改到含该节的分册，写法用 `文件名.md §N`（文件与节号紧邻）。
- 归不进任何槽位就不进 `docs/`；执行证据与实现史留在测试代码与 git。
- 活体就地改，冻结不回填（冻结区见 §二 末）。
- 活体 SPEC 只写当前成立的行为契约；变更史留在 git、ADR 或归档，不写进正文。
- 断言写成可机检形态：代码路径从顶层目录写全路径，符号写 `路径::符号`，节引用写 `SPEC-x.md §N`（文件与 § 紧邻）。
- 不写会腐的否定性事实；必须写时紧跟可执行锚点（测试名或 SPEC 节）。
- 判据存疑先只报不改；改阈值先改 §三 的规则表并写清代价，不静默放宽。

## 一、读：任务 → 最小读集

只读命中的那几份，读完即停；历史稿默认不读（§二 末）。大文件先看节标题，再按节读。

<!-- prettier-ignore -->
| 任务 | 必读 | 按需（命中才读） |
| --- | --- | --- |
| 第一次进仓 / 跨模块改动 / 架构问题 | `docs/specs/ARCHITECTURE.md` | 它指向的分册 |
| 改某模块行为 / 接口 | `docs/specs/SPEC-<模块>.md` | 关联 SPEC、`docs/decisions/` 命中项 |
| 改模块边界 / 新增 app 或插件 | `docs/specs/CAPABILITY-MAP.md` | `docs/specs/ARCHITECTURE.md`、相关 SPEC |
| 改质量底线 / 命令 / 阈值 | `CONSTRAINTS.md` | `docs/testing/CONSTRAINTS-HISTORY.md` |
| 写 / 改测试与验收 | `docs/testing/TESTING.md` | `docs/testing/TEST-CASES.md`、`ACCEPTANCE.md`、`PERF.md` |
| 翻某个决策的来历 | `docs/decisions/README.md` | 命中的 ADR |
| 接手进行中的工作 | `docs/planning/` 未完结计划 | `docs/reviews/` 当期评审 |
| 整理文档 / 改 doc-lint | 本文件 §规则 | `scripts/doc-lint.mjs` |

## 二、写：内容 → 槽位（唯一路由表）

<!-- prettier-ignore -->
| 槽位 | 收录 | 命名 | 生命周期 | 二级路由 |
| --- | --- | --- | --- | --- |
| `docs/specs/` | 现行行为契约、接口与数据边界、已知缺口 | `SPEC-<模块>.md` 母索引 / `SPEC-<模块>-<特性>.md` | 活体 | `specs/CAPABILITY-MAP.md` |
| `docs/decisions/` | 难逆、反直觉、有真权衡的决策 | `NNNN-slug.md` | 冻结，只追加 | `decisions/README.md` |
| `docs/planning/` | 在做的步骤拆分、验收方式 | `plan-<topic>.md` | 过程稿，完结归档 | — |
| `docs/reviews/` | 一次评审 / 审计的结论与证据 | `<date>-<topic>.md` | 冻结，不回填 | — |
| `docs/testing/` | 测试策略、用例目录、质量台账、性能基线 | `TESTING-<主题>.md` 等 | 策略活体；台账逐行比对 | `testing/TESTING.md` |

### 默认不读（冻结 / 过程稿）

`docs/planning/archive/`、`docs/testing/archive/` 与 `docs/reviews/` 的旧记录只在两种情况下打开：写新版要引用上一版口径；追溯口径何时改过。
它们是时间点事实，原文逐字不改；与之冲突的现行口径一律以 `docs/specs/` 为准。

### 归档与退役

- 计划做完：`status: archived`，移到 `docs/planning/archive/<年>-Q<季>/`，同批重算全部链接。
- 需求被取代：原稿原样归档，现行口径只写进 `docs/specs/`。
- 测试清单退役：整组标 `status: archived` 并移入 `docs/testing/archive/`，只读不回填。
- 槽位退役就清空并删表行，不留墓碑指针。

## 三、文档规则（doc-lint 阈值与编辑约束）

判定命令：`node scripts/doc-lint.mjs docs`；整理流程见 `.agents/skills/docs-curator/`。

<!-- prettier-ignore -->
| 规则 | 阈值 |
| --- | --- |
| 每篇 frontmatter | `type` + `status` 两个字段；取值见脚本的 `TYPES` 与 `STATUS` |
| 单篇体量 | ≤300 行、≤40KB |
| 正文单行 | ≤120 字符；>200 直接判 error |
| 表格 | ≤6 列，单元格 ≤80 字符 |
| 标题 | 恰好一个 H1，不跳级 |
| 元话语与模糊词 | 0 命中 |
| 相对链接 | 0 死链 |
| 索引自身 | ≤120 行；`type: index` 时生效 |
| 机器台账 | `CONSTRAINTS-HISTORY.md` 不判体量与行长 |
| 归档件 | `status: archived` 或 `archive/` 下不判体量与行长 |
| 模板目录 | `decisions/` 不判小节名与段落复用（ADR 固定五节） |
| 分册 | 按特性命名并登记在母索引；禁用 `-part-NN` 编号分册 |
| 母索引 | 正文 ≤60 行，只放分册表与入口说明；分册必须被母索引链接 |
| 节级指针 | `某文件.md §N` 的文件要存在且有编号 `N.` 的节；源码注释同查 |
| 槽位路由 | 本文件 §二 槽位表与 `docs/` 实有一级目录双向一致 |

### SPEC 内容约束（编辑审阅，doc-lint 只查骨架）

- **一篇一个能力。** 一份 SPEC 只覆盖一个可独立验收的能力或模块边界；超体量按能力拆，不按章节拼盘。
- **只写现在。** 用现在时写必须成立的行为；不写批次号（`M\d+`）、改版日期、实现记录、口径修正、被取代旧条款，也不写「覆盖上文」之类的新旧并存注记。
- **变更走 delta。** 已交付契约的变化先写独立 delta（目标、现状、新行为、验收、边界差异）；交付后并入现行 SPEC，并删除被取代的旧条款。历史需要保留时归 ADR 或 `planning/archive/`。
- **写契约，不抄实现。** 写用户可见行为、协议、字段、默认值、错误与边界；组件类名、Tailwind 类、图标名和逐控件样式不进模块 SPEC，确属统一 UI 规则时归 `SPEC-ui-*`。
- **项目级事实只写一份。** 命令、技术栈、目录、质量门禁、代码风格只在 `package.json`、`CONSTRAINTS.md`、架构文档、`docs/testing/` 等权威处维护；SPEC 需要时引用，不复抄清单。

## 四、一致性检查

```bash
node scripts/doc-lint.mjs docs
```

改完 `docs/` 下任何文档后跑一次；它同时校验槽位表双向一致：新增一级目录要在 §二 加行，删目录要删行。
