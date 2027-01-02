---
type: spec
status: active
---

# Spec: ai-workflow（个人 AI 工作流）

> Module id：`ai-workflow`。索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)，
> 总纲见 [ARCHITECTURE.md](../architecture/ARCHITECTURE.md)，术语口径见 [GLOSSARY.md](../../GLOSSARY.md)。
> 本文件为母索引，目标与范围见下，其余契约按分册阅读，分册开头均链接回本文件。

## 分册

- [SPEC-ai-workflow-数据与接口.md](./SPEC-ai-workflow-数据与接口.md)：实体契约与三动词读写映射
- [SPEC-ai-workflow-柔性工作流.md](./SPEC-ai-workflow-柔性工作流.md)：阶段、出口、闸门、派单与档位
- [SPEC-ai-workflow-运行时.md](./SPEC-ai-workflow-运行时.md)：连接、执行配置、探测、协议与终态归一
- [SPEC-ai-workflow-审批与通知.md](./SPEC-ai-workflow-审批与通知.md)：审批入口摘要、界面落点、通知分层
- [SPEC-ai-workflow-界面.md](./SPEC-ai-workflow-界面.md)：工作台与看板、任务详情、线程详情与设置界面
- [SPEC-ai-workflow-工作流画布.md](./SPEC-ai-workflow-工作流画布.md)：工作流画布的页面、卡片、出口连线与草稿保存

## 目标与范围

在工作台内提供本地多阶段自动化闭环：配置运行时与智能体，用阶段和有向出口组成工作流，再用看板创建、推进和查看任务。人负责配置、拖拽决策与验收；智能体或脚本负责执行；内核负责流转、记账与派生状态。

- 单机、本地优先：数据保存在本机 SQLite，业务视图全部是事实投影，可从事实日志重建。
- 工作台只负责 AI 自动化任务，不提供聊天界面；内核保留的聊天对话（`chat.*`）能力不进入本模块界面。
- 远端 Worker、多设备分发与多租户不在范围内。
- 运行协议通过执行器插件接入，新增协议不改内核与宿主，见 [SPEC-plugins.md](./SPEC-plugins.md)。
- 读写只经 bridge/客户端三动词（`dispatch` / `query` / `subscribe`）与 `window.workbench` 桥接，不新增具名 RPC；
  对应 HTTP 传输端点为 `POST /api/dispatch`、`POST /api/query` 与 `GET /api/events`（SSE），见
  [SPEC-server.md](./SPEC-server.md)「HTTP 契约」。

## 关联契约

跨模块契约见以下文件，本模块分册不重复维护：

- [SPEC-authority.md](./SPEC-authority.md)：权限、准入与提权边界
- [SPEC-task-fanout.md](./SPEC-task-fanout.md)：子任务派生与汇聚
- [SPEC-review-handoff.md](./SPEC-review-handoff.md)：评审报告与待修复清单交接
- [SPEC-thread-topics.md](./SPEC-thread-topics.md)：线程（界面称话题）与跨工作流派单
