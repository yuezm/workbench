---
type: reference
status: archived
---

# 测试用例目录：手动验收清单（感官/系统行为，无法自动化）（TC-AIW-122 – TC-AIW-136）

> 返回 [TEST-CASES-manual.md](./TEST-CASES-manual.md)

## 手动验收清单（感官/系统行为，无法自动化） · 第三册

### TC-AIW-122

- **验证点**：智能体是下拉、不是让人手打（2026-11-15）：`ConfigField.select` 支持动态候选 `optionsFrom: 'agents'`（与静态 `options` 二选一，未知来源 / 非
  select 使用都判非法）——设置页订阅内核视图 `agents.all`，**显示名称、落库 id**（改名不影响绑定），旧配置存名字也按名字认出来仍按 id 选中，认不出来（智能体被删）留一条「（找不到对应智能体）
  」而不是静默清空；列表为空时给「先去智能体页新建」的指路提示；下拉**空值写空串**（其余字段空值不写入），选回「不接收入站（只发卡）」才真的清掉旧绑定；飞书连接面板的连接级智能体同一个下拉，列表行按 id 显示名称

- **层级**：单元

- **来源**：`protocol/plugin-host.test.ts` + `plugins/channels/feishu.test.ts` +
  `renderer/.../{PluginsManager,FeishuConnections}.test.tsx`

### TC-AIW-123

- **验证点**：（历史，已被 1.4.0 的只推拍板卡取代）零配置起步：没登录也能用（M46，2026-11-15）：飞书连接**不再因为「没有接收人 / 没有登录人」而整条跳过**——入站事件解析出 `chatId`，
  第一条私聊把发送人与会话认下来（`adopt`），卡片与回帖随后都发到那个 `chat_id`；认人只发生一次，名单非空后别人的消息一律忽略（默认拒绝不动）；「有登录人或配了接收人」时不吃新发送人；
  只有「发群却没点名谁能答」仍跳过整条连接；没有落点时卡片不发但只提示一次日志，连接不哑

- **层级**：单元

- **来源**：`plugins/channels/feishu.test.ts` + `plugins/channels/feishu-multi.test.ts`

### TC-AIW-122b

- **验证点**：成功提示走轻提示而不是错误条（2026-11-15）：新增覆盖层组件 `Toast`（`components/ui/toast.tsx`，SPEC-ui §4）——`role="status"` + 容器常驻
  `aria-live="polite"`（成功用 polite 播报，不打断读屏），约 2.4s 自动消失，多条依次排队、可 `dismissToast` 提前收，`ToastHost` 挂在 `Workbench` 根上一次、
  卸载即清空队列（切 app 不带走上一条）；飞书连接的「已保存 N 条连接」「已新建 profile」「登录完成」三处成功提示从 `FormError` 移出改走 `toast(...)`，
  面板里只剩真正的错误条（`FormError` 仍 `role="alert"`），保存成功不再留一条红条等人关

- **层级**：单元

- **来源**：`renderer/src/components/ui/toast.test.tsx` + `renderer/src/apps/ai-workflow/components/FeishuConnections.tes
t.tsx`

### TC-AIW-124

- **验证点**：本机 profile 能删、登录目标看得见（2026-11-15）：飞书连接面板的「接入新应用」块新增「删除 profile」——选一个后第一次点只抬起确认态（旁边给「取消」），确认后才调 `lark-cli
profile remove <name>`（名字走位置参数，不带 `--profile`；失败帧 / 非零退出 / 桥接抛错都折算成可读提示），成功后重新探测并轻提示，连接表单与登录目标里指向被删 profile
  的选择一起清回空值（指向别的 profile 时原样保留）；非法 profile 名在本地就拒（`LARK_PROFILE_PATTERN`，不跑 CLI）。**登录目标改由该块自己的下拉决定**（空 = `lark-cli` 当前
  profile，行内显示「登录目标：X」），新建 profile 成功后自动指向刚建的那个、刷新前也不显示成「当前 profile」，不再复用「新增连接」区的 profile 下拉（此前不填就落到当前 profile，建完
  profile 再点登录会登录到别的应用上）；协议 `LarkAdminAction` / `LarkAdminResults` 增 `remove-profile`

- **层级**：单元

- **来源**：`host/lark-admin.test.ts` + `server/http.test.ts` + `renderer/.../FeishuConnections.test.tsx`

### TC-AIW-125

