---
type: spec
status: active
---

# Spec: plugins（插件体系）（第 1/4 部分）

> 返回 [SPEC-plugins.md](./SPEC-plugins.md)

## 四类插件

<!-- prettier-ignore -->
| 类型 | 回答的问题 | 能做什么 | 不能做什么 |
| --- | --- | --- | --- |
| `source` | 事情从哪来 | 产生事件、去重键、资料文本 | 决定交给谁/在哪跑/什么权限 |
| `executor` | 怎么调起并读回一轮（协议适配，无状态，**不是派活目标**） | 探测、列模型、spawn 进程、解析协议帧、产出回执 | 写库、改规则、决定派给谁、自己挑活 |
| `channel` | 卡片送到哪、答案怎么回来 | 展示卡片、收回答、回报投递状态 | 改卡片内容、决定派给谁、自己开聊天入口 |
| `app` | 人看到的界面 | 注册视图组件、发命令、发自身事件 | 算业务规则、直读数据库 |

**派活链固定为：规则或阶段 → 执行目标（智能体 `agentId` 或脚本 `script`）→ 运行时 `runtimeId` → 运行时的 `executorKey` 选执行器插件。** 执行器只负责「怎么调起 CLI」，
不决定也不领取任务（领取由宿主调度器按运行时发起）。脚本是第二个执行目标（M40）：**命令只来自运行时连接（`runtime.command`），阶段只给步骤（每条一组 argv）**——阶段上再写一条命令就是第二份真相源，
因此`StageScript` 与 `Turn` 都没有命令字段；一条命令证明一件事，N 步就给 N 条 `checks`（M42），脚本不产生提示词、不续会话、不派活。

交付流水线（CI/CD）**不是第五类插件**：它是「自动化规则 + 智能体 + 项目配置」的组合。

## 目录与注册

注册表（`packages/plugins/registry/src/index.ts`）是内置插件的唯一静态导入处：

```ts
/** 通道清单（M4）：数组顺序即投递顺序（in-app 在前、desktop 在后） */
export interface ChannelRegistryEntry {
  key: string // 通道键 = manifest.id；写进 card.delivered.ref / cards.deliveryRef
  label: string
  manifest: PluginManifest
  plugin: ChannelPlugin
}

export const channels: ReadonlyArray<ChannelRegistryEntry>

/** 按 key 取通道；未知 key 抛可读错误（装配时不启动未知通道） */
export function channelById(key: string): ChannelRegistryEntry
```

- **顺序即契约**：`executors` 的数组顺序决定运行时表单的下拉顺序、`runtimes.executors()` 的返回顺序与 detect 的汇总顺序；`channels` 的数组顺序决定
  `card.opened/updated` 的分发与补投顺序。不按字母、不按装载顺序重排。
- **只有装配根 import 本文件**：`apps/server` 把 `executors` 清单注入 `host/executor-registry.ts`（按 key 建执行器端口）与 IPC；`host` 只接收清单，不
  import 具体插件实现。
- 内置插件编译期进入 `registry.ts`；新增插件 = 新增目录 + registry 一行，内核与宿主零改动。
- 目录内固定文件名：`manifest.ts`（元数据）、`index.ts`（实现）；一个有副作用的插件只暴露 `start` 或 `run`。
- 插件之间**禁止互相 import**；共享类型与能力只来自 `packages/sdk/capabilities/src` 与 `packages/core/protocol/src`。唯一例外是
  `packages/plugins/kit/src/`：只允许纯函数（协议帧解析、参数转 argv），不碰 IO、不持有状态。

## SDK 与能力

插件不能 import 宿主内部实现；它需要的副作用全部由 `sdk` 注入。M3 落地执行器所需的最小面，M4 增加通道所需的 `notify`（`packages/sdk/capabilities/src/types.ts` 定义、
`packages/host/host/src/sdk-host.ts` 提供原件、`packages/sdk/capabilities/src/index.ts` 的 `createSdk` 按 manifest 做能力门控）：

```ts
// packages/sdk/capabilities/src/types.ts —— 宿主注入给插件的全部能力（M4）
export interface Sdk {
  log(line: string): void // 宿主加插件 id 前缀；不记 prompt 全文
  now(): number // 毫秒；ISO 由回执/事实载体决定
  paths: { sessionRoot: string | null } // 协议会话持久化目录
  config<T>(): T // 插件自有配置（M3 无消费者，返回默认值/空对象）
  /** 系统通知：只有 manifest 声明 capabilities: ['notify'] 才拿到，否则访问即抛 capability_not_declared */
  notify(title: string, body: string): void
  process: {
    // 只有 manifest 声明 capabilities: ['spawn'] 才拿到，否则访问即抛 capability_not_declared
    spawn(command: string, args: string[], options: SpawnOptions): Spawned
    resolve(command: string): { path: string | null; error: string | null }
    killTree(pid: number, signal?: string): boolean
    scanDirs(): string[]
    findInDirs(command: string, dirs: string[]): string | null
  }
}
```

- `capabilities` 是**授权声明**：v1 内置插件全部可信，按声明做静态检查（ESLint 边界 + 源码扫描 + `createSdk` 运行期门控）；外部插件在 M7 按声明逐次授权。
- `notify` 的宿主原件是 `packages/api/http/src/notify.ts`（`sdk.notify` → SSE `notice`），经 `createSdkHost` 注入；
  `packages/host/host/src/**` 不 import electron，`host/notify.ts` 这个文件名不存在（refactor-plan 的旧口径已更正）。
