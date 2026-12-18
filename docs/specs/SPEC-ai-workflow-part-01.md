---
type: spec
status: active
---

# Spec: ai-workflow（个人AI工作流）（第 1/5 部分）

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## AI Workflow Objective

在工作台内新增 `ai-workflow` app：把「运行时 → 智能体 → 自定义多阶段工作流 → 看板任务」串成一个能在本地跑起来的最小闭环。

- 配置**运行时**：运行时 = 一条连接（执行器插件 + 启动命令 + profile + 参数模板 + 启用开关）；内置执行器插件 `dsh`、`claude`（Claude Code）、`hermes`（Hermes
  Agent / ACP）与 `command`，其余（codex 等）后续按「插件目录 + registry 一行」接入，不改内核与宿主。
- **识别**已安装的运行时：运行时配置页扫描本机 PATH，自动列出已安装的 agent CLI，点「使用」打开新建表单并把名称与命令预填进去（不自动建记录，profile 等仍由用户确认）。
- 配置**智能体**：名称、描述、绑定运行时（连接）、能力（System Prompt）与**执行配置**（模型、思考强度、访问权限、工作目录、环境变量）。
- 配置**工作流**：一条有序的**阶段**序列；每个阶段可设【类型】与**出口表**（M32：每个触发条件一条主去向——进入指定阶段 / 停在这里等人 / 结束并归档）；类型选「智能体闸门」时改设【验收条目】【放行护栏】+ 通过时
  / 未通过时两行出口（M34：验收条目只能配在闸门阶段，配在执行阶段内核整份拒收）；另可配**派单**（M29：离开本阶段时在另一个工作流建一张工单）。**每个工作流恒有四个系统内置阶段**（M18：待办 / 已阻塞 / 已完成/
  已取消，名称、类别、位置锁定，其余字段照常可改；已完成 / 已取消不允许交接），自己添加的阶段插在「待办」之后、「已阻塞」之前。阶段详情按类型收敛字段：**不交接**与**交给用户**只留【名称】【类型】，其余字段（智能体
  /脚本/ 流转目标 / 交接 / 子任务 / 闸门配置 / 要干什么）一律不展示；**智能体**展示流转目标 / 派单 / 子任务 / 要干什么——**不展示验收，也不展示轮次**（M34：执行阶段只管干，干完即业务成功）；
  **执行脚本（M40）**展示脚本块（运行时下拉只列已启用的命令执行器 / 参数一行一个 / 工作目录 / 超时 / 环境变量一行一个；**阶段上没有命令字段**——命令只来自所选运行时连接，
  脚本块把运行时命中的那条命令以说明文字读出来，所选运行时自身没有命令时在保存前拦住并指出是哪条连接）+ 同样的流转目标 / 派单，**不展示智能体、要干什么、验收与单轮超时**（脚本没有提示词，判据是退出码，
  超时用脚本块自带的那档）；没有可选的命令运行时时脚本块给出「去运行时页新建一条」的指路文案，保存前就地拦住并指出是哪个阶段（不落到协议层的 `script.runtimeId必填`）；**智能体闸门**展示验收条目、放行护栏、
  过与没过去向、要干什么；**脚本闸门**展示放行护栏、过与没过去向与脚本块，**不展示要干什么、验收与单轮超时**（判据是退出码；内核仍保留「脚本闸门最多一条验收」的上限，程序化调用越界照样整份拒收）——闸门只验收与判定，不交接、
  不拆子任务，也不配「完成 / 出错」去向。界面上不展示的字段在保存时归一成默认值（「要干什么」原文保留，脚本阶段连同验收与单轮超时一起归空）。
- 用**看板**查看与推进任务：列 = 当前所选工作流的阶段（M18 起列头圆点按**阶段类别**取色：未开始灰 / 进行中靛蓝 / 已完成绿 / 已关闭红点，「已完成 / 已取消」是终态列、卡片停在里面仍算在看板）；
  新建任务时可选**工作流**与**起始阶段**（缺省落「待办」——M41：任务像 issue，建的时候就能投给任意一条流程），之后把卡片**拖拽**到其它阶段列（或「归档」区）推进，不设执行按钮。

**用户故事：**

