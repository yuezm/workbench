---
type: spec
status: active
---

# Spec: review-handoff（评审结论 → 修复阶段的可寻址交接）

> Module id：`review-handoff`。内核 + 协议 + 投影扩展，复用宿主落盘，不改 shell / preload 桥接形状。
> 状态：**S1–S5 已实现（M14）**；实现口径与本文的偏离记在「闭环与边界」册文末「实现记录」。
> 关联：[ARCHITECTURE](./ARCHITECTURE.md)、[SPEC-kernel](./SPEC-kernel.md)（Thread / 闸门 / 打回 / 回执）、
> [SPEC-ai-workflow](./SPEC-ai-workflow.md)（阶段流转与闸门闭环）、[SPEC-host](./SPEC-host.md)（artifacts 落盘）、
> [SPEC-plugins](./SPEC-plugins.md)（回执与执行器能力）。
> 本文件只做分册导航；现行契约分散在下方各特性文件，改口径就地改对应分册。

## review-handoff 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 契约与数据 | [SPEC-review-handoff-契约与数据.md](./SPEC-review-handoff-契约与数据.md) | Objective、问题、设计决策、数据模型、定位规则、落盘、上下文段 |
| 闭环与边界 | [SPEC-review-handoff-闭环与边界.md](./SPEC-review-handoff-闭环与边界.md) | 逐条闭环、降级三档、安全边界、失败模式、测试、实现记录与口径修正 |
