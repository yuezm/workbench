---
type: spec
status: active
---

# Spec: authority（准入 · 授权 · 研判 · 注意力）

> Module id：`authority`。契约在 `packages/core/protocol/src/authority.ts`，纯函数在
> `packages/core/kernel/src/scopes/{admission,mandate,assess,attention}.ts`。
> 索引见 [CAPABILITY-MAP.md](../CAPABILITY-MAP.md)；总纲见 [ARCHITECTURE.md](../ARCHITECTURE.md)；本文是
> [SPEC-kernel.md](./SPEC-kernel.md) 的增补域，域内冲突以本文为准。
> 定位：**纯内核域**。无 IO、无时钟、无随机数、无网络、无产品名。

正文分册：

- [第 1 部分：Objective](./SPEC-authority-part-01.md)
- [第 2 部分：投影](./SPEC-authority-part-02.md)
- [第 3 部分：测试](./SPEC-authority-part-03.md)