- **验证点**：飞书面板按「一段一件事」重排版式（2026-11-15）：设置 → 插件 → 飞书拆成四段——①状态卡（`FeishuStatusCard.tsx`：状态点 + 结论「可用 / 待登录 / 未就绪 / 撞车」+
  `lark-cli` / 工作区 / 身份 · token 三格 + 接入链路一行，结论不重复写 `appId`，撞车或探测失败才多出告警行）；②连接列表（每行名字 + 健康度徽标「就绪 / 未登录 / 本机没有这个 profile
  / 跟随当前登录」+ `profile · 落点 · 智能体`，行内「编辑 / 移除」，空态只给说明、主入口统一为右上「添加连接」）；③本机应用一行摘要 + 「管理本机应用」；
  ④插件参数分组（写明「连接里没单独指定的项用这里的默认值」）。**连接改成弹窗**（`FeishuConnectionDialog.tsx`）：新增与编辑共用一张表单并回填，落点用分段「跟随登录人 / 私聊某人 /
  发到群」而不是两个并排输入框（配置里 `chat` 优先于 `user`，两个都能填时无法预判落点），选了落点却没填地址就地 `role="alert"` 报错、不静默退化成发给自己，连接名与 profile 都空也报错且弹窗不关；
  绑了已删除 profile 的旧连接在下拉里补一条「（本机没有）」兜底项。**本机应用改成 profile 表**（`FeishuAppDialog.tsx`）：一列一个字段（profile / 应用 / 登录人 / token /
  操作），新建是表格上方主操作（本机一个 profile 都没有时表单直接展开），**登录与删除是行内操作**（点哪行登哪行，请求带该行名字；授权指引挂在该行下面一行，链接文字固定为「打开授权页」、完整设备码地址进 `title`
  —— 原样铺开长 URL 会撑宽表格把右侧操作列挤出可视区，真机复现后修掉），删除只让那一行进确认态（同行 `×` + `确认删除`），删成功后重探并收起该行展开的指引、删别的行不动它；表头与单元格
  `whitespace-nowrap` + 名字/应用列截断，确认态不再把列挤成逐字换行

- **层级**：单元 + 人工

- **来源**：`renderer/.../FeishuConnections.test.tsx` + `renderer/.../PluginsManager.test.tsx`

### TC-AIW-126

- **验证点**：「我已完成授权」按状态判定、错误文案剔掉 CLI 日志（2026-11-15）：`lark-cli auth login --device-code` 会把进度日志打到 stderr（`[lark-cli]
device-flow: token response received`），并在「token 已拿到但写 token 存储失败 / 抢锁超时」时仍非零退出——原实现把 stderr 开头 300 字符直接当失败原因，
  界面上就是一条红字「[lark-cli] device-flow: token response received」，既不是错误也看不出该做什么。`host/lark-admin.ts` 新增 `reasonLines`（剔掉
  `[lark-cli]` 日志行与空行）与 `exitReason(code, stdout, stderr)`（失败信封优先，含「日志与 JSON 帧混在一段时逐行找帧」→ 剩余行 → 带退出码的兜底建议），`loginPoll`
  在退出码非零时先用 `whoami` 复查该 profile（`--profile <name> whoami`），token 真在就返回 `ok:true`；`add-profile` / `logout` /
  `remove-profile` 的非零分支一并改走 `exitReason`（顺带修掉「没有任何输出时回一句空文案」）。`login-start` 也改为「stdout 里真带着链接就照样给出链接，否则给
  `exitReason`」

- **层级**：单元

- **来源**：`host/lark-admin.test.ts`

### TC-AIW-127

- **验证点**：飞书配置面收口：只剩「一条连接」（M46 收口，2026-11-15）：飞书 manifest 不再声明任何标量字段（`config: []`），设置页「插件参数」整块不渲染——`agent` / `lark` /
  `user` / `chat` / `answerers` 五项从表单撤掉，只在 `connections` 为空时作为旧配置兜底（`readFeishuConnections` 的 legacy 分支；连接存在时该函数提前返回，
  五项一行都不读）；连接里 `agent` 留空的口径统一成「只发不接」（`agentLabelOf` 返回「只发不接」、弹窗 hint 与下拉空项同文案）——原先写的「留空跟随插件设置」与 `inbound: conn.agent
!== null` 的实现不符，标量 `agent` 撤掉后更无从跟随；状态卡底部开放平台入口从「接入还差一步：订阅…」改成陈述「长连接要求订阅 card.action.trigger 与
  im.message.receive_v1（订阅状态探测不到，这里只给入口）」，不再对已订阅的应用恒报缺一步