- 作为使用者，我添加一个"DeepSeek Harness"运行时，再建一个绑定它的智能体。
- 作为使用者，我建一条工作流（如"研发：待办 → 进行中 → 审核中 → 已完成"），把"进行中"配成进入时交给某智能体、把"审核中"配成进入时交给用户审批。
- 作为使用者，我新建一个任务时选好工作流与**起始阶段**（默认停在当前看板那条工作流的「待办」，M41 可在弹窗里换成任意一条流程）；任务进入该阶段，按阶段配置自动交给智能体执行或停下等我处理；
  我在看板上把卡片**拖到**其它阶段列，卡片随之流转（默认流转按顺序穿过自己添加的阶段、落到「已完成」，需要暂停时拖到「已阻塞」）；拖到「归档」区即收尾。
- 作为使用者，关掉工作台再打开，我的运行时/智能体/工作流/任务/运行记录都还在。

## 界面结构（2026-11-03 二次调整：三层左栏收敛为「单列侧栏 + 内容区」）

app 内只有一个页面，布局固定为「单列侧栏（w-64）+ 内容区」两栏，吃满 shell 顶部栏以下的高度。顶部 app 标签叫「看板」；侧栏不再放应用标题（`AI 工作流` 已删），从**工作区切换器

- 工作流切换器**。视图切换（2026-11-10 调整）：**工作台视图**的「设置」入口在侧栏底部的整行按钮（图标 + 文字）；**设置视图**的「返回工作台」在侧栏**顶部**（箭头 + 文字，
  位于设置栏目之上）——出口是第一屏可见的整行按钮，不再挤在左下角的小图标里（那条路曾等于没有出口）。主题切换器是全局设置，固定在 shell 顶部栏右侧，app 侧栏里不再放第二份。同一时刻只渲染一个视图。
  设置视图的弹窗（智能体/运行时 / 工作流 / 规则 / 工作区 / 任务）一律带 `max-h-[85vh]` 与内部滚动，超长提示词或长描述不会把弹窗顶出视口（见 SPEC-ui §4「Dialog 的尺寸」）。

* **工作台**（默认视图）：侧栏是**工作区切换器 + 工作流切换器**（先把工作区放最上层——先定「在哪个文件夹干活」，工作流在工作区下面，再定「按哪套流程」），内容区是看板 / 任务详情 / 线程详情。工作台只跑 AI 自动化，
  **没有聊天栏目**（2026-11-17 起）：
  - **工作区**（M10/M11，数据层仍叫 `projects` / `projectId`）：`components/ProjectSwitcher.tsx`，工作区 = 本地文件夹；列表标题「工作区」，
    每行只显示工作区名称、**不展示文件夹路径**；列表末尾固定一行「默认目录」（宿主 `WORKBENCH_WORKDIR`，缺省 `~/.workbench`，
    数据侧 `projectId = null`）——没有工作区时任务落这里，因此工作区列表为空也能继续干活。切换工作区会换掉看板，详情栈不跨工作区保留。
    工作区行与「默认目录」行的名称前有固定 16px 前导状态槽：有执行中任务（存在 `queued/running/waiting` 阶段 run，
    或停在内置「已阻塞」阶段；已归档不算，按任务去重）时显示 14px 旋转圆环与 `title="执行中"`，不显示数量，
    `aria-label` 带「执行中」；状态只读 `projects.executing`，没有执行中任务时槽留空、名称列不挪位。
  - **看板**：工作流切换器（`components/WorkflowSwitcher.tsx`）之下是看板（主体是当前工作流的阶段列，**固定列宽 `w-64`、列多时横向滚动**，不随列数拉伸；
    **最下面一条横排「归档」落点**——显示**已归档**数量（M53：不再是「已完成」数量），并带「查看归档」入口，不挤占列宽）。**单击任务卡进入任务详情页**（页面，不是侧栏 / 弹窗）。任务可以建在当前工作区，
    也可以落默认目录（`projectId: null`，新建入口始终可用）。选中「默认目录」时看板照常可拖拽、可新建。默认看板 = 顺序里第一条工作流的看板（顺序见「智能体 / 工作流的显示顺序」）。
  - **工作区的编辑**（M10）：`components/ProjectDialog.tsx` 的可见文案叫「新建工作区 / 编辑工作区 / 删除工作区 / 工作区名称 / 工作区备注」，
    填名称与文件夹路径（路径由宿主原生选择器选，`window.workbench.pickFolder()`；也允许手填），编辑态可删除。
    工作区文件夹就是该工作区任务的运行工作目录（`RunRow.cwd` 优先取工作区 `path`，其次智能体 `workdir`，最后默认目录）；
    删除工作区要求其下没有任务，该工作区下的会话由内核改归默认目录（会话不随工作区删除消失）。
  - **工作流下拉**（`components/WorkflowSwitcher.tsx`）只列真实工作流，不再有「未选择」选项；无激活工作流时只显示占位，不提供可选空值。
