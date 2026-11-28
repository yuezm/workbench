---
type: spec
status: active
---

# Spec: plugins（插件体系）（第 3/4 部分）

> 返回 [SPEC-plugins.md](./SPEC-plugins.md)

## 接口（续 2）

### channel

```ts
// packages/core/protocol/src/channels.ts
export interface ChannelPlugin {
  start(ctx: ChannelContext): Promise<() => void>
}

export interface ChannelContext {
  /** 通道所需的能力子集（log / now / notify）；`packages/sdk/capabilities/src` 的 `Sdk` 结构上满足它。
   *  protocol 不反向 import sdk（依赖方向 plugins → sdk → protocol）。 */
  sdk: ChannelSdk
  /**
   * 订阅卡片（M43）：宿主按 registry 顺序分发 `card.opened` / `card.updated`（新版本）与
   * `card.answered` / `card.resolved`（这张卡在这个通道发过时，回到原消息改口）。
   * 第二参 `ref` 是这个通道上次成功发出的引用（从未发过为 null）——有它就原地更新，
   * 没有就是第一次发。第三参 `context`（M54）是这张卡的归属上下文（见下），读不到就是 null。
   * 返回退订函数。 */
  onCard(handler: (card: Card, ref: string | null, context: CardContext | null) => void): () => void
  /** 回报「这个通道送达了」：每个通道各写一条 card.delivered{channel}，ref 是该通道侧引用 */
  delivered(cardId: Id, version: number, ref: string): Promise<void>
  /**
   * 通道侧回答：经宿主发 card.answer（via='channel'，`ref` 用来确认「点的是我发出去的那条
   * 消息」，`byRef` 是回答人标识）。返回 `{ changed, status }`：已经不在等你时
   * `changed=false`（不抛错），通道据此把那张卡刷成终态。 */
  answer(
    cardId: Id,
    optionIndex: number,
    ref?: string,
    byRef?: string,
  ): Promise<{ changed: boolean; status: Card['status'] }>
  /**
   * 入站文本（M44）：人在 IM 里发的一句话交给宿主派活。`ref` 是平台消息引用（幂等键）。
   * 派给谁**由宿主决定**（读通道配置里的默认智能体），通道只拿 `{ accepted, conversationId,
   * receipt }`：`receipt` 是宿主写的回执文案，通道原样回帖（包括没派出去的原因）。
   * `agent`（M45）只给多连接通道用：按连接覆盖默认智能体（id 或名称），空则沿用通道配置。
   */
  submit(text: string, ref?: string, agent?: string): Promise<ChannelSubmitOutcome>
  /**
   * 进展（M44）：这个通道提交过的会话里，智能体说完了一轮（`reply`）或这一轮失败
   * （`failed`）。通道据此回帖到发起那条消息下面；别的会话不会打扰这个通道。
   */
  onProgress(handler: (progress: ChannelProgress) => void): () => void
  /** 宿主停用通道或退出时 abort */
  signal: AbortSignal
}

export interface ChannelSdk {
  log(line: string): void
  now(): number
  notify(title: string, body: string): void // 需要 manifest 声明 capabilities: ['notify']
  /** 插件自有配置（M7：manifest 默认值 + 用户设置合并；宿主按通道分别注入） */
  config<T = Record<string, unknown>>(): T
  /** 出站 HTTP（M7）：需要 manifest 声明 capabilities: ['net']；宿主未注入时不可用 */
  net?: ChannelNet
  /**
   * 子进程（M42）：需要 manifest 声明 capabilities: ['spawn']，未声明时访问即抛
   * `capability_not_declared`。只暴露 `spawn` / `resolve` / `killTree` 三件事——
   * IM 通道要驱动自带凭据与长连接的 CLI（`lark-cli`），宿主不为每个平台写适配器。
   * `spawn(command, args, options)` 的 `options.env` **省略即继承宿主环境**；要增删个别键
   * 用 `options.envPatch`（M45：先删 `unset` 再覆盖 `set`），卡片正文只作 argv / stdin
   * 参数，不拼命令行字符串。
   */
  process: ChannelProcess
}

/**
 * 卡片上下文（M54）：这张卡**属于哪件活**。宿主从投影里算好随卡片下发（`host/card-context.ts`），
 * 通道只负责摆进消息——全部字段只读展示，不参与「谁该答」的判定，缺值就是 null。
 */
export interface CardContext {
  projectName: string | null
  taskTitle: string | null
  conversationTitle: string | null
  stageName: string | null
  agentName: string | null
}
```