- **层级**：单元

- **来源**：`plugins/channels/feishu.test.ts` + `renderer/.../{FeishuConnections,PluginsManager}.test.tsx`

### TC-AIW-128

- **验证点**：面板独占键必须能到插件（2026-11-15，线上 bug）：飞书里给「岳智明的工作台助手」发私聊，工作台毫无反应（当时；入站已随聊天下线）——真机现象是只有 `event consume
card.action.trigger` 进程、**没有 `im.message.receive_v1` 进程**，`lark-cli` 命令行也没有 `--profile`。根因：`resolvePluginConfig` 只下发
  manifest 声明的字段，而 `connections` 按 SPEC-plugins §413 不由 manifest 声明（否则会连通用表单一起渲染），于是设置页「飞书连接」面板写进
  `plugin_settings.config` 的 `connections` 被白名单整条丢掉，通道退回 legacy 单连接：`profile` 丢（跟 CLI 当前登录走）、`agent` 丢（`inbound` 判断为
  false → 入站监听根本不启动）。修复口径：**内置插件**在 manifest 声明字段之外透传设置里的未声明标量键（`connections` 这类面板独占键必须能被插件读到），外部插件仍按 manifest
  白名单收（第三方插件的配置面由清单唯一决定）；非标量（脏投影里的对象 / 数组 / null）不下发

- **层级**：单元

- **来源**：`host/plugins/settings.test.ts`（透传 + 非标量拒收 + 飞书 `connections`→`readFeishuConnections` 端到端）

### TC-AIW-129

- **验证点**：Windows `.cmd` 垫片吃引号：飞书回执发不出去（2026-11-15，线上 bug，接 128）：当时入站与派活已通（库里落了「你是谁」与模型回答），但飞书会话里只有用户消息、
  **没有机器人回帖**（入站与回帖已随聊天下线删除，这里留的是垫片本身的事实）。真机复现：`spawn('lark-cli', […'--content', '{"text":"…"}'], { shell: true })` 经
  `cmd.exe` 后程序收到 `{text:…}`，`lark-cli` 报 `--content is not valid JSON`；带 `a"b & c 100%` 的正文还会被 `&` / `%` 撕开。修复：宿主
  `host/process.ts` 的 `defaultSpawn` 在 `shell: true` 时先 `resolveShimScript()` 读 `.cmd` / `.bat`，把 npm 垫片的 `"%_prog%"
"%dp0%\…\x.js" %*` 折回「`node` + 脚本」直接 spawn（`shell:false`；服务端进程本身就是 node，不需要再借 `ELECTRON_RUN_AS_NODE` 把桌面二进制退化成 Node），
  参数原样进 argv；垫片不存在 / 解析不出绝对脚本就退回原 shell 行为。`+messages-send` 的 `--content` 没有 stdin 形式，发卡与改卡只能靠这条通路

- **层级**：单元 + 人工（真机发一张卡）

- **来源**：`host/process.test.ts`（折回 node+脚本、参数原样；解析失败退回 shell）

### TC-AIW-130

- **验证点**：脚本闸门与智能体闸门共用证据口径（M41，2026-11-17）：起因是「一个阶段只能跑一条命令」引发的组合需求，根因是脚本闸门只有一个 `exitCode` 与最多一条验收。口径——退出码 `null` →
  没给结论（原地停、不消耗预算）；退出码非 0 → `fail`（进程事实，脚本自报 `checks` 全 0 也不翻案）；退出码 0 且回执块给了 `checks` → 各条 `exitCode` 必须全 0 并按
  `acceptance: n`（1 基）逐条覆盖验收（证据里有非 0 → `fail`，漏覆盖 → 没给结论）；退出码 0 且没给 `checks` → 退出码即全部结论（验收条目只作配置记录）。校验层删掉「脚本闸门最多一条验收」；
  编辑器里脚本闸门恢复验收块（展示 / 保留 / 保存不再归一成空），「要干什么」「单轮超时」仍不展示；脚本块文案说明「回执块 `checks` 给逐条证据，不给只按退出码」（**M42 起 `checks` 改由执行器按步骤实测，见
  TC-AIW-131**）

- **层级**：单元

- **来源**：`kernel/decide.run.test.ts`（脚本闸门 6 条）+ `kernel/scopes/workflow/stage-validation.test.ts` +
  `renderer/src/apps/ai-workflow/components/WorkflowEditor.test.tsx`