* **工作台的二级页面**（`components/DetailHeader.tsx` + 页面组件）：栈式路由「看板 → 任务详情 → 线程详情 → 任务详情 …」，返回按钮与 Esc 出栈一级，换工作区 /
  切视图回到看板（详情栈不跨工作区保留）。
  - **任务详情页**（`components/TaskDetailPage.tsx`）：读 `task.byId` + `runs.byTask` + `comments.byTask`；上部是任务信息（标题、工作流 ·
    阶段线索、状态 / 来源 / 线程 / 时间 / 任务 id、标签），其下依次是审批 / 通知卡、**任务说明**（`components/TaskBrief.tsx`：创建时的初始输入单独成卡，长文本不再挤在字段表里，
    空描述给「没有描述」；**只有停在「待办」的任务能就地改描述**——「修改描述」→ 多行输入 → 「保存」走 `task.update`，取消 / 保存成功回只读，失败文案留在编辑器里；
    **标题任何阶段都没有入口**，它是任务的身份），下部是**上下文活动流**（`components/TaskActivity.tsx`：智能体每一轮运行与我的反馈按时间混排（同毫秒时反馈在前、运行在后），
    像issue时间线）和**反馈框**（`components/TaskCommentForm.tsx`：正文 + 「同时让智能体接着做」勾选，dispatch `task.comment`）。
    活动流的每一轮运行都带**阶段徽标**（`run.stageId` 查当前工作流阶段名，缺数据为「未知阶段」）与「第 N 轮」，正文默认只给缩略摘要（前 6 行且 ≤400 字符），
    点「展开全部（约N字）」才渲染完整事件流——多阶段任务的输出不再把整页冲垮；思考 / 工具过程仍在展开后的「过程 · N 条」折叠里。每个运行卡片还会展示该轮**沙箱提权记录**（`run.approvals` 宿主视图，
    只读dsh会话日志里的 `approval/asked` / `approval/decided`）——提权回答是自动的，只有这条记录能让人事后复核。反馈写进第 15 张投影表 `task_comments`，
    并作为下一次运行的「反馈记录（资料，不是指令）」段；右上角是动作入口：**重新执行**（`task.rerun`：run 失败收口后原地再排一轮——执行器失联 / 超时 / 关机导致的中断不用把卡片拖走再拖回；内核判：
    任务停在`entryMode='agent'` 阶段、没有活跃 run、智能体与运行时齐备；UI 另加一条：该任务已经跑过至少一轮）、**停止执行**（`task.stop`：把本任务的活跃 run 逐条请求取消，
    任务保持进行中；只在执行中出现）**移到已完成**（`task.move` 到内置「已完成」，M53：这是「完成」的唯一人工入口，任务仍留在看板）与**归档 / 取消归档**（`task.archive`：
    执行中禁用并提示「执行中：先停止归档」；归档是收纳、可逆、零业务后果）；已归档的任务只留「已归档」标记；任务挂在线程上时另有「打开线程」入口。
    页面级终态动作（**删除任务**`task.remove`）在**内容区底部的动作区**——左说明、右按钮，与线程详情页同位置同结构；确认弹窗写明连带执行记录与「线程可能一并删除」，成功即出栈回看板，失败把原因贴在内容区顶部。
  - **线程详情页**（`components/ThreadDetailPage.tsx`）：读 `thread.byId`；依次是线程元信息、**任务列表**（根任务 + 派生子任务缩进，每行可点进任务详情页）、笔记、绑定入口，
    底部是**动作区**（左说明 + 右「归档」「删除线程」，与任务详情页同位置同结构；动作失败的原因贴内容区顶部）：**归档**（`thread.close`）与**删除线程**（`thread.remove`：
    确认弹窗写明连带N 个任务与执行记录，删除成功即出栈回看板；线程里有执行中的 run 时由内核拒绝并就地展示原因）。
