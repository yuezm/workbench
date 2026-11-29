---
type: spec
status: active
---

# Spec: task-fanout（一个任务派生多个子任务）

> Module id：`task-fanout`。内核扩展（M8 候选），依赖 `kernel` / `protocol` / `host`，不改 shell / preload 桥接形状。
> 状态：**待评审**（本文件只做设计，不动代码；评审通过后再出 plan / tasks / 实现）。
> 关联：[ARCHITECTURE](../ARCHITECTURE.md)、[SPEC-kernel](./SPEC-kernel.md)（Thread / 派生任务 / 跳数）、
> [SPEC-plugins](./SPEC-plugins.md)（回执与执行约定）、
> [ai-workflow-research](../planning/archive/2026-Q4/ai-workflow-research.md)（Open Question 3）。

正文分册：

- [第 1 部分：Objective](./SPEC-task-fanout-part-01.md)
- [第 2 部分：内核决策（`kernel/decide.ts` + 新 `kernel/spawn.ts`）](./SPEC-task-fanout-part-02.md)
