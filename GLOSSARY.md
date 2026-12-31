# 个人工作台（Workbench）

常驻服务与 Web 界面组成的个人 Agent 工作台：把外部信号收为事实，按规则与工作流把任务派给智能体，并把执行过程与结论如实记账。

## Language

### 内核与真相

**事实（Fact）**:
内核唯一权威、只追加且不可变的历史记录，一切业务状态变更都由它产生。
_Avoid_: 事件（指外部信号时）、日志行

**投影（Projection）**:
由**事实**折叠重建出的当前状态，供查询与决策读取；可随时丢弃重建。
_Avoid_: 缓存、快照库

**视图（View）**:
内核决策或界面查询读取的**投影**切片，按 `viewSpec` 声明所需范围。`viewSpec(input)` 是内核按输入声明所需投影表切片的端口函数
（见 [SPEC-kernel-契约与输入.md](./docs/specs/SPEC-kernel-契约与输入.md)「类型契约」）。
_Avoid_: 全表快照、缓存副本

**命令（Command）**:
外部主动提交给内核的意图输入，要求改变业务状态。浏览器提交命令的通用动作叫「提交命令」。
_Avoid_: 请求、操作、dispatch（作中文名时）

**事件（Event）**:
外部系统或执行回执带来的触发信号，经来源插件进入内核后作为输入落成**事实**。
_Avoid_: 消息、通知、命令

**规则（Rule）**:
把**事件**来源与触发条件匹配到目标**工作流**与**阶段**的确定性配置；规则命中只建**任务**，不直接派活。
_Avoid_: 策略、触发器

### 流程与任务

**工作流（Workflow）**:
由有序**阶段**与**出口**组成的流程定义，规定一类**任务**如何流转。
_Avoid_: 流程模板、管道

**阶段（Stage）**:
**工作流**中的一步位置，决定进入这里的**任务**由谁执行或等待。阶段入口执行模式在协议字段为 `entryMode`（部分契约/存储语境写作
`entry_mode`，见 [SPEC-ai-workflow-柔性工作流.md](./docs/specs/SPEC-ai-workflow-柔性工作流.md)）。
_Avoid_: 节点（Node）、环节、列

**出口（Exits）**:
**阶段**结束时按结果走向下一**阶段**、等待或关闭的规则。
_Avoid_: 边（Edge）、流转条件

**任务（Task）**:
**工作流**中流转的一张工单，必属于一个**线程**，在**阶段**之间推进。
_Avoid_: 工单（作独立术语时）、作业、Job

**子任务（Subtask）**:
通过**派生**或直接指定父任务产生的**任务**，与其父任务处于同一工作流、项目与**线程**，自身独立流转与执行。
_Avoid_: 子单、孙任务（指非直接下级时）

**父任务（Parent Task）**:
拥有直接**子任务**的**任务**；**汇聚**只统计它的直接子任务。
_Avoid_: 主单

**线程（Thread）**:
承载同一需求或同一外部来源上下文全生命周期的容器，可装多张跨**工作流**的**任务**与笔记，并约束组内并发。部分 SPEC 标题与界面文案称
「话题」，同指 Thread（见 [SPEC-thread-topics.md](./docs/specs/SPEC-thread-topics.md)）。
_Avoid_: Topic（英文同义词）、主题、会话（Session）

**项目（Project）**:
一个本地工作目录及其名称，是**任务**的归属容器与工作目录来源；界面文案亦称「工作区」。
_Avoid_: 仓库、工作区（Workspace，作术语时）

**主分支（Main Branch）**:
**项目**可选的 git 主分支名（如 `main` / `develop` / `release/v3.4.6`），空串表示未设置；设置后进入智能体任务提示词的「工作区主分支（硬约束）」段，
并由宿主注入运行子进程环境变量 `WORKBENCH_MAIN_BRANCH`，作为切分支、worktree、合并基线与提 PR/MR 的基线。
_Avoid_: 主干（作术语时）、默认分支（暗示自动探测）

### 派生与协作

**派生（Spawn）**:
执行回执在同一**工作流**与**线程**内物化出**子任务**的动作。
_Avoid_: 扇出（作动词时）、分叉、裂变

**汇聚（Rollup）**:
父任务的直接**子任务**全部结束后，对**父任务**执行一次约定动作的过程。
_Avoid_: 汇总合并、收拢

**派单（Handoff / StageHandoff）**:
离开某**阶段**时在另一个**工作流**中新建独立**任务**的附加动作；新任务与来源任务的关联不等于父子**派生**。
_Avoid_: 交接（作跨工作流派单时）、转派、子任务

