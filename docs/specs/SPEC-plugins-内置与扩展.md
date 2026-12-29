---
type: spec
status: active
---

# Spec: plugins · 内置插件与扩展

> 返回 [SPEC-plugins.md](./SPEC-plugins.md)

## 内置插件清单

内置插件均显式声明 `category`：执行器（`dsh` / `claude` / `hermes` / `command` / `remote`）与 Harness 分组对应；
飞书、Webhook 来源与 Webhook 通道归 `connections`；桌面通知与应用内通道显式归 `notifications`（覆盖 channel 兜底）。
`ai-workflow` 为 app 插件，兜底分类 `general`，不在设置里展示。

执行器 manifest 只声明连接字段（命令、profile、参数模板等），不声明权限模式、模型、推理强度（属于智能体设置）。

### 执行器（`executors` 注册表顺序）

<!-- prettier-ignore -->
| `executorKey` | 协议与能力 | 备注 |
| --- | --- | --- |
| `dsh` | `dsh --profile <p> --stdio` JSONL；探测、模型列表、执行、终止 | 回执走 MCP 语义工具（`mcp_servers` 下发） |
| `claude` | `claude --print --output-format stream-json`，提示词走 stdin；无审批往返 | 探测查 `--help` 含 `--print` 等；无 `models` |
| `hermes` | `hermes acp`（ACP / JSON-RPC over stdio）会话与 prompt | 支持审批回帧与 `session/cancel` |
| `command` | 通用 CLI：展开 `argsTemplate`；脚本阶段按步骤实测退出码 | `probe` 只解析命令与模板；无 `detect` |
| `remote` | 远端 Worker 位：有注入传输则透传，否则回执落 `runtime_missing` | 不监听端口、不建 daemon |

`codex` 尚未内置；接入新协议 = 新增 `executor-<id>` 目录 + 注册表一行。

### 来源

<!-- prettier-ignore -->
| id | 说明 |
| --- | --- |
| `manual` | 手动触发自动化规则（`rule.trigger` 命令，非独立插件进程） |
| `app` | app 插件经 `app.event` 命令发来的事件（`APP_EVENTS` 白名单校验） |
| `webhook` | `source-webhook`：回环 HTTP（只绑 `127.0.0.1`）+ 时间戳窗口 + HMAC-SHA256 验签后 `ctx.emit` |

### 通道

- `in-app`：默认通道，投影即送达；收到 open 卡与终态回写立即 ack `delivered{ref:'in-app'}`，界面内作答。
- `desktop`：页面轻提示（`sdk.notify`），只提醒 `kind='ask'` 或 `'stall'` 的 open 卡（缺 `kind` 按有无选项兜底）。标题取卡片标题、正文固定「点开工作台查看并处理」
  （卡片正文与选项不进通知），带落点 `target`；同卡同 `version` 不重弹、`version+1` 照弹，跳过的卡照常 ack `delivered`。
- `webhook-channel`：出站 webhook，把 open 卡 POST 到配置地址（单向、不回收答案）。2xx 记 `delivered`；非 2xx、超时或网络错误记日志，由重投曲线补投；宿主未注入 `net`
  时跳过不 ack。secret 只作 `Authorization: Bearer`（无 secret 不带该头）；未配置地址不投递，终态不推送只 ack。
- `feishu`：经本机 `lark-cli` 发/原地更新 interactive 卡片，收按钮回调走 `answer`；只投 `ask` / `stall`，细节见
  [SPEC-plugins-接口-channel与app.md](./SPEC-plugins-接口-channel与app.md)「飞书通道产品口径」。

### app

只有 `ai-workflow`（看板、任务详情、线程详情、设置等视图）。

## 外部插件

- **目录与发现**：`<dataDir>/plugins/<kind>/<id>/`，内含 `manifest.json` 与固定入口 `plugin.mjs`。启动时扫描，不做安装向导、不执行安装脚本、不自动装依赖。
- **开放范围**：只开放 `source` / `channel` 两类；外部 `executor` 或 `app` 的 manifest 即便形状合法也以 `kind_unsupported` 拒绝并在界面展示原因。
- **合并与唯一性**：同 `(kind, id)` 时用户目录覆盖内置（只保留一份）；跨 kind 撞 id 或外部目录内重复 id 判 `duplicate_id` 拒绝；
  manifest 非法、目录名与 id 不符或缺 `plugin.mjs` 时不装载、记日志并在 `plugins.all` 里给出拒绝原因（`detail` 不拼插件运行输出），不静默降级。目录不可读时降级为空清单不抛错。
  manifest 可声明可选 `category`（枚举与兜底见 [SPEC-plugins-模型与注册.md](./SPEC-plugins-模型与注册.md)「Manifest」），枚举外值按非法 manifest 拒绝。
