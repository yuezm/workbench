---
type: spec
status: active
---

# Spec: plugins · 内置插件与扩展

> 返回 [SPEC-plugins.md](./SPEC-plugins.md)

## 内置插件清单

### executor

- **id**：`dsh`
- **说明（运行时协议）**：DeepSeek Harness `--stdio` JSONL 协议，探测/模型/执行/终止；`detect` 只报本机 `dsh` 命中
- **现状来源**：`packages/plugins/executor-dsh/`（含 `detect.ts`）

### executor

- **id**：`command`
- **说明（运行时协议）**：通用 CLI：`argsTemplate` 逐项展开成 argv，`{prompt}` 决定 argv 元素或 stdin；**M40**：脚本阶段用 `Turn.args`（逐项原样、
  不展开）且命令只取 `runtime.command`，`prompt` 为空时不写 stdin；`probe` 只解析可执行文件 + 参数模板（不 spawn），**不提供 `detect`**
- **现状来源**：`packages/plugins/executor-command/`

### executor

- **id**：`remote`
- **说明（运行时协议）**：远端 Worker 架构位（M7）：无传输时回执 `runtime_missing`，有传输时透传事件/回执；不监听端口
- **现状来源**：`packages/plugins/executor-remote/`（M7）

### executor

- **id**：`claude`
- **说明（运行时协议）**：Claude Code `--print --output-format stream-json`：提示词走 stdin、逐行 JSON 帧；探测要求 `--help` 含
  `--print`/`--output-format`；不支持 `models`
- **现状来源**：`packages/plugins/executor-claude/`（2026-11-08）

### executor

- **id**：`hermes`
- **说明（运行时协议）**：Hermes Agent `hermes acp`（ACP / JSON-RPC 2.0 over stdio）：initialize → session/new|load →
  set_mode/set_model → prompt；审批往返回帧、取消走 `session/cancel`
- **现状来源**：`packages/plugins/executor-hermes/`（2026-11-08）

### executor

- **id**：`codex`
- **说明（运行时协议）**：后续；接入方式 = 新增插件目录 + registry 一行，`detect` 只读扫描
- **现状来源**：后续

### source

- **id**：`app`
- **说明（运行时协议）**：app 插件发来的事件（经 `app.event` 命令，按 `APP_EVENTS` 白名单校验）
- **现状来源**：M5 起（事件消费 M6）

### source

- **id**：`manual`
- **说明（运行时协议）**：设置里手动触发一条自动化规则（`rule.trigger` 命令，不是独立插件进程）
- **现状来源**：M6

### source

- **id**：`webhook`
- **说明（运行时协议）**：本机回环 HTTP（只绑 `127.0.0.1`）+ HMAC-SHA256 验签；通过后 `ctx.emit` → `event.received`
- **现状来源**：`packages/plugins/sources/webhook/`（M7）

### source

- **id**：`fs`
- **说明（运行时协议）**：目录变化去抖
- **现状来源**：可选

### channel

- **id**：`in-app`
- **说明（运行时协议）**：默认通道：投影即送达，收到卡片（含终态回写）立即 ack `delivered{ref:'in-app'}`；UI 直接批
- **现状来源**：`packages/plugins/channels/in-app/`（M4；M43 终态也 ack）

### channel

- **id**：`desktop`
- **说明（运行时协议）**：Electron 系统通知：`sdk.notify(title, 固定指引)`——标题来自卡片，正文固定一句「点开工作台查看并处理」，卡片正文与选项不进系统通知；**只弹 `kind='ask'`
  的卡**（缺 `kind` 的老数据按「有无选项」兜底），**不按 run 合并**：每张卡各弹一次，同一张卡的同一 `version` 重投不重复弹、`version + 1`的原地更新照弹（其余照常 ack
  `delivered`）；失败落 `card.delivery_failed`
- **现状来源**：`packages/plugins/channels/desktop/`（M4；M12 收敛打扰口径；原件 `packages/api/http/src/notify.ts`）

### channel

