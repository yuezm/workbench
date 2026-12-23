---
type: explanation
status: active
---

# 架构：内核 + 插件（Workbench v2）

> 2026-11-04 设计稿。本文取代 `SPEC-ai-workflow.md` 中「目录与分层」部分；该文的阶段语义、终态归一、取消时序等**行为**仍是迁移基线，直到对应里程碑完成。
> 来源：卡兹克《开源我这折腾了 1 年的「Agent 自动化系统」》与其实现在 [`agent-autoloop`](https://github.com/KKKKhazix/agent-autoloop)。借的是结构，不是代码。
> 难回退的决策另见 [decisions/](../decisions/)（内核纯化、事实只追加、传输单一入口）。
> 模块索引见 [CAPABILITY-MAP.md](./CAPABILITY-MAP.md)。
> 本文件只做分册导航；按主题分四册，改架构口径就地改对应分册。

## 架构分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 内核与分层 | [ARCHITECTURE-内核与分层.md](./ARCHITECTURE-内核与分层.md) | 一句话、为什么这么切、分层、内核的四件事与四个机制 |
| 插件、宿主与运行链路 | [ARCHITECTURE-插件宿主与运行链路.md](./ARCHITECTURE-插件宿主与运行链路.md) | 四类插件与对象分层、宿主与客户端、一次运行、数据、关键决策 |
| 边界与验收 | [ARCHITECTURE-边界与验收.md](./ARCHITECTURE-边界与验收.md) | 边界守则、已冻结的契约细节、验收与度量、术语 |
| 任务派生与汇聚 | [ARCHITECTURE-任务派生与汇聚.md](./ARCHITECTURE-任务派生与汇聚.md) | 内核物化、幂等护栏、汇聚动作、数据与视图链路 |