- **子进程协议**：独立子进程运行，stdio JSONL 帧，协议版本 `v: 1`（每帧必带 `v` 与 `type` 判别字段，非 `v=1` 或形状非法的帧记警告丢弃）：
  - 握手：子进程先发 `{ v:1, type:'hello', id, kind, version, capabilities }`（四项自报值须与磁盘 manifest 完全一致）。
    宿主校验通过后发 `welcome`；自报字段与 manifest 不一致或 `hello` 超时 5 s 判协议失败：终止进程、置 `error` 且不重拉（重复 `hello` 忽略）。
  - host → plugin 帧完整外层字段：
    - `welcome`：`v`、`type:'welcome'`、`pluginId`（= manifest `id`）、`granted`（授权能力列表）、`config`（非 secret 配置 + 已授权 secret）。
    - `card`：`v`、`type:'card'`、`card`（完整 `Card` 对象，包在 `card` 键内不平铺）、可选 `ref`（`string | null`）、
      可选 `context`（归属上下文）。
    - `shutdown`：`v`、`type:'shutdown'`。
  - plugin → host 帧完整外层字段（均含 `v` 与 `type`）：
    - `hello`：`id`、`kind`、`version`、`capabilities`。
    - `log`：`line`（字符串，≤2000 字；宿主加插件 id 前缀记日志）。
    - `event`（仅 source）：`event`（`RawEvent` 对象）；channel 发 `event` 只记告警忽略。
    - `delivered`（仅 channel）：`cardId`、`version`、`ref`。
    - `answer`（仅 channel）：`cardId`、`optionIndex`（无 `ref` 字段，适配器按未传 `ref` 处理，只校验卡仍 open）。
  - 限额与恢复：单帧 ≤64 KiB（超长整行丢弃、不落原文）；非 0 退出/崩溃（非协议违规）最多按 1 s 间隔重拉 3 次（共尝试 4 次），
    之后置 `error` 状态；`stop` 先 `shutdown` 再 SIGTERM 再 `killTree`。
- **环境与 secret**：子进程环境变量走白名单（`PATH` / `SystemRoot` / `SystemDrive` / `COMSPEC` / `PATHEXT` / `TEMP` / `TMP` /
  `USERPROFILE` /
  `APPDATA` / `LOCALAPPDATA` / `HOME` / `SHELL` / `LANG` / `LC_*`），不继承其余 `process.env`；secret 只经 `welcome` 下发，
  不进命令行、日志或环境变量。
- **授权与加密**：外部插件默认未启用；声明的能力必须全部授权且 `enabled=true` 才启动，否则状态为 `unauthorized`。
  授权是信任门而非 OS 沙箱：只控制启停与 config/secret 下发。非密钥设置存 `plugin_settings`（`plugins.replaced`），secret 用 AES-256-GCM 加密存
  `plugin_secrets`（不进事实、视图或快照）；
  密钥不可用时写入口拒绝，不落明文。端口、地址、secret 等运行期配置在启动时装配，修改后需重启服务生效。
- **设置页插件**：插件视图携带解析后的 `category`，设置界面据此归位（不按插件 id 特判分类）；`kind=app` 不出现，没有全局插件总览页；
  设置分组路由见 [SPEC-ai-workflow-界面.md](./SPEC-ai-workflow-界面.md)「设置界面」。
  非执行器的 `category=connections` 插件进「连接」分组：总览卡片列状态摘要，子页含插件状态、启停、能力授权与 config 表单；飞书等专属面板由客户端按插件 id 注册，
  通用编辑弹窗不嵌入飞书面板。`category=general` 的非 app 非执行器插件收在「通用 → 插件」，仅存在时显示子项。
  `kind=executor` 的执行器插件归 Harness 分组（显式其它 `category` 也归此）：总览以卡片给概览（名称、状态、版本、一行描述与运行时数量），
  并在有则提示无对应插件的本机 CLI 与未注册执行器的历史运行时；
  子页内联同一通用配置表单（启停、逐项能力授权、manifest config 含 secret 只写与错误原因），并在同页管理该 `executorKey` 的运行时；
  非执行器声明 `category=harness` 不算执行器、不进 Harness 分组。
  其他分类列表只给概览（名称、可用性、启停、种类与版本、内置/外部标记、一行描述）和「编辑」；逐项授权勾选（只能选 manifest 声明能力）、config 表单（secret 只写、advanced 折叠）与错误原因在编辑界面内。

## 插件安全与权限不变量

外部可观察的安全与权限承诺（import、目录与装载落点纪律见 [RULE-coding.md](../rules/RULE-coding.md)「依赖方向与副作用归属」）：

- 调用未声明的 `sdk` 能力访问属性时即抛 `capability_not_declared`；外部插件未全量授权或未启用时不启动（状态 `unauthorized`）。
- 外部插件不能读取其它插件的 secret；内核加密密钥与子进程环境白名单外的 `process.env` 变量不进入外部插件子进程。
- 外部 source 插件只能经 `event` 帧产出 `event.received`；外部事件携带 `cwd`、`agent` / `executor`、`runtime`、`access`、
  `prompt` 等派活字段不会生效：多余字段被静默忽略、事件本身正常入账（不拒收），内核按白名单字段重组事件，派活目标与权限只来自本机规则与配置
  （见 [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「指令数据分离」）。
- 外部 channel 插件不能改卡片内容或决定派给谁；打开卡片链接不等于回答卡片，回答只经 `answer` 入口且仅对 `open` 卡生效。
- 执行器不自行挑活、只在宿主调用 `run` 时执行一轮；单个插件抛错、超时或子进程崩溃不导致宿主或内核不可用。