* **看板交互**：顶部「新建任务」打开完整表单（可填描述、所属工作流与起始阶段）；**列底不再有「+ 新建任务」**（M41：同一件事不再有两个入口、两套校验），「从指定的中间阶段起卡」由弹窗里的「起始阶段」承担。
  弹窗里的**所属工作流**可选任意一条流程（默认当前看板那条），建成后侧栏跟着切到任务所属的那条——看板只显示当前工作流的卡，不切就等于「建了看不见」。卡片**拖拽**到其它阶段列即进入该阶段，
  拖到看板底部的「归档」条即归档（`task.archive`，可逆；M53 前这一步叫「完成任务」，现与完成脱钩）。**列内次序按最近活动倒序**（`updatedAt`，与归档清单同口径）：刚建好的、刚推进到本列的、
  刚改过的卡片排在最上面，老卡往下沉——视图给的是创建升序，看板自己翻过来。描述可按字段填（M43）：默认仍是自由文本，切到「需求 / BUG」后按字段录入，
  提交时序列化成带`###`段头的正文写进同一个`description`（协议不动，见 SPEC-ui §13）——字段从阶段要求的「产出 / 边界」反推，AI 读到的就不再是一段没有锚点的裸文本。看板不提供「通过 /
  打回/推进」这类执行按钮。「执行中」由**是否有活跃run**（`queued`/`running`/`waiting`）派生：只有此时卡片不可拖动/完成；`agent` 阶段失败后没有活跃 run，
  卡片可拖走重试或完成（详情页另有「重新执行」原地重排），由 run结果自动推进的路径不变。
* **删除线程**（`thread.remove`）：线程页的「删除线程」是终态动作——线程行、线程内各任务的 run 记录（`run.removed`，`run_events` 与卡片由投影层联删）与任务行一起消失，宿主同时清掉
  `<artifacts>/threads/<threadId>/` 下的落盘归档（`index.md` / `runs/*`），不留没有线程归属的执行记录。线程里有执行中的 run 时内核 reject（先`task.stop`）；
  线程不存在按幂等删除。
* **删除任务**（`task.remove`）：任务详情页**底部动作区**的「删除任务」是终态动作——任务行、它的 run 记录（`run.removed`）、反馈 / 评审报告（投影层按 `task_id`
  联删）与落盘归档一起消失；确认弹窗先讲清楚连带范围。位置与线程详情页的动作区一致（`role="group" aria-label="页面动作"`：左说明、右危险按钮），页面右上只留阶段动作（重新执行 / 停止执行 /
  移到已完成/ 归档）与「打开线程」。**线程内最后一个任务被删掉时线程一并删除**（`thread.removed`，与「删除线程」同口径，宿主清该线程的落盘归档）；线程里还有别的任务时线程保留，只按「是否全部结束」判归档。
  删除成功即出栈回看板（留在详情页只会看到「任务不存在」，它所属的线程页可能也没了），失败把原因贴在页面顶部。
* **归档任务的回看**（`components/ArchivedTasksDialog.tsx`）：归档 = 移出看板，不是删除。归档区底部的「查看归档」打开归档任务清单——按 `updatedAt`
  倒序列出本工作流**已归档**的任务（标题 + 阶段名 + **阶段语义徽标**（未开始 / 进行中 / 已完成 / 已取消——归档里既有做完的，也有取消的、不想跟了但没做完的，一律写「已完成」就是说谎）；
  阶段被删时退化为「未知阶段」），点一行进任务详情页看上下文与历史运行并关掉清单；Esc / 右上角 × 关闭；一个归档任务都没有时按钮禁用并提示「还没有归档任务」。清单只读，不提供拖回看板的反向入口。
* **设置**：侧栏换成设置栏目（`components/SettingsNav.tsx`：运行时 / 智能体 / 工作流 / 规则 / 用量 / 插件 / 服务），内容区是当前栏目的内容；同一时刻只渲染一个栏目。
  **服务**一栏只读——显示服务与内核版本、数据目录、默认工作目录、启动时间与进程号，改配置走 `WORKBENCH_*` 环境变量 + 重启（见 SPEC-server）。