- **卡片上下文（M54）**：卡片标题与正文是智能体写的自由文本，`Card` 只带 `taskId` / `conversationId` 这类弱引用。真机上落到飞书的就是一句「覆盖率棘轮红：打回补测还是接受现状？
  」——收到的人不知道这是哪个项目、哪条任务、谁在问，于是「不知道该怎么回答」。所以宿主每次投递按视图查一份上下文（`task.byId` / `run.byId` / `projects.all` /`workflows.all`
  / `agents.all` / `conversations.all`）交给通道：**只读、best-effort**——查询失败或形状不对逐项降级为 null，全部为 null 时整份给null，投递照常；
  飞书把它渲染成正文第一块（项目 · 任务 · 会话 / 阶段 · 智能体），外部通道的 `card` 帧同样带 `context`。

- 端口版本：`CHANNEL_PORT_VERSION = 7`（`packages/core/protocol/src/channels.ts`；1 = M4 最小面，2 = M42 增 `process`，3 = M43 的
  `onCard(card, ref)` 与 `answer(..., ref, byRef) → { changed, status }`，4 = M44 的 `submit` / `onProgress`，5 = M45
  的`submit(text, ref, agent)` 与 `SpawnOptions.envPatch`，6 = M47 的 `submit(text, hints, agent)` 入站线索，7 =
  M54的`onCard(card, ref, context)`）；上下文形状变化时递增，外部通道（M7）按它做兼容判断。外部通道的 `card` 帧带 `ref` 与 `context`（可选字段，老插件不读即忽略），
  `answer`帧不带 ref（适配器按 `undefined` 处理，校验退化为「只认 open 状态」）。

- 卡片正文是**别人写的文字**：只能作为参数传进平台/通知 API，绝不能拼进脚本/模板/HTML；`notify(title, body)` 的两个参数同样只作参数。

- **Windows 的 `.cmd` 垫片要折回真实入口（2026-11-15）**：`spawn(..., { shell: true })` 在 Windows 上经 `cmd.exe`，而 cmd
  会先吃掉参数里的双引号（`--content '{"schema":"2.0"}'` 到程序手里变成 `{schema:…}`），正文里的 `&` / `%` 还会被当成命令分隔符与变量展开——飞书卡片 JSON发不出去（真机复现：
  `--content is not valid JSON`）。所以宿主 `host/process.ts` 在 `shell: true` 时先读 `.cmd` / `.bat`，把
  npm垫片模板里的`"%_prog%" "%dp0%\…\x.js" %*` 折回「`node` + 脚本」直接 spawn（`shell:false`；Electron 下补 `ELECTRON_RUN_AS_NODE=1`），
  参数原样进argv；解析不出绝对脚本才退回 shell。执行器侧 `command` 插件仍用 `cmd.exe /c <脚本> <参数>`、提示词只走 stdin（那条路不传 JSON，见上文）。

- 投递状态是**两层账**（M43）：

  - **按通道**：`cards.delivery_refs_json` 存 `Record<通道键, { version, status, ref, at }>`，只有成功发出过才有条目；同一
    `(通道, 卡片, 版本, 状态)` 只投一次。回答 / 关闭也是「状态」，所以终态会**回到每一处已经发出去的消息**上改口（IM 里的卡不会永远带按钮）。

  - **聚合**：`cards.delivery`（`pending → delivered | failed` = 至少一个通道送达）、`deliveryRef`（本版本首个成功通道的 ref）、
    `deliveryAttempts` / `nextDeliveryAt` / `deliveryGivenUp`（重投曲线，不按通道各算一份）。重启后只补「卡片仍 open、该通道还没同步这个版本 / 状态」的那些。

- 投递语义（`packages/host/host/src/channels.ts#planFor`）：卡片 open → 没发过 / 版本变了就发（有 ref 走原地更新）；卡片已答或已关 → **只补给「发过这张卡、
  且还停在旧版本 / 旧状态」的通道**，从未发过的通道不必知道「已经答复了」；`deliveryGivenUp` 且从未发过 → 不再打扰。