- **id**：`webhook-channel`
- **说明（运行时协议）**：出站 webhook（M7）：把 open 卡 POST 到配置地址（单向，不回收答案）；终态不推送、只 ack；未配置不投递
- **现状来源**：`packages/plugins/channels/webhook-channel/`（M7；M43 终态 ack）

### channel

- **id**：`feishu`
- **说明（运行时协议）**：飞书（M42/M43/M45，M48 收敛为「只推拍板卡」）：经本机 `lark-cli` 发 interactive 卡片（`im +messages-send`）、
  原地更新（`im messages patch`）、长连接收回调（`event consume card.action.trigger`）→ `answer`；**只投 `kind='ask'` 且仍`open` 的卡**（缺
  `kind` 的老数据按「有无选项」兜底，与 desktop 通道同口径），`notice` 一张都不发、只 ack；同一 `(cardId, version)`每个连接只发一次，`ref` 是按连接聚合的
  JSON由宿主持久化（重启后仍能改口），终态只改「这条连接确实发过」的那条消息（没发过的不落新消息、照旧 ack），**渲染一律按卡片当前状态**（已答→ 绿色「已记录：X」且去掉按钮；已关 → 灰色）；点击监听退出
  30s重连（同一飞书应用全局只允许一处 event bus）；**没有发送目标（没配接收人/群、也读不到登录人）时只记一次日志、不投递**。**不做聊天**：不订阅 `im.message.receive_v1`、
  不`submit`、不回帖进展，连接里也没有「派给哪个智能体」。**不存 app secret、不开公网端口**（凭证与 WS 长连接都在 CLI 侧）
- **现状来源**：`packages/plugins/channel-feishu/`（M42；M43 终态回写；M45 多连接；M48 只推拍板卡）

### app

- **id**：`ai-workflow`
- **说明（运行时协议）**：看板 / 任务详情 / 设置三视图
- **现状来源**：`packages/client/apps/pomodoro`

### app

- **id**：~~`pomodoro`~~
- **说明（运行时协议）**：已删除（`app-pomodoro` 整个包下线，注册表只剩 `ai-workflow`）
- **现状来源**：`packages/client/apps/ai-workflow`

## 外部插件（M7）

- 目录：`userData/plugins/<kind>/<id>/`（`manifest.json` + `plugin.mjs`，固定入口名）。宿主启动时扫描（`host/plugins/discover`），**不做安装向导、
  不执行安装脚本、不装依赖**——用户放入目录即被发现。
- 开放范围：**M7 只开放 `source` / `channel` 两类**；`executor` 外部插件需要 probe/models/领取往返，manifest 合法但以 `kind_unsupported`
  拒绝并展示原因；`app` 类外部插件同样不开放。
- 加载顺序：用户目录与内置同 `(kind, id)` 时用户优先（覆盖内置）；插件 id 全局唯一（跨 kind 撞 id 或用户目录内重复 → `duplicate_id` 拒绝）；manifest 非法 / 入口缺失 →
  不装载、记日志、设置页「插件」里以 `manifest_error` + 具体原因展示，**不静默降级**。
- 运行：**独立子进程**（`process.execPath`，cwd = 插件目录），stdio JSONL 帧 v1（`PLUGIN_HOST_PROTOCOL_VERSION=1`）：
  - host → plugin：`welcome{pluginId,granted,config}`（收到合法 `hello` 后自动下发，config 含授权后的 secret）、`card`、`shutdown`；
  - plugin → host：`hello{id,kind,version,capabilities}`、`log`、`event`（source）、`delivered` / `answer`（channel）。
    单帧 ≤64 KiB（超长行整行丢弃不涨内存）、`hello` 超时 5 s、非 0 退出/崩溃最多重拉 3 次（1 s），之后状态 `error`；`stop` 先 `shutdown` 再 SIGTERM 再
    killTree。