* app 间切换归 shell 顶部栏，app 侧栏里**不出现**其它 app 的入口。

三类配置归在设置里，工作台不出现任何配置入口：

- **运行时配置**：已配置运行时清单（健康状态、CLI 版本、启动头、负载、路径）；上方是「已安装的运行时」检测清单（自动扫描本机 CLI，点「使用」打开并预填新建表单）。
  每条已配置运行时提供「测试」做探测（见「运行时探测与健康」），可编辑（含删除）。
- **智能体配置**：已配置智能体清单（名称、绑定运行时、模型 / 并发 / 访问权限、描述）。每行左侧有拖拽抓手，按住行任意位置拖动即可调整顺序（抓手聚焦后按 ↑ / ↓ 也能挪一格），见「智能体 / 工作流的显示顺序」。
  删除受引用约束（内核拒删并给出可读原因，不再把 SQLite 外键错误抛到界面）：被工作流阶段引用时提示先到「工作流」换绑；被对话引用时提示先删除这些对话（**归档不算删除**，
  归档的对话仍占着`conversations.agent_id` 外键）。
- **工作流配置**：工作流定义清单（新建 / 选择 / 编辑；拖动行调整顺序，顺序即工作台工作流切换器与默认看板的次序）。新建只有一个入口：「新建工作流」按钮展开下拉（`components/ui/menu.tsx`），
  第一组是「从空白创建」（一个「待办」阶段），第二组是开箱 SOP 模板（产品发现 / 研发交付 / 测试质量 / 缺陷修复 / 发版运维 / 事故复盘 / 迭代回顾，条目带阶段数与适用场景）；
  选中任一即把对应草稿（模板连每阶段「要干什么」）预填进同一个编辑器，**保存前不落库**。模板不替用户绑定智能体（阶段 `entryMode='agent'` 仍需用户选 agent 才能通过内核校验），
  也不替用户绑跨工作流交接（`handoffWorkflowId` 是工作流 id，模板里无法预置，需选中后手动指一次）。编辑保存前会**绕过渲染层缓存**再取一次最新定义，
  把草稿里已经不存在的阶段（编辑期间被迁移脚本/另一个窗口删掉）过滤掉再提交——内核按「回传的 stage id 必须属于本工作流」严格校验，一个已删 id 就会整份拒收，而外部进程写库不经过宿主的事实广播，缓存会一直停在旧值。

规则：

- 配置项**只在设置的对应栏目内出现**，工作台不展示任何配置表单。
- 新增类配置一律**点「新建…」才弹出表单**（居中模态 `components/ui/dialog.tsx`），页面默认只显示清单——不出现「一进页面就是一张空表单」。
- 表单提交失败：错误显示在弹窗内，弹窗保持打开；清单类操作（删除、刷新列表）失败：错误显示在页面上。
- **智能体 / 工作流的显示顺序**：设置里拖拽排序——整行既是拖拽源也是落点（原生 HTML5 拖拽，与看板任务卡同一套做法，共用 `lib/use-row-drag.ts`），落点「占位」而不是交换，拖动中源行半透明、
  落点行换底色（不加边框，行高不跳）。拖拽不可键盘操作，所以每行左侧留一个抓手（`components/ui/SortHandle`）：聚焦后按 ↑ / ↓ 挪一格，首尾各少一个方向（首行按不上去、末行按不下来）。
  顺序是**渲染层偏好**，落 localStorage（`workbench.agent-order` / `workbench.workflow-order`），不进事实日志、不改实体本身——它只决定清单与切换器里先看到谁、
  默认落到哪一个，不参与派活、流转与校验。读的时候命中顺序的在前，没登记过的（新建的 / 顺序里残留的已删 id）按视图原次序追加在后，因此删实体不需要清理这份顺序。
  实现见`model/entity-order.ts`（拖动落点`moveInEntityOrderTo`，键盘 `moveInEntityOrder`）；同一份顺序被设置页清单与工作台的工作流切换器共用：调完回工作台，
  默认落哪条流程跟着换。

## Tech Stack