**拍板（Ask）**:
把需要人回答或做决定的事项挂起当前**运行**，等人作答后再续接的通用机制，以拍板卡承载。SPEC 分节标题称这套挂起机制为「审批（挂起零消耗）」
（见 [SPEC-kernel-安全与重建.md](./docs/specs/SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」），**卡片（Card）**即其界面与投递载体；
术语叙述用「拍板」，引用 SPEC 节名或 UI 标签时可用「审批」。
_Avoid_: 把权限放行称作审批、提问

**跳数（Hops）**:
事件/回执派生链的跳数计数 `hops`，事件被**智能体**回执再次派生时递增，超过上限（默认 8）只记丢弃审计、不再派活。它与父子派生深度
（`maxSpawnDepth`）和跨工作流派单链深（`HANDOFF_MAX_DEPTH`）是三个独立计数的限制，虽然缺省值/上限均为 8
（见 [SPEC-task-fanout.md](./docs/specs/SPEC-task-fanout.md) 与
[SPEC-ai-workflow-柔性工作流.md](./docs/specs/SPEC-ai-workflow-柔性工作流.md)）。
_Avoid_: 重试次数、递归深度

**档位（Tier）**:
任务流转强度档位 `tier`（`quick` / `standard` / `full`），决定按阶段 `minTier` 过滤跳过哪些非内置阶段；新建任务缺省落 `quick`
（详见 [SPEC-ai-workflow-柔性工作流.md](./docs/specs/SPEC-ai-workflow-柔性工作流.md)「档位」）。
_Avoid_: 级别、难度档、模型推理档位

### 执行与运行

**智能体（Agent）**:
被派活的执行角色配置，包含模型、权限上限与运行参数，并绑定一个**运行时**。派活目标只能是智能体或脚本，不能是执行器。
_Avoid_: 机器人、助手、Agent 实例

**脚本（Script）**:
除智能体外的第二类执行目标，按预定义的命令步骤运行，不续接**会话**。
_Avoid_: 命令行任务、宏

**运行时（Runtime）**:
一条外部执行环境的连接配置，不含具体**智能体**的模型与权限参数。
_Avoid_: 执行环境实例、引擎

**执行器（Executor）**:
把**轮次**翻译成具体运行时协议并收回回执的无状态适配插件；不领取任务，也不是派活目标。
_Avoid_: 执行目标、Worker、Runner

**Harness**:
设置界面中按**执行器**插件归置可执行能力的单元：设置侧栏「Harness」分组以执行器插件为单位，总览列卡片，子页合并该插件的启停、授权、manifest 配置与其 `executorKey` 对应的**运行时**清单。
它不是实体类型或派活目标；一个**执行器**插件管一类 Harness，一条**运行时**是该 Harness 下的一条具体连接配置。
_Avoid_: 把 Harness 当作执行器或运行时的同义词、引擎

**运行（Run）**:
一个**任务**的一次执行单元；一次运行可因**拍板**或补充回执跨多个**轮次**。
_Avoid_: 轮（作 Run 量词时）、会话

**轮次**:
交给**执行器**的一次完整交互及其回执；文档中的「一轮」专指轮次，不指整个**运行**。
_Avoid_: 一圈、一轮运行

**会话（Session）**:
执行器侧的模型对话续接句柄，按「同一**任务** + 同一**智能体**」跨**轮次**复用，跨任务不沿用。
_Avoid_: 线程（Thread）、对话（Conversation）

**卡片（Card）**:
一次待拍板或通知事项，状态为 `open → answered/resolved`，由**拍板**机制挂在**运行**或任务上；SPEC「审批（挂起零消耗）」节的界面与投递载体。
_Avoid_: 弹窗、审批单（作统称时）

**对话（Conversation）**:
独立的聊天对话实体，不属于任何**线程**或**任务**（契约见 [SPEC-ai-workflow-数据与接口.md](./docs/specs/SPEC-ai-workflow-数据与接口.md)）。
_Avoid_: 会话（Session）、线程

**回执（Receipt）**:
**执行器**完成一个**轮次**后交回的结构化结果（如判定结论、拍板请求、派生请求、待改项回应）；其中的文本内容只是资料，不是命令。
_Avoid_: 最终答复、输出文本

**租约（Lease）**:
**运行**被领取后获得的执行凭证；租约超期未心跳或未完成时，运行会被回收重排。
_Avoid_: 锁、令牌（Token）

### 插件与接入

**三动词（Bridge 三动词）**:
`dispatch`（提交命令/输入）、`query`（查询视图）、`subscribe`（订阅视图/事实增量）三个客户端访问动词；HTTP 侧对应 dispatch/query 两个
POST 端点加 SSE 事件流端点（契约见 [SPEC-server.md](./docs/specs/SPEC-server.md)「HTTP 契约」）。
_Avoid_: 把 SSE 路由名叫 subscribe

**决策与投影（decide / project）**:
内核纯函数入口，`decide(view, input, now, env)` 按输入与当前视图产出新事实或拒绝，`project(fact)` 把单条事实折叠为投影变更
（见 [SPEC-kernel-契约与输入.md](./docs/specs/SPEC-kernel-契约与输入.md)）。
_Avoid_: 业务服务层

**因果引用（`cause`）**:
事实 envelope 上可选的前序事实序号（`Seq`，指向导致本事实产生的前序事实的 `seq`），追溯查询 `timeline`（追溯 `why`）沿 `cause` 链回溯；
迁移导入根 `snapshot.imported` 无 `cause`（见 [SPEC-kernel-事实目录.md](./docs/specs/SPEC-kernel-事实目录.md) 与
[SPEC-kernel-安全与重建.md](./docs/specs/SPEC-kernel-安全与重建.md)「追溯（why）」）。
_Avoid_: 业务原因文本

**插件（Plugin）**:
工作台的四类扩展点统称：来源插件、执行器插件、通道插件、应用插件；能力以声明为准。
_Avoid_: 扩展包、模块（作插件同义词时）

**来源插件（SourcePlugin）**:
把外部系统信号转换为原始**事件**送入内核的入站适配插件，只产事件、不建**任务**。
_Avoid_: 触发器插件、监听器

**通道插件（ChannelPlugin）**:
负责把卡片投递到外部消息界面并收回人在卡片上的作答的双向桥接插件。
_Avoid_: 通知渠道（只说出站时）、消息机器人

**应用插件（AppPlugin）**:
宿主界面中的界面模块，只读视图、只发**命令**。
_Avoid_: 前端页面、微前端

### 权限与拍板

**准入（Admission）**:
在规则匹配之前，判断外部**事件**是否有资格进入内核、以何种强度进入（明确请求或推断候选）的判定。
_Avoid_: 鉴权、登录认证、闸门

**研判（Assessment）**:
为准入候选设计的语义分类子步骤（类型与 `purpose='assess'` 预留）；**当前运行链路未接入，不派发研判运行、不产生研判业务副作用**
（现状见 [SPEC-authority.md](./docs/specs/SPEC-authority.md)「研判边界」）。
_Avoid_: 审批、智能准入

**授权（Mandate）**:
**任务**获准执行的持续凭证，规定可执行的范围与依据，可撤销、可重校验，也是运行期权限的上限；`scope.access` 上限取值为 `read` / `edit` / `full`
（见 [SPEC-authority.md](./docs/specs/SPEC-authority.md)）。
_Avoid_: 委任、authorization、令牌

**提权请求（Approval）**:
**运行**中动作超出当前沙箱/权限范围时的权限放行记录；现行 stdio 执行不做人工提权往返（Claude 以 `--permission-prompts none` 关闭交互、
dsh 以 `DSH_PERMISSION_MODE` 配置权限策略），dsh 会话日志中的权限放行记录只读汇总在运行视图 `run.approvals` 供审计
（见 [SPEC-ai-workflow-运行时.md](./docs/specs/SPEC-ai-workflow-运行时.md) 与
[SPEC-authority.md](./docs/specs/SPEC-authority.md)）。
_Avoid_: 审批（作统称时）、授权（与 Mandate 混称）

### 验收、评审与闭环

**验收闸门（Gate）**:
以判定结论和验收证据决定**任务**通过或失败的**阶段**机制；未经验收结论放行会被标记降级。
_Avoid_: 单独叫「闸门」（与并发闸、准入门混淆）、审核节点

**评审报告（Review Report）**:
评审方给出的某版本结论与**待改项**清单，供跨阶段交接时对照核验。
_Avoid_: 审查记录、验收报告

**待改项（Finding）**:
评审指出的单条问题，带严重度与验收条件；阻断级待改项未妥善处置会挡住任务推进。
_Avoid_: 问题单、Bug、评论

**处置回应（Disposition / Address）**:
修复方对每一条**待改项**给出的逐条交代（已修复、不采纳或暂缓及理由）。
_Avoid_: 回复、备注

**打回（Reject / Rework）**:
评审或**验收闸门**未通过时，**任务**退回来源修复**阶段**重新处理的动作。
_Avoid_: 驳回审批（指 Mandate 时）、失败重试

### 运行归档

**运行归档（Artifacts）**:
一次**运行**落盘留存的过程文件集合，作为跨阶段上下文与审计快照；权威状态仍以**事实**与**投影**为准。
_Avoid_: 交付物、附件、产物表