### TC-AIW-131

- **验证点**：脚本步骤（M42，2026-11-17）：阶段脚本从「一条 argv」扩成 `steps`（同一连接上 1–8 组 argv，逐条执行、逐条产 `checks`）——`Turn` 用 `steps` +
  `runAll` 取代 `args`；`command` 执行器逐步 spawn、多步时每步在 output 与事件流里带 `## 标签` 段头、聚合退出码取首个非 0、整轮预算（`timeoutMs` 是所有步骤共用）耗尽即停并按
  `timeout`/`exitCode=null` 收口、提示词只写第一步 stdin；执行器实测的 `checks`（`cmd` = 步骤标签、`acceptance` 原样带回）覆盖脚本自报的回执块；
  脚本闸门保存时要求每条验收都有步骤指向它（越界 / 漏覆盖分别有文案）；投影把 M40 的 `args` 归一成一步并补 `runAll=true`，编辑器提供步骤增删改 / 对应验收 / 跑法，`cleanScript`
  把老形状就地升级。同时修脚本并发窗口：`agentId=null` 的 run 按**连接**（`runtimeId`，每连接 1 个）计窗口，不再全系统共用一个 `null` 位；线程闸门与执行目标窗口都过了才占位

- **层级**：单元

- **来源**：`plugins/executors/command/command.test.ts` + `kernel/scopes/workflow/stage-validation.test.ts` +
  `kernel/decide.run.test.ts`（脚本窗口 2 例）+ `kernel/decide.test.ts` + `host/scheduler.test.ts` +
  `host/store/projection-apply.test.ts` + `renderer/src/apps/ai-workflow/{components/WorkflowEditor,model/stage-script
}.test.*`

### TC-AIW-132

- **验证点**：判定证据落库与无结论留痕（M49，2026-11-17）：`Run` 增可选 `checks`（逐条 `{cmd, exitCode, acceptance}`），结算时从回执带上并落
  `runs.checks_json`（空证据不写键、投影统一补 `[]`，老行同样为空数组；列走 `RUN_M2_ADDED_COLUMNS` 的 ALTER 路径，不递增 `KERNEL_VERSION`）；
  任务详情的运行卡片新增「判定证据」表（标签 / 退出码 / 对应验收，无证据不渲染）；闸门原地停下时追加一条 `task.comment_added` 说明原因（拿不到退出码带 errorCode / 第 n 条验收没有全 0
  证据带证据条数 / 证据不足），跟着去向走的情形不加；编辑器脚本块新增「复制自」——同草稿里其它脚本阶段整套复制步骤 / 目录 / 环境变量 / 超时 / 跑法，`ScriptLinesField` 按刷新代号重挂载

- **层级**：单元

- **来源**：`kernel/decide.run.test.ts` + `host/store/projection-apply.test.ts` + `protocol/entities.test.ts` +
  `renderer/.../{TaskActivity,WorkflowEditor}.test.tsx`

### TC-AIW-133

- **验证点**：按轮次回溯执行情况（M47，2026-11-18）：线程上下文新增独立预算段「`## 执行索引`」（每轮一行：轮次 · 阶段 · 状态 · 时刻 · `runId` · 摘要；≤`runsChars`=2600 码点
  / `indexRuns`=24 条，超出折叠成计数；段内自带 `output.md` 路径与读取白名单，本线程没有任务时也成立）；「最近一轮产出」改成按「有产出」取材——智能体轮优先、跳过取消轮（正文只剩「已取消」）
  与脚本轮（正文是命令 stdout），无正文时不写产物路径；索引摘要对脚本轮取退出码 + 错误首行而不是 stdout 横幅；宿主 `readRunMetas` 对缺 `meta.json`（终态前被杀 / 归档失败）或坏 JSON
  的目录从 `prompt.md` 头部注释兜底（runId / turn / 任务 / 阶段 / 智能体 / 派发时间，状态记 `unknown`），索引不再跳号。起因：一条 9 轮线程的提示词只列 1 轮、产出段被取消轮占成 20
  字节骨架、且指向一个不存在的 `output.md`

- **层级**：单元

- **来源**：`kernel/scopes/thread-context.test.ts` + `host/artifacts.test.ts`

### TC-AIW-134

