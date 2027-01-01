---
type: reference
status: active
---

# Capability Map: Workbench（个人工作台）

> 本文件是模块索引与现行边界决定：规格、任务与文档引用以这里的 module id 为准。
> 术语见 [GLOSSARY.md](../../GLOSSARY.md)，编码规则见 [RULE-coding.md](../rules/RULE-coding.md)，
> UI 视觉规则见 [RULE-ui.md](../rules/RULE-ui.md)，行为契约在 [docs/specs/](../specs/)。

## 定位与范围

- 「常驻服务 + Web 界面」的单用户本地工作台：无登录；服务是产品本体，关掉浏览器页面服务照常在跑。
- 唯一内置 app 是 `ai-workflow`：shell 顶部 app 标签只有「看板」一个；主界面是工作区与工作流切换加看板，
  运行时、智能体、工作流等配置在「设置」栏目的分节里（执行器插件与运行时归「Harness」分组，栏目清单见
  [SPEC-ai-workflow-界面.md](../specs/SPEC-ai-workflow-界面.md)「栏目与通用规则」）。
- 不提供聊天界面：内核仍保留 `chat.*` 命令、`conversations` / `messages` 投影与 `purpose='chat'` 运行，仅用于历史数据与重建。
- 不做：历史统计、番茄钟、系统级全局快捷键（页面外热键）、开机自启、云同步、多语言；页面内快捷键与命令面板见
  [SPEC-ai-workflow-界面.md](../specs/SPEC-ai-workflow-界面.md)。
- 数据落盘在本地 SQLite（`node:sqlite`），权威来源是只追加的事实日志。

## 模块与依赖

<!-- prettier-ignore -->
| module id | 包 / 位置 | 职责 | 规格 |
| --- | --- | --- | --- |
| `kernel` | `@workbench/kernel` | 纯内核 decide/project、阶段机与调度 | [SPEC-kernel.md](../specs/SPEC-kernel.md) |
| `authority` | kernel / protocol 授权域 | 准入与授权生命周期（研判预留） | [SPEC-authority.md](../specs/SPEC-authority.md) |
| `protocol` | `@workbench/protocol` | 命令/视图/回执/规则类型与校验 | [SPEC-kernel.md](../specs/SPEC-kernel.md) |
| `sdk` | `@workbench/capabilities` | 插件能力接口：日志、时钟、受约束 process/net | [SPEC-plugins.md](../specs/SPEC-plugins.md) |
| `host` | `@workbench/host`、`host-store` | 写库重建、定时器、spawn、插件装载 | [SPEC-host.md](../specs/SPEC-host.md) |
| `host-code-host` | `@workbench/host-code-host` | 代码托管连接器（接口/适配器/CLI） | [SPEC](../specs/SPEC-code-host-connector.md) |
| `server` | `apps/server`（`@workbench/server`） | 装配根、HTTP/SSE、鉴权与加密 | [SPEC-server.md](../specs/SPEC-server.md) |
| `plugins` | `@workbench/{executor,source,channel}-*` 等 | 内置插件与静态注册表 | [SPEC-plugins.md](../specs/SPEC-plugins.md) |
| `shell` | `@workbench/client-shell` 等 | 顶栏标签、`AppPlugin` 注册表、`kernelStore` | [SPEC-shell.md](../specs/SPEC-shell.md) |
| `ui` | `@workbench/client-ui-kit` 等 | shadcn/ui 基线与组件 | [RULE-ui.md](../rules/RULE-ui.md) |
| `app-ai-workflow` | `@workbench/client-app-ai-workflow` | 看板与设置界面 | [SPEC-ai-workflow](../specs/SPEC-ai-workflow.md) |

### 跨模块特性契约

以下特性跨越内核、宿主与界面多个模块，module id 与各自 SPEC 头部一致：

- `task-fanout`（任务派生与完成汇聚）：[SPEC-task-fanout.md](../specs/SPEC-task-fanout.md)，
  内部链路见 [ARCHITECTURE-任务派生与汇聚.md](./ARCHITECTURE-任务派生与汇聚.md)。
- `review-handoff`（评审结论交接修复）：[SPEC-review-handoff.md](../specs/SPEC-review-handoff.md)。
- `thread-topics`（话题与跨工作流派单）：[SPEC-thread-topics.md](../specs/SPEC-thread-topics.md)。
- `code-host-connector`（代码托管连接器与代码交付后段：提PR、等CI、确认合并、合并）：
  [SPEC-code-host-connector.md](../specs/SPEC-code-host-connector.md)。
- 执行记录落盘（`artifacts` 运行产物归档，SPEC 未声明 Module id）：[SPEC-artifacts.md](../specs/SPEC-artifacts.md)。

## 包依赖方向

箭头统一表示「依赖方 → 被依赖方」（括号内为构建时先被依赖后依赖的拓扑次序说明）：

- `kernel → protocol`；`sdk`（`@workbench/capabilities`）`→ protocol`。
- 内置执行器/来源/通道插件（`@workbench/executor-*`、`@workbench/source-*`、`@workbench/channel-*`）`→ protocol` 与 `sdk`；
  部分插件另 `→ @workbench/plugins-kit`。`plugins-kit` 不声明 `@workbench/capabilities` 包依赖（仅经 tsconfig paths 引用其类型，
  运行时无 sdk 依赖），放协议帧解析、argv 展开、回执块与执行器骨架等纯函数。