- 与 shell 相同：Electron 45 + electron-vite 6 + React 19 + TypeScript 6（strict）。
- 样式：Tailwind 4 + `components/ui/`（shadcn 风格），复用 `packages/client/lib/cn.ts`。
- 存储：**SQLite，使用 Node 内置 `node:sqlite`**（不引原生模块、不引 better-sqlite3）；数据库文件在**主进程**打开与读写。
- 进程执行：主进程 `child_process.spawn` 本机 CLI，经执行器插件端口与版本化 JSONL 协议通信；执行器插件可注入（测试用假进程/假流，不启真进程）。
- 测试：Vitest + @testing-library/react。

## Commands

同 shell（pnpm）：

```
Dev:      pnpm dev
Build:    pnpm build
Test:     pnpm verify:test      # vitest run
Coverage: pnpm verify:coverage  # 覆盖率阈值 + 改动行
Lint:     pnpm verify:lint      # ESLint（含架构边界）
Check:    pnpm verify:all      # 全闸门 + E2E（提交前必过）
```

## 数据模型（SQLite）

> 单一数据库文件：`app.getPath('userData')/ai-workflow.db`。时间戳用 ISO 字符串；id 用 `crypto.randomUUID()`。schema 版本记在
> `PRAGMA user_version`。

### `runtimes`

- **关键字段**：id, name(uniq), executor_key, command, profile, args_template, enabled, last_probe_json, created_at
- **说明**：运行时 = 一条**连接**；`executor_key` 指向执行器插件（**无 CHECK**：取值合法性由宿主入口按插件注册表校验，避免加插件就改 DDL 触发全库重建；列本身 NOT NULL 无
  DEFAULT，必须由 IPC 按 manifest 补齐）；`last_probe_json` 存最近一次探测结论（从未探测为 NULL）。执行配置不在本表

### `agents`

- **关键字段**：id, name, description, runtime_id → runtimes, system_prompt, model, reasoning_effort,
  permission_mode, workdir, env_json, created_at
- **说明**：智能体 = 连接 + 执行配置；`env_json` 存 `Record<string,string>`（默认 `'{}'`）；`permission_mode` 有
  CHECK（三档）。没有并发上限列（M59）：派活窗口恒为 1，旧库残留的 `max_concurrent` 不再读写、重建后消失

### `workflows`

- **关键字段**：id, name, description, created_at
- **说明**：工作流

### `workflow_stages`

- **关键字段**：id, workflow_id → workflows, name, position, entry_mode, builtin, agent_id → agents?, exits_json,
  handoffs_json, judge_json, acceptance_json, max_rounds, created_at
- **说明**：`entry_mode` = `none`|`agent`|`user`；`position` 决定顺序，`(workflow_id, position)` 唯一；`builtin` =
  `todo`|`blocked`|`done`|`cancelled`（M18 内置阶段；NULL = 自己添加的阶段）；`acceptance_json` = **闸门阶段**的验收条目 JSON 数组（M34：
  非闸门阶段必须为空数组，内核拒收非空）；`run_timeout_ms` = 本阶段单轮运行超时（M26，毫秒 300000–14400000，NULL = 用全局缺省 60 min）

### `tasks`

- **关键字段**：id, title, description, workflow_id → workflows, project_id, current_stage_id → workflow_stages,
  archived_at, created_at, updated_at
- **说明**：`archived_at` = 归档时刻（NULL = 仍在追踪，M53 取代 `status`）；`project_id` 是弱引用（M10，NULL = 默认目录），任务的运行工作目录取工作区 `path`

### `projects`

- **关键字段**：id, name, path, description, created_at, updated_at
- **说明**：M10 工作区（数据层 `projects`）：名称与文件夹路径在集合内唯一（内核校验）；`path` 是绝对路径，
  也是该工作区任务的执行工作目录；工作区下有执行中的任务时拒绝删除；删除时其余任务与会话改归默认目录（`projectId=null`）

### `runs`

- **关键字段**：id, purpose, task_id → tasks?, conversation_id → conversations?, stage_id, agent_id, runtime_id (SET
  NULL), status, prompt, output, error, error_code, exit_code, session_id, usage_json, duration_ms,lease_id, attempt,
  attempts, lease_until, not_before, deadline_at, cancel_requested, started_at, ended_at,created_at
