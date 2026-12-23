---
type: proposal
status: archived
change: task-fanout-baseline
capabilities: [task-fanout]
---

# Proposal: task-fanout 规格基线化

## 背景与目标

`task-fanout` 的行为说明、设计决策、数据库迁移、内核伪代码、测试清单与历史批次写在同一组文档里，
用户故事与验收标准混在实现叙述中，文档随代码路径和里程碑变化而腐烂。本次把同一能力重述为
可独立验收的行为需求，并把内部实现搬到架构文档；运行时行为不变。

## 变更内容

- 以 `R-TASK-FANOUT-001` 至 `R-TASK-FANOUT-008` 重述现行外部行为：回执派生、人工挂接、落点与派活、
  阶段开关与权限边界、模型文本只作资料、幂等与护栏、完成汇聚、看板与配置入口。
- 保留对外契约：`spawn[]` 五个字段及其限制、阶段三项配置、`tasks.byParent` 与可观察结果。
- 内部结构迁至 `docs/specs/ARCHITECTURE-任务派生与汇聚.md`：内核纯函数、事实与投影、持久化字段、调用链与限制。
- 删除规格里的设计决策清单、里程碑、兼容步骤、源码片段与测试清单；历史由 git 保留。

## 影响范围

- 现行规格：`docs/specs/SPEC-task-fanout-模型与协议.md` 重写；母索引移除实现分册并链接架构文档。
- 内部设计：新增 `docs/specs/ARCHITECTURE-任务派生与汇聚.md`；删除 `SPEC-task-fanout-实现与边界.md`。
- 代码引用：更新 `tests/renderer/src/apps/ai-workflow/model/sop-templates.test.ts` 的规格锚点注释。
- 验证：文档体检与相关单元测试；运行时没有行为变化。

## 非目标

- 不改任何内核、协议、宿主、客户端与测试断言的行为。
- 不处理其余尚未迁移的规格；它们的实现细节按后续变更逐篇迁移。
- 不为旧文档释放的新编号补历史别名；现行引用在本次一并改到新锚点。