- 环境：子进程环境走**白名单**（`PATH` / `SystemRoot` / `SystemDrive` / `COMSPEC` / `PATHEXT` / `TEMP` / `TMP` / `USERPROFILE` /
  `APPDATA` / `LOCALAPPDATA` / `HOME` / `SHELL` / `LANG` / `LC_*` / `ELECTRON_RUN_AS_NODE`），**不继承 `process.env` 其他键**；
  secret 只经 `welcome` 下发，不进命令行/日志/环境。
- 授权：外部插件默认未启用；manifest 声明的能力须**全部**被授权且 `enabled=true` 才启动，缺一即 `unauthorized`（不启动）。授权是**信任门不是 OS 沙箱**：子进程仍受操作系统权限约束，
  宿主只控制「启不启动 / 下发哪些 config 与 secret」。
- 设置与 secret：非密钥设置走第 14 张投影表 `plugin_settings`（`plugins.replaced` 整批替换、版本 +1）；secret 写宿主私有表
  `plugin_secrets`（`safeStorage` 加密，不进事实/视图/快照），视图只回 `secretKeys`；`safeStorage` 不可用时写入口拒绝（`unsupported`），不落明文。
- 设置生效时机：端口 / 地址 / secret 等运行期配置在**应用启动时**装配，修改后需重启应用生效（不引入热重启状态机）。
- 设置页「插件」：宿主视图 `plugins.all`（磁盘目录 + 设置 + 运行状态）；列表 + 编辑弹窗——列表只给概览（名称、可用性、启停开关、种类 · 版本、内置/外部、一行描述）与「编辑」入口，
  弹窗里才有逐项授权、config 表单（secret 只写）、错误原因与保存，保存成功即关闭；授权勾选只能选 manifest 声明的能力。

## 插件边界与审查要点

这些算出错：

- 插件 import 了 `packages/host/host/src/**` 内部实现、别的插件、或直接开 SQLite。
- 插件调用了未声明的能力（spawn/fs/net）。
- 事件里的文字被拼进提示词当指令，或事件携带 `cwd/executor/access` 影响派活。
- 一个插件能读到另一个插件的 secret，或内核密钥出现在子进程环境里。
- 通道把卡片文字拼进脚本/HTML；打开链接就算回答。
- 新插件绕过 registry 静态注册（运行时字符串拼路径 import）。
- 插件在 `decide` 之前做业务判断（提前算「执行中」、提前过滤任务）。
- 执行器绕过智能体直接执行（例如事件里指定命令、或插件自己挑 queued run）。
- 插件失败导致内核不可用：所有插件调用都必须可超时、可中止、可重启。

## Plugins 测试

- **契约测试：** 每类插件用假实现跑通「manifest 校验 → 注册 → 启动 → 收到事件/卡片 → 回报」；通道契约覆盖「启动 → `onCard` 收到卡片 → `delivered` / `answer` 回报 →
  dispose 可重复调用」。
- **边界测试：** 扫描插件源码，禁止 import 清单（host/其它插件/DB）；未声明能力被调用时拒绝（含 `notify` 的「声明 ↔ 用法」一致性）。
- **执行器：** 假进程/假流覆盖帧解析、终态归一、取消时序、迟到回执；`detect` 零副作用；`command` 插件的模板展开（项数与单项长度上限、未知占位符拒绝）、`{prompt}` 存在与否决定 argv/stdin、
  Windows `.cmd` 固定包装、提示词不出现在 argv 拼接字符串里。
- **回执块：** 多块取最后一块、块内无十一键视为无回执、非法 JSON/非对象忽略、`ask` 选项为空/超限/标题超限整块忽略、`spawn` 标题为空/批次越界/条数超限整块忽略、`verdict` 非
  `pass|fail` 与 `checks` 形状非法整块忽略（`checks: []` 不连累 `verdict`）、`checks[].acceptance` 非正整数整块忽略、`findings` 小标重复或字段超限整块忽略、
  `addresses` 的 `fixed` 缺 `checkRef` / `rejected`·`deferred` 缺 `note` 整块忽略、**`acceptance` 键出现即忽略（M34 废弃，不连累同块其它键）**、
  只带 `verdict` 也算回执块、解析不修改 `output` 与终态；dsh 从 `result` 帧、`command` 从 stdout 各一条成功与失败用例。