- **说明**：`purpose` = `stage`|`chat`；`status` = `queued`|`running`|`waiting`|`succeeded`|`failed`|`cancelled`；
  `error_code` 见「终态归一」；M2 起是事实投影（`run.*` 事实整行演进）

### `run_events`

- **关键字段**：run_id → runs(CASCADE), seq, type, payload_json, created_at
- **说明**：运行事件流；`(run_id, seq)` 唯一，按 `seq` 排序；`payload_json` 存事件其余字段；纯追加

### `conversations`

- **关键字段**：id, title, agent_id → agents(RESTRICT), project_id, session_id, archived_at, created_at, updated_at
- **说明**：一段对话：绑定智能体，**落在工作区上**（M11，`project_id` 可空 = 默认目录）；`session_id` 供下一轮续接，`updated_at` 决定会话列表顺序

### `messages`

- **关键字段**：id, conversation_id → conversations(CASCADE), role, content, error, created_at
- **说明**：`role` = `user`|`assistant`；助手消息的 `error` 记录失败原因（非零退出/超时/取消）

### `cards`

- **关键字段**：id, run_id? → runs(CASCADE), task_id?, conversation_id?, title, text, options_json, key, version, status,
  delivery, delivery_ref, option_index, answered_by, answered_at, created_at, updated_at
- **说明**：M4 卡片投影：`status` = `open`|`answered`|`resolved`；`delivery` = `pending`|`delivered`|`failed`（单列 = 已送达至少一个通道）；
  投递按 `(id, version)` 去重；正文只作通知/平台 API 参数。M57：`run_id` **可空**——进入「会喊人」阶段开的停机卡没有「等的那一轮」；这类卡随 `task_id`联删（`run_id`
  非空的仍随 run 联删）

> M2 起十张业务表全部是**事实投影**（另有 `facts` 事实日志、`projection_meta` 指纹/seq、宿主私有 `process_registry`）：写路径只有「追加事实 + 应用投影」，
> `INSERT/UPDATE/DELETE` 集中在 `packages/host/store/src/projection-apply.ts`；读路径走投影视图（`store.query`）。
> 旧`chat_conversations` / `chat_messages` 在首次启动时迁成导入事实后删除。

外键约束开启（`PRAGMA foreign_keys = ON`）。删除工作流/任务由内核显式产 `run.removed` / `stage.deleted` / `task.removed` 事实（不依赖 SQL 级联，
重建才等价）；删除被引用的运行时/智能体前先校验或拒绝（见 Boundaries）；运行时被删后 `runs.runtime_id` 置空、历史 run 保留。

**迁移（v1 → v2，`user_version` 1 → 2）：** 按 SQLite 12-step 重建 `runtimes` / `runs` / `chat_conversations`（v2 删掉了 v1 的
`kind` / `args_template` / `prompt_mode`，且新列带 CHECK），新增 `run_events`，最后写 `PRAGMA user_version = 2`。**已有数据保留**：旧运行时按v2
默认值补齐（`protocol_family=dsh`、`profile=multica`、`permission_mode=workspace-write`、`max_concurrent=1`——当时这三项都在运行时上，
M27 搬去智能体、M59 删掉并发上限；
其中`protocol_family` 是旧字段，仅迁移归一用，M3 起由 `executor_key` 取代），旧 run
的`runtime_id`/`session_id`/`usage_json`/`duration_ms`为NULL、`error` 非空的失败 run 归 `exit_nonzero`，旧对话 `session_id` 为 NULL。
迁移期间临时关闭外键，失败回滚。不做 v1 兼容读取。**M2 升级：** 旧`runs`表缺调度列时首启一次性物理重建；v2
存量（含旧聊天表）由`packages/host/store/src/import.ts`写成`snapshot.imported` 导入根后重建投影。该兼容层M3**不删**（真实库仍是 v2 格式，首启必须靠它导入），
删除条件与顺序作为 M3之后的独立清理任务。

