---
type: spec
status: active
---

# Spec: shell（工作台外壳）

> Module id：`shell`。索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)；视觉规则见 [RULE-ui.md](../rules/RULE-ui.md)。

## Shell Objective

Web 外壳（浏览器端 SPA）顶部列出已注册的 app，内容区挂载当前 app；`shell` 自身不含任何 app 的业务逻辑。
新增 app 不改外壳组件，只需：按约定新增独立 app 包、实现 `AppPlugin`、在注册表加一行（目录约定见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)）。
关闭浏览器页面不影响后台服务运行，重开回到同一份数据与视图。

## 界面结构

导航层级从简：顶部一级导航 + app 内两栏（单列侧栏 + 内容区）。

- **顶部栏**（高 48px，全宽）是唯一一级导航：左侧品牌（实心主色方块标记 + Workbench），中间 app 标签（图标 + 名称，互斥，当前项 `aria-current="page"`，
  顺序取注册表顺序，默认打开 `apps[0]`）（顶栏不显示服务端版本号，版本号只在「服务」页展示；顶栏不渲染主题切换器，主题入口唯一在 ai-workflow 的「设置 → 外观」）。
- **app 内部**只允许「单列侧栏（展开约 256px，可收起为窄轨）+ 内容区」两栏：侧栏放该 app 的二级切换与上下文列表，禁止再放跨 app 入口或第二份主题切换器。
  侧栏可收起为只留展开按钮、命令搜索入口与视图切换入口的窄轨；窄轨里只留图标并带可访问名，折叠偏好存 localStorage 不进事实日志。
- **视图切换出口可见**：如从工作台进设置，入口为 app 侧栏底部固定的设置入口（图标按钮或图标 + 文字，须具备可访问名「设置」）；
  从设置返回的入口放设置侧栏顶部、位于二级栏目之上，
  必须是第一屏可见的整行按钮（箭头 + 文字），不允许只留角落图标或另开页头行。
- **滚动**：app 内容区内部滚动，外层不产生整页滚动，两栏吃满顶栏以下高度。

### 主题偏好

- 三档偏好：亮色 / 暗色 / 跟随系统（默认跟随系统）；偏好存 localStorage `workbench.theme`（不进事实日志），刷新后保持。
- 跟随系统在系统深浅色变化时实时切换；首帧渲染前即按偏好挂上 `light` / `dark` 类，不闪错主题。
- 切换入口唯一：ai-workflow 的「设置 → 外观」栏目（亮色 / 暗色 / 跟随系统三档选择）；shell 顶栏与 app 侧栏不放切换器。

## 核心契约：AppPlugin

注册表 `appPlugins` 是 app 的唯一数据源：注册项 `id` 为 kebab-case 且不得重复，字段齐全。各字段语义：

| 字段        | 类型                    | 语义                                                     |
| ----------- | ----------------------- | -------------------------------------------------------- |
| `id`        | string                  | 唯一标识（kebab-case），也用于事件类型前缀与路由命名空间 |
| `name`      | string                  | 顶部 app 标签显示名称                                    |
| `icon`      | 组件（接收可选 `size`） | 顶部标签图标                                             |
| `component` | 组件                    | 选中该 app 时挂载的界面组件                              |
| `events?`   | 字符串数组              | 该 app 可发的事件类型声明（形如 `<appId>.<event>`）      |

发事件走 `app.event` 命令，按 `APP_EVENTS` 白名单校验（见 [SPEC-plugins-接口-channel与app.md](./SPEC-plugins-接口-channel与app.md)）。

## 客户端桥接与状态

- app 只能通过 `window.workbench`（契约见 [SPEC-host.md](./SPEC-host.md)「客户端接口（`window.workbench`）」）访问服务，
  不直接请求 `/api` 或 import 服务端包 / Node 内置。
- 统一经外壳 `kernelStore` 读视图（`useKernelView` / `useKernelViewState`）与发命令（`dispatch`）：启动顺序为 subscribe → `kernel.seq` 快照
  → 回放；
  app 不自建 SSE 订阅、不轮询、不在组件里推导业务权威状态。
- `notify(title, body?)` 经服务端落成 SSE `notice`，页面弹轻提示；`listDirs` 由服务端列目录，页面自绘文件夹选择器。

## 边界约束

- `shell` 不依赖具体 app 的内部实现；业务规则不写进 shell。
- 编码与组件选型纪律见 [RULE-coding.md](../rules/RULE-coding.md) 与 [RULE-ui.md](../rules/RULE-ui.md)。
