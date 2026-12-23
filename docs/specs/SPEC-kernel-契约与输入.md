---
type: spec
status: active
---

# Spec: kernel · 契约与输入

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)

## Kernel Objective

把「事件 → 决策 → 事实 → 投影」这一条链固定下来，让任务流转、运行调度、审批挂起、失败重试、跳数熔断只在一个地方定义；宿主与插件只负责输入与执行。

**非目标：** 开库、迁移、spawn、通知、UI、配置表单、HTTP。这些都在 `host` 或插件里。

## 派活单位：智能体

<!-- prettier-ignore -->
| 概念 | 是什么 | 谁拥有 |
| --- | --- | --- |
| **智能体（Agent）** | 派活目标 + 执行配置：Instructions、模型、思考强度、访问权限、工作目录、环境变量、绑定的运行时 | 用户配置，内核投影 `agents` |
| **运行时会话（Session）** | 执行器一轮里建的对话对象（`sessionId` / `resumeSessionId`）；只回答「这次聊到哪了」 | 执行器，随 run 落库 |
| **运行时（Runtime）** | 一条连接：执行器插件、命令、profile、参数模板、启用开关、最近探测结论 | 用户配置，内核投影 `runtimes` |
| **执行器插件（Executor）** | 协议适配实现（dsh / command / claude…），无状态；只负责「怎么调起并读回一轮」 | 插件注册表 |

派活链固定为：**规则 → 任务（工作流 + 阶段）→ 阶段绑定的智能体 `agentId` → 该智能体的运行时 `runtimeId` → 运行时的 `executorKey` 选择执行器插件**。规则只建任务，不直接派 run。
内核只透传 `executorKey` 字符串，不知道 dsh、claude 是什么。执行器插件不是派活目标，也不能自己挑活。

**智能体是配置层的身份，不是运行时的会话对象**：DSH / Claude 这类 CLI 每起一次进程就建一个会话，那个对象按轮存活、不带跨轮配置
（`dsh-superagent-prototype` 之类项目里它同样叫 Agent）。本项目的智能体是「派给谁、用什么配置」的那份稳定名字——续接键 `(taskId, agentId)`、
闸门判定者与执行者互斥、通道派活、用量归属都只能在具名对象上表达。

**连接与执行配置分家（M27）**：运行时只回答「怎么把 CLI 起来」；模型、思考强度、访问权限、工作目录、环境变量是智能体的设置。派活时内核把智能体的 `permissionMode` 映射成
`run.access`（闸门阶段至少 `full`：验收要求回执给出命令退出码，而 `workspace-write` 跑不了命令）、`workdir` 参与折算 `run.cwd`（项目文件夹优先）；激活时宿主把模型 /
思考强度/ 环境变量放进 `Turn`。

**并发窗口按智能体 `maxConcurrent`**：同一智能体同时最多 `maxConcurrent` 条 run（1–8，默认 1，`pickClaims` 按
`runningByAgent < maxConcurrent` 放行）。脚本 run 仍按连接计窗口（每连接 1 条）；线程闸门 `thread.concurrency` 照旧。

内核只校验 `executorKey` 的形状（非空 slug，`^[a-z][a-z0-9-]{0,63}$`），**不校验取值**；取值合法性由宿主入口按执行器插件注册表判断。`command` / `profile` /
`executorKey` 的缺省值由 IPC 入口按执行器插件 manifest 补齐后再 `dispatch`，内核只见完整输入、零产品名。

## 类型契约

```ts
// packages/core/kernel/src/core/types.ts
```

## 函数

<!-- prettier-ignore -->
| 函数 | 职责 | 约束 |
| --- | --- | --- |
| `viewSpec(input): Table[]` | 声明该输入需要装载哪些投影切片 | 纯；宿主据此装 `View`，避免全表装载 |
| `decide(view, input, now, env): Decision` | 唯一决策入口：输入 → 事实 | 纯；不抛异常，非法输入返回 `reject` |
| `project(fact): Change[]` | 事实 → 投影变更 | 纯；实时写入与重建共用 |
| `nextWakeAt(view, now, env): Iso | null` | 下一个到期时刻（cron / `notBefore` / 租约） | 纯；宿主只挂一个定时器 |
| `timeline(facts, scope, id)` | `why` 时间线（事实 + cause 链） | 纯；供宿主查询与 UI 展示 |

```ts
export interface Decision {
  facts: FactDraft[]
  reject?: { code: Reason; message: string }
}

export type Table =
  | 'tasks'
  | 'workflows'
  | 'stages'
  | 'agents'
  | 'runtimes'
  | 'threads'
  | 'runs'
  | 'run_events'
  | 'cards'
  | 'conversations'
  | 'messages'
  | 'event_keys'
  | 'rules'
  | 'plugin_config'

export interface Change {
  table: Table
  key: Id
  row: Row | null
} // row=null 为删除
```

**单写入者：** `decide` 只产出 `facts`；`project` 只产出 `changes`；写库只发生在宿主的一次事务里。内核里不得出现 `INSERT/UPDATE/DELETE`。

## 输入目录