- **回答的唯一性与锁定**在内核（`kernel/scopes/cards.ts#answerFacts`）：`open` 之外一律 `conflict` 零事实，所以同一张卡无论从工作台还是 IM 回答，只有第一次有效；
  `answer` 的 `ref` 校验保证「旧消息上的点击」不计入（答案必须配当前这一版问题）。

- 通道崩溃、抛错或超时不影响内核：卡片仍是 `open`，投递由宿主 fire-and-forget 隔离并在恢复后按上面的规则补投；本轮所有通道都没成功才落 `card.delivery_failed{channel}`。

- 通道只读卡片、只回报投递与回答；**不改卡片内容、不决定派给谁**。

- **`submit` / `onProgress` 留在协议里，但飞书通道不再使用**（产品口径：工作台只做 AI 自动化，不做 IM 聊天，也不需要「私聊派活 / 进展回帖」）。飞书侧已删除入站解析（`inbound.ts`）、
  入站长连接、`adopt`（第一条私聊认人）、回执与进展回帖；下面两条因此只描述协议与 hub 的既有能力，给仍要接 IM 聊天的外部通道用。

- 入站派活（M44，`submit` / `onProgress`）：

  - 通道只把「谁说的哪句话」交上去（正文 + 平台消息 id），**派给哪个智能体由 hub 读通道配置里的 `agent`（id 或名称）决定**；找不到 / 没配 / 内核拒绝都回 `accepted:false` +
    一句原因，通道照样回帖——沉默是最差的反馈。

  - hub 用 `chat.create` + `chat.send` 两条命令落地，幂等键 `channel:<通道>:<平台消息 id>`：长连接重连或事件重放不会派两次活。

  - 进展只认「这个通道提交过的会话」：内核给聊天轮终态补的那条 assistant `message.appended` 被翻成 `ChannelProgress`（成功 `reply` / 失败 `failed`），
    只发给提交它的通道；别的会话、人发的消息、其它角色都不打扰。

  - 会话归属记在 hub 进程内（`submitted`）；重启后旧会话不再回帖——完整对话与产出仍在工作台里，IM 里只丢「后来那几句」。

- 宿主 hub（`packages/host/host/src/channels.ts`）负责注册/启停/分发/补投，通道启停排在 effects 之后、scheduler 之前；退出时 abort + best-effort
  dispose。每个通道的 ack / 未确认都记一条 `[channels]` 日志（按通道可观）。

