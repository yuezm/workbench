---
type: spec
status: active
---

# Spec: plugins · 模型与注册

> 返回 [SPEC-plugins.md](./SPEC-plugins.md)

## 四类插件

- `source`：回答事情从哪来；能做：产生事件（`RawEvent`）、去重键、资料正文；不能做：决定交给谁、在哪跑、什么权限。
- `executor`：回答怎么调起并读回一轮；能做：探测、列模型、扫描候选、启动进程、解析协议帧、产回执；不能做：写库、改规则、决定派给谁、自己挑活（无状态协议适配）。
- `channel`：回答卡片送到哪、答案怎么回来；能做：展示卡片、收回答、回报投递状态；不能做：改卡片内容、决定派给谁。
- `app`：回答人看到的界面；能做：注册视图组件、发命令、发自定义事件；不能做：写业务规则、直读数据库、自建传输。

派活链固定为：**规则或阶段 → 执行目标（智能体或脚本）→ 运行时 `runtimeId` → `executorKey` 选执行器插件**。
脚本执行目标的命令只来自运行时连接 `runtime.command`，阶段只给步骤（每条一组 argv）；脚本不产提示词、不续会话、不派活。
CI/CD 不是第五类插件，而是自动化规则 + 智能体 + 项目配置的组合；cron 是内核规则，不需要 source 插件。

## 目录与注册

内置插件由共享注册表静态导出 `executors`、`channels`、`sources` 清单（条目 `{ key, label, manifest, plugin }`，`key = manifest.id`）：

- **注册表是唯一内置插件来源**：宿主只按 `executorKey` / 通道 key 查注册表清单，未注册的 `executorKey` 报 `执行器插件未注册: <key>`，
  不通过动态路径扫描装载内置插件；清单由装配根注入宿主与命令路由。
- **顺序即契约**：`executors` 顺序决定运行时表单下拉、`runtimes.executors` 返回与 `detect` 汇总顺序；`channels` 顺序决定投递与补投顺序。
- 插件目录含清单模块 `manifest.ts` 与入口模块 `index.ts`；注册纪律与跨插件 import 边界见
  [RULE-coding.md](../rules/RULE-coding.md)「依赖方向与副作用归属」。具体插件包之间互不 import（跨插件复用走 `@workbench/plugins-kit`）；
  装配清单包 `plugins/registry`（`@workbench/plugins-registry`）作为装配入口例外地 import 各具体插件包（`scripts/check-packages.mjs` 放行）。

## SDK 与能力门控

插件需要的副作用全部由宿主注入的 `Sdk` 提供：

- `log(line)`：宿主加插件 id 前缀，不记 prompt 全文；`now(): number` 毫秒时间；`paths`（含 `sessionRoot`、`cwd` 兜底、`receiptTool` 配置）；
  `config<T>()` 合并配置。
- 能力枚举 `CAPABILITIES = ['net', 'fs.read', 'fs.write', 'spawn', 'notify']`。
- 门控在**访问属性时**生效：未在 manifest `capabilities` 声明则抛 `capability_not_declared: <cap>`：
  - `process`（需 `spawn`）：`spawn(command, args, options)`（支持 `envMode: 'replace'|'inherit'` 与 `envPatch`，执行器必须
    `envMode:'inherit'` 以保留 `PATHEXT` 等基线）、
    `resolve`、`killTree`、`scanDirs`、`findInDirs`。
  - `net`（需 `net`）：`fetch(url, opts)`、`listen(port, handler)`（宿主强制只绑 `127.0.0.1`）、`verifyHmacSha256`（常数时间比较）。
    宿主未注入 net 原件时访问不抛、调用时才抛 `capability_unavailable: net`。
  - `notify(title, body, target?)`（需 `notify`）：宿主未注入通知原件时静默丢弃，通知失败不算投递失败。
- `title` / `body` 与卡片文字一律只作参数传递，不拼进命令行、脚本、HTML 或模板字符串。
- `fs.read` / `fs.write` 在能力枚举中声明但当前 `Sdk` 不暴露 fs 方法；插件文件产物经宿主落盘器写。

## Manifest

`PluginManifest`：`id`（kebab-case、跨插件全局唯一）、`kind: 'source'|'executor'|'channel'|'app'`、`category?`、`name`、
`version`、`description?`、`capabilities`、`config?: ConfigField[]`。

- `category`（可选）：取值为 `general | appearance | notifications | connections | harness`，与设置分组一一对应。
  非执行器的生效分类显式 `category` 优先，未声明按 `kind` 兜底：`channel → connections`、`executor → harness`、`source → connections`、
  `app → general`。枚举外值按非法 manifest 拒绝（外部插件进入非法清单并给出原因，内置清单静态校验失败）。
  插件视图 `PluginView.category` 回填解析后的分类，设置界面据此分组，不按插件 id 特判。
  Harness 分组以 `kind=executor` 判定：执行器即使显式声明其它 `category` 仍归 Harness；非执行器声明 `category=harness`
  不视为执行器，也不进入 Harness 分组。

`ConfigField` 支持 `text` / `secret` / `select`（字符串值）与 `number` / `boolean`，通用属性
`key, label, required?, advanced?, default?, help?`：

- `select` 候选二选一：静态 `options: string[]` 或动态 `optionsFrom: 'agents'`（同时给判非法）；动态候选由设置页订阅对应视图（`agents.all`）取得，显示名称、落库
  id，找不到旧值时展示占位提示而不静默清空。
- `advanced: true` 只影响设置页折叠摆放，不影响校验与保存：隐藏的已存值照样提交、不清空。
- 下拉空值写空串（清空旧值）；其余字段空值不写入以保留 manifest 缺省。
- 执行器的 `config` 只声明连接字段（如 `command` / `profile` / `argsTemplate`），作为运行时表单字段与默认值来源，由宿主写入 `Runtime`；
  Harness 子页新建运行时时执行器固定为该插件 id，并以 manifest 默认值预填命令/profile。
  模型、思考强度、并发、访问权限与环境变量是智能体设置，不在执行器 manifest 中声明；旧配置键（`permissionMode` / `model` /
  `reasoningEffort`）不在表单展示且运行时不读取，无需迁移。
  `runtimes.create` 未指定 `executorKey` 时取注册表首项，缺省字段由服务端入口从 manifest 补齐。
- 插件非密钥配置存 `plugin_settings` 投影；`secret` 字段加密存宿主私有表 `plugin_secrets`，只写不读明文（视图只回 `secretKeys`）。
