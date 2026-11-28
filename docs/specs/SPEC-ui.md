---
type: spec
status: active
---

# Spec: UI 设计规则（workbench）

> Module id：`ui`。索引见 [CAPABILITY-MAP.md](../CAPABILITY-MAP.md)。确认日期：2026-11-09。
> **基线是 shadcn/ui v4**（`new-york-v4` 风格，Radix 基座）：token 语义、组件 API、类名约定一律以上游为准。
> 本文件只记录两件事：**上游基线之上本项目的覆盖层（overlay）**，以及**为什么**。
> 机器事实来源是 `packages/client/shell/src/styles/global.css` 与 `scripts/check-ui-rules.mjs`；改 token 必须同步本文件。
> `pnpm verify:guards` 机器校验圆角、调色板外色值、玻璃拟态与对比度；`pnpm verify:guards` 校验本文件与 CONSTRAINTS 的门槛未被放松。

正文分册：

- [第 1 部分：1. 方向与分层](./SPEC-ui-part-01.md)
- [第 2 部分：5. 圆角刻度](./SPEC-ui-part-02.md)
