---
type: spec
status: active
---

# Spec: task-fanout（一个任务派生多个子任务）

> Module id：`task-fanout`。内核扩展（M8 候选），依赖 `kernel` / `protocol` / `host`，不改 shell / preload 桥接形状。
> 状态：**待评审**（本文件只做设计，不动代码；评审通过后再出 plan / tasks / 实现）。
> 关联：[ARCHITECTURE](./ARCHITECTURE.md)、[SPEC-kernel](./SPEC-kernel.md)（Thread / 派生任务 / 跳数）、
> [SPEC-plugins](./SPEC-plugins.md)（回执与执行约定）、
> [ai-workflow-research](../planning/archive/2026-Q4/ai-workflow-research.md)（Open Question 3）。
> 本文件只做分册导航；现行契约分散在下方各特性文件，改口径就地改对应分册。

## task-fanout 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 模型与协议 | [SPEC-task-fanout-模型与协议.md](./SPEC-task-fanout-模型与协议.md) | Objective、设计决策、谁决定拆不拆、数据模型、协议与校验 |
| 实现与边界 | [SPEC-task-fanout-实现与边界.md](./SPEC-task-fanout-实现与边界.md) | 内核决策、投影与宿主、UI、安全边界、迁移、测试、里程碑 |
