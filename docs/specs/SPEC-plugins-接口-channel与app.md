---
type: spec
status: active
---

# Spec: plugins · 接口：channel 与 app

> 返回 [SPEC-plugins.md](./SPEC-plugins.md)

## 接口

### channel

`ChannelPlugin` 接口：`start(ctx: ChannelContext): Promise<() => void>`。`ChannelContext` 提供：

- `sdk: ChannelSdk`：`log`、`now`、`config<T>()`（manifest 默认值 + 用户设置合并，按通道分别注入），以及需能力声明的
  `notify`（`notify` 能力）、`net`（`net` 能力）、`process`（`spawn` 能力；未声明访问抛 `capability_not_declared`，暴露 `spawn` /
  `resolve` / `killTree`）。
- `onCard(handler: (card, ref, context) => void): () => void`：宿主分发 `card.opened` / `card.updated` 及已送达过的终态回写。
  `ref` 为该通道上次成功发出的引用（未发过为 `null`），有值原地更新、无值新发；`context` 为只读归属上下文（见下）。
- `delivered(cardId, version, ref): Promise<void>`：回报本通道送达。
- `answer(cardId, optionIndex, ref?, byRef?): Promise<{ changed, status }>`：通道侧回答（宿主发 `card.answer`，
  `via='channel'`）；选项去向对通道透明，仍按 `optionIndex` 回传，通道不感知也不展示去向；
  卡已不在等你时返回 `changed=false` 而不抛错，通道据此把消息刷成终态。
- `submit(text, ref?, agent?)` 与 `onProgress(handler)`：协议保留给外部 IM 聊天通道的入站派活/进展能力；内置飞书通道不使用。
- `signal: AbortSignal`：停用或退出时 abort。

`CardContext` 归属上下文（只读展示，不参与判定）：`projectName` / `taskTitle` / `conversationTitle` / `stageName` / `agentName`（均可空）。
宿主每次投递从视图 best-effort 查得：任一查询失败或形状不对该项降级为 `null`，全为 `null` 时整份给 `null`，不阻断投递；外部通道帧里 `context` 为可选字段。

端口版本 `CHANNEL_PORT_VERSION = 7`：上下文形状变更时递增，外部插件据此做兼容判断。外部插件的 `answer` 帧不强制带 `ref`（适配器按未传处理，只校验卡仍 open）。

#### 投递两层账与去重

- **按通道账**：卡片记录里存 `deliveryRefs`（通道键 → `{ version, status, ref, at }`），只有成功发出过才有条目；同一 `(通道, 卡片, 版本, 状态)` 只投一次。
  回答与关闭也算状态变化：终态只回写给「发过这张卡且还停在旧版本/状态」的通道，让它们原地改口；从未发过的通道不发终态。
- **聚合账**：`cards.delivery`（`pending → delivered | failed`，表示至少一个通道送达）、`deliveryRef`（本版本首个成功通道 ref）、
  `deliveryAttempts` / `nextDeliveryAt` / `deliveryGivenUp`（重投预算）。重启只补投「卡仍 open、该通道尚未同步当前版本/状态」的项；`deliveryGivenUp`
  且从未发过的不再投。
