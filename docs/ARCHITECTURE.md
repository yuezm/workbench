---
type: explanation
status: active
---

# 架构：内核 + 插件（Workbench v2）

> 2026-11-04 设计稿。本文取代 `SPEC-ai-workflow.md` 中「目录与分层」部分；该文的阶段语义、终态归一、取消时序等**行为**仍是迁移基线，直到对应里程碑完成。
> 来源：卡兹克《开源我这折腾了 1 年的「Agent 自动化系统」》与其实现在 [`agent-autoloop`](https://github.com/KKKKhazix/agent-autoloop)。借的是结构，不是代码。
> 难回退的决策另见 [decisions/](decisions/)（内核纯化、事实只追加、传输单一入口）。

正文分册：

- [第 1 部分：一句话](./ARCHITECTURE-part-01.md)
- [第 2 部分：插件 · 数据 · 术语](./ARCHITECTURE-part-02.md)
