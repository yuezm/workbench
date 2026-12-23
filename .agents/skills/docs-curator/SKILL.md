---
name: docs-curator
description: 检查并调整项目文档的结构与冗余：跑零依赖体检器，按风险分级修复（机械修复直接做、内容瘦身逐篇做、目录搬迁先问），交前后对比。当用户说"文档乱了/太啰嗦/整理文档/检查文档/归档一下"，或新增、归档文档后要验证结构时用。
---

# /docs-curator

## 判定器

```bash
node scripts/doc-lint.mjs docs          # 人读摘要
node scripts/doc-lint.mjs docs --json    # 全量明细
```

任何 error 或 warn 都会非零退出：目标是把全库清到 `error 0 / warn 0`，「与基线一样」不算达标。
每条 finding 带 `rule`，按 rule 决定手法，不要凭感觉改。规则与阈值的唯一真相源是
`docs/rules/RULE-docs.md`「体检阈值」表（不在 `docs/AGENTS.md`，那里只放读/写槽位路由）。

## 三档处理

先按 rule 归类，再按档执行。**不准跳档**：机械档没清零就做内容档，等于在错的骨架上刷墙。

### 第 1 档 机械修复（直接做，无需确认）

| rule | 手法 |
| ---- | ---- |
| `fm-missing` / `fm-field-missing` / `fm-type-invalid` / `fm-status-invalid` | 补或修正 `type` / `status`：`specs/`→`spec`、`architecture/`→`explanation`、`rules/`→`reference`、`decisions/ADR-*`→`adr`、`decisions/DECISIONS.md` 与母索引→`index`、`changes/`→模板里的类型。不写 `owner` / `updated` |
| `link-broken` | 相对路径按当前文件位置重算；目标已删除则先查 `git log` 确认内容去向（如已并入母索引或其它槽位），改指新位置；不要保留"文件已移除"墓碑 |
| `h1-multi` / `h1-missing` | 多余 H1 降级为 H2；补缺失 H1 |
| `heading-jump` | 补中间层级，不硬跳 h2→h4 |
| `archive-misplaced` | `archived` 或 `type: history` 出现在活体目录：优先按「不建改造史」把有效契约并回对应 SPEC 后删文件；确属完结计划过程稿才移入对应目录的 `archive/`。不许照 `CONSTRAINTS-HISTORY.md` 的样子新建 history 件 |
| `archive-mismatch` | `archive/` 下不许 `status: active`；若仍是现行口径，移回槽位并改回 `active` |
| `slot-name-invalid` | 按 `doc-rules.json` `slotFilePatterns` 改名或移回正确槽位（如 `docs/rules/` 只准 `RULE-*.md`，ADR 为 `ADR-<主题>.md`（不带数字编号），`docs/` 下禁建 `README.md`），同批修全部相对链接与节级指针 |
| `index-missing` / `index-too-long` | 建或瘦身 `docs/AGENTS.md`，只放读/写槽位路由与入口指针 |
| `slot-routing-missing` / `slot-routing-empty` / `slot-unregistered` / `slot-missing` | 对齐 `docs/AGENTS.md` §二第一列 `docs/<槽位>/` 与 `docs/` 实有一级目录；不留空壳目录 |

### 第 2 档 内容瘦身（逐篇做，一篇一个可回滚改动；不自行 git commit）

| rule | 手法 |
| ---- | ---- |
| `cell-too-long` | 长句从表格摘出改为短句或列表，表格单元格只放键，不放整段 |
| `line-too-long` | 按分句拆行，一行一个断言（≤120 字符）；补缩进续行或子列表 |
| `size-lines` / `size-bytes` | 超 300 行按特性拆册为 `<family>-<主题>.md`（禁用 `-part-NN`），母文件只留分册表并链接全部分册，分册开头链接回母文件 |
| `part-numbered` / `part-too-small` / `split-mother-missing` / `split-unlisted` | 去掉 `-part-NN` 按特性重命名；建母索引或在母索引分册表补齐链接；过碎分册合并回母文件或相邻分册 |
| `mother-index-long` | 母索引只留入口说明与分册链接表，具体条款下沉到对应分册 |
| `table-too-wide` | 宽表转键值列表（`- 字段：值`） |
| `heading-duplicate` | 同义 H2 只在一个文件保留，其他文件改成链接（先确认不是同一事实的不同侧面） |
| `dup-paragraph` | 找主副本（契约→SPEC、纪律→RULE、结构→ARCHITECTURE），其余改链接 |
| `meta-talk` / `vague-word` | 删元话语；模糊词改成确定条件（如触发时机、前置状态），或链接 SPEC / 阈值表中的既有数字——禁止自己编一个 "p95 < 200ms" 塞进去 |

SPEC / ARCHITECTURE / RULE 职责混写（`doc-lint` 覆盖不全，按 `RULE-docs.md` 审）：

| 症状 | 手法 |
| ---- | ---- |
| `spec-history`：批次号、改版日期、实现记录、新旧并存注记 | 删除变更史，正文改写成当前成立的单一说法；决策来历归 ADR，过程历史归 git log |
| `spec-implementation-detail`：源码路径、SQL 表、内部函数名、组件类名与 Tailwind 类 | 行为结论留 SPEC，源码路径与调用链迁 `architecture/`，组件与类名纪律迁 `RULE-ui.md` |
| `spec-duplicated-project-facts`：命令、质量门禁、目录的抄录 | 只留指针指向 `package.json`、`CONSTRAINTS.md` 或 `docs/testing/` |
| `arch-copies-value`：架构文档抄录 SPEC 的时长或默认数值 | 删掉数值改链对应 SPEC；仅内部工程预算/性能节（H2 含「预算」「性能」）可保留预算数字 |

改写前以代码、测试与运行事实核对旧条款；无法确认的规则只报不改。
瘦身时不许删非重复的阈值数字、命令、边界条件、失败表现与字段名；可删的只有重复句、元话语、变更史、被取代的旧条款与别处的抄录。

### 第 3 档 需要人决策（先问再做）

只在这三种情况下停：

1. **跨目录搬迁或槽位目录增删**：改动会波及 `docs/AGENTS.md` §二、`doc-rules.json`、`scripts/doc-lint.mjs`、代码注释与测试。
2. **合并两篇内容有冲突的文档**：谁对谁错需要业务判断（例如两份 SPEC 排序键或超时状态口径不一致，只报不改）。
3. **删除整篇现行文档**：内容可能还有引用价值（新规则下「改造历史」文件除外，按 `archive-misplaced` 处理）。

问法固定：给出"改什么、影响几个文件、回滚方式"，不要给开放式选项。

## 执行顺序

1. 跑 `--json` 存基线到 `.scratch/lint-before.json`。
2. 第 1 档全部做完，复跑，确认结构类 rule 清零。
3. 第 2 档按 error 数排序逐篇做；每篇做完复跑该文件相关 rule。
4. 第 3 档列出来给人，不动手。
5. 收尾：复跑全量到 `error 0 / warn 0`，出前后对比表（error/warn/按 rule 计数、死链数）。

## 硬约束

- 不为过闸放松阈值。`floor-guard` 守着 `RULE-docs.md` 阈值表、`doc-lint` BUDGET 与 error 规则 id、`doc-rules.json` 槽位规则，改松会直接被拦。
- 不在同一提交里同时做"搬家"和"重写"；不自行执行 git commit。
- 移动或改名文件必须同批修链接与 `文件名.md §N` 指针，否则等于制造死链。
- 判据存疑时先只报不改：宁可留一条 error，不要改错一条事实。
