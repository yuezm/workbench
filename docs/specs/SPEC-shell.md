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
  顺序取注册表顺序，默认打开 `apps[0]`），右侧全局主题切换器与版本号。
- **app 内部**只允许「单列侧栏（`w-64` 上下）+ 内容区」两栏：侧栏放该 app 的二级切换与上下文列表，禁止再放跨 app 入口或第二份主题切换器。
- **视图切换出口可见**：如从工作台进设置，入口放 app 侧栏底部整行按钮（图标 + 文字）；从设置返回的入口放设置侧栏顶部、位于二级栏目之上，
  必须是第一屏可见的整行按钮（箭头 + 文字），不允许只留角落图标或另开页头行。
- **滚动**：app 内容区自己滚动（外层 `main` 不设 `overflow-auto`），两栏用 `min-h-0 flex-1` 吃满高度。

### 主题偏好

- 三档偏好：亮色 / 暗色 / 跟随系统（默认跟随系统）；偏好存 localStorage `workbench.theme`（不进事实日志），刷新后保持。
- 跟随系统在系统深浅色变化时实时切换；首帧渲染前即按偏好挂上 `light` / `dark` 类，不闪错主题。
- 切换入口唯一：顶栏右侧主题切换器（图标按钮 + 浮层三个选项）；app 侧栏不放第二份。

## 核心契约：AppPlugin

注册表 `appPlugins: AppPlugin[]` 是 app 的唯一数据源（类型约束 id 为 kebab-case、字段齐全，测试断言 id 不重复）：

```ts
export interface AppIconProps {
  size?: number
}

export interface AppPlugin {
  id: string
  name: string
  icon: ComponentType<AppIconProps>
  component: ComponentType
  events?: readonly string[] // 形如 `<appId>.<event>`，白名单在 `@workbench/app-events`
}
```

## 客户端桥接与状态

- app 只能通过 `window.workbench`（HTTP + SSE 实现，契约见 [SPEC-host.md](./SPEC-host.md)「客户端接口（`window.workbench`）」）访问服务；
  禁止直接 `fetch('/api/...')` 或 import 服务端包 / Node 内置。
- 统一经外壳 `kernelStore` 读视图（`useKernelView` / `useKernelViewState`）与发命令（`dispatch`）：启动顺序为 subscribe → `kernel.seq` 快照
  → 回放；
  app 不得自建 SSE 订阅、不得轮询、不得在组件里推导业务权威状态。
- `notify(title, body?)` 经服务端落成 SSE `notice`，页面弹轻提示；`listDirs` 由服务端列目录，页面自绘文件夹选择器。

## 代码与边界约束

- React 函数组件 + hooks，命名导出（入口文件除外）；TS strict；组件 PascalCase、函数/变量 camelCase、常量 UPPER_SNAKE_CASE。不额外引入状态管理或路由库。
- Tailwind v4 + shadcn/ui v4（上游基座与覆盖层约束见 [RULE-ui.md](../rules/RULE-ui.md)）。
- shell 不依赖具体 app 的内部实现；业务规则不写进 shell。UI 文案为中文。
- 改 `AppPlugin` 契约或 `window.workbench` 形状前必须检查所有 app 消费方。