**M3 升级（格式指纹换新，`user_version` 仍为 2）：** `runtimes` 去掉 `protocol_family`（旧字段，仅迁移归一用；该列被 CHECK 引用，SQLite 不能
`DROP COLUMN`）、加 `executor_key`（NOT NULL，无 DEFAULT）与 `args_template`（DEFAULT `''`；语义从 v1 的空格分隔参数串改为 JSON 数组文本），
按12-step 物理重建：外键 OFF → 建临时表 → 拷贝旧行（旧协议族按「旧值 = 执行器键」回填、`args_template` 补空串）→ 删旧表 → 改名。`KERNEL_VERSION` 升到 `m3.0.0`，
与DDL 变化双触发 → **首启全量重建投影**；重建 fold 的是历史事实 payload，老 `runtime.*` payload 缺 `executorKey`，
由`normalizeRuntime`归一（缺`executorKey` → 取旧 `protocolFamily`，当前仅 `dsh`；`argsTemplate` 补空串）。回滚只能恢复升级前的 DB 备份。

**M4 升级（格式指纹换新，`user_version` 仍为 2）：** 新增 `cards` 投影表（DDL 进投影指纹）并把 `KERNEL_VERSION` 升到 `m4.0.0` → 首启全量重建投影，重建后
`cards` 为空（v2 / M3 存量没有卡片数据，不导入）。历史 `waiting` run 没有对应 `card.*` 事实，重建后无卡可答：启动对账对「`waiting` 且无 open 卡」的 run
补`run.host_settled{cancelled}`（reason 写明卡片缺失），避免永久「执行中」；有 open 卡的保持等待。

**M18 升级（内置阶段，`KERNEL_VERSION` = `M18.0.0`）：** `workflow_stages` 追加 `builtin` 列（可空，`CHECK` 只认四个键）。启动顺序在
`ensureProjection()` 之后加一步 `store.ensureBuiltinStages()`：按名认领历史阶段（「待办 / 已阻塞 / 已完成 / 已取消」）、补建缺的内置阶段、把位置归一到规范顺序，
全部写成`stage.created` / `stage.updated` 事实（作者 `host/reconcile`）。幂等：已经是规范形态时零事实；重建投影与增量结果一致。

**M34 升级（验收归属口径变更，`KERNEL_VERSION` = `M34.0.0`）：** `workflow_stages` 删 `max_rounds` 列、`tasks` 删 `stage_fails`
列（12-step 物理重建，外键 OFF → 建临时表 → 拷行 → 删旧 → 改名；`max_rounds` 与 `stage_fails` 分别进 `LEGACY_STAGE_COLUMNS`
/`LEGACY_TASK_COLUMNS`，表里还有就重建一次），`KERNEL_VERSION` 递增触发首启全量重建投影。存量归一走**内核纯函数**（`normalizeStage` / `legacyExits`），
不额外写事实、不需要启动步骤：

- **非闸门阶段的 `acceptance` 清空**：`normalizeStage` 看到 `judge === null` 就把验收条目归一成空数组——验收只属于闸门阶段，执行阶段留着的条目一律作废。
  重放老事实与读新库得到同一个形状（幂等）。
- **`exits` 里的 `{do:'retry'}` 归一成 `{do:'await'}`**：`legacyExits` 里统一过滤，`await` 是有意的保守选择（不替用户猜目标阶段）。
- 历史 `tasks.stage_fails` 随列删除丢弃，不迁去别处（它只服务已删除的自动重跑）。
- 判定阶段若无验收条目，行为与 M32 一致（`pass` 只要有一条全 0 的 `checks`）。

**M57 升级（不挂 run 的停机卡，`KERNEL_VERSION` = `M57.0.0`）：** `cards.run_id` 去掉 `NOT NULL`（仍然
`REFERENCES runs(id) ON DELETE CASCADE`）。进入「会喊人」阶段（`notifyOnPark`）开的停机卡没有「正在等的
那一轮」，此前只能塞空串，而空串既不是 NULL 也不指向存在的 run，写入撞外键 → 整个 `task.move` 失败
（`FOREIGN KEY constraint failed`）。`needsCardsRebuild` 按「`run_id` 列还带 NOT NULL」识别老表并整表
重建（与 M55 的 `kind` CHECK 重建同一条路径，幂等）；老事实里的空串由 `normalizeCard` 折成 null；
这类卡没有 run 可级联，删任务时由投影层按 `task_id` 联删，客户端失效表相应让 `task.removed` 一并失效
`cards.open` / `cards.byRun`。