### `event.received`

- **来源**：source 插件、app 插件、执行器回执派生（经宿主）
- **前置校验**：字段白名单、类型合法、`hops` ≤ 上限、不带 `cwd/agent/runtime/access`
- **事实**：`event.received`（M6 起入账后立即按当前规则集匹配建任务；同一规则 + 同一入口键不重复建任务）；超过跳数则 `event.dropped`

### `run.claim`

- **来源**：宿主调度器（未来远端 worker 用同一形状）
- **前置校验**：运行时已配置且启用，`capacity` 1–8
- **事实**：`run.claimed` ×N（N ≤ capacity；每条按智能体的 `maxConcurrent` 与线程闸门放行）

### `run.heartbeat`

- **来源**：宿主调度器
- **前置校验**：`leaseId` 匹配当前租约
- **事实**：`run.lease_extended`

### `run.receipt`

- **来源**：执行器插件（经宿主转交）
- **前置校验**：run 属于该运行时、`leaseId` 与 `turn` 匹配当前轮
- **事实**：终态事实 + 回执五字段（`ask` → `card.opened` + `run.waiting`；`notices` → 信息卡；`resolves` → `card.resolved`；`later` →
  `run.queued`；`events` → `event.received`/`event.dropped`）+ 阶段流转

### `run.cancel`

- **来源**：owner
- **前置校验**：run 处于 queued/claimed/waiting
- **事实**：`run.cancel_requested`

### `run.host_settled`

- **来源**：宿主（scheduler / reconcile / cancel）
- **前置校验**：仅宿主 actor；run 存在
- **事实**：终态事实：`run.failed`（`timeout`/`executor_lost`）或 `run.cancelled`（`cancelled`）

### `card.answer`

- **来源**：owner（ui）、通道插件（经宿主）
- **前置校验**：卡片存在且 `status='open'`、`optionIndex` 在 `options` 范围内、run 处于 `waiting`；同一卡片只答一次
- **事实**：`card.answered`；该 run 的 open 卡**全部答完**时再产 `run.queued`（续接，`turn+1`、`resumeSessionId`）

### `card.resolve`

- **来源**：owner
- **前置校验**：卡片存在且 `status='open'`
- **事实**：`card.resolved{reason:'manual'}`；不改变 run 状态

### `task.create` / `task.move` / `task.archive` / `task.remove`

- **来源**：owner
- **前置校验**：工作流/阶段存在；有活跃 run 时拒绝移动/归档；`task.create` 的项目可省（M11，省 = 默认目录），给了必须存在；子任务必须与父任务同项目；**M53**：
  父任务校验与「能不能再动」看阶段类别（`finished`/`cancelled` 即结束），归档只看 `archivedAt`
- **事实**：任务事实 + 进入阶段效果（阶段绑定的智能体）；`task.move` 落到内置「已完成 / 已取消」时同批产 `task.finished`（完成后果：rollup / 线程归档 / 结局通知 / 收卡）；
  `task.archive` 只写 `archivedAt`、零业务事实；run 的工作目录取项目文件夹，无项目回落智能体 `workdir` / 默认目录；`task.remove` 顺带判定线程：还剩任务就按是否全部结束归档，
  队列删光则连线程一起删（`thread.removed`，宿主清该线程的落盘归档）

### `task.update`

- **来源**：owner
- **前置校验**：任务存在；当前阶段语义必须是「未开始」（内置「待办」；阶段行缺失的脏投影同口径）——离开待办后描述已经进过提示词与运行记录，改了就是事后改写当年的输入；
  `patch` 只认 `description`（标题不可改：协议层没有这个字段，多带任何键由 `protocol/validate` 整条拒收）；去首尾空白后与原值相同 → 零事实（不刷 `updatedAt`）
- **事实**：`task.updated`（整行，含新 `updatedAt`）；不产 run、不动阶段、不算完成

### `thread.note`

- **来源**：owner、执行器回执（经宿主）
- **前置校验**：线程 open、文本 ≤2000 字
- **事实**：`thread.note_appended`

### `thread.close`

- **来源**：owner
- **前置校验**：线程存在
- **事实**：`thread.closed`（reason=manual）；有新事件时自动重开

### `thread.bind`

- **来源**：owner
- **前置校验**：线程存在、`(source, externalRef)` 未被占用
- **事实**：`thread.bound`

### `thread.remove`

- **来源**：owner（线程详情页「删除线程」）
- **前置校验**：线程存在；线程内没有活跃 run（queued / running / waiting，先 `task.stop`）；不存在按幂等删除（零事实）
- **事实**：逐条 `run.removed`（执行记录）+ 各任务 `task.removed` + `thread.removed`（tombstone）；评论 / 评审报告由投影层按 `task_id` 联删，
  落盘归档由宿主清 `<artifacts>/threads/<threadId>/`

### `task.stop`

- **来源**：owner（任务详情页「停止执行」）
- **前置校验**：任务存在；只处理活跃 run（queued / running / waiting），已请求过的跳过
- **事实**：`run.cancel_requested`（逐条，`by='owner'`）；任务行不动，终态由宿主按取消时序落 `run.cancelled`