- 多连接与环境隔离（M45，飞书通道）：

  - **一个通道可以接多个 IM 应用**：飞书通道的 `connections` 配置是一组连接，每条 = 一个 `lark-cli` profile = 一个飞书应用（一个机器人）。每条连接有自己的接收人 / 群 /
    拍板人名单，事件长连接各自独立——于是「工作台助手」和别的 agent 的助手是两个机器人，消息不混、也**不会抢同一个应用的事件总线**（同一个飞书应用全局只允许一处 `event consume`）。

  - 通道的 `ref` 变成**按连接聚合的 JSON**（`{"<连接 id>": "<message_id>"}`），宿主原样存取；点击时通道逐连接比对「这条消息是不是该连接当前版本的那条」，不再依赖单值 `ref`
    校验（既不传 `ref` 给 `answer`，也只认自己发过的消息）。

  - **只推需要拍板的卡（产品口径）**：飞书不再是聊天入口——通道只投 `kind === 'ask'`（缺列的老数据按「有没有选项」兜底，与 desktop 通道同口径）且仍 `open` 的卡，
    每条连接只挂一条长连接（`event consume card.action.trigger`）；`notice` 卡一张都不发、只 ack；终态只改「这条连接确实发过」的那条消息，没发过的卡照旧 ack、不在飞书里凭空多一张。
    **不订阅 `im.message.receive_v1`、不 `submit`、不回帖进展**，连接里也没有「派给哪个智能体」这一项。

  - **不继承别的 agent 的身份**：`lark-cli` 会按 `HERMES_HOME` / `OPENCLAW_HOME` 自动绑定到对方的工作区（`config bind --source hermes`），
    通道因此用 `envPatch.unset` 剔除这些变量（`LARK_ENV_UNSET`），落回本机默认工作区 `~/.lark-cli`；不剔除就会和别的 agent 共用应用与登录态。

  - **没有发送目标就不投递**：既没配接收人 / 群、也读不到 `lark-cli` 登录人的连接照样启用，但拍板卡发不出去——只记一次日志（「先在设置里填接收人或群，否则拍板卡发不出去」）。原来那条「第一条私聊认人」（M46
    的 `adopt`）依赖入站事件，产品不再接收入站后一并删除。

  - **发群但没点名谁能拍板**（`chat` 配了、名单为空）才禁用整条连接：群里谁都能替你作答是不可接受的默认。

  - 设置页的「飞书连接」面板（`components/FeishuConnections.tsx`）负责生成这段配置，并经 `WORKBENCH_LARK_CHANNEL` 做本机探测（工作区 / 应用 / 身份 / 与别的
    agent 是否撞车）、建 profile（app secret 只经 stdin 交给 CLI，不落工作台库）与设备码登录。面板与插件设置里的标量表单**不写同一个键**：`connections` 不由
    manifest声明字段、只归面板写（两边都能写同一个键时，父表单的旧值会把面板刚存的覆盖回去）。

  - **读侧必须配套（写进去要读得到）**：`sdk.config()` 由 manifest 默认值 + 设置里的已存值合并——manifest 声明的字段按字段类型收；
    **内置插件**另外透传设置里未声明的标量键（`connections` 这类「不进清单、只归专属面板写」的键必须到得了插件手上，否则面板写进去、插件读不到：profile 回落 CLI 当前登录、
    消息发到别的应用上——真机复现过「面板保存了，飞书里却没动静」）。外部插件仍只认 manifest 声明的字段：第三方插件的配置面由清单唯一决定，声明之外的键（含历史残留）不自动生效；非标量（脏投影里的对象 /
    数组/null）一律不下发。

  - **版式分四段，一段一件事（2026-11-15 重做）**：①**状态卡**（`FeishuStatusCard.tsx`）——状态点 + 一句话结论（可用 / 待登录 / 未就绪 / 撞车）+
    三格本机事实（`lark-cli` 路径、工作区、身份 · token）+ 一行接入链路（撞车告警、开放平台事件订阅入口），结论只写一次不重复 `appId`；②**连接列表**——每条一行，名字 + 健康度徽标（就绪
    /未登录 / 本机没有这个 profile / 跟随当前登录）+ `profile · 落点`，行内「编辑」「移除」；③**本机应用**——一行摘要 + 「管理本机应用」进弹窗；
    ④**插件参数已撤（M46收口）**——`lark` / `user` / `chat` / `answerers` 四项不再由 manifest 声明，面板底部不渲染标量表单（见下一条）。理由：这些内容原来平铺在同一屏，
    14个输入控件混在一起，用户分不清哪些格子属于已有连接、哪些属于新连接。

  - **一条连接 = 一个弹窗（`FeishuConnectionDialog.tsx`）**：新增与编辑共用同一张表单，回填现有配置。落点用分段控件（跟随登录人 / 私聊某人 / 发到群）而不是两个并排的地址输入框——配置里
    `chat` 优先于 `user`，两个都能填时用户无法预判消息落到群还是私聊；选了落点却没填地址就地报错（不静默退化成「发给自己」），连接名与 profile 都空也报错。编一条绑了已删除 profile 的旧连接时，
    下拉补一条「（本机没有）」兜底项，不退回「没选」。**没有「派给哪个智能体」这一项**：飞书只承载拍板卡，没有可以派活的对象。名单项的展示口径是「谁能拍板」（字段仍叫 `answerers`）。

  - **配置面收口到「一条连接」里（M46 收口）**：飞书 manifest **不再声明任何标量字段**（`config: []`）——发到哪、谁能拍板只存在于一条连接里，设置页的「插件参数」整块因此不渲染。
    原来那四项（`lark` / `user` / `chat` / `answerers`）只在 `connections` 为空时作为旧配置兜底活着（`readFeishuConnections` 的 legacy 分支），
    界面上不再暴露：连接里有同名字段时它们一行都不读（该函数在拿到第一条连接后就提前返回），留在版面上只会让人以为「填这里也生效」。状态卡底部的开放平台入口**不断言「还差一步」**——订阅状态本机探测不到，
    文案只陈述「长连接只要求订阅 card.action.trigger（拍板卡的按钮回调）」并给入口。

  - **「我已完成授权」按状态判定，不按退出码判定**：`lark-cli auth login --device-code` 会把进度日志打到 stderr（设备码流程里是
    `[lark-cli] device-flow: token response received`），而且在「token 已拿到、写 token 存储失败 / 抢锁超时」这类情况下**仍会非零退出**。
    所以`host/lark-admin.ts` 的 `loginPoll` 分两步：①退出码非零时先用 `whoami` 复查该 profile，token 真在就返回 `ok:true`（别让人对着一个红条重复点）；
    ②确实失败时给`exitReason(exitCode, stdout, stderr)`——先找失败信封（含「日志与 JSON 帧混在一段」的情况），再退回「剔掉 `[lark-cli]` 日志行后的剩余行」，
    两者都没有就给带退出码的兜底建议。**禁止把 CLI 的进度日志原样报成错误**，也禁止在无输出时回一句空文案（这三个动作一次改齐：`add-profile` /
    `logout`/`remove-profile`同样走`exitReason`）。

  <!-- prettier-ignore -->
  - **本机应用是一张 profile 表（`FeishuAppDialog.tsx`）**：profile 本身就是列表数据（名字 / 应用 / 登录人 / token 状态），所以铺成表格——列取这五项，新建是表格上方的主操作，
    登录与删除是**行内操作**（`登录` / `删除`），一次能看全「这台机器上有哪几个应用、各自什么状态」。授权指引挂在该行下面一行（短标签「打开授权页」+ 完整地址进 `title`/`href`
    +「我已完成授权」）——设备码 URL 长且不可换行，把地址原样铺进单元格会把表格撑宽、把右侧操作列挤出可视区（真机复现过的缺陷），所以链接文字固定为短标签、说明文字 `min-w-0 truncate`、
    表格容器`overflow-x-auto` 兜底，删除只有点开的那一行进确认态（同一行变成 `×` + `确认删除`），不打断别的行。
    **删除profile**（`profile remove <name>`）会连带清掉它的appsecret 与 token（不可撤销），所以要先抬一次确认态；删成功后重新探测，
    并把那一行展开的授权指引一起收起（删别的行不动它）。**登录走行内**：点哪一行就登哪个 profile（请求带该行名字，不再有独立的「登录目标」下拉），发起中该行按钮显示「发起中…」且不可重复点。分段控件（新建 /
    登录/删除）不适用：那把「有哪几个应用」这一层跨屏拆散，且三件事之外的大部分时间用户只是在看清单。

