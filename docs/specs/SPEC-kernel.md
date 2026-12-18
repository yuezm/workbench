---
type: spec
status: active
---

# Spec: kernel（内核）

> Module id：`kernel`。索引见 [CAPABILITY-MAP.md](./CAPABILITY-MAP.md)。总纲见 [ARCHITECTURE.md](./ARCHITECTURE.md)。
> 定位：主进程内的纯 TS 模块。无 IO、无时钟、无随机数、无网络、无产品名。
> 本文件只做分册导航；现行契约分散在下方各特性文件，改口径就地改对应分册。

## kernel 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 契约与输入 | [SPEC-kernel-契约与输入.md](./SPEC-kernel-契约与输入.md) | Objective、派活单位、类型契约、函数、输入目录 |
| 事实目录 | [SPEC-kernel-事实目录.md](./SPEC-kernel-事实目录.md) | 全部事实类型与 payload |
| 流程与调度 | [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md) | 阶段语义、规则、Thread、调度 |
| 安全与重建 | [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md) | 审批、熔断、指令数据分离、追溯、重建、错误、测试 |
