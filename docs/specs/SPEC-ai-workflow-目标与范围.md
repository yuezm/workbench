---
type: spec
status: active
---

# Spec: ai-workflow · 目标与范围

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 目标

在工作台内提供本地多阶段自动化闭环：配置运行时与智能体，用阶段和有向出口组成工作流，再用看板创建、推进和查看任务。人负责配置、拖拽决策与验收；智能体或脚本负责执行；内核负责流转、记账与派生状态。

## 范围

- 单机、本地优先：数据保存在本机 SQLite（`<dataDir>/ai-workflow.db`），业务表全部是事实投影，可从事实日志重建。
- 工作台只负责 AI 自动化任务，不提供聊天界面；内核保留的会话能力不进入本模块界面。
- 远端 Worker、多设备分发与多租户不在范围内。
- 运行协议通过执行器插件接入，新增协议不改内核与宿主，见 [SPEC-plugins](./SPEC-plugins.md)。
- 读写只经三动词（`dispatch` / `query` / `subscribe`）与 `window.workbench` 桥接，不新增具名 RPC。
