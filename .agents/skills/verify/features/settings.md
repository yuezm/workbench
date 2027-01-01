# 设置与服务信息

设置区是工作台里唯一的多栏目页面（通用 / 外观 / 通知 / 智能体 / 工作流 / 定时任务 / 用量 / 连接 / Harness / 依赖 / 服务），
其中「连接」「Harness」是带子页的分组：侧栏只列 11 个一级栏目，子页从各自总览卡片进入、页首有返回总览入口；
「服务」一栏把这台服务现在是什么、数据放哪、进程号多少以只读面板摊开；「用量」是只读统计；「通用」本期只有空态说明；其余栏目可写。

## Sub-features

- `settings-enter` 工作台侧栏底部「设置」进设置视图，默认落 `/settings/agents`（智能体）；顶部「返回工作台」是专用出口，点待处理通知也会切回工作区。
- `settings-nav` 左栏按三组列出 11 个一级栏目：偏好（通用 / 外观 / 通知）、运行（智能体 / 工作流 / 定时任务 / 用量）、
  集成与系统（连接 / Harness / 依赖 / 服务）；当前项 `aria-current="page"`。
  连接与 Harness 的子页（连接：GitHub / 飞书 / Webhook 通道 / Webhook 来源；Harness：DeepSeek Harness / Claude Code / Hermes Agent /
  通用命令 / 远端 Worker）不在侧栏列出，从各自总览卡片进入，进入子页时父栏目保持 `aria-current="page"` 且页首有「返回连接」/「返回 Harness」；
  通用下仅当存在 `category === 'general'` 的非 app、非执行器插件时才显示「插件」子项（未声明 category 的插件按 kind 兜底为 connections / harness，
  不会落入通用）；不再有独立「插件」「运行时」一级栏目，`kind=app` 插件不出现。
- `settings-routes` `/settings` 与 `/settings/` 归一 `/settings/agents`；旧 `/settings/plugins` 重定向 `/settings/connections`、
  旧 `/settings/runtimes` 重定向 `/settings/harness`（保留 `project` / `workflow` 查询上下文）；`/settings/rules` 与未知路径回看板。
  设置所有页面地址稳定，刷新与浏览器前进后退停在原位置。
- `general-settings` `/settings/general` 只放空态说明「语言、开机启动等通用设置将在后续提供」，无禁用假开关；
  存在 `category === 'general'` 的非 app、非执行器插件时 `/settings/general/plugins` 列出这些插件及启停、编辑入口（弹窗内能力授权、secret 只写、advanced 默认折叠）。
- `appearance-settings` `/settings/appearance` 主题三档：亮色 / 暗色 / 跟随系统；切换立即生效并存 `localStorage.workbench.theme`，
  刷新保持、跟随系统随系统明暗实时变化；shell 顶栏不再有主题切换器。
- `notifications-settings` `/settings/notifications` 单页卡片列出归类为通知的非 app 插件（当前桌面通知、应用内），每卡含启停、
  状态、内置标记、说明与「配置与授权」弹窗；不设子页，不放事件级偏好或软件更新占位开关。
- `agents-settings` `/settings/agents` 页内「已配置智能体」卡片带数量与「新建智能体」按钮；无智能体时空态「还没有智能体」；
  列表行摘要含运行时 / 健康 / 模型 / 并发 / 访问权限，行内提供拖动排序、「编辑智能体 <名字>」「删除智能体 <名字>」（确认框「删除智能体」）。
  「新建智能体」打开「新建智能体」弹窗（智能体名称 / 运行时 / 描述 / Instructions / 模型 / 思考强度 / 并发上限 / 访问权限 / 环境变量），取消不落库。
- `workflows-settings` `/settings/workflows` 的工作流清单与阶段画布页见 [工作流编辑器](./workflow-editor.md)；画布页未选中阶段时
  属性面板显示只读「阶段指标」表（运行轮次、验收结果、重试后放行、向你提问、你的评审意见），只列有运行 / 提问 / 评审数据的阶段。
