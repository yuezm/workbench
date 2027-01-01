# Workbench（个人工作台）

常驻服务形态的个人 Agent 工作台：一个 Node 进程收事件、按规则派活、记账，Web 界面用来观察执行情况和改配置。

- **服务**：`node --disable-warning=ExperimentalWarning out/server/index.js`，同源托管 Web 产物并提供 HTTP 三动词 + SSE 推送。
- **界面**：浏览器打开 `http://127.0.0.1:9001`（默认只监听回环）。顶部标签为「看板」，项目与工作流切换、任务详情、设置（通用、外观、通知、智能体、工作流、定时任务、用量、连接、Harness、依赖、服务）都在其中；不提供聊天界面。
- **执行**：内核只决定「派给谁」，具体跑什么由执行器插件（dsh 等本机 CLI）负责；进程与目录都由服务端管理。
- **数据**：默认 `~/.workbench`（库、产物、插件、密钥、会话），可用 `WORKBENCH_DATA_DIR` 改。

## 快速开始

要求 Node ≥ 22.13（`node:sqlite`）。`node:sqlite` 仍带实验特性告警，`pnpm start` / `pnpm dev`
已经带上 `--disable-warning=ExperimentalWarning`；手工用 `node` 起服务时自己加这个参数。

代码交付后段（提PR、等CI、确认合并、合并）经宿主内置的代码托管连接器完成：智能体与脚本调连接器 CLI
`out/server/workbench-code-host.cjs`（`pnpm build` 产出，宿主经 `WORKBENCH_CONNECTOR_CLI` 等环境变量注入地址与短期令牌），
统一走本机连接器路由，不再用仓库里的提交脚本。GitHub 需 [GitHub CLI](https://cli.github.com/)（`gh`）登录一次：
`gh auth login --hostname github.com --git-protocol ssh`，或用 `GH_TOKEN` / `GITHUB_TOKEN`；GitLab 用 `GITLAB_TOKEN`
（`api` 权限）。工作台「设置 → 依赖」现场检测 Node.js 与 Git 的安装状态；GitHub CLI 的安装与登录状态在
「设置 → 连接 → GitHub」检测。连接器口径见 [SPEC-code-host-connector](docs/specs/SPEC-code-host-connector.md)。

```bash
pnpm install
pnpm build        # 服务端产物 out/server + Web 产物 out/web（不含类型检查）
pnpm start        # 前台运行，日志里会打印 workbench listening on http://127.0.0.1:9001
```

开发态（服务端 `vite build --watch` 后轮询产物重启进程，不用 `node --watch`；前端走 Vite dev server HMR）：

```bash
pnpm dev          # 数据目录默认 .scratch/dev-data，不碰 ~/.workbench
```

浏览器打开 **`http://127.0.0.1:5173`**（Vite dev server，`/api` 代理到 `127.0.0.1:9001`）。`pnpm dev` 不产出 `out/web`，
访问 9001 端口看不到 HMR 页面。`pnpm dev` 的具体实现见 `scripts/dev/dev.mjs`。

## 配置

全部走环境变量（systemd / docker / pm2 都是同一套写法；行为契约唯一来源是 [SPEC-server](docs/specs/SPEC-server.md)「配置」）：

| 变量                     | 默认           | 说明                                           |
| ------------------------ | -------------- | ---------------------------------------------- |
| `WORKBENCH_HOST`         | `127.0.0.1`    | 监听地址。**非回环必须配 token，否则启动失败** |
| `WORKBENCH_PORT`         | `9001`         | 端口；`0` 表示由系统分配（日志会打印实际地址） |
| `WORKBENCH_DATA_DIR`     | `~/.workbench` | 库、产物、插件、密钥、会话                     |
| `WORKBENCH_WEB_DIR`      | `out/web`      | Web 产物目录                                   |
| `WORKBENCH_TOKEN`        | 无             | 共享口令（≥16 字符）。也可放 `<dataDir>/token` |
| `WORKBENCH_WORKDIR`      | `~/.workbench` | 任务默认工作目录（显式 workdir 优先）          |
| `WORKBENCH_UI`           | `auto`         | Web 界面开关：`auto` / `on` / `off`            |
| `WORKBENCH_RECEIPT_TOOL` | 开             | `=0` 关闭回执工具通道（排查协议问题时用）      |

鉴权：配置 token 时 `POST /api/session` 用口令换 HttpOnly + SameSite=Strict 的 cookie；脚本可用
`x-workbench-token` 头或 `Authorization: Bearer <token>`。未配置 token（回环）时接口免鉴权，`/api/session` 恒返回 401。

## 部署

```ini
# /etc/systemd/system/workbench.service
[Unit]
Description=Workbench
After=network-online.target

[Service]
Type=simple
User=workbench
WorkingDirectory=/opt/workbench
Environment=WORKBENCH_DATA_DIR=/var/lib/workbench
Environment=WORKBENCH_HOST=127.0.0.1
EnvironmentFile=/etc/workbench.env   # WORKBENCH_TOKEN=...
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning out/server/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
# 容器
docker run -d --name workbench \
  -p 127.0.0.1:9001:9001 \
  -v workbench-data:/data \
  -e WORKBENCH_HOST=0.0.0.0 -e WORKBENCH_DATA_DIR=/data \
  -e WORKBENCH_TOKEN=$(openssl rand -hex 32) \
  node:22 node --disable-warning=ExperimentalWarning /app/out/server/index.js   # 镜像里带 out/ 与 node_modules
```

放到公网时在前面加一层反向代理（Nginx/Caddy）并终止 HTTPS：SSE 需要
`proxy_buffering off` / `X-Accel-Buffering: no`（服务端已经带了后者）。

## 命令

分四区。**判定项目好坏的命令分两层**：`gate:<阶段>` 是生命周期某阶段要过的闸门，`check:<维度>` 是单维度检查；其余命令不参与判定，也不该当作「这个项目现在是好的」的证据。

**构建**

| 命令             | 用途                                                    |
| ---------------- | ------------------------------------------------------- |
| `pnpm dev`       | 开发：服务端 watch + Web HMR                            |
| `pnpm build`     | 产出 `out/server` + `out/web`（类型门见 `check:types`） |
| `pnpm build:web` | 只产出 Web 产物                                         |

**阶段闸门（`gate` 前缀）**

组成单一来源是 `scripts/gate/stages.mjs`，`node scripts/gate/run.mjs <阶段> --list` 可打印某阶段的步骤。

| 命令                   | 触发                                            | 组成                           |
| ---------------------- | ----------------------------------------------- | ------------------------------ |
| `pnpm gate:edit`       | agent 编辑后人工执行                            | 类型 + lint + guards + 单测    |
| `pnpm gate:pre-commit` | `.husky/pre-commit`（lint-staged 前置）         | guards + 类型                  |
| `pnpm gate:pre-push`   | `.husky/pre-push`（与 edit 共用同一份步骤定义） | 类型 + lint + guards + 单测    |
| `pnpm gate:pr`         | PR 上的 GitHub Actions（`PR Review`）           | edit + 覆盖率 + 依赖审计 + E2E |
| `pnpm gate:merge`      | 合并前 / 定时                                   | 变异测试：默认本次改动         |

`gate:*` 并行执行各步骤；通过只打摘要，失败只打失败步骤的重跑命令 + 关键输出，完整日志落 `.scratch/checks/`（CI 失败时一并上传 artifact）。

**单维度检查（`check` 前缀）**

| 命令                  | 用途                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| `pnpm check:types`    | 只要类型（tsc node + web 双工程）                                                                         |
| `pnpm check:lint`     | ESLint（含架构边界与 react-hooks 规则；只输出 error）                                                     |
| `pnpm check:guards`   | 机械守卫：floor / 内核预算 / 密钥 / UI 规则 / 依赖方向 / 派生路径 / 变异范围 / 文档体检                   |
| `pnpm check:test`     | 单元 + 集成用例（`tests/server/**` 会真起 HTTP 服务；监听模式 `pnpm exec vitest`）                        |
| `pnpm check:coverage` | 覆盖率阈值 + 改动行覆盖率 ≥ 100%                                                                          |
| `pnpm check:e2e`      | 构建后跑全部 E2E（每个用例独立服务进程 + Chromium；单档：`pnpm check:e2e -- tests/e2e/api-only.spec.ts`） |
| `pnpm check:mutation` | 变异测试：默认本次改动，`-- --scan` 全量，`-- packages/core/kernel/src/core/cron.ts` 定点复核             |

**工具型**

| 命令             | 用途                                    |
| ---------------- | --------------------------------------- |
| `pnpm gen:paths` | 改包清单后重建路径解析文件              |
| `pnpm db:export` | 只读导出数据库全表 JSON（迁移前回滚点） |

**其他**

| 命令           | 用途                                                           |
| -------------- | -------------------------------------------------------------- |
| `pnpm start`   | 运行构建产物 `out/server/index.js`（已带 `--disable-warning`） |
| `pnpm prepare` | 安装 husky（`pnpm install` 自动执行）                          |

## 目录

```
workbench/
├── apps/
│   ├── server/            # 产品入口：装配根、配置、生命周期（node out/server/index.js）
│   └── web/               # Vite 壳，产 out/web
├── packages/
│   ├── core/{protocol,kernel}          # 契约（含校验）与纯内核：收事件、按规则分活、派活、记账
│   ├── sdk/capabilities                # 插件能力面（spawn / net / notify / paths 的门控）
│   ├── contract/{api,app-events}       # 跨端契约（三动词 WorkbenchApi、app 事件白名单）
│   ├── host/{host,store,code-host,frontend-static}  # 宿主：调度、通道、进程、插件发现；连接器；store 是唯一写库点
│   ├── api/http                        # HTTP/SSE/鉴权/应答信封
│   ├── plugins/                        # 四类插件一包一个：executor-* / source-* / channel-* / kit+registry
│   ├── bundle/{base,web}               # 服务端装配（Web 可选）
│   └── client/                         # 浏览器端：shell / kernel-store / bridge / ui-primitives / ui-kit / app-ai-workflow
├── tests/                 # 按层镜像 packages/*/src 与 apps/*/src；e2e 在 tests/e2e
├── docs/                  # 架构、规格、决策与测试策略
├── scripts/               # 按领域分：gate / check / build / dev / git / db / sim / perf / probe / lib / harness
└── vite.server.config.mts / vite.web.config.mts   # 服务端与 Web 的构建配置
```

## 文档

- 任务读哪份 / 内容写到哪个槽位：[文档路由](docs/AGENTS.md)；模块归属与现行 SPEC 索引：[能力地图](docs/architecture/CAPABILITY-MAP.md)。
- 术语口径：[GLOSSARY](GLOSSARY.md)；文档写法与体检阈值：[RULE-docs](docs/rules/RULE-docs.md)。

## 约定

- 用简体中文写文档与注释；命名：组件 PascalCase、函数/变量 camelCase、常量 UPPER_SNAKE_CASE。
- UI 基座与组件编码纪律见 [RULE-ui](docs/rules/RULE-ui.md)（Tailwind + shadcn/ui v4 基座）；主题偏好行为见 [SPEC-shell](docs/specs/SPEC-shell.md)「主题偏好」，视觉 token 以 `packages/client/` 样式源码为准。
- 一次性运行日志、临时产物、临时脚本放 `.scratch/`（不进仓库）。
