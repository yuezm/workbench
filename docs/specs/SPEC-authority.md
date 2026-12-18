---
type: spec
status: active
---

# Spec: authority（准入 · 授权 · 研判 · 注意力）

> Module id：`authority`。契约在 `packages/core/protocol/src/authority.ts`，纯函数在
> `packages/core/kernel/src/scopes/{admission,mandate,assess,attention}.ts`。
> 索引见 [CAPABILITY-MAP.md](./CAPABILITY-MAP.md)；总纲见 [ARCHITECTURE.md](./ARCHITECTURE.md)；本文是
> [SPEC-kernel.md](./SPEC-kernel.md) 的增补域，域内冲突以本文为准。
> 定位：**纯内核域**。无 IO、无时钟、无随机数、无网络、无产品名。
> 本文件只做分册导航；现行契约分散在下方各特性文件，改口径就地改对应分册。

## authority 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 概念与契约 | [SPEC-authority-概念与契约.md](./SPEC-authority-概念与契约.md) | Objective、命名纪律、概念、类型契约、函数、输入、事实 |
| 准入、授权与研判 | [SPEC-authority-准入授权与研判.md](./SPEC-authority-准入授权与研判.md) | 投影与视图、模式矩阵、准入表、授权周期、研判、提权、注意力 |
| 迁移与验证 | [SPEC-authority-迁移与验证.md](./SPEC-authority-迁移与验证.md) | 兼容与重建、约束预算、错误、测试、里程碑、不吸收的部分 |
