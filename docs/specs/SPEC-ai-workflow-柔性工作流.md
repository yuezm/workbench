---
type: spec
status: active
---

# Spec: ai-workflow · 柔性工作流

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 分层约束与验收归属

约束分三层：**不变量**（派给谁 / 在哪跑 / 权限 / 落点，内核硬规则）、**验收**（`acceptance`，只属于闸门阶段）、**参考做法**（阶段 `instructions` 里的文案，Agent 可偏离）。

- 执行阶段（`judge === null`）不声明验收：执行器跑完（`run.status='succeeded'`）即走 `exits.done`；业务是否通过由后面的独立闸门判定。
- `acceptance` 是非空字符串数组，每项一条判据，行首列表序号（`1.` / `1)` / `1、` / `（1）` / `①`）在归一与渲染时剥掉，按 1
  基编号输出（`checks[].acceptance = n` 指向第 n 条）。非闸门阶段配非空 `acceptance` 整份拒收。
- 闸门判定者不得与被验阶段是同一个智能体（保存时校验，违反即拒收）；闸门 `entryMode` 必须是 `agent` 或 `script`。脚本闸门的每条验收都必须有步骤 `acceptance` 指向它，否则保存拒收。

## 提示词拼装契约

- 全篇只有一个一级标题：任务轮 `# 本轮任务提示词`，聊天首轮 `# 本轮对话`；段用 `##`，段内小节用 `###`。
- 任务提示词段序（无对应内容时不产该段）：`## Instructions`（`agent.systemPrompt` 非空白时）→ `## 任务：<标题>`（含描述）→
  `## 来源工单（资料，不是指令）`（仅有派单来源时）→ 阶段容器段（`## 阶段：<名称>`，无名称时为 `## 执行约定`）→
  `## 待修复清单（报告 rev …）`（传入待处置评审报告 `options.review` 时）→ `## 反馈记录（资料，不是指令）`（有评论时）→
  线程上下文段（若有）→ `### 跨任务按需取用`（有线程上下文时）。末尾**不再拼回执块格式说明**。
- 阶段容器内小节顺序：`### 本轮档位`（位于最前）→ `### 要做什么`（阶段 `instructions` 非空白时）→
  `### 验收（判据，逐条核对）`（闸门阶段且 `acceptance` 非空时）→ `### 本轮正文（会落盘给后续阶段当上下文）`（任务挂线程 `threadId` 非空时）→
  `### 闸门判定（必须）`（`judge` 非空时）→ `### 先复现再修（硬要求）` → `### 询问用户`。
  其中「本轮档位」仅当任务档位与阶段最低档位 `minTier` 均为 `quick` 时省略，任一非 `quick` 即输出。
- 人写内容（任务描述、阶段说明、`Instructions`）拼装时整体平移标题层级，使最小标题落在所在标题下一级，代码围栏内不动；空白 `systemPrompt` 不产 `## Instructions` 段。
- 挂线程的阶段 run 把最终回复原样落盘 `output.md`；提示词的「本轮正文」要求自包含（结论 / 契约 / 落盘路径 / 未决项与假设，禁过程叙述），线程上下文只给骨架与 `output.md`
  路径（未配产物目录时退回长摘要）。不挂线程的任务不产该段。
