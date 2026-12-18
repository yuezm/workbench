---
type: reference
status: archived
---

# 测试用例目录：ai-workflow（工作流与执行）（TC-AIW-036 – TC-AIW-064）

> 返回 [TEST-CASES-ai-workflow.md](./TEST-CASES-ai-workflow.md)

## ai-workflow（工作流与执行） · 第二册

### TC-AIW-036

- **SPEC 规则**：崩溃恢复（M2）：启动先杀残留进程树再记账、超租约 claimed 回收、中断聊天落错误消息、任务可拖动

- **层级**：单元

- **测试位置**：`host/reconcile.test.ts` + `host/process-registry.test.ts`

### TC-AIW-037

- **SPEC 规则**：投影等价（M2）：`runs`/`run_events` 实时投影与重建逐表全等、`(run_id,seq)` 冲突不覆盖、任务删除 → `run.removed` 级联

- **层级**：单元

- **测试位置**：`host/store/runs-projection.test.ts` + `kernel/project.test.ts`

### TC-AIW-038

- **SPEC 规则**：旧库一次性升级：`runs` 新列补齐、数据保留、外键回滚、旧聊天表迁移后删除、重复启动幂等

- **层级**：单元

- **测试位置**：`host/db.test.ts` + `host/store/import.test.ts`

### TC-AIW-039

- **SPEC 规则**：卡片契约与投影（M4）：`Card` 行字段、六条 `card.*` 事实整行折叠、run 删除联删卡片、重建等价、`cards.open`/`cards.byRun` 排序与过滤

- **层级**：单元

- **测试位置**：`host/cards-projection.test.ts` + `host/store/views.test.ts`

### TC-AIW-040