- `plugins-registry` 是「插件互不 import」的装配例外：它直接依赖全部内置具体插件包，供唯一静态注册点使用。
- `host → kernel + protocol + sdk + host-store + plugins-registry`：其中 `plugins-registry` 用于消费注册表清单/类型，
  插件实例与适配器由装配根注入 `host`。
- `host-code-host → protocol`（只含平台适配器、连接器服务、短期令牌与 CLI，不依赖宿主与内核）。
- `api-http → host + protocol + host-code-host + host-frontend-static`：连接器五条路由由 `api-http` 转交连接器服务；
  `bundle-base` / `bundle-web` 与 `apps/server`（`@workbench/server`）在装配层组合 `host`、`api-http`、`host-code-host`、
  `plugins-registry` 等（`bundle-base` 经 tsconfig paths 引用 `host-code-host`，不声明包依赖）。
- `client` 域包按 `scripts/check/packages.mjs` 只依赖 `protocol`、`contract`（`@workbench/contract-api`、`@workbench/app-events`）
  与 `client` 内部包（如 `client-bridge`），不依赖服务端包。

新增 app = `packages/client/app-<id>/` + shell 注册表一行；新增运行时协议 = `packages/plugins/executor-<id>/` + 插件注册表一行。

## 边界决定

本节只写跨模块的结构不变量（「系统按什么方式组织」）；具体数值、错误码与状态迁移细则以表中所链 SPEC 为准，不在此复述。

1. **真相源唯一**：任务/运行/卡片/对话状态只能由事实日志派生；投影可重建，业务写必须过 `decide`。
2. **内核纯且不认产品**：内核无 IO、无时钟、无随机、无网络、无产品名；来源、执行器、通道与界面差异全部由插件承载。
3. **入口是任务，派活单位是智能体**：规则命中只建任务；阶段 `entry_mode` 指向智能体或脚本，运行时的 `executorKey` 只决定协议适配；
   并发窗口与排队口径见 [SPEC-kernel-流程与调度.md](../specs/SPEC-kernel-流程与调度.md)。
4. **宿主独占副作用**：只有 `host`（含 `apps/server` 装配根）开库、spawn、推知会、写文件；内核只收 `view`、只返 `facts`。
5. **客户端无业务权威状态**：界面只读视图 + 订阅事实增量；「执行中」等派生状态由内核计算；计时器、表单草稿、拖拽交互态留在本地。
6. **依赖方向**：遵守上文「包依赖方向」，具体插件包之间禁止互引，跨插件复用逻辑只放共享 `plugins-kit`。
7. **迁移导入不是因果链**：`snapshot.imported` 无 `cause`（`cause` 为事实因果关联标识，指向源事实 `seq`），`why` 标注「迁移导入」，
   不伪造决策历史（事件语义见 [SPEC-kernel-事实目录.md](../specs/SPEC-kernel-事实目录.md)「线程、对话与导入」）。
8. **线程是状态，不是配置**：所有任务挂线程（手工任务建隐式线程，可绑定外部入口）；派生任务继承线程与父任务；上下文每轮从事实派生
   （口径见 [SPEC-kernel-流程与调度.md](../specs/SPEC-kernel-流程与调度.md)）。
9. **能力授权是信任门，不是沙箱**：外部插件声明 `capabilities`，宿主据此决定启停、下发 config/secret 与过滤环境变量；
   外部插件只能经统一入口 `event.received` 产事件。
10. **外部输入不改变派活**：webhook / 外部 source 只产 `event.received`；`cwd`、执行器、`access`、派给谁只能来自本机规则与运行时/智能体配置。
11. **任务挂在项目下**：项目 = 本地目录 + 名字，是任务容器与执行 `cwd`（未归属项目时用默认目录）；项目的创建、继承与删除归属规则见
    [SPEC-ai-workflow-界面.md](../specs/SPEC-ai-workflow-界面.md)。
12. **准入与产出分开判**：`acceptance` / `judge`（验收闸门判定 `judge`）判产出；`admission` / `mandate` 判该不该接与做到哪，两者不共用事实。
    `Authority` 随 `rule_sets` 版本化（契约见 [SPEC-authority.md](../specs/SPEC-authority.md)）。
13. **连接器与平台凭据不出宿主**：代码托管连接器是宿主内置能力（非插件）；任务子进程只拿本机连接器地址与绑定当前
    run 的短期令牌，令牌只放行连接器路由，主 API 口令与浏览器会话不能调连接器路由；平台凭据只在宿主内解析与使用。

## 构建顺序

先构建被依赖包再构建依赖包（拓扑次序，同层可并行）：

`protocol` → `sdk`、`plugins-kit`、`ui-kit`、`host-code-host` → `kernel` 与具体插件 → `plugins-registry`、`contract`、
`host-store` → `host`、`ui-primitives` → `api-http`、`bundle` → `apps/server` 及 client 内部包 → `shell`、`app-ai-workflow`
→ `apps/web`
