---
type: explanation
status: active
---

# 架构：内核 + 插件（Workbench）

> 难逆决策另见 [docs/decisions/](../decisions/)（内核纯化、事实只追加、传输单一入口）；模块索引见 [CAPABILITY-MAP.md](./CAPABILITY-MAP.md)，
> 术语表见 [GLOSSARY.md](../../GLOSSARY.md)。
> 本文件只做分册导航；改架构口径就地改对应分册。编码边界规则见 [RULE-coding.md](../rules/RULE-coding.md)。

## 架构分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 内核与分层 | [ARCHITECTURE-内核与分层.md](./ARCHITECTURE-内核与分层.md) | 分层图、依赖方向、内核职责、线程、准入授权与研判、规模与性能预算 |
| 插件、宿主与运行链路 | [ARCHITECTURE-插件宿主与运行链路.md](./ARCHITECTURE-插件宿主与运行链路.md) | 四类插件、对象分层、宿主与客户端、一次运行链路、存储 |
| 任务派生与汇聚 | [ARCHITECTURE-任务派生与汇聚.md](./ARCHITECTURE-任务派生与汇聚.md) | 子任务派生、汇聚动作与幂等护栏的内部链路 |
