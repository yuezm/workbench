---
type: spec
status: active
---

# Spec: ai-workflow（个人 AI 工作流）

> Module id：`ai-workflow`。索引见 [CAPABILITY-MAP.md](./CAPABILITY-MAP.md)。依赖 `shell`。
> 本文件只做分册导航；现行契约在下方各分册，目标与范围见
> [SPEC-ai-workflow-目标与范围.md](./SPEC-ai-workflow-目标与范围.md)。

## ai-workflow 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 目标与范围 | [SPEC-ai-workflow-目标与范围.md](./SPEC-ai-workflow-目标与范围.md) | 目标、用户故事、范围 |
| 数据与接口 | [SPEC-ai-workflow-数据与接口.md](./SPEC-ai-workflow-数据与接口.md) | 数据模型（SQLite）、IPC 契约（三动词） |
| 柔性工作流 | [SPEC-ai-workflow-柔性工作流.md](./SPEC-ai-workflow-柔性工作流.md) | 阶段语义、出口与闸门、档位、阶段状态机 |
| 运行时 | [SPEC-ai-workflow-运行时.md](./SPEC-ai-workflow-运行时.md) | 运行时模型、执行配置、探测与检测、执行协议、终态归一、续接、调度 |
| 审批与通知 | [SPEC-ai-workflow-审批与通知.md](./SPEC-ai-workflow-审批与通知.md) | 审批与等待、通知分层、卡片出口与打扰收敛 |
| 界面 · 工作台与看板 | [SPEC-ai-workflow-界面-工作台与看板.md](./SPEC-ai-workflow-界面-工作台与看板.md) | 布局、视图与路由、工作区/工作流切换、看板、归档与导航 |
| 界面 · 任务详情 | [SPEC-ai-workflow-界面-任务详情.md](./SPEC-ai-workflow-界面-任务详情.md) | 任务说明、评审、执行信息、活动流、反馈与阶段动作 |
| 界面 · 线程详情 | [SPEC-ai-workflow-界面-线程详情.md](./SPEC-ai-workflow-界面-线程详情.md) | 任务树、笔记、线程信息、归档与删除 |
| 界面 · 设置 | [SPEC-ai-workflow-界面-设置.md](./SPEC-ai-workflow-界面-设置.md) | 配置栏目、清单与表单规则、用量、服务与显示顺序 |