- **回答唯一性**：只有 `status='open'` 的卡能回答（重复或越界 `conflict` 零事实）；通道传入的 `ref` 须对应当前版本发出的消息，旧消息点击不计入。
- **隔离**：通道抛错、超时或崩溃不影响内核与写路径，卡保持 `open`；本轮全部通道都没成功才记 `card.delivery_failed`。通道不改卡片内容、不决定派给谁。
- **文本安全**：卡片标题、正文与选项是智能体写的自由文本，只能作为参数传给平台 API 或 `notify`，绝不拼进脚本、HTML 或命令行字符串。
- **Windows `.cmd` 参数保护**：宿主处理 `.cmd` / `.bat`（含 `shell: true` 或直接传 `.cmd` 路径或 `cmd.exe /c x.cmd`）时，
  能识别出 `node` + 脚本、纯 `.exe` 或带安全固定前缀参数的 `.exe`（如 `python.exe -I -c "..." %*`）垫片时，不经 `cmd.exe` 直接按 argv 启动；
  识别不出的真批处理统一退回 `cmd.exe /c`（`shell: false`），且含 `"` `&` `|` `%` `^` `<` `>` 或换行的参数直接拒绝执行。
  `.ps1` 脚本在 Windows 下由宿主经 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File`（`shell: false`）启动。
  `command` 执行器提示词默认走 stdin 且 Windows `.cmd` / `.bat` 拒绝 `{prompt}`，不经 `cmd.exe` 二次解释。

#### 保留的入站派活协议语义（供外部通道）

通道调 `submit(text, ref, agent)` 时只交正文与平台消息引用：目标智能体由宿主 hub 读通道配置（或连接级 `agent` 覆盖）决定；找不到或未配置时返回
`{ accepted:false, receipt }` 原因文案由通道原样回帖。
hub 用 `chat.create` + `chat.send` 落地，幂等键 `channel:<通道>:<平台消息 id>`。`onProgress` 只推给本通道提交过的会话（`reply` / `failed`），
归属记进程内，重启后旧会话不再回帖。

#### 飞书通道产品口径

飞书只承载拍板与停机提醒，不做 IM 聊天：不订阅 `im.message.receive_v1`、不 `submit`、不回帖进展、连接里不配智能体。

- **多连接隔离**：`connections` 配置数组中每条 = 一个 `lark-cli` profile = 一个飞书应用（独立事件长连接）。同飞书应用全局只允许一处 `event consume`，
  多连接互不抢事件总线。
  卡片 `ref` 为按连接聚合的 JSON（`{ "<连接id>": "<message_id>" }`），宿主原样存取；点击按连接比对消息 ref。
- **投递范围**：只投 `kind === 'ask'` 或 `kind === 'stall'` 且 `status === 'open'` 的卡（缺 `kind` 旧数据按有无 `options` 兜底）；`notice`
  卡一张不发、只 ack。
  同一 `(cardId, version)` 每连接只发一次；已答渲染为绿色结论并去按钮、已关切为灰色；点击监听退出后 30 s 重连。
- **正文渲染**：卡片正文经飞书 `markdown` 组件展示；代码段（行内反引号与代码围栏）外的反斜杠转义为 `\\`，避免 Windows 路径中的 `\.` 被 Markdown 转义吞掉，代码段内原样保留。
- **环境隔离**：用 `envPatch.unset` 剔除 `HERMES_HOME` / `OPENCLAW_HOME` 等可能指向其它 agent 工作区的变量，落回本机 `~/.lark-cli`，
  不与别的工具共用应用与登录态。
- **发送目标与拍板人**：既没配接收人/群、也读不到 `lark-cli` 登录人的连接照常启用但不投递（只记一次提示日志）；配了群 `chat` 但 `answerers` 名单为空时禁用该连接（不允许群里任何人代答）。
- **配置写入边界**：`connections` 只由设置页飞书面板读写，不由 manifest 声明；`manifest.config` 为空数组（`lark` / `user` / `chat` / `answerers`
  旧字段只在 `connections` 为空时兜底读取，界面不暴露）。
  `sdk.config()` 合并时：manifest 声明字段按类型收；内置插件额外透传设置里未声明的标量键（如面板写的 `connections`），外部插件只认 manifest 声明字段；非标量值一律不下发。
- **表单校验**：落点三选一（跟随登录人 / 私聊某人 `user` / 发到群 `chat`，`chat` 优先于 `user`）；选了落点没填地址、或连接名与 profile
  同时为空时报错；无「派给哪个智能体」项。面板布局见 [SPEC-ai-workflow-界面.md](./SPEC-ai-workflow-界面.md)「定时任务、插件与依赖」。
- **设备码登录与 CLI 操作结果**：`lark-cli` 子进程返回非零退出码时，仅设备码登录轮询会用 `whoami` 复查 profile token——能查到有效 token
  （`available` 为真且 `tokenStatus` 非空）仍判登录成功（容忍拿到 token 后写存储失败/抢锁超时）；其余操作非零退出即判失败。
  任何失败结果的原因文案都优先取 CLI JSON 失败信封里的错误信息；没有失败信封时返回剔除 `[lark-cli]` 进度日志行后的剩余文本；
  两者皆空时给含退出码的固定兜底文案（「lark-cli 退出码 <code>，没有给出原因：…」），不把进度日志当失败原因上报。
  `login-start` 非零退出但 stdout 能解析出登录链接时仍返回链接成功。
  app secret 只经 stdin 交给 CLI，不落工作台库；连接配置写后需重启生效（同插件设置口径）。

### app

`AppPlugin` 契约见 [SPEC-shell.md](./SPEC-shell.md)「核心契约：AppPlugin」。约束：

- app 注册在 shell 的 `appPlugins` 注册表；只经 `kernelStore` / `window.workbench` 读视图、发命令，不自建订阅、不轮询、不直接发 `/api`。
- `events` 声明只是类型白名单子集：发事件走 `app.event` 命令，宿主按共享的 `APP_EVENTS` 白名单校验 `appId + eventType`，不在白名单一律拒绝。
  载荷 `{ appId, eventType, subject, summary?, detail?, link?, dedupeKey? }` 接受 `detail?` 字段（仅做字符串类型校验），但内核
  `receiveAppEvent` 落 `event.received` 时硬编码 `detailRef: null`、不把 `detail` 写入事实或资料文件（产出的 `event.received` 为
  `source='app'`、`hops=1`），随后走规则匹配建任务（同规则同入口键去重）。
- 当前内置 app 只有 `ai-workflow`（`events: []`）。
