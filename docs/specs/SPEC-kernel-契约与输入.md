---
type: spec
status: active
---

# Spec: kernel · 契约与输入

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)

## Kernel Objective

固定「输入 → `decide` → 事实 → `project` → 投影」链路，让阶段流转、调度、审批挂起、失败重试、跳数熔断与
[准入授权](./SPEC-authority.md)「概念」只在内核定义一次。
开库、重建执行、spawn、通知、UI 与 HTTP 都在宿主或插件。

## 派活单位：智能体

- **智能体（Agent）**：派活目标 + 执行配置（Instructions、模型、思考强度、访问权限、环境变量、`maxConcurrent`），绑定一个运行时。
- **运行时（Runtime）**：一条连接——`executorKey`、启动命令、profile、参数模板、启用开关、探测结论；不含执行配置。
- **执行器插件（Executor）**：协议适配，无状态，按 `runtime.executorKey` 从注册表选，不是派活目标。

派活链：**工作流规则或事件 → 任务（工作流 + 阶段）→ 阶段 `entry_mode`（agent / script / user / none）→ 绑定的智能体或脚本 →
运行时 `executorKey`**；**cron 智能体规则 → 新对话 → `purpose='chat'` 运行 → 智能体 → 运行时 `executorKey`**。
工作流规则只建任务，不直接派 run；任务本身不携带「派给谁」的指令。内核只校验 `executorKey` 形状（`^[a-z][a-z0-9-]{0,63}$`），取值合法性由宿主按注册表判。

权限与工作目录折算：`permissionMode` 映射 `run.access`（闸门阶段至少 `full`，否则跑不了验收命令）；
`run.cwd` 取项目文件夹，无项目时为空串（宿主换成默认工作目录）。并发窗口按智能体 `maxConcurrent`（1–8，默认 1），脚本按连接 1 条。

## 类型契约

- 输入分两类：带 `commandId` 的用户命令（`COMMAND_NAMES`）与宿主内部输入（`HOST_INPUT_NAMES`，不经 HTTP、无 `commandId`）。
- 决策是纯函数：同 `(视图切片, 输入, now, env)` 必得同一结果，不读时钟、随机数或外部 IO，不抛业务异常；
  非法输入返回拒绝回执（`reject`，错误码 `invalid_input` 等 `Reason` 之一），成功返回事实草稿列表。宿主内部函数签名见
  [ARCHITECTURE-内核与分层.md](../architecture/ARCHITECTURE-内核与分层.md)「内核端口与投影编码」。