### app

```ts
// packages/client/shell/src/types.ts（M5 定稿）
export interface AppPlugin {
  id: string
  name: string
  icon: ComponentType<AppIconProps>
  component: ComponentType
  /** 可发事件类型（如 pomodoro.completed）；必须同步 packages/contract/app-events/src/index.ts 的白名单 */
  events?: readonly string[]
}
```

- 注册表在 `renderer/src/shell/registry.ts` 导出 `appPlugins`；`Workbench` 只按清单渲染，外壳零改动。

- app 只消费内核视图、只发命令：读用 `useKernelView(view, params)` / `useKernelViewState`，
  写用 `getKernelStore().dispatch(command)`；不得自己起 IPC 订阅、不得轮询、不得在组件里算「执行中」。

- **app 事件（M5/M6）**：`events` 只是可发类型声明；宿主在 `app.event` 命令入口按
  `packages/contract/app-events/src/index.ts` 的 `APP_EVENTS` 校验 `appId + eventType`，不在清单里的一律拒绝。
  命令载荷 `{ appId, eventType, subject, summary?, detail?, link?, dedupeKey? }`，内核产一条
  `event.received`（`source='app'`、`hops=1`、`originRunId=null`）；M6 起与外部事件走同一匹配路径，
  命中规则即建任务（同一规则 + 同一入口键只建一次）。
  当前内置 app 只有 `ai-workflow`（`events: []`）；`pomodoro` 已随整个包删除。
