# 设置与服务信息

设置区是工作台里唯一的多栏目页面（通用 / 外观 / 智能体 / 工作流 / 定时任务 / 用量 / 插件 / Harness / 依赖 / 服务），
其中「服务」一栏把这台服务现在是什么、数据放哪、进程号多少以只读面板摊开；其余栏目可写。

## Sub-features

- `settings-enter` 侧栏底部齿轮图标（可访问名「设置」）进设置视图；顶部「返回工作台」是专用出口，点待处理通知也会切回工作区。
- `settings-nav` 左栏依次：通用 / 外观 / 智能体 / 工作流 / 定时任务 / 用量 / 插件 / Harness / 依赖 / 服务，默认「智能体」，当前项 `aria-current="page"`；
  Harness 分组展开执行器插件子项；旧 `/settings/runtimes` 自动重定向 `/settings/harness` 并保留 `project`/`workflow`。
- `harness-overview` `/settings/harness` 以卡片列出执行器插件（名称、状态、版本、描述、运行时数量），有则提示无插件 CLI 与未注册执行器的历史运行时。
- `harness-detail` `/settings/harness/<executorId>` 内联插件启停/授权/manifest 配置，并只列该 `executorKey` 的运行时，新建固定该执行器。
- `service-panel` 服务栏只读行：地址、服务版本、内核版本、数据目录、默认工作目录、启动时间、进程号。
- `service-matches` 地址与当前页面 `window.location.origin` 一致；其余读数与 `/api/info` 启动快照（`state` 里的 `pid`/`dataDir`/`kernelVersion` 等）一致。

## How to get to it (user POV)

- 工作台左下角齿轮图标（可访问名「设置」）→ 左栏点「服务」。

## Driving it with verify

Preconditions:

- `doctor` 全 `OK`（尤其 `GET /api/info` 那条已把 pid 与 dataDir 对上）。

- **进设置。** `await page.getByRole('button', { name: '设置', exact: true }).click()`；左栏 `getByRole('navigation', { name: '设置栏目' })` 可见，按钮文本依次为十项，默认「智能体」`aria-current="page"`，`服务` 项最后。
- **旧运行时地址重定向。** `page.goto(<origin>/settings/runtimes?project=default)` → 地址归一为 `/settings/harness?project=default`，标题「Harness」。
- **Harness 子页。** 点左栏「Harness」→ 再点子项「Claude Code」→ 可见「执行器插件」与「新建运行时」，点「新建运行时」才出现名称表单。
- **打开服务栏。** `await page.getByRole('button', { name: '服务', exact: true }).click()`。
- **读数对得上。** `await page.getByText(state.dataDir, { exact: true }).waitFor()`（数据目录）；同法断言 `state.url`（地址＝页面 origin）、`state.serverVersion`、`state.kernelVersion`、`String(state.pid)`；`shot('settings-service')` 作为整屏证据。
- **只读。** 服务面板上没有任何输入框或保存按钮；可见说明是「只读 · 改配置走环境变量」。
- **回工作台。** 点「返回工作台」→ 回到当前工作流名标题（种子为 `验证流程`）。

## Gotchas

- 只读的是服务面板：其他设置栏目可写；服务监听地址/端口/Web 产物目录等由 `WORKBENCH_*` 环境变量决定，改完要重启服务。`WORKBENCH_TOKEN` 未设时还读 `<dataDir>/token`。
- 不显示「在线页面数」：快照在页面订阅 SSE 之前取，必然是 0；要看客户端数用 `/api/health`。
- 设置视图里没有项目/工作流切换器；视图切换会清空详情栈（回工作台默认落在看板）。
- 启动时间是按本机时区渲染的，别拿它和 ISO 字符串做等值断言。