- 宿主装载视图只取该输入声明的投影表切片，禁止无声明全表装载；下次唤醒时刻汇总 cron、`notBefore`、租约与提醒等到期项取最近值。
- 投影是事实的纯函数映射，实时写入与全量重建共用同一映射，同一事实集实时投影与任意顺序分批重建结果逐表全等。
- 选项去向 `OptionAction`：`{do:'goto', stage}`（按阶段名跳转）或 `{do:'retry'}`（原地重跑）或 `{do:'await'}`（原地等待）或
  `{do:'close'}`（结束并归档）；`goto` 的 `stage` 去空白非空且 ≤100 字，其余动作的 `stage` 须省略或为 `null`（给了非空值即拒收）。卡片的 `optionActions` 与
  `options` 平行对应（每项 `OptionAction | null`，数量须与 `options` 一致、≤20 项）；缺省、`null` 项按无去向处理；
  带任何去向的卡不过期，作答语义见 [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」。
- 协议包另导出连接器契约（请求/应答类型、连接器环境键与路由路径，`platform` 为不透明平台名），口径见
  [SPEC-code-host-connector.md](./SPEC-code-host-connector.md)；连接器卡片的常量、正文与阶段说明属连接器能力，不在协议包内。
- 协议包还导出内核与客户端共用的纯校验与提示：选项去向判定 `isOptionAction`（与协议校验同口径，供回执预过滤复用）与
  阶段重名提示 `duplicateStageNameMessage`（内核拒收与阶段画布拦截同一文案）。
- 可重建状态投影涵盖：任务、工作流与阶段、智能体、运行时、项目、运行与运行事件、对话与消息、卡片、规则集与规则触发记录、线程、插件设置、
  任务反馈、评审报告、事件与事件跳过记录、授权与研判结论。原始事实日志本身不可被清空。
- `Limits` 缺省值：`maxStagesPerWorkflow=50`、`maxArrayLength=500`、`maxHops=8`、`leaseMs=600000`（10 min）、
  `heartbeatMs=30000`、
  `maxAttempts=3`、`backoffBaseMs=15000`、`backoffCapMs=60000`、`runTimeoutMs=3600000`（60 min）、`cancelGraceMs=3000`、
  `killAfterMs=2000`、
  `maxFramesPerBatch=500`、`maxSpawnItems=32`、`maxSpawnDepth=8`。测试可注入缩短值，语义不变。

## 输入目录

用户命令（owner 发起，均带 `commandId`）。`commandId` 幂等唯一口径：相同 `commandId` 重放直接返回首次产出的回执事实、不重复执行（零事实成功也记幂等，重放返回空事实）；
被拒绝（`reject`）或校验失败抛错时不记 `commandId`、不缓存拒绝结果，同一 `commandId` 重发会重新校验与执行。具体命令清单：

- `task.create`：标题必填、工作流与起始阶段有效；父任务存在且未结束、同工作流同项目；项目给了必须存在；按阶段 `entry_mode` 进入。
- `task.move`：无活跃 run；落点即目标，落内置完成/取消阶段同批产 `task.finished`；偏离自然去向时追加 `system` 评论。
- `task.update`：只认 `description`（标题不可改），且任务停在 `todo` 内置阶段；去空白后与现值相同则零事实。
- `task.archive`：无活跃 run；只写 `archivedAt`（`archived:false` 清除）；业务完成看阶段类别，不看归档时间。
- `task.tier`：改任务档位并产 `task.tier_changed`。
- `task.stop`：任务存在；对活跃 run 产 `run.cancel_requested`（`by='owner'`）并撤销该任务所有未撤销的授权
  （`reason='stop'`，不分人工或规则授予，见 [SPEC-authority.md](./SPEC-authority.md)「撤下」）；终态由宿主落 `run.cancelled`。
- `task.remove`：删除任务、执行记录与相关投影；顺带按线程剩余任务决定线程关闭或 `thread.removed`（见 review / task 详情分册）。
- `task.comment`：正文去空白非空、≤2000 字；`rerun=true` 且停在派活阶段且无活跃 run 时再排一轮。
- `task.rerun`：任务未结束、无活跃 run、当前阶段为 `agent`/`script` 且目标与运行时有效；否则 reject。
- `task.reask`：限 `agent` 入口。闸门轮次数 ≤1 时补 `verdict`/`checks`；非闸门在报告打回本阶段且仍有 open 阻断项、轮次数 ≤2 时补 `addresses`（均续接会话）。
- `thread.open` / `note` / `close` / `bind` / `remove`：笔记 ≤2000 字；`bind` 的入口未被占用；`remove` 要求线程内无活跃 run。
- `card.answer`：卡为 `open`、`optionIndex` 在范围内；普通 ask 卡要求 run 为 `waiting`（`stall` 卡只确认接手、不续接 run）；同 run 的 open
  卡全答完才续接。所选选项带去向时先结算等待 run（终态、不走出口表、不续接）再按去向动任务（`goto` 按阶段名唯一匹配且
  非当前阶段，`retry` 要求当前阶段可派活，`await` 停在当前阶段，`close` 结束并归档）；去向不可执行整次 reject 零事实，
  细则见 [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」。
- `card.resolve`：卡为 `open`；置 `resolved{reason:'manual'}`，不改 run 状态。
- `workflow.*` / `agent.*` / `runtime.*`：引用完整、字段合法；阶段名去空白后必填且唯一（内置与用户阶段一起判重，重复拒收
  `阶段名称「<名称>」重复，请保持阶段名唯一`）；有活跃 run 拒改阶段；被引用时拒删。`runtime.probe` 由宿主编排，进 `decide` 返回
  `unsupported`。
- `project.create` / `update` / `remove`：名称与路径必填且唯一；`mainBranch` 可选（创建缺省空串，更新缺省保持、空串/空白清空），
  trim 后非空须为合法 git 分支名形状，非法拒绝 `invalid_input`；有执行中任务拒删；删除把其余任务与会话改归默认目录（`projectId=null`）。
- `rules.replace` / `rule.trigger` / `rule.replay`：规则整批校验（目标三选一互斥、脚本运行时与工作区存在、
  cron 规则不得经非闸门阶段绑定 `danger-full-access` 智能体，非法整批拒）；手动触发工作流目标建任务并返回 `Task`、
  智能体目标直接跑一轮对话、脚本目标入队独立 `stage` 运行并返回 `null`；规则事件回放。
- `plugins.replace`：整批校验非密钥插件设置，非法整批拒；secret 不在命令内。`plugin.set` 由宿主编排，`decide` 直接返回 `unsupported`。
- `app.event`：`appId + eventType` 在白名单内、摘要 ≤200 字；产 `event.received`（`source='app'`）并走规则匹配。
- `chat.create` / `send` / `remove` / `cancel` / `archive`：同一对话同时只跑一轮；`projectId` 可省；本模块界面不提供入口。
- `review.export`：导出评审报告，由宿主编排落文件（内核校验任务存在、归属项目且定位得到对应报告后零事实放行，
  宿主按同一报告定位口径落文件）。

宿主内部输入（`actor` 限宿主或内核）：

- `event.received`：字段格式与多余字段处理见 [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「指令数据分离」，
  准入判定见 [SPEC-authority.md](./SPEC-authority.md)「准入表」；先按「跳数熔断」查跳数，再入账、准入与规则匹配。
- `run.claim`：运行时已配置且启用、`capacity` 1–8；领取前做授权重校验（见 [SPEC-authority.md](./SPEC-authority.md)「恢复前重校验」），
  再按窗口放行产 `run.claimed`。
- `run.heartbeat`：`leaseId` 匹配当前租约 → `run.lease_extended`（只延 `leaseUntil`）。
- `run.receipt`：run 匹配、`leaseId` 与 `turn` 对应当前轮 → 终态事实 + 回执字段效果 + 阶段流转；只有 `later`（无 `ask` / `notices`）
  时不落终态，回 `queued`（`notBefore=later`、`turn+1`、续接同会话；脚本轮保留原 `prompt`、不续接）；同时有 `ask` 时 `ask` 优先。
  不匹配产 `run.receipt_rejected`（不重复推进）。定时任务触发的聊天 run（`purpose='chat'` 且 `ruleId` 非空）剥离
  `ask` / `later` / `notices` / `resolves` / `spawn` 后按 `status` 落终态写 `output`；其派生事件 `source` 强制加 `derived:` 前缀。
- `run.frames`：批量协议帧入账（超单批 500 上限分包，不丢弃）。`run.cancel`：run 为 `queued`/`running`/`waiting` → `run.cancel_requested`。
- `run.host_settled`：宿主兜底终态（`run.failed` / `run.cancelled`）。`card.delivered` / `card.delivery_failed`：投递回报。
- `clock.tick`：处理重试到期、cron 到点、租约过期、超时、线程闲置与静默巡检；带 `downtimeMs`（0–86400000）时只给在跑 run 补 `deadlineAt`。

幂等：外部事件按 `(source, dedupeKey)` 去重；回执按 `(runId, turn, payload 哈希)` 判重（同哈希回放、异哈希 `conflict`）；
命令按 `commandId` 由宿主在同事务记录并按上文口径回放。