- **SPEC 规则**：回执解析与建卡（M4）：最后一个 ```json 围栏块；ask/notices/resolves/later/events；同 key 升版本；信息卡不阻塞；事件入账与跳数熔断

- **层级**：单元

- **测试位置**：`kernel/decide.card.test.ts` + `plugins/shared/receipt-block.test.ts`

### TC-AIW-041

- **SPEC 规则**：回答与续接（M4）：open/下标/waiting 校验、重复回答拒绝、多卡全部答完才 `run.queued`（同 run、`turn+1`、`resumeSessionId`）

- **层级**：单元

- **测试位置**：`kernel/decide.card.test.ts` + `host/commands.test.ts`

### TC-AIW-042

- **SPEC 规则**：通道投递（M4/M43）：所有已启动通道都收卡、**每个通道各写一条 `card.delivered{channel}`**（按 `(通道, 版本, 状态)` 去重）、终态只补给「发过这张卡的通道」、
  从没投过的卡被 ack 时忽略、全失败记带通道的 failed、启动补投按通道同步情况判断、慢/抛错/进行中重投隔离

- **层级**：单元

- **测试位置**：`host/channels.test.ts` + `plugins/channels/*.test.ts`

### TC-AIW-043

- **SPEC 规则**：无卡 waiting 对账兜底；`card.delivered`/`card.delivery_failed` 宿主输入的幂等、版本不匹配丢弃、failed→delivered 覆盖

- **层级**：单元

- **测试位置**：`host/reconcile.test.ts` + `kernel/decide.card.test.ts`

### TC-AIW-044

- **SPEC 规则**：规则契约与校验（M6）：`AutomationRule` 形状、when 二选一、字段上限、`rules.replace` 整批、`rule.trigger`、`event.received` 宿主输入与
  `rules.all` 视图

- **层级**：契约

- **测试位置**：`protocol/validate.test.ts` + `protocol/inputs.test.ts` + `protocol/views.test.ts`

### TC-AIW-045

- **SPEC 规则**：规则匹配与建任务（M6）：source/type 通配、多规则全建、`externalRef` 去重（同键不重复、完成后可再建）、目标缺失跳过、规则 prompt 追加、首轮 run 元信息

- **层级**：单元

- **测试位置**：`kernel/rules.test.ts` + `kernel/decide.rules.test.ts`

### TC-AIW-046

- **SPEC 规则**：cron（M6）：5 字段解析、非法表达式、dom/dow OR、墙钟时区、春调跳过/秋调重复、同刻一次、停机错过只补最近一次、`nextWakeAt` 纳入 cron

- **层级**：单元

- **测试位置**：`kernel/cron.test.ts` + `kernel/next-wake.test.ts` + `kernel/decide.rules.test.ts`

### TC-AIW-047

- **SPEC 规则**：规则投影与旧库（M6）：`rules.replaced`/`rule.fired` 折叠、`rule_sets` 单行版本、`rule_fires` 纯追加、tasks 来源四列、旧库 ALTER 补列、
  重建逐表等价

- **层级**：单元

- **测试位置**：`host/rules-projection.test.ts` + `host/db.test.ts` + `host/store/views.test.ts`

### TC-AIW-048

- **SPEC 规则**：规则页（M6）：列表/模板/启停/删除/立即运行、整批保存失败不关弹窗、写入串行禁用、编辑保留 id、无工作流禁用模板

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/RulesManager.test.tsx` + `RuleDialog.test.tsx`

### TC-AIW-049

- **SPEC 规则**：线程契约与事实（M6.5）：`ThreadRow`/`ThreadNote`/`ThreadEventRef`、7 条 `thread.*` 与 `event.merged` payload、
  `thread.note/close/bind` 命令与校验、`receipt.notes` 六键解析

- **层级**：契约

- **测试位置**：`protocol/entities.test.ts` + `protocol/facts.test.ts` + `protocol/commands.test.ts` +
  `protocol/validate.test.ts` + `plugins/shared/receipt-block.test.ts`

### TC-AIW-050

- **SPEC 规则**：事件归并与复用（M6.5）：同 `(source, externalRef)` 同线程、`thread.opened/event_attached/task_attached`、`reuse-task`
  追加一轮、`new-task`、queued run 的 `event.merged`、关闭线程重开、目标缺失整条跳过

- **层级**：单元

- **测试位置**：`kernel/rules.test.ts` + `kernel/threads.test.ts` + `kernel/decide.rules.test.ts`

### TC-AIW-051

- **SPEC 规则**：线程上下文（M6.5）：七段齐全、任务树缩进、同事实同文本、笔记/事件只在资料段、简报 ≤6000 码点按重要性逐段丢弃（资料 → 笔记 → 运行摘要 → 卡片 → 任务树）并标注；**P1**：
  最近一轮产出取最近终态 `stage` run（正文 ≤2000 码点、保留换行、独立预算不参与丢弃）、无终态 run 不产段、`hasThreadHistory` 含「已有终态 run」判据

- **层级**：单元

- **测试位置**：`kernel/thread-context.test.ts` + `kernel/prompt.test.ts`

### TC-AIW-052

- **SPEC 规则**：会话续接与并发（M6.5）：`sessions` 由终态 run 现算、`turn` 递增、`resumeSessionId` 按线程同智能体、`thread.concurrency` 闸门与跨线程并行

- **层级**：单元

- **测试位置**：`kernel/threads.test.ts` + `kernel/decide.thread.test.ts`

### TC-AIW-053

- **SPEC 规则**：线程生命周期与笔记（M6.5）：任务完成/删除归档、14 天无活动 `inactivity`、`thread.close` 幂等、回执 notes 与 `thread.note`、`thread.bind`
  冲突

- **层级**：单元

- **测试位置**：`kernel/decide.thread.test.ts` + `kernel/threads.test.ts`

### TC-AIW-054

- **SPEC 规则**：派生任务（M6.5）：回执派生事件按 `originRunId` 归父线程与 `parentTaskId`、永远新建子任务

- **层级**：单元

- **测试位置**：`kernel/rules.test.ts` + `kernel/decide.thread.test.ts`

### TC-AIW-055

- **SPEC 规则**：线程投影与旧库（M6.5）：`threads` 整行读写、`tasks` 补 `thread_id/parent_task_id`（ALTER）、`thread.byId`（含 sessions）、
  重建逐表等价、v2 默认值

- **层级**：单元

- **测试位置**：`host/schema.test.ts` + `host/db.test.ts` + `host/store/{projection-apply,views,rebuild,import}.test.ts`

### TC-AIW-056

- **SPEC 规则**：线程 UI（M6.5）：TaskCard 父子徽标与线程入口、ThreadDetailPage 任务列表/笔记/绑定/归档/错误与禁用、kernelStore `thread.`/`event.` 失效

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/{TaskCard,ThreadDetailPage,KanbanBoard}.test.tsx` +
  `AiWorkflowPage.test.tsx` + `shell/kernelStore.test.tsx`

### TC-AIW-057

- **SPEC 规则**：插件设置契约（M7）：`PluginSetting`/`PluginSettingsRow`/`PluginView` 形状、`plugins.replaced` 事实、
  `plugins.replace`/`plugin.set` 命令、`plugins.settings`/`plugins.all` 视图、manifest 与帧解析

- **层级**：契约

- **测试位置**：`protocol/plugin-host.test.ts` + `protocol/validate.plugins.test.ts` +
  `protocol/{facts,commands,views}.test.ts`

### TC-AIW-058

- **SPEC 规则**：外部插件装载与运行（M7）：用户目录发现/manifest 拒绝/同 kind+id 覆盖、子进程 JSONL 帧与 hello 超时/崩溃重拉/停止、环境白名单、secret 加解密与 config 合并、
  帧 → source/channel 适配

- **层级**：单元

- **测试位置**：`host/plugins/{discover,process,env,settings,adapters}.test.ts` + `host/net.test.ts`

### TC-AIW-059

- **SPEC 规则**：插件设置与编排（M7）：`plugin.set` 合并与授权 ⊆ 声明能力、secret 键 ⊆ 声明字段、幂等回放；投影/重建等价；`plugin_secrets` 不被重建清空；来源 hub 启停与
  `event.received` 入口

- **层级**：单元

- **测试位置**：`host/plugins-settings.test.ts` + `host/sources.test.ts` + `host/store/rebuild.test.ts`

### TC-AIW-060

- **SPEC 规则**：webhook（M7）：来源 POST/路径/时间戳窗口/HMAC 验签/4xx 零事件/未配置 no-op；通道 2xx → delivered、非 2xx 只记日志、Bearer 口径；只绑回环

- **层级**：单元

- **测试位置**：`plugins/sources/webhook.test.ts` + `plugins/channels/webhook-channel.test.ts` + `host/net.test.ts`

### TC-AIW-061

- **SPEC 规则**：跨工作流交接（M7）：成功流转/直接完成/向前拖拽触发、打回与拖回不触发、去重、链深 ≤8、目标失效零事实、保存时自指/从属校验、新线程 `source='handoff'` 与入口 run

- **层级**：单元

- **测试位置**：`kernel/handoff.test.ts` + `kernel/decide.handoff.test.ts` + `kernel/workflow/stage-machine.test.ts` +
  `host/db.test.ts`

### TC-AIW-062

- **SPEC 规则**：插件设置页与交接 UI（M7）：插件列表/启停/授权/config/secret 只写、错误展示；阶段交接选择与 `stage.id` 回传；任务卡交接徽标；`plugins.replaced` 失效

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/{PluginsManager,WorkflowEditor,TaskCard}.test.tsx` +
  `SettingsNav.test.tsx` + `shell/kernelStore.test.tsx`

### TC-AIW-063

- **SPEC 规则**：远端 Worker 架构位（M7）：`WorkerFrame` 解析/编码、内存传输 execute/cancel/事件、无传输回 `runtime_missing`、有传输透传回执与异常归一

- **层级**：单元

- **测试位置**：`protocol/worker.test.ts` + `host/worker-transport.test.ts` + `plugins/executors/remote.test.ts`

### TC-AIW-064

- **SPEC 规则**：任务详情页：单击任务卡 / Enter / Space 进页面（非弹窗），`task.byId` 元信息与 `runs.byTask` / `comments.byTask` 活动流、空态/读失败/任务不存在、
  返回与 Esc 出栈、切栏目回看板、线程详情页任务列表点进详情

- **层级**：单元

- **测试位置**：`renderer/src/apps/ai-workflow/components/{TaskDetailPage,TaskCard,ThreadDetailPage}.test.tsx` +
  `AiWorkflowPage.test.tsx`
