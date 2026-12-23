---
type: spec
status: active
---

# Spec: thread-topics（话题与跨工作流派单）

> Module id：`thread-topics`。关联 [SPEC-ai-workflow-柔性工作流](./SPEC-ai-workflow-柔性工作流.md)、
> [SPEC-ai-workflow-界面-线程详情](./SPEC-ai-workflow-界面-线程详情.md)、[SPEC-kernel](./SPEC-kernel.md)。

## 模型与话题策略

话题（`Thread`）承载一次入口或需求的全生命周期，任务（`Task`）承载一条工作流工单。跨工作流派单默认落回来源任务的话题，让同一需求跨工作流的链路出现在同一线程里。

- `StageHandoff.thread` 取 `'inherit' | 'new'`，缺省 `'inherit'`（归一与投影共用同一缺省值，`sameHandoffs` 比较该字段——只改话题策略也产
  `stage.updated`；非法枚举值在协议校验拒收）。
- `inherit`：派单任务复用来源任务 `threadId`，不新开线程；来源任务 `threadId` 为 `null` 或对应线程不存在时退化为新开线程。
- `new`：新开 `source='handoff'`、`externalRef=null` 的线程。两种策略下新任务都写 `origin='handoff'` 与 `handoffFromTaskId` /
  `handoffFromStageId` / `handoffFromRunId`，`parentTaskId` 恒为 `null`（独立工单，不进父子进度与 rollup）。
- 派单任务在同一决策里并入目标线程 `taskIds` 与根任务集合（`rootTaskIds` 只收非派生挂接的根）：因为 `parentTaskId` 为空，派单任务在该话题里是新的根任务、在线程页顶层平级展示，
  不缩进在来源任务下。算来源线程是否全部结束时，同批新建的任务一并计入，避免刚派单就被误判全完成而归档。

## 上下文与调度边界

- **跨工作流笔记裁剪**：当前任务的工作流与线程内其它任一任务的工作流不同时，线程上下文「笔记」段只注入 `author='owner'` 的笔记（人给的资料），有智能体笔记被裁掉时段尾补一行计数说明（「跨流程：智能体笔记 N
  条未注入，只带人给的资料」）。判断把同批刚创建的派单任务计入，派单产物的第一轮提示词即生效；无用户配置项。任务索引、最近一轮产出与来源工单段照常注入。
- **事件复用**：同一线程绑定入口复用任务时只匹配同工作流内活动且 `origin !== 'handoff'` 的任务，避免外部入口再来消息给派单卡额外排 run。
- **并发与归档**：线程并发沿用 `thread.concurrency`（默认 1），等待人工（`waiting`）的 run 不占并发位。同话题内任务全部完成才自动归档线程。

## 界面

- 阶段编辑器的每条派单行提供「话题」下拉：沿用来源话题（`inherit`）/ 新开话题（`new`），保存后随 `workflow.update` 落库。
- 线程跨多个工作流时，线程详情任务行显示所属工作流徽标；单流程线程不挂重复徽标。派单任务与来源任务各自独立成行，以标题和来源徽标区分。
- 删除线程的确认写明跨工作流的工单会一并删除；执行后线程内所有任务、运行记录与落盘归档一并删除，线程内有活跃 run 时内核拒绝。