- `notify(title, body)` 的标题与正文**只作参数**：不拼进命令行、脚本、HTML 或模板字符串；卡片正文同理（见「channel」）。
- M4 **不提供** `fs.read` / `fs.write` / `net` / `emit`：执行器只能经 `ExecutorIO` 回报、通道只能经 `ChannelContext` 回报；能力面随
  M7（外部插件）另立任务扩展，SPEC 不提前承诺。
- 子进程环境由宿主构造完整基线交给 `process.spawn`，插件拿不到 `process.env` 本身；白名单收紧随外部插件（M7）另立任务。

## Manifest

```ts
// packages/core/protocol/src/manifest.ts（packages/plugins/manifest.ts 只做再导出）
export type PluginKind = 'source' | 'executor' | 'channel' | 'app'
export type Capability = 'net' | 'fs.read' | 'fs.write' | 'spawn' | 'notify'

export interface PluginManifest {
  id: string // kebab-case，全局唯一
  kind: PluginKind
  name: string
  version: string
  description?: string
  capabilities: Capability[]
  config?: ConfigField[] // 设置页据此渲染表单并校验
}

export type ConfigOptionSource = 'agents' // 动态候选来源：设置页订阅对应内核视图

export type ConfigField =
  | {
      key: string
      label: string
      type: 'text' | 'secret' | 'select'
      required?: boolean
      advanced?: boolean
      options?: string[] // select 的静态候选（与 optionsFrom 二选一）
      optionsFrom?: ConfigOptionSource // select 的动态候选来源
      default?: string
      help?: string
    }
  | {
      key: string
      label: string
      type: 'number' | 'boolean'
      required?: boolean
      advanced?: boolean
      default?: number | boolean
      help?: string
    }
```

- 类型定义在 `packages/core/protocol/src/manifest.ts`（`sdk` 需要引用 manifest，依赖方向只允许 `sdk → protocol`），
  `packages/plugins/manifest.ts` 只做再导出，保持「插件目录内固定文件名」的约定。
- `advanced` 只影响设置页**摆放**：标了它的字段默认收进「高级」里，展开才渲染；校验与保存仍按全部字段走（收起不等于丢掉，隐藏的已存值照样随保存提交、不会被清空）。
  判据是「第一次就得填」——不需要的配置项不该和常用项平铺在一起。
- `select` 的候选二选一：静态 `options`，或动态 `optionsFrom`（两者同时给判非法）。**动态候选的清单不写进 manifest**：清单里只说「去哪取」（`agents` → 设置页订阅内核视图
  `agents.all`），显示名称、落库 id；智能体改名不影响绑定，认不出旧值时留一条「（找不到对应智能体）」而不是静默清空。
- 下拉的**空值写空串**（其余字段空值不写入，保留 manifest 缺省值）：选回「未设置」必须真的清掉旧值，否则用户选了「不指定智能体」却照旧带着旧绑定。
- 执行器的 `config` 是**运行时表单的字段来源与默认值**，只覆盖连接字段：`command` / `profile`（`dsh`）、`command` / `profile` /
  `argsTemplate`（`command`）由宿主按所选 manifest 写入 `Runtime` 行。**执行配置（模型 / 思考强度 / 并发 / 访问权限 / 工作目录 / 环境变量）是智能体的设置**，
  由运行时表单之外的地方维护。`runtimes.create` 的缺省值由 IPC 从 manifest 取（未指定 `executorKey` 取注册表首项），表单下拉选项来自 `runtimes.executors()`。
- 配置值存 `plugin_config` 投影；`secret` 字段用 Electron `safeStorage` 加密后落库，只存主进程，不进 UI 快照、不进日志、不回传明文。
- 新增运行时协议只需：`packages/plugins/executor-<id>/`（manifest + 实现）+ registry 一行，契约枚举、DB CHECK、UI 选项、detect 白名单四处硬编码全部消失。
  **验收含义**：加完这一行，`runtimes.executors()` 立刻出现该选项、detect 自动汇总该插件的 `detect()`、在运行时配置里选中它即可跑通一轮——内核、宿主、renderer 都不改动。

## 接口

### source

```ts
export interface SourcePlugin {
  start(ctx: SourceContext): Promise<() => void>
}

export interface SourceContext {
  sdk: Sdk
  /** 外部事件入口（M7）：宿主转 `event.received{hops:1}` → 内核产事实并匹配规则 */
  emit(event: RawEvent): void
  signal: AbortSignal
}

export interface RawEvent {
  source: string
  type: string // kebab-case，如 issues.opened
  subject: string // 事项标识，用于合并
  summary?: string // ≤200 字
  detail?: string // 全文，落资料文件
  link?: string
  dedupeKey?: string
}
```

定时（cron）不需要 source 插件：规则里的 `cron` 由内核 `clock.tick` 派生事实（见 SPEC-kernel「规则」）。

**M7 落地（`packages/plugins/sources/**` + `packages/host/host/src/sources.ts`）**：内置 `webhook` 来源是真消费者——`start(ctx)` 用
`ctx.sdk.net.listen` 绑 `127.0.0.1`（宿主强制，插件不指定地址），POST + 路径 + 时间戳窗口 + HMAC-SHA256 验签（`ctx.sdk.net.verifyHmacSha256`，
`node:crypto` 只在宿主 `host/net.ts`）通过后 `ctx.emit`；失败回 4xx 且零事件；未配置 secret/端口时不监听（no-op dispose + 日志）。来源 hub 按清单启停、
单条失败隔离、`statuses()` 供设置页展示；**事件入口仍是唯一的 `event.received` 宿主输入**，manual 源 = `rule.trigger`、app 源 = `app.event` 不变。
外部source 插件经子进程帧 `event` → 适配器 → 同一 `ctx.emit`。
