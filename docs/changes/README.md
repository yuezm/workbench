---
type: how-to
status: active
---

# 变更流程（Spec-Driven Development）

> 现行行为以 [docs/specs](../specs/CAPABILITY-MAP.md) 为准；在途变更放在 `docs/changes/<change-id>/`，
> 描述尚未交付的拟议行为。运行时期与分层遵循 [ARCHITECTURE.md](../specs/ARCHITECTURE.md)。

## 变更目录

目录名是小写 kebab-case 的 `<change-id>`，创建后不改名；一个变更只解决一件事。

```text
docs/changes/<change-id>/
  proposal.md                 为什么改、改什么、影响哪些能力、不做什么
  specs/<现行规格文件名>.md    规格 delta；可多篇，文件名与目标现行规格一致
  design.md                   技术设计；纯行为或文档变更可省
  tasks.md                    实施任务与验证方式
```

- `proposal.md` 与 `tasks.md` 必须有；行为或外部契约变化必须有 `specs/` delta。
- 变更开始时复制 [文稿模板](../templates/change/proposal.md)、[delta 模板](../templates/change/spec-delta.md)、
  [设计模板](../templates/change/design.md) 或 [任务模板](../templates/change/tasks.md)。
- 活体规格模板见 [spec.md](../templates/spec.md)，内部设计模板见 [architecture.md](../templates/architecture.md)。

## 变更生命周期

1. **提案**：写清问题、目标、受影响能力与非目标；列出会被修改的现行需求或说明是新增能力。
   提案与规格 delta 经人确认后才进入实现，评审意见改在变更目录里。
2. **写 delta**：只写需求级差异，不改活体规格去预告未来行为；交付前活体规格仍描述当前系统。
   每条需求有稳定编号 `R-<CAPABILITY>-NNN` 与至少一个可观察的验收场景。
3. **设计与拆任务**：实现方案有取舍时写 `design.md`；`tasks.md` 每条任务写验收与验证方式，
   按依赖排序，小到一次能完成并验证。
4. **实现与验证**：实现前先在变更目录落定规格；任务完成时改 `[x]`。验证记录实际命令与结果，
   不用口头判断替代。
5. **合并**：验证通过后，把 delta 手工并入 `target` 指向的现行规格，再更新受影响的架构文档；
   需要长期保留的取舍写 ADR。
6. **归档**：确认 `tasks.md` 全部勾选，把整个变更目录移到 `docs/changes/archive/<change-id>/`，
   所有文稿 `status` 改为 `archived`。归档件只读，后续变化另开变更。

## Delta 写法

delta 的 frontmatter 用 `target` 指向唯一现行规格，路径相对仓库根：

```yaml
---
type: delta
status: active
target: docs/specs/SPEC-<能力>.md
---
```

只用三种二级标题，只有实际发生的操作才保留：

| 小节                       | 用途         | 合并动作                                     |
| -------------------------- | ------------ | -------------------------------------------- |
| `## ADDED Requirements`    | 新增需求     | 把需求小节追加到活体 `## Requirements`       |
| `## MODIFIED Requirements` | 改变既有需求 | 用新小节整段替换同编号的旧小节               |
| `## REMOVED Requirements`  | 删除需求     | 删除同编号旧小节；写一行 `- **Reason**: ...` |

- 新增与修改的需求写成 `### R-<CAPABILITY>-NNN <标题>`，能力前缀全大写并用连字符分词，
  末尾三位序号递增且不复用；删除只保留编号、标题与 Reason。
- `MODIFIED` 写完整的替换文本，不写行内 diff；同一 delta 不重复写同一编号。
- 每个新增或修改的需求至少有一个 `#### Scenario: <场景名>`，场景含 `**Given**`、`**When**`、
  `**Then**`，只陈述可观察结果。

```markdown
### R-TASK-FANOUT-001 回执声明直接子任务

Agent 运行回执可以带 `spawn` 清单；每个有效条目必须生成一个独立的看板子任务。

#### Scenario: 一次运行拆出子任务

- **Given** 任务 T 正由 Agent 执行
- **When** 回执声明两个有效的 spawn 条目
- **Then** 看板上出现 T 的两个直接子任务
```

## 规格与实现的边界

- 活体规格写目的、角色、外部可观察行为、协议字段、默认值、错误码与边界；不写内部函数、类名、
  源码路径、SQL 表结构、源码片段、测试文件清单、批次号与里程碑。
- 内部结构、数据流、状态变化与实现约束归 `docs/specs/ARCHITECTURE-*.md`（或变更内临时的 `design.md`）；
  变更交付时把仍然成立的内部设计并入架构文档。
- 测试策略与用例目录归 `docs/testing/`；难逆且有真取舍的决策归 `docs/decisions/`；
  实施证据留在测试代码、命令输出与 git。

## 一致性与示例

- 体检命令：`node scripts/doc-lint.mjs docs`。它校验变更必需文件、delta 目标与操作小节、
  需求编号、场景结构、归档位置与归档任务的勾选状态。
- 完整走过一遍的基线试点见
  [task-fanout 变更归档](./archive/task-fanout-baseline/proposal.md) 与
  [现行 task-fanout 规格](../specs/SPEC-task-fanout-模型与协议.md)。