- `schedules-settings` `/settings/schedules` 列出 cron 定时任务：无任务时空态「暂无定时任务」与「创建第一条定时任务」；顶部「新建定时任务」、
  「共 N 条」与版本号。每行显示名称、重复摘要、执行目标（工作流·名/阶段、智能体·名、脚本·运行时名）、含提示词、阶段警告、下次触发、
  最近运行与错误/输出、跳过原因，带「启用定时任务 <名字>」复选框、「立即运行 <名字>」「编辑定时任务 <名字>」「删除定时任务 <名字>」，
  有执行对话时另有「清理执行对话 <名字>」。删除先弹确认框「删除定时任务」，确认后写入 `rules.replace` 并清理执行对话。
- `schedule-editor` 「新建定时任务」/「编辑定时任务」弹窗：名称必填；重复方式「每天 / 工作日 / 每周 / 自定义」（自定义填 cron 表达式，
  每周选星期，其余填执行时间，本机时区）；执行目标类型三选一「工作流 / 智能体 / 脚本」——工作流选目标工作流与起始阶段（默认首阶段），
  智能体选执行目标智能体（完全访问智能体禁选），脚本选通用命令运行时并配置步骤、跑法、超时、工作目录、环境变量；可选执行目标工作区与提示词；
  底部「启用定时任务」开关；保存写 `rules.replace`。
- `usage-settings` `/settings/usage` 只读用量页：标题「用量」，主区「近 7 天」；无已结束轮次时显示「还没有已结束的轮次。」，
  有数据时显示轮次 / tokens KPI、每日 tokens 柱状图（`role="img"`，名「每日 tokens 柱状图」）与按智能体占比；无输入框或保存按钮。
- `connections-settings` `/settings/connections` 以卡片列内置 GitHub 与连接类插件及状态摘要；子页 `/settings/connections/<id>`
  （顶部有「返回连接」回总览）：
  GitHub 只读消费 `system.dependencies` 的 gh 项（状态、版本、路径、凭据来源、修复指引与重新检查，无启停/授权/config）；
  飞书含插件启停/授权与专属飞书面板（状态卡、连接列表、添加/编辑/移除、本机应用管理）；Webhook 来源与 Webhook 通道走通用配置表单
  （启停、授权、字段含 secret 只写不回显）。
- `harness-overview` `/settings/harness` 以卡片列出执行器插件（名称、状态、版本、描述、运行时数量），有则提示无对应执行器插件的本机 CLI
  与未注册执行器的历史运行时。
- `harness-detail` `/settings/harness/<executorId>`（顶部有「返回 Harness」回总览）内联插件启停/授权/manifest 配置（不再有权限模式、模型、推理强度字段），
  并只列该 `executorKey` 的运行时；新建运行时固定当前执行器并按 manifest 默认值预填命令。
- `dependencies-panel` `/settings/dependencies` 只显示 Node.js 与 Git 的检测结果与「重新检查系统依赖」，不显示 GitHub CLI。
- `service-panel` 服务栏只读行：地址、服务版本、内核版本、数据目录、默认工作目录、启动时间、进程号。
- `service-matches` 地址与当前页面 `window.location.origin` 一致；其余读数与 `/api/info` 启动快照（`state` 里的 `pid`/`dataDir`/`kernelVersion` 等）一致。

## How to get to it (user POV)

- 工作台侧栏底部「设置」→ 默认进「智能体」；左栏点一级栏目；连接 / Harness 的子页从总览卡片进入，点子页顶部「返回连接」/「返回 Harness」回总览。
- 任意界面按 Ctrl+K（mac 为 Cmd+K）打开命令面板，搜「设置：<栏目名>」也能跳到对应栏目。
- 旧的 `/settings/runtimes`、`/settings/plugins` 书签仍能打开对应新位置；`/settings` 直接落「智能体」。
- 左栏顶部「返回工作台」回到看板；其他功能入口在各自 feature 文件里走。

## Driving it with verify

Preconditions:

- `doctor` 全 `OK`（尤其 `GET /api/info` 那条已把 pid 与 dataDir 对上）；默认种子在跑（`state.seeded` 里有 `projectId` / `workflowId`）。

