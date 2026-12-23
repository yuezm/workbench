---
type: reference
status: active
---

# Capability Map: Workbench（个人工作台）

> 本文件是模块索引与现行边界决定：规格、任务与文档引用以这里的 module id 为准。
> 编码规则见 [RULE-coding.md](../rules/RULE-coding.md)，UI 视觉规则见 [RULE-ui.md](../rules/RULE-ui.md)，
> 行为契约在 [docs/specs/](../specs/)。

## 定位与范围

- 「常驻服务 + Web 界面」的单用户本地工作台：无登录；服务是产品本体，关掉浏览器页面服务照常在跑。
- 唯一内置 app 是 `ai-workflow`（顶部标签「看板」）：运行时 / 智能体 / 多阶段工作流 / 看板 / 设置。
- 不提供聊天界面：内核仍保留 `chat.*` 命令、`conversations` / `messages` 投影与 `purpose='chat'` 运行，仅用于历史数据与重建。
- 不做：历史统计、番茄钟、全局快捷键、开机自启、云同步、多语言。
- 数据落盘在本地 SQLite（`node:sqlite`），权威来源是只追加的事实日志。

## 模块与依赖

<!-- prettier-ignore -->
| module id | 包 / 位置 | 职责 | 规格 |
| --- | --- | --- | --- |
| `kernel` | `@workbench/kernel` | 纯内核 `decide`/`project`、阶段机、规则与调度（仅依赖类型） | [SPEC-kernel.md](../specs/SPEC-kernel.md) |
| `authority` | 内核准入/授权/研判域 | 来源准入、授权生命周期与研判（不含注意力面板，只依赖类型） | [SPEC-authority.md](../specs/SPEC-authority.md) |
| `protocol` | `@workbench/protocol` | 命令/视图/回执/规则/authority 类型与校验 | [SPEC-kernel.md](../specs/SPEC-kernel.md) |
| `sdk` | `@workbench/capabilities` | 插件能力接口：日志、时钟、配置与受约束的 process/net | [SPEC-plugins.md](../specs/SPEC-plugins.md) |
| `host` | `@workbench/host` 及 store 包 | 独占写库与重建、单定时器、spawn、落盘、知会、插件装载与对账 | [SPEC-host.md](../specs/SPEC-host.md) |
| `server` | `apps/server` 等 | 装配根、HTTP/SSE 三动词、token 鉴权、Web 托管与密钥加密 | [SPEC-server.md](../specs/SPEC-server.md) |
| `plugins` | `packages/plugins/*` | 四类插件与注册表 | [SPEC-plugins.md](../specs/SPEC-plugins.md) |
| `shell` | Web 外壳 | 顶栏 app 标签、`AppPlugin` 契约与注册表、`kernelStore` | [SPEC-shell.md](../specs/SPEC-shell.md) |
| `ui` | UI 基座与覆盖层 | shadcn/ui v4 基线、覆盖层组件契约 | [SPEC-ui.md](../specs/SPEC-ui.md) |
| `app-ai-workflow` | 看板 app | 运行时/智能体/工作流/看板/设置界面，经三动词访问内核 | [SPEC-ai-workflow.md](../specs/SPEC-ai-workflow.md) |

## 包依赖方向

`kernel → protocol`（仅类型）、`plugins → sdk → protocol`、`host → kernel + protocol + sdk`（插件清单由装配根注入）、
`server → host + registry + kernel + protocol`、`client → protocol + contract + bridge`。插件禁互引，跨插件纯函数放共享 kit。

新增 app = `packages/client/app-<id>/` + shell 注册表一行；新增运行时协议 = `packages/plugins/executor-<id>/` + 插件注册表一行。

## 边界决定

本节只写跨模块的结构不变量（「系统按什么方式组织」）；具体数值、错误码与状态迁移细则以表中所链 SPEC 为准，不在此复述。

1. **真相源唯一**：任务/运行/卡片/对话状态只能由事实日志派生；投影可重建，业务写必须过 `decide`。
2. **内核纯且不认产品**：内核无 IO、无时钟、无随机、无网络、无产品名；来源、执行器、通道与界面差异全部由插件承载。
3. **入口是任务，派活单位是智能体**：规则命中只建任务；阶段 `entry_mode` 指向智能体或脚本，运行时的 `executorKey` 只决定协议适配；
   并发窗口与排队口径见 [SPEC-kernel-流程与调度.md](../specs/SPEC-kernel-流程与调度.md)。
4. **宿主独占副作用**：只有 `host`（含 `apps/server` 装配根）开库、spawn、推知会、写文件；内核只收 `view`、只返 `facts`。
5. **客户端无业务权威状态**：界面只读视图 + 订阅事实增量；「执行中」等派生状态由内核计算；计时器、表单草稿、拖拽交互态留在本地。
6. **依赖方向**：遵守上文「包依赖方向」，插件之间禁止互引，跨插件纯函数只放共享 kit 包。
7. **迁移导入不是因果链**：`snapshot.imported` 无 `cause`，`why` 标注「迁移导入」，不伪造决策历史（事件语义见 `SPEC-kernel`）。
8. **线程是状态，不是配置**：所有任务挂线程（手工任务建隐式线程，可绑定外部入口）；派生任务继承线程与父任务；上下文每轮从事实派生
   （口径见 [SPEC-kernel-流程与调度.md](../specs/SPEC-kernel-流程与调度.md)）。
9. **能力授权是信任门，不是沙箱**：外部插件声明 `capabilities`，宿主据此决定启停、下发 config/secret 与过滤环境变量；
   外部插件只能经统一入口 `event.received` 产事件。
10. **外部输入不改变派活**：webhook / 外部 source 只产 `event.received`；`cwd`、执行器、`access`、派给谁只能来自本机规则与运行时/智能体配置。
11. **任务挂在项目下**：项目 = 本地目录 + 名字，是任务容器与执行 `cwd`（优先于智能体 `workdir`）；项目的创建、继承与删除归属规则见
    [SPEC-ai-workflow-界面-工作台与看板.md](../specs/SPEC-ai-workflow-界面-工作台与看板.md)。
12. **准入与产出分开判**：`acceptance` / `judge` 判产出；`admission` / `mandate` 判该不该接与做到哪，两者不共用事实。`Authority` 随 `rule_sets`
    版本化（契约见 [SPEC-authority.md](../specs/SPEC-authority.md)）。

## 构建顺序

`kernel` → `protocol` → `host` → `plugins` → `server` → `shell` → app 插件（`ai-workflow`）
