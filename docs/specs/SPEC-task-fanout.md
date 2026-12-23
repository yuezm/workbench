---
type: spec
status: active
---

# Spec: task-fanout（任务派生与完成汇聚）

> Module id：`task-fanout`。内核扩展，依赖 `kernel` / `protocol` / `host`，不改 shell / preload 桥接形状。
> 关联：[ARCHITECTURE](./ARCHITECTURE.md)、[SPEC-kernel](./SPEC-kernel.md)、[SPEC-plugins](./SPEC-plugins.md)。
> 本文件只做分册导航；现行行为契约在下方行为规格中，内部实现单独放在架构文档。

## task-fanout 分册

<!-- prettier-ignore -->
| 特性 | 文档 | 覆盖 |
| --- | --- | --- |
| 行为契约 | [SPEC-task-fanout-模型与协议.md](./SPEC-task-fanout-模型与协议.md) | 目的、对外契约、需求 R-TASK-FANOUT-001–008 与验收场景 |
| 内部架构 | [architecture/task-fanout.md](../architecture/task-fanout.md) | 内核物化、幂等护栏、汇聚动作、数据与视图链路 |