- **进设置。** `await page.getByRole('button', { name: '设置', exact: true }).click()`；地址归一 `/settings/agents`，标题「智能体」，
  左栏 `getByRole('navigation', { name: '设置栏目' })` 可见、按钮文本依次为无通用插件时的 11 项
  （通用、外观、通知、智能体、工作流、定时任务、用量、连接、Harness、依赖、服务），默认「智能体」`aria-current="page"`，
  侧栏有三个分组标题「偏好」「运行」「集成与系统」，没有 GitHub / 飞书 / Claude Code 等连接或 Harness 子项，也没有独立的「插件」「运行时」按钮。
- **旧路由与默认落点。** `page.goto(<origin>/settings/plugins?project=<projectId>&workflow=<workflowId>)` →
  地址归一为 `/settings/connections` 且保留 query，标题「连接」；`page.goto(<origin>/settings/runtimes?...)` →
  `/settings/harness` 且保留 query，标题「Harness」；`page.goto(<origin>/settings)` → `/settings/agents`；
  `page.goto(<origin>/settings/rules)`（以及未知 `/settings/xxx`）→ 回看板，设置导航隐藏。
- **外观主题与顶栏。** `page.getByRole('banner').getByRole('button', { name: /主题|亮色|暗色|跟随系统/ }).count()` 为 0；
  点左栏「外观」→ 点 `role="group"` 名「主题」里的「暗色」→ `html` 有 `dark`、`localStorage.workbench.theme` 为 `dark`，刷新仍保持；
  点「亮色」→ `html` 有 `light`；点「跟随系统」→ 偏好存 `system`（验证完恢复「跟随系统」）。
- **通知卡片。** 点左栏「通知」→ 标题「通知」、页内正好两个开关「启用插件 桌面通知」「启用插件 应用内」；
  点「配置与授权：桌面通知」→ 弹窗标题「编辑插件」且出现「桌面通知 授权 notify」勾选框 → 点「取消」关闭。
- **智能体栏目。** 点左栏「智能体」→ 主区标题「已配置智能体」与「新建智能体」按钮；默认种子无智能体时可见空态「还没有智能体」；
  点「新建智能体」→ 弹窗标题「新建智能体」，字段含「智能体名称」「智能体运行时」「智能体访问权限」→ 点「取消」关闭；`shot('settings-agents')`。
- **定时任务栏目。** 点左栏「定时任务」→ 标题「定时任务」、空态「暂无定时任务」与「创建第一条定时任务」；点「新建定时任务」→ 弹窗标题「新建定时任务」，
  填 `定时任务名称`=`验收定时`（默认重复方式每天、执行时间 09:00、目标为种子的 `验证流程`）→ 点「保存」→ 行出现「启用定时任务 验收定时」复选框
  及「立即运行 / 编辑 / 删除定时任务 验收定时」按钮、页内「共 1 条」；`sql("SELECT rules_json FROM rule_sets WHERE id='current'")` 的规则含 `验收定时`。
  点「编辑定时任务 验收定时」→ 弹窗标题「编辑定时任务」，切 tab「脚本」可见「脚本运行时」「脚本跑法」「脚本超时」→「取消」；再点「删除定时任务 验收定时」→
  确认框标题「删除定时任务」→ 点「删除」→ 行消失且库内规则不再含 `验收定时`。
- **用量栏目。** 点左栏「用量」→ 标题「用量」、主区标题「近 7 天」；默认种子无已结束轮次时见空态「还没有已结束的轮次。」，
  页内无输入框或保存按钮；`shot('settings-usage')`。
- **命令面板入口。** 按 `ControlOrMeta+k` 打开「命令面板」，搜索框填「设置：定时任务」→ 点结果 → 跳到 `/settings/schedules` 且标题「定时任务」。
- **连接总览与子页。** 点左栏「连接」→ 卡片「打开连接 GitHub / 飞书 / Webhook 通道 / Webhook 来源」可见；
  点「打开连接 GitHub」→ 标题「GitHub」「连接状态」，出现「GitHub CLI」与「重新检查 GitHub 连接」，页内无开关/保存/复选框，
  页首有「返回连接」，侧栏「连接」保持 `aria-current="page"`；点「返回连接」回总览；
  点「打开连接 飞书」→ 标题「飞书」「飞书连接」，可见「添加连接」「管理本机应用」与「飞书 授权 spawn」→ 返回连接；
  点「打开连接 Webhook 来源」→ 输入框 `Webhook 来源 监听端口`=`47615`、`请求路径`=`/webhook`、`时间窗（秒）`=`300`，
  `签名密钥` 为 `type=password`、值为空且 placeholder「未设置」，可见「Webhook 来源 授权 net」；`shot('settings-connection-webhook')`。