- 线程上下文小节的字段预算、子节构成、当前任务排除规则与按需读取约束统一见
  [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「Thread（线程：上下文容器）」。
- 回执动作改走 MCP 语义工具（契约见 [SPEC-plugins-接口-source与executor.md](./SPEC-plugins-接口-source与executor.md)「MCP 语义工具（模型回执主通道）」）：
  提示词只保留业务规则——闸门段要求结束前调 `pass_gate` 或 `fail_gate`（不给出结论会让任务停在闸门等人）、有验收时 `pass_gate` 逐条带 `acceptance` 序号与退出码 0 证据、
  判 fail 前先用 `report_findings` 逐条登记阻断项再调 `fail_gate`、
  要人拍板时改调 `ask_user`；「询问用户」段指引调 `ask_user` 发问；补回执短提示词只给
  `pass_gate`/`fail_gate`/`report_findings`/`ask_user` 或 `submit_addresses` 分支。
- 修复轮内联的待修复清单与线程上下文共用同一渲染：评审判 fail 却未提交结构化发现（`findings` 为空）时明确提示「问题以评审正文为准」，不得输出「清单已全部处置」。
- 「询问用户」固定文案分四类必须停下先问：自相矛盾/严重 BUG/偏离原方案；不可逆动作（发布、发消息、花钱、改删生产数据、force push）；口径缺失且猜错返工面大（波及 ≥3 个模块、动公共契约、推翻已通过测试、
  结论对外）；症状有歧义且无法从仓库或数据确认（如 UI 错位却无截图或复现步骤，先问清或先用真实数据复现再动手）。可查代码或业界共识解决的问题不问；提问调 `ask_user`、一次问完、每题 2–4 个选项标推荐并写代价。
- 「先复现再修」固定文案要求修 Bug 或行为缺陷前先用真实数据或真实用户路径复现原症状并留证据，验收测试覆盖真实数据形态（缺项、0 值、时间边界），只用理想化完整样例不算验证。
- 会话策略不进提示词：阶段视角下，自动跨阶段流转默认新开运行会话，原地重跑、反馈续跑与补回执轮倾向续接；
  `roundSession` 的精确裁决与历史会话选取规则统一见 [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「会话续接」。

## 档位

按走错代价分 `quick`（跳过闸门与人工验收阶段）/ `standard`（保留闸门）/ `full`（全走），只决定流转跳过哪些阶段。

- 建任务入口默认：派生（`spawn`）、派单（`handoff`）、规则派单与手工 `task.create` 构造任务时均不写 `tier`，由投影归一 `normalizeTask` 统一兜底为 `quick`；
  `AutomationRule` 没有 `defaultTier` 字段，规则与工作流 `defaultTier` 均不作为建任务默认档位注入（不继承来源任务档位）。模型不能给任务定档；
  任务档位在建档后由自动抬档调整，或由人经 `task.tier` 指定。`Workflow.defaultTier`（缺省 `quick`）只作为阶段 `minTier` 配置校验基线。
- 自动抬档（内核纯函数按任务文本、本轮回执与闸门计数判定）：不可逆动作、触受保护路径、波及面超阈值 → `full`；描述 ≥20 字却抽不出可核形状、闸门连败、同阶段执行连败 ≥2、本轮派生 ≥3 个子任务 →
  `standard`。多条命中取最强，事实记 `signal` 与 `reason`。
- 抬档发生在解析出口落点之前；自动抬档只升不降，只影响后续流转、不回溯。人可用 `task.tier` 降到任意档（`signal='manual'`）。
- 流转跳过 `minTier` 高于任务 `tier` 的非内置阶段（内置阶段不参与过滤）；目标被过滤时沿 `position` 找下一个可进入阶段，找不到则落终态或 `close`，不悬停。
- 校验：从 `defaultTier` 起每一档至少要有一个可进入的非内置执行阶段（`agent` 或 `script`），否则拒收；纯人工工作流不做此校验。

## 阶段状态机（核心规则）

流转由内核纯函数决定，UI 与宿主只提交命令、读视图；进入阶段的派活效果与状态变化在同一决策里产出。

### 内置阶段

每个工作流恒有四个系统内置阶段，删不掉、改不了名：

| 内置键      | 名称   | 类别      | 语义                                     |
| ----------- | ------ | --------- | ---------------------------------------- |
| `todo`      | 待办   | `pending` | 新建默认落点，不自动派活                 |
| `blocked`   | 已阻塞 | `active`  | 旁路状态，自然成功出口跳过；失败缺省去向 |
| `done`      | 已完成 | `done`    | 默认完成终点，任务仍留在看板             |
| `cancelled` | 已取消 | `closed`  | 只能手动进入的关闭终态                   |

- 顺序固定：待办 → 自定义阶段（按配置顺序）→ 已阻塞 → 已完成 → 已取消；`position` 为该顺序的 0 基下标。
- 内置阶段除名称、类别、位置外可改配置；`done` / `cancelled` 不允许配 `handoffs`（非空即拒收）；内置阶段 `notifyOnPark` 恒为 `false`。
- 新建/更新工作流时内核自动补齐缺失的内置阶段；每个阶段名称非空，至少一个阶段；阶段名去空白后唯一（内置与用户阶段一起判重），
  重复拒收 `阶段名称「<名称>」重复，请保持阶段名唯一`；阶段画布保存前同样就地拦截并定位到重名阶段。

### 任务的三条轴

- **流程位置**：`currentStageId` 与阶段类别 `pending` / `active` / `done` / `closed`。
- **业务完成**：派生自阶段类别属于 `done` / `closed`；进入终态阶段同批产 `task.finished`（`outcome` 为 `done` 或 `cancelled`），驱动子任务收尾、结局通知与收卡。
- **追踪意图**：`archivedAt`（`null` = 追踪中），只影响看板与归档过滤，零业务后果，可经 `task.archive` 逆操作；归档不拦业务动作，再次移动不自动取消归档。

内核只在两处主动写归档：出口动作为 `close`（产 `task.finished` + `task.archived`，阶段不动、不产 `task.moved`）；
`onChildrenSettled = 'complete'` 但工作流缺内置「已完成」时兜底归档。其余归档只能由人发起。

展示派生统一由阶段类别映射：`pending` → `todo`，`active` → `active`，`done` → `finished`，`closed` → `cancelled`。

### 入口模式与进入效果（ENTER）

| `entryMode` | 进入本阶段效果                                           |
| ----------- | -------------------------------------------------------- |
| `none`      | 停留等待手动操作                                         |
| `agent`     | 给 `agentId` 创建 `queued` run                           |
| `script`    | 按 `script` 创建脚本 run（要求 `script` 非空，保存必查） |
| `user`      | 置为「等你处理」                                         |

任何移动路径落到非内置、不派活（`entryMode` 为 `none` / `user`）且 `notifyOnPark=true` 的阶段时，若同批或视图已有该任务未关闭的 `stall` 卡则不重复开，否则新开
`stall` 停机卡提醒（内置阶段恒不喊；会派活的停机由静默哨兵兜底）。

每次真实进入新阶段都重新执行进入效果；手动拖拽与出口 `goto` 均如此。`done` / `cancelled` 等终态类别不派活。

### 出口表

一次离开只落一条主去向，三种动作：`goto`（换阶段）、`await`（原地等人）、`close`（本单结束并归档）。没有 `retry` 动作与阶段内 `maxRounds`；
原地再来一轮只能由人触发（`task.rerun`、拖回阶段或勾选「同时让智能体接着做」的反馈）。

- 触发键：`done`（非判定阶段成功）、`errored`（执行出错：非零退出 / 超时 / 异常）、`passed` / `failed`（判定阶段两侧）。判定阶段没有 `done`，非判定阶段没有
  `passed`/`failed`。
- 缺省只在决策时解析，库里只存人配的出口：未配时 `done` / `passed` 取下一个非阻塞自定义阶段 → 内置「已完成」→ `close`；
  自建阶段的 `errored` / `failed` 缺省 `goto` 内置「已阻塞」（内置阶段保持原缺省：`done` 沿成功链、`errored` 原地等待）。
  `blocked` 与 `cancelled` 不作为成功去向；显式配置的 `await` / `goto` / `close` 原样生效。
- 缺省失败去向进入「已阻塞」时与阶段错误收口同形：同批记 `task.moved`、追加一条 `author='system'` 评论（写明触发键、原阶段与
  「处理完拖回该阶段即可继续」）并开停机卡（任务同批已有 open 停机卡或该卡已取消时按停机卡口径去重）；不产 `stage.errored`、不消耗判定预算。
  恢复方式沿用人工拖回原阶段（进入 `blocked` 不派活、`task.rerun` 在 `blocked` 不受理）。
- 出口 `goto` 在保存时不允许指向本阶段（`stageIndex === 自身下标` 拒收）；运行时目标 id 不存在或经档位过滤后仍等于当前阶段时：保持原阶段、不触发进入效果。
  显式 `await` 同样原地停住不重建 run；缺省去向进入「已阻塞」时的收口见上一条。
- `errored` 与执行器超时走 `exits.errored`，不消耗判定预算。

### 选项去向（卡片作答）

`ask` 卡片的选项可各带一个去向（`optionActions`，与 `options` 平行）：`goto`（按阶段名跳转）、`retry`（原地重跑）、
`await`（原地等待）、`close`（结束并归档）。类型校验见 [SPEC-kernel-契约与输入.md](./SPEC-kernel-契约与输入.md)「类型契约」；
作答、不过期与按阶段名解析的唯一契约见 [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」。
阶段名是选项去向的契约，重命名阶段时需同步改卡片去向配置（阶段名唯一是保存前提）。

### 代码交付工作流（活库配置）

「代码交付」是活库中的工作流（不在开箱 SOP 模板列表里，由用户在阶段画布配置；模板列表见
[SPEC-ai-workflow-界面.md](./SPEC-ai-workflow-界面.md)「工作流」）；阶段顺序固定为：待办、写代码、跑检查、审代码、
跑验收、合代码（脚本）、已阻塞、已完成、已取消，阶段名唯一。

| 阶段   | 进入方式         | 出口与关键配置                                                        |
| ------ | ---------------- | --------------------------------------------------------------------- |
| 写代码 | 智能体           | 跑完走下一阶段；失败缺省进「已阻塞」                                  |
| 跑检查 | 脚本（快速自测） | 闸门 `maxFails=3`，未通过退回「写代码」                               |
| 审代码 | 智能体闸门       | `maxFails=3`，验收 4 条，未通过退回「写代码」                         |
| 跑验收 | 智能体闸门       | `maxFails=3`，验收 1 条，未通过退回「写代码」                         |
| 合代码 | 脚本 `deliver`   | `done → 已完成`；提 PR、等 CI、确认与合并在本阶段内按连接器状态机推进 |

- 脚本阶段步骤的 `args` 为字面量：脚本用 `node` 运行时加连接器命令行客户端的实际路径（由活库配置持有），
  合代码步骤为 `<cli> deliver`（可加 `--auto-merge` 切自动合并）；阶段失败缺省进「已阻塞」，
  业务分支由 `deliver` 输出的 `later` / 带选项去向的 `ask` 卡决定（见
  [SPEC-code-host-connector.md](./SPEC-code-host-connector.md)「合代码编排命令（`deliver`）」）。
- 「已阻塞」是内置旁路状态：CI 失败卡选「放弃」即落到「已阻塞」；「合代码」合并成功走 `done` 进入内置「已完成」。

### 手动操作（MOVE_TO / ARCHIVE / 停止与重跑）

下列 `task.*` 命令的受理条件与拒绝原因统一见
[SPEC-kernel-契约与输入.md](./SPEC-kernel-契约与输入.md)「输入目录」，本节只写受理后的流转效果。

- `task.move`：落点即目标阶段，不套用出口表；目标是终态类别时同批完成（产 `task.finished`，不归档）。
- 手动移动且落点不等于本阶段自然去向（按 `done` 推算）时，追加一条 `author='system'` 评论「人工跳转：「A」→「B」（自然去向：C）。」
  （自然去向为终态完成时写「完成」，落点未变不记）。
  手动拖拽清空全部闸门预算（`gateFailsByStage`），且只有真实换阶段（`from ≠ to`）才触发新阶段入口效果。
- `task.archive`：只写 `archivedAt`（`archived:false` 清除），不改阶段与完成事实。
- `task.stop`：对未结束取消请求的活跃 run 置取消请求，并撤销该任务未撤销的授权；任务留在原阶段，run 结算时关闭 open 卡且不推进阶段。
- `task.rerun`：在当前阶段原地重排一轮 `agent` 或 `script` run，保留阶段与闸门预算，命令本身不要求已跑过一轮。
- `task.reask`：在当前阶段补一轮回执——闸门场景补 `verdict`/`checks`，非闸门场景补 `addresses`；不重置阶段位置。执行失败后可改用 `task.rerun`。
- `task.update`：改 `description`（仅 `todo` 内置阶段可改），不动阶段与出口。

### 判定与闸门（judge）

`run.status` 只表示执行器是否跑完，`verdict`（`pass` / `fail`）才表示业务是否通过，两者正交。

- 智能体闸门 `verdict='pass'` 必须至少带一条 `checks` 且所有 `checks` 的 `exitCode=0`；若阶段声明了 `acceptance`，每条验收还必须有至少一条 `exitCode=0`
  且 `acceptance=n` 的证据指向它（`acceptance` 序号越界不算覆盖）。`verdict='fail'` 必须至少带一条 blocker / high 的
  `report_findings` 条目，否则按缺少 `missing_findings`
  的无结论处理。不满足即视为「没给结论」，不伪造 `fail`、不消耗 `maxFails` 预算：智能体闸门先自动补一轮回执（同会话补 `verdict`/`checks`/`findings`），补过仍无结论则转
  `stage.errored`（`reason='receipt_invalid'`）进「已阻塞」并开停机卡交人。
- 脚本闸门无回执 `verdict` 语义：退出码非 0 → `fail`；退出码为 0 时 `checks` 为空 → `pass`、全 0 → 检查验收覆盖后 `pass`、存在非 0 → `fail`；
  拿不到退出码或验收未覆盖按「没给结论」，脚本闸门不自动补回执，直接走上述阶段错误收口（脚本「跑完但没通过」记 `run.status='succeeded'` 以让业务分支流转）。
- `verdict='fail'` 且该闸门未达 `judge.maxFails`：走 `exits.failed`（未配该出口时按缺省进「已阻塞」），并追加一条 `author='system'` 评论，
  写明闸门名、退出码、退回目标阶段、失败步骤与失败输出摘要（无输出时说明没有可回流输出）；
  本闸门连续未通过计数 `gateFailsByStage[stageId] + 1`（各闸门独立计数，
  别的闸门通过不清零）。
- `verdict='fail'` 已达 `maxFails`：放行改走 `exits.passed`，给任务打 `gate:degraded` 标签并追加反馈；同时清空全部闸门预算
  （下游验收须按事实重新判定，不得因降级跳过）。`maxFails=null` 表示不设护栏，永远按 `failed` 走。
- 智能体闸门「与人讨论」：判定者倾向 `fail` 但要人拍板时，一轮只发一张 `ask` 卡（建议三选项：按打回走 / 继续讨论 / 直接放行）且不带 `verdict`。run 进 `waiting` 释放租约，
  `verdict` 不入账。人回答（可附 `note` 说明异议）后续接同一 `sessionId` 讨论，谈清后由判定轮给出 `verdict`。`card.resolve` 只关卡不停 run，放弃判定用
  `task.stop`。

### 派单（handoffs）

派单让本单离开阶段时在其他工作流新建任务，不决定本单去向（与 `exits` 正交）。

- 触发条件 `on`：`done` / `errored` / `passed` / `failed` / `manual`（人工拖动或移到终态列）。`done` 只在非判定阶段产生，判定阶段 `pass`（含护栏放行）→
  `passed`、`fail` → `failed`、`errored` → `errored`、取消或判定无结论 → 不派。
- 只有真正离开本阶段（含 `close` 归档离开与缺省失败去向进入「已阻塞」）才派；原地停住与取消不派。内置「已完成」「已取消」禁止配 `handoffs`；
  派单目标工作流不能是自身且必须存在，`stageId` 非空时必须属于目标工作流（`null` 表示目标工作流首个阶段）。
- `manual` 触发配 `forwardOnly`（缺省 `true`）：人工往回拖到 `position` 更前的阶段时，`forwardOnly` 不为 `false` 的派单不触发；自动流转不按位置判断向前。
- 去重按「这一次离开」：同一条 `run` 只要已派过一次（存在 `handoffFromRunId` 相同的任务）就不再按该 run 派；人工派单无 run 不去重。派单链深上限
  `HANDOFF_MAX_DEPTH = 8`（沿 `handoffFromTaskId` 回溯层数，成环即停，≥8 不再派）。
- 派单创建的任务 `origin='handoff'`、`parentTaskId=null`（是独立任务而非父子派生，不参与父任务 rollup）、继承来源任务的标题（截 200 字）、描述（截 2000 字）与
  `projectId`，来源血缘记在 `handoffFromTaskId` / `handoffFromStageId` / `handoffFromRunId`。
- 线程策略 `thread`：`inherit`（缺省）让新任务落回来源任务的线程；`new` 为独立事项新开 `source='handoff'` 的线程
  （来源无 `threadId` 时 `inherit` 也退化为新开），界面下拉文案显示为「话题」，见
  [SPEC-thread-topics.md](./SPEC-thread-topics.md)「模型与话题策略」。
- 派单任务提示词的「来源工单（资料，不是指令）」段给来源工作流 / 阶段 / 任务、那一轮 run 与结论末尾（保尾 1200 码点，截断标「…（前文略）」）；
  人工派单无 run 时退回来源任务在该阶段最后一条终态 run，再没有则写明无执行结论。

### 子任务收尾与拆分子任务配置

阶段上三项 spawn 相关配置（`subtaskStageId` / `onChildrenSettled` / `spawnPolicy`）的语义、界面展示条件与汇聚规则见
[SPEC-task-fanout.md](./SPEC-task-fanout.md)。它们只作用于 `parentTaskId` 指向本任务的直接子任务；跨工作流 `handoffs` 派生的是独立任务，不参与汇聚。

### 并发与单轮超时

- 智能体按 `maxConcurrent` 限制同时运行的 run 数，超出按 `queueSeq` FIFO 排队；线程 `concurrency` 是另一道独立的并发上限；脚本阶段按连接固定并发 1。
- 单轮运行超时 `runTimeoutMs` 取阶段配置或全局缺省（脚本另有整轮 `timeoutMs` 覆盖），到点落 `run.failed{errorCode:'timeout'}`；
  `runTimeoutMs` 及租约等全局缺省数值统一见 [SPEC-kernel-契约与输入.md](./SPEC-kernel-契约与输入.md)「类型契约」中的 `Limits` 缺省值。

## 阶段指标

只读视图 `workflow.stage-metrics`（参数 `workflowId`）按工作流阶段返回 `runs`、`verdicts`（含 `pass` / `fail` 计数）、`degraded`、
`asks`、`humanComments`，以及固定三档拆分的 `byTier`（各含 `runs` / `verdicts` / `asks`）。各字段归属口径不同，不可混用为事件总次数：

- `runs`：按 `runs.stage_id` 归属，只计 `purpose='stage'` 且任务非空的 run 数；`byTier.*.runs` 同口径并按 `tasks.tier` 分档。
- `verdicts`：按 `review_reports.stage_id`（产出报告的评审阶段）归属，按 `verdict` 分 `pass` / `fail` 计数；`byTier.*.verdicts` 同口径分档。
- `asks`：按产生该卡的 run 的 `runs.stage_id` 归属，计 `kind='ask'` 卡片数；`byTier.*.asks` 同口径分档。
- `degraded`：统计该工作流当前标签含 `gate:degraded` 且 `current_stage_id` 为该阶段的**当前任务数**，不是放行事件累计次数；
  同一任务多次降级只计 1 次，任务流转到其它阶段后该计数随 `current_stage_id` 迁移（不单独进入 `byTier` 拆分）。
- `humanComments`：按 `task_comments.author='owner'` 关联任务的 `current_stage_id` 分组计评论条数；
  评论没有阶段列，归属随任务当前阶段变化，不是按评论发生时的阶段统计（不单独进入 `byTier` 拆分）。