### `task.comment`

- **来源**：owner（任务详情页反馈框）
- **前置校验**：任务存在、正文 ≤2000 字；`rerun=true` 时仅当任务停在 `entryMode='agent'` 阶段且无活跃 run 才再排一轮
- **事实**：`task.comment_added`（+ `rerun` 可跑时附带一条 `run.queued`，提示词带反馈段）

### `task.rerun`

- **来源**：owner（任务详情页「重新执行」）
- **前置校验**：任务存在且未完成；当前阶段属于该工作流、`entryMode='agent'`、绑定的智能体与运行时都在；无活跃 run（执行中先 `task.stop`）
- **事实**：`run.queued`（与 `task.comment{rerun}` 同一条进入阶段效果：`turn+1`、线程上下文、会话续接、项目工作目录；任务行与闸门预算不动）；条件不满足 reject，不静默零事实

### `workflow.*` / `agent.*` / `runtime.*`

- **来源**：owner
- **前置校验**：引用完整、名称唯一；有活跃 run 时拒绝改阶段；删运行时前校验被智能体引用
- **事实**：配置事实

### `project.create` / `update` / `remove`

- **来源**：owner
- **前置校验**：名称与文件夹必填；名称与路径都唯一；项目下有执行中的任务（queued / running / waiting）时拒绝删除（M10）；删除成功时该项目下的其余任务与会话改归默认目录（M11）
- **事实**：`project.created` / `project.updated` / `project.removed`（整行事实，tombstone 删除）+ 归属变化时的 `task.updated` /
  `conversation.updated`

### `chat.create` / `send` / `remove` / `cancel`

- **来源**：owner
- **前置校验**：同一对话同时只跑一轮；`cancel` 只取消该对话的活跃 run；`chat.create` 的 `projectId` 可省（M11，省 = 默认目录），给了必须存在；聊天 run 的 cwd 取会话项目文件夹
- **事实**：`message.appended` + `run.queued`（`purpose='chat'`）；被拒绝时不落消息；`cancel` 逐条产 `run.cancel_requested`

### `app.event`

- **来源**：app 插件（经宿主白名单校验）
- **前置校验**：`appId + eventType` 必须在 `packages/contract/app-events/src/index.ts` 的 `APP_EVENTS` 内；摘要 ≤200 字
- **事实**：`event.received`（`source='app'`、`hops=1`、`originRunId=null`）；M6 起与外部事件走同一匹配路径建任务

### `event.received`

- **来源**：source 插件 / 宿主注入（M6）
- **前置校验**：字段白名单同 `RawEvent`；`hops` 0–8；不带 `cwd/agent/runtime/access`
- **事实**：`event.received`（外部事件入账）+ 命中规则 `task.created`（同一规则 + 同一入口键只建一次）；超跳数只写 `event.dropped`

### `rules.replace`

- **来源**：owner
- **前置校验**：整批校验：`protocol/rules` 校验形状与字段上限，内核解析 `cron` 合法性，且 `workflowId` / `stageId` 必须存在与从属
- **事实**：`rules.replaced`（版本 +1，整批替换）；整批非法则拒绝，旧版继续生效

### `rule.trigger`

- **来源**：owner（规则页「立即运行」）
- **前置校验**：规则存在且启用
- **事实**：`task.created`（`origin='rule'`、`externalRef=null`、title=规则名）+ 入口 run；不存在/停用 reject

### `plugins.replace`

- **来源**：owner（设置页整批保存）
- **前置校验**：整批校验：`protocol/plugins` 形状 / 上限；内核补 id 唯一、能力可识别、config 标量语义；secret 不在这条命令里
- **事实**：`plugins.replaced`（版本 +1，整批替换）；任一条非法整批拒绝、旧版继续生效

### `plugin.set`

- **来源**：owner（设置页改一条）
- **前置校验**：**宿主编排**：读 `plugins.settings` + 磁盘 manifest 合并 patch；授权必须 ⊆ 声明能力、secret 键必须 ⊆ 声明的 secret 字段
- **事实**：转 `plugins.replace`；`secrets` 写宿主私有表（不进事实）；直接进 decide 返回 `unsupported`

### `clock.tick`

- **来源**：host 单定时器
- **前置校验**：`downtimeMs`（可选，整数 0..86400000）为宿主停机恢复的补时
- **事实**：到期事实：重试、租约过期、cron 到点（`task.created` + 入口 run + `rule.fired`；同刻一次、停机错过只补最近一次）；
  带 `downtimeMs` 时只产在跑 run 的 `run.lease_extended`（`deadlineAt += downtimeMs`），本轮不判超期

去重与幂等：同一 `(source, dedupeKey)` 只处理一次，重复输入不产生事实；每轮回执按 `(runId, turn, payload 哈希)` 判定，同哈希返回上次结果、异哈希返回 `conflict`；所有命令带
`commandId`，重复提交返回原结果——M5 起由宿主 `commands` 表按事实区间回放（同事务记录，reject 不缓存；编排命令由命令路由二次校验）。
