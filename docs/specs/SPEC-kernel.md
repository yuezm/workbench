---
type: spec
status: active
---

# Spec: kernel（内核）

> Module id：`kernel`。索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)；
> 总纲见 [ARCHITECTURE.md](../architecture/ARCHITECTURE.md)。
> 纯 TS 模块：无 IO、无时钟、无随机数、无网络、无产品名；不 import 宿主或插件实现。
> 本文件只做分册导航；改口径就地改对应分册。

## kernel 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 契约与输入 | [SPEC-kernel-契约与输入.md](./SPEC-kernel-契约与输入.md) | 派活单位、决策/投影函数、限制缺省、命令与宿主输入目录 |
| 事实目录 | [SPEC-kernel-事实目录.md](./SPEC-kernel-事实目录.md) | 全部事实类型、payload 与投影落点 |
| 流程与调度 | [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md) | 阶段与闸门语义、规则、Thread、租约/超时/重试调度 |
| 安全与重建 | [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md) | 审批与卡片、跳数熔断、指令数据分离、追溯、重建与错误码 |
