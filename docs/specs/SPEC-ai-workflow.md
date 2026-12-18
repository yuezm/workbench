---
type: spec
status: active
---

# Spec: ai-workflow（个人AI工作流）

> **重构提示（2026-11-04）：** 目录结构与分层已由 [ARCHITECTURE](./ARCHITECTURE.md) 与 [SPEC-kernel](./SPEC-kernel.md)、
> [SPEC-plugins](./SPEC-plugins.md)、[SPEC-host](./SPEC-host.md) 取代；本文的行为规格（阶段语义、终态归一、取消时序、探测、聊天续接、迁移规则）仍是迁移基线，M5前逐条有效。

> Module id：`ai-workflow`。索引见 [CAPABILITY-MAP.md](./CAPABILITY-MAP.md)。依赖 `shell`。确认日期：2026-11-02；运行时章节 2026-11-03
> 重做为 v2。
>
> 本 Spec 为 MVP：**本地单机最小闭环**。远端 Worker 仅留架构位、不实现（见 Open Questions / Out of scope）。设计参考 Multica 的「本地 UI/状态 + 本机 CLI
> 执行」边界。
>
> 2026-11-03 运行时重做为 v2：运行时 = 执行环境实例 + 探测健康 + 事件流（见「运行时」）；旧 `command + 空格分隔 args + prompt_mode + 通用 spawn` 与「探测真跑一次
> prompt」已删除，不做兼容字段。2026-11-05（M3）：执行器改为插件，运行时用 `executorKey` 选插件。
>
> 本文件只做分册导航；现行契约分散在下方各特性文件，改口径就地改对应分册。

## ai-workflow 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 目标与界面 | [SPEC-ai-workflow-目标与界面.md](./SPEC-ai-workflow-目标与界面.md) | Objective、界面结构、Tech Stack、Commands |
| 数据与接口 | [SPEC-ai-workflow-数据与接口.md](./SPEC-ai-workflow-数据与接口.md) | 数据模型（SQLite）、IPC 契约（三动词） |
| 柔性工作流 | [SPEC-ai-workflow-柔性工作流.md](./SPEC-ai-workflow-柔性工作流.md) | 柔性工作流、档位（M58）、阶段状态机 |
| 运行时 | [SPEC-ai-workflow-运行时.md](./SPEC-ai-workflow-运行时.md) | 运行时模型、执行配置、探测与检测、执行协议、终态归一、续接、调度 |
| 审批与通知 | [SPEC-ai-workflow-审批与通知.md](./SPEC-ai-workflow-审批与通知.md) | 审批与等待、通知分层、卡片出口与打扰收敛 |
| 质量与边界 | [SPEC-ai-workflow-质量与边界.md](./SPEC-ai-workflow-质量与边界.md) | 测试策略、边界、成功标准、Out of scope、未决问题、Code Style |