- **通道：** 假通知/假平台，不发真消息；断言卡片文字与通知标题/正文只作为参数传递；每个通道各写一条 `card.delivered{channel}`、同一 `(通道, 版本, 状态)` 不重复投递；终态（answered
  / resolved）只补给「发过这张卡」的通道，从未发过它的通道不打扰；回答返回 `{changed, status}`，旧消息（ref 对不上）的点击不计入；**归属上下文**（M54）覆盖「查得到就随卡片下发
  →各通道各拿一份」「查不到 / 形状不对 → null 且投递照常」，以及飞书侧的「上下文在正文第一块、缺项不占位、全空不出现」。
- **飞书通道（M42/M43）：** 假 `ChannelProcess`（脚本化 stdout/退出/超时）覆盖：卡片 JSON 结构（ask 三态色、按钮回传值、notice 无按钮、已答 / 已关无按钮且换成结论、
  越界下标给占位文案）、`card.action.trigger` 解析（对象/JSON 字符串回传值、非按钮组件与表单提交不算答案、下标非整数忽略）、`lark-cli` 适配（argv 顺序、`--content` 整串、
  patch 走 stdin、非零退出/超时/找不到命令/输出非 JSON 都拒绝）、`start` 编排（未登录与缺答复人时 no-op、同版本重投走原地更新、版本更新走 patch 且失败退回新发、终态更新失败只记日志、
  白名单外点击不计数、已 settled 只记「未计入」、监听退出 30 s 重连、dispose 幂等）。不发真消息、不连真长连接。
- **注册表：** id 唯一、`key === manifest.id`、kind 合法、capabilities 在枚举内、必填字段齐全；`executors/*`、`channels/*` 目录与清单双向一致。
- **detect 汇总：** 按注册表顺序串行且顺序稳定、`executorKey`/`supported` 由汇总回填、输出按候选清单排序、同 `command` 先到先得、单插件抛错或超时被隔离、空注册表返回空数组且不扫盘。
- **外部插件装载（M7）：** 用户目录扫描按 `source`/`channel` 分目录；manifest 非法 / 入口缺失 / 未知类别 / 跨 kind 撞 id 全部拒绝并带原因；同 kind+id
  用户覆盖内置且只保留一份；根目录/类别目录不可读降级不抛；`kind_unsupported` 只对合法的 `executor`/`app` 声明。
- **外部插件运行（M7）：** 假 spawn 覆盖 `hello` 前退出、hello 超时、非 JSON/超长行丢弃、重复 hello、帧解析失败、`start` 重入与停止中拒绝、崩溃重拉次数上限、`stop` 幂等与并发、
  `killTree` 抛错/无 pid；环境白名单不含 `process.env` 其它键、secret 不进环境与命令行。
- **能力面（M7）：** `net.fetch` 的头合并/超时/响应超限/非 2xx、`listen` 只绑回环且端口占用/关闭幂等/请求体超限/客户端中断、`verifyHmacSha256` 的格式/长度/常数时间比较；
  `fake-net` 与真实宿主实现同契约。
- **webhook（M7）：** 来源的路径/方法/时间戳窗口/签名/请求体上限矩阵，失败 4xx 且零事件、未配置不监听且 dispose 幂等；通道 2xx → `delivered`、非 2xx/超时/网络错误只记日志、
  `Authorization: Bearer` 只含 secret、无 secret 不带头。
- **设置与 secret（M7）：** `plugins.replace` 整批校验（id/kind/enabled/granted/config 标量）与版本 +1、`plugin.set` 合并与授权 ⊆ 声明能力、
  secret 键 ⊆ 声明的 secret 字段、幂等回放返回最新快照；投影/重建逐表等价且重建不清 `plugin_secrets`；真实库路径校验列名与「写入→读回明文、库里只有密文」；
  `safeStorage`不可用时写入口拒绝（不落明文）。