- **验证点**：提示词文档结构（M36，2026-11-18）：按人反馈修 prompt.md 三处结构问题。①**一级标题不再平铺**：阶段说明 / 验收 / 本轮正文 / 闸门判定 / 打断规则收进 `# 阶段：名称` 容器做
  `##` 小节（无阶段名时容器是 `# 执行约定`），打断规则的四个小节随之降为 `###`——此前同类内容与「任务」「回执块」同级平铺，一份提示词有六个一级标题、读不出从属关系。②**标题不跳级**：新增
  `demoteHeadings(text, level)`，人写内容（任务描述、阶段说明、`agent.systemPrompt`）里的标题按最小一级平移到「段标题 + 1」，其余按相对差同向平移、夹在 1..6，
  代码围栏内不动——此前 `# 任务` 后面直接是 `### 需求描述`（`serializeBrief` 产出的段头），且 `serializeBrief` 同步改用 `##` 段头。③**系统提示成段**：
  `agent.systemPrompt` 不再裸拼在最前（紧跟宿主派发注释块、接 `# 任务` 时像注释块的附属列表），改由 `systemPromptText` 产出 `# 系统提示` 段；聊天首轮同样，`## 回答要求` 收进
  `# 对话记录`，`CROSS_TASK_RULE` 收成线程上下文段的 `## 跨任务按需取用` 小节。层级不变量用例逐行核对「任一标题最多比上一个深一级」

- **层级**：单元

- **来源**：`tests/kernel/scopes/prompt.test.ts`（层级不变量 + 段标题级别）+ `tests/kernel/decide.test.ts` / `decide.chat.test.ts` /
  `tests/host/chat.test.ts`（逐字文案）+ `tests/renderer/.../task-brief.test.ts` / `TaskDialog.test.tsx`（`##` 段头）

### TC-AIW-135

- **验证点**：提示词只留一个一级标题（M36 追加，2026-11-18）：上一版把同类段收进「阶段」容器后仍有四个一级标题（系统提示 / 任务 / 阶段 / 回执块），人判定「不合理，只能有一个」。改为**全篇单一根**：
  任务提示词 `# 本轮提示词`、聊天首轮 `# 本轮对话` 占唯一的 `#`，其余段一律 `##`（系统提示 / 任务 / 来源工单 / 阶段 / 反馈记录 / 线程上下文 / 回执块），段内小节 `###`（要做什么 / 验收 /
  本轮正文 / 闸门判定 / 打断规则、线程上下文里的任务/运行/卡片/笔记/资料/任务索引/执行索引/最近一轮产出/待修复清单、跨任务按需取用），人写内容按 `demoteHeadings` 对齐到「所在标题 + 1」（任务描述 →
  `###`、阶段说明 → `####`）。各段函数加 `level` 参数（默认 1，提示词里传 2/3），`thread-context.ts` 整体降一级

- **层级**：单元

- **来源**：`tests/kernel/scopes/prompt.test.ts`（`expect(text.match(/^# /gm)).toHaveLength(1)` + 层级清单）+
  `tests/kernel/scopes/thread-context.test.ts` + `decide.test.ts` / `decide.chat.test.ts` / `tests/host/chat.test.ts`

### TC-AIW-136

- **验证点**：话题统一（M50，2026-11-18）：派单不再每次开新话题——`StageHandoff.thread` 取 `inherit`（缺省）/ `new`，归一收口 `handoffThreadOf`；
  `inherit` 时派单卡 `threadId` = 来源任务话题，`withTask` 的 `parentInThread` 让它在话题树里成为来源卡的子节点（不进 `rootTaskIds`），`new` 仍开
  `source='handoff'` 隐式线程；来源任务没有话题（老数据）时退化为新开。投影两处 `normalizeStage` 补显式 `thread`，`sameHandoffs` 只改该字段也判不等（否则编辑器保存静默丢配置）
  。配套：事件复用候选收窄到「同工作流 + 非派单产物」（同一入口的新消息不会给审查卡加轮）、跨流程时线程上下文只注入 `author='owner'` 笔记并留一行说明、线程页跨流程话题的任务行标所属工作流、
  删除确认写明跨流程工单一并删除

- **层级**：单元

- **来源**：`tests/kernel/scopes/workflow/stage-handoffs.test.ts` + `tests/kernel/scopes/handoff.test.ts` +
  `tests/kernel/scopes/rules.test.ts` + `tests/kernel/scopes/thread-context.test.ts` +
  `tests/kernel/scopes/project.test.ts` + `tests/host/store/rebuild.test.ts` +
  `tests/renderer/.../ThreadDetailPage.test.tsx` / `WorkflowEditor.test.tsx`
