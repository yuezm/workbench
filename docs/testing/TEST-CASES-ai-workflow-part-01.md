---
type: reference
status: active
---

# 测试用例目录：ai-workflow（工作流与执行）（TC-AIW-001 – TC-AIW-035）

> 返回 [TEST-CASES-ai-workflow.md](./TEST-CASES-ai-workflow.md)

## ai-workflow（工作流与执行） · 第一册

### TC-AIW-001

- **SPEC 规则**：三种 `entry_mode` 的进入效果（none/agent/user）

- **层级**：单元

- **测试位置**：`kernel/workflow/stage-machine.test.ts`

### TC-AIW-002

- **SPEC 规则**：默认目标解析：完成后下一阶段/终端完成；打回未配置（不指定）原地不动

- **层级**：单元

- **测试位置**：`kernel/workflow/stage-machine.test.ts`

### TC-AIW-003

- **SPEC 规则**：事件转移：RUN_SUCCEEDED / RUN_FAILED；手动 MOVE_TO / COMPLETE

- **层级**：单元

- **测试位置**：`kernel/workflow/stage-machine.test.ts`

### TC-AIW-004

- **SPEC 规则**：建表 12 张（9 张投影 + facts/projection_meta/process_registry）、WAL/完整性检查/外键开启、schema 幂等、旧库 `runs` 物理升级

- **层级**：单元

- **测试位置**：`host/db.test.ts`

### TC-AIW-005

- **SPEC 规则**：repository CRUD、唯一/外键/级联、被引用删除拒绝、阶段回挂；运行时 v2 字段（可空模型/推理强度、启用开关）

- **层级**：单元

- **测试位置**：`host/store/views.test.ts` + `host/store/import.test.ts`

### TC-AIW-006

- **SPEC 规则**：阶段目标下标校验（越界/自指）、agent 阶段必须选智能体

- **层级**：单元

- **测试位置**：`host/commands.test.ts` + `kernel/workflow/stage-validation.test.ts`

### TC-AIW-007

- **SPEC 规则**：任务创建可指定起始阶段；拖拽落点进入阶段；拖到「已完成」；有活跃 run（queued/running）时拒绝拖动/完成

- **层级**：契约

- **测试位置**：`host/commands.test.ts`

### TC-AIW-008

- **SPEC 规则**：scheduler：run.claim 领取 FIFO/运行时并发窗口、心跳续租、成功推进、失败退回、取消不推进阶段、超时/退避/abandoned、租约过期回收

- **层级**：单元

- **测试位置**：`host/scheduler.test.ts` + `kernel/decide.run.test.ts`

### TC-AIW-009

- **SPEC 规则**：协议后端：JSONL 帧解析（ready/session/text/thinking/tool_call/tool_result/usage/result/protocol_error）、
  `v`/`request_id` 校验、非 JSON 行忽略、usage 累加、终态归一（含 `run_failed`）

- **层级**：单元

- **测试位置**：`plugins/executors/dsh/dsh.test.ts`

### TC-AIW-010

- **SPEC 规则**：视图与订阅契约：`runtimes.*`（含 probe/statuses/models）、`runs.events`、`subscribe` 的事实批次与聊天流、退订

- **层级**：契约

- **测试位置**：`protocol/views.test.ts` + `renderer/src/shared/bridge.test.ts`

### TC-AIW-011

- **SPEC 规则**：页面全流程与各错误分支（加载/拖拽/完成/创建/保存/运行记录）

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/AiWorkflowPage.test.tsx`

### TC-AIW-012

- **SPEC 规则**：组件交互：看板拖放、卡片可拖性、起始阶段选择、编辑器与管理面板

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/*.test.tsx`

### TC-AIW-013

- **SPEC 规则**：架构边界：renderer 禁 `apps/server` / Node 内置、server 禁 import renderer

- **层级**：静态

- **测试位置**：ESLint `no-restricted-imports`（见 CONSTRAINTS.md）+ `tests/architecture.test.ts`

### TC-AIW-014

- **SPEC 规则**：运行时探测：`--probe` 帧 + `--version`（15s）；ready 需 `v=1`/`protocol_version=1`/`runtime=dsh`；启动失败/超时（60s）
  /非零退出/无帧/版本不兼容均 unavailable 并写 lastProbe；不产生 run

- **层级**：单元

- **测试位置**：`plugins/executors/dsh/dsh.test.ts`

### TC-AIW-015