- **Harness 总览与执行器子页。** 点左栏「Harness」→ 标题「Harness」，主区「执行器插件」列出 DeepSeek Harness / Claude Code /
  Hermes Agent / 通用命令 / 远端 Worker 五张卡片；点 Claude Code 卡片（`main()` 内 `region`「执行器插件」的按钮 `/^Claude Code /`）→
  出现 `Claude Code 命令`（值为 `claude`）、`Claude Code 授权 spawn` 与「新建运行时」，页首有「返回 Harness」，侧栏「Harness」保持
  `aria-current="page"`，没有「权限模式」「推理强度」文字；点「新建运行时」→ `运行时执行器` 禁用且显示 `Claude Code`、
  `运行时命令`=`claude`，点「取消」关闭，再点「返回 Harness」回总览。
- **依赖只显示 Node.js/Git。** 点左栏「依赖」→ 标题「依赖」、主区「检测结果」，出现 `Node.js` 与 `Git`，
  没有 `GitHub CLI` 文本，且有「重新检查系统依赖」按钮。
- **通用空态。** 点左栏「通用」→ 标题「通用」与说明「语言、开机启动等通用设置将在后续提供」，页内无开关/复选框/输入框，
  默认种子下侧栏没有「插件」子项。
- **服务读数对得上。** 点左栏「服务」→ `await page.getByText(state.dataDir, { exact: true }).waitFor()`（数据目录）；
  同法断言 `state.url`（地址＝页面 origin）、`state.serverVersion`、`state.kernelVersion`、`String(state.pid)`；
  `shot('settings-service')` 作为整屏证据；面板上无输入框或保存按钮，可见说明「只读 · 改配置走环境变量」。
- **回工作台。** 点「返回工作台」→ 设置导航隐藏，回到当前工作流名标题（种子为 `验证流程`）。

## Gotchas

- 只读 / 无配置项栏目的范围：服务面板只读；用量页只读统计；通用页本期只有空态说明；依赖页只有重新检查。其他设置栏目可写；
  服务监听地址/端口/Web 产物目录等由 `WORKBENCH_*` 环境变量决定，改完要重启服务。
  `WORKBENCH_TOKEN` 未设时还读 `<dataDir>/token`。
- 不显示「在线页面数」：快照在页面订阅 SSE 之前取，必然是 0；要看客户端数用 `/api/health`。
- 设置视图里没有项目/工作流切换器；视图切换会清空详情栈（回工作台默认落在看板）。旧路由重定向保留 `project` / `workflow`。
  设置视图也没有工作台侧栏的「设置」按钮，要用页首「返回工作台」回看板；刷新后仍停在当前设置栏目。
- 连接与 Harness 子页不在侧栏列出，但仍支持深链（如 `/settings/connections/feishu`、`/settings/harness/claude`）；
  未注册的子项仍回看板，子页侧栏高亮其父栏目。
- 启动时间是按本机时区渲染的，别拿它和 ISO 字符串做等值断言。
- 主题偏好只在浏览器 `localStorage`，不进库；验证完把主题切回「跟随系统」，避免影响后续截图/人工查看。
- 「通用 → 插件」只在存在分类为 `general` 的非 app、非执行器插件时出现：外部插件需放在 `<dataDir>/plugins/<kind>/<id>/`
  （`manifest.json` 写 `category: "general"`，并带 `plugin.mjs`），离线的 `source` / `channel` 才能被发现；`kind=app` 插件一律不出现在设置；
  未声明 `category` 的非 app 插件按 kind 兜底归入 connections / harness，不会落入通用。
- 连接插件配置/secret 改完需重启服务生效；secret 只写不回显、视图只回键名；插件弹窗里 advanced 默认折叠、校验与保存覆盖全部字段。
- 依赖检测现场跑本机 PATH（`git --version`、`gh auth token` 等）；GitHub CLI 检测只在连接 → GitHub 展示，
  依赖页只消费 `node` / `git` 两项，改环境后可点重新检查刷新。
