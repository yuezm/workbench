---
type: spec
status: active
---

# Spec: ai-workflow（个人AI工作流）

> **重构提示（2026-11-04）：** 目录结构与分层已由 [ARCHITECTURE](../ARCHITECTURE.md) 与 [SPEC-kernel](./SPEC-kernel.md)、
> [SPEC-plugins](./SPEC-plugins.md)、[SPEC-host](./SPEC-host.md) 取代；本文的行为规格（阶段语义、终态归一、取消时序、探测、聊天续接、迁移规则）仍是迁移基线，M5前逐条有效。

> Module id：`ai-workflow`。索引见 [CAPABILITY-MAP.md](../CAPABILITY-MAP.md)。依赖 `shell`。确认日期：2026-11-02；运行时章节 2026-11-03
> 重做为 v2。
>
> 本 Spec 为 MVP：**本地单机最小闭环**。远端 Worker 仅留架构位、不实现（见 Open Questions / Out of scope）。设计参考 Multica 的「本地 UI/状态 + 本机 CLI
> 执行」边界。
>
> 2026-11-03 运行时重做为 v2：运行时 = 执行环境实例 + 探测健康 + 事件流（见「运行时」）；旧 `command + 空格分隔 args + prompt_mode + 通用 spawn` 与「探测真跑一次
> prompt」已删除，不做兼容字段。2026-11-05（M3）：执行器改为插件，运行时用 `executorKey` 选插件。

正文分册：

- [第 1 部分：Objective](./SPEC-ai-workflow-part-01.md)
- [第 2 部分：柔性工作流（M19–M34）](./SPEC-ai-workflow-part-02.md)
- [第 3 部分：运行时（v2，2026-11-03 重做）（一）](./SPEC-ai-workflow-part-03.md)
- [第 4 部分：运行时（v2，2026-11-03 重做）（二）](./SPEC-ai-workflow-part-04.md)
- [第 5 部分：Testing Strategy](./SPEC-ai-workflow-part-05.md)