- **SPEC 规则**：运行时页：健康 pill（可用/不可用/未检测）、CLI 版本/负载/路径、测试按钮 pending/成功/失败、行间独立

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/RuntimeManager.test.tsx` +
  `renderer/src/apps/ai-workflow/components/RuntimeStatusBadge.test.tsx`

### TC-AIW-016

- **SPEC 规则**：聊天投影持久化：会话顺序（updated_at）、消息顺序（created_at/rowid）、级联删除、`session_id` 落库、旧聊天表迁移为 `snapshot.imported`

- **层级**：单元

- **测试位置**：`host/store/views.test.ts` + `host/store/import.test.ts` + `host/chat.test.ts`

### TC-AIW-017

- **SPEC 规则**：聊天执行（`purpose='chat'`）：`resume_session_id` 续接（只发新消息）、`resume_rejected` 用完整历史重试一次、事件→`run.frames`→end、
  失败/取消、同对话并发拒绝、崩溃中断落错误消息

- **层级**：单元

- **测试位置**：`host/chat.test.ts` + `kernel/decide.chat.test.ts` + `host/reconcile.test.ts`

### TC-AIW-018

- **SPEC 规则**：IPC 路由：参数透传、写操作触发 changed、`create` 探测失败不落库、`update` 保存后重探、`probe` 写回 lastProbe、`detect` 只读不发 changed、
  `statuses` 补零、`models` 失败抛错、chat 缺失报错

- **层级**：契约

- **测试位置**：`host/commands.test.ts`

### TC-AIW-019

- **SPEC 规则**：工作台只有任务一栏：侧栏是项目 + 工作流、内容区是看板，没有会话清单与消息输入；设置视图无工作台栏目

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/AiWorkflowPage.test.tsx`

### TC-AIW-024

- **SPEC 规则**：取消与进程树：cancel 帧 → 3s 宽限 → SIGTERM → 2s → SIGKILL；Windows `taskkill /T /F`；超时走同一终止流程并归类 `timeout`

- **层级**：单元

- **测试位置**：`plugins/executors/dsh/dsh.test.ts` + `host/process.test.ts`

### TC-AIW-025

- **SPEC 规则**：模型目录：`--list-models` 帧投影（id/label/provider/default/thinkingLevels/defaultThinkingLevel）；空目录/超时/启动失败抛错

- **层级**：单元

- **测试位置**：`plugins/executors/dsh/dsh.test.ts` + `host/commands.test.ts`

### TC-AIW-026

- **SPEC 规则**：旧库兼容（M2）：`runs` 表物理升级/数据与事件保留/幂等/坏状态回滚；旧聊天表迁移为 `snapshot.imported` 后删除；投影指纹重建

- **层级**：单元

- **测试位置**：`host/db.test.ts` + `host/store/import.test.ts`

### TC-AIW-027

- **SPEC 规则**：运行记录与事件流：`runs`/`run_events` 由事实投影、`(run_id,seq)` 全局单调、帧批量分包、重建等价、`runs.events` 按 seq、output=text 汇总

- **层级**：单元

- **测试位置**：`host/store/runs-projection.test.ts` + `host/scheduler.test.ts`

### TC-AIW-028

- **SPEC 规则**：RuntimeDialog：命令/profile/权限模式/模型/推理强度/工作目录/并发/启用字段，模型下拉与手填，校验失败留在弹窗

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/RuntimeDialog.test.tsx`

### TC-AIW-029

- **SPEC 规则**：TaskActivity：运行与反馈混排、事件流渲染（text/thinking/tool 折叠）、随 `run.events` 失效重取、errorCode 文案、用量/退出码/耗时

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/TaskActivity.test.tsx`

### TC-AIW-030

- **SPEC 规则**：AgentDialog：运行时下拉展示健康状态，不可用运行时禁用并提示

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/AgentDialog.test.tsx`

### TC-AIW-031

- **SPEC 规则**：首阶段 RUN_FAILED 打回原地：保持原阶段且 effects 为空（不重建 run、不无限重试）

- **层级**：单元

- **测试位置**：`kernel/workflow/stage-machine.test.ts`

### TC-AIW-032

- **SPEC 规则**：「执行中」派生：agent 阶段失败后无活跃 run，卡片可拖到其它阶段重试、也可拖到「已完成」

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/TaskCard.test.tsx`

### TC-AIW-033

- **SPEC 规则**：有活跃 run（queued 或 running）时 `moveToStage`/`complete` 均拒绝，报错文案可读

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/TaskCard.test.tsx` + `host/commands.test.ts`

### TC-AIW-034

- **SPEC 规则**：run 黄金决策（M2）：run.claim 容量/FIFO/notBefore、租约与心跳、迟到/重复回执丢弃、终态归一、退避与 abandoned、超时、取消、host_settled

- **层级**：单元

- **测试位置**：`kernel/decide.run.test.ts`

### TC-AIW-035

- **SPEC 规则**：调度与帧（M2）：并发窗口、执行器回执、帧按 16ms/500 批量入账、全局 seq、取消宽限/强杀/兜底、退出 cancelAll

- **层级**：单元

- **测试位置**：`host/scheduler.test.ts` + `host/cancel.test.ts`
