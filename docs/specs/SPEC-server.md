---
type: spec
status: active
---

# Spec: server（服务器形态）

> 内核契约见 [SPEC-kernel.md](./SPEC-kernel.md)，宿主层见 [SPEC-host.md](./SPEC-host.md)，外壳见 [SPEC-shell.md](./SPEC-shell.md)
> 。

## 服务端定位

一个 Node 进程装好内核、宿主与插件，提供同源 HTTP 接口（承载客户端三动词）与 SSE 事件流，并可托管 Web 产物；浏览器是唯一界面，进程管理器负责常驻与自启。

**做**：单进程跑完事件、规则、派活、执行、通道、审批、用量与历史聊天数据；看板/详情/时间线与配置界面；单用户共享口令；可在容器里跑。
**不做**：多租户与角色权限、用户注册登录、集群或多实例共享数据目录、桌面窗口/托盘/安装包。

## 进程与数据目录

启动命令形如 `node --disable-warning=ExperimentalWarning out/server/index.js`（`--disable-warning` 用于屏蔽 `node:sqlite`
的实验警告）。
启动成功打印一行 `workbench listening on http://HOST:PORT<后缀>`，`<后缀>` 按界面模式为
` (ui: <webDir>)`（挂了界面）或 ` (api only; <原因>)`（纯 API 模式），URL 后带空格与括号，
`pnpm start` / `pnpm dev` 已内置参数；e2e 与运维脚本按 URL 前缀解析该行取地址。监听地址为通配地址
（`0.0.0.0` / `::`）时，地址行与回填给连接器的地址使用回环地址（`127.0.0.1` / `[::1]`）。

数据目录（默认 `~/.workbench`，启动时 `mkdir -p`）：

<!-- prettier-ignore -->
| 路径 | 内容 |
| --- | --- |
| `ai-workflow.db` | 事实日志 + 投影（`node:sqlite`） |
| `artifacts/` | 运行产物（`output.md` / `review.md` / `prompt.md` / 线程索引） |
| `ai-workflow/sessions/` | 执行器会话（跨轮续接） |
| `plugins/` | 用户目录插件（与内置合并，同名覆盖） |
| `secret.key` | 插件 secret 主密钥（32 字节，`0600`） |
| `connector-state/` | 代码托管连接器（等 CI / 合代码）跨轮状态目录（按任务/阶段分文件，见连接器 SPEC） |
| `token` | 可选共享口令文件（`WORKBENCH_TOKEN` 未设时读取） |
| `logs/` | 结构日志（按天轮转，保留 7 天） |

同一数据目录只允许一个服务实例（实例锁见 [SPEC-host.md](./SPEC-host.md)「存储与进程形态」）。要并行运行就各用独立目录与端口。

## 配置

<!-- prettier-ignore -->
| 变量 | 默认 | 约束 |
| --- | --- | --- |
| `WORKBENCH_HOST` | `127.0.0.1` | 非回环时必须配 token，否则启动失败（`ConfigError`，退出码 1） |
| `WORKBENCH_PORT` | `9001` | `0..65535`；`0` 表示系统分配 |
| `WORKBENCH_DATA_DIR` | `~/.workbench` | 相对路径按 `cwd` 解析 |
| `WORKBENCH_WEB_DIR` | `out/web` | 相对路径按 `cwd` 解析；界面未挂载时不阻断启动 |
| `WORKBENCH_UI` | `auto` | `auto`/`on`/`off`；非法值抛 `ConfigError`；`off` 或 `auto` 缺 `index.html` 时进纯 API 模式 |
| `WORKBENCH_TOKEN` | 无 | ≥16 字符；优先级高于 `<dataDir>/token` |
| `WORKBENCH_WORKDIR` | `~/.workbench` | 默认执行目录，优先级：任务所在工作区路径 > 本变量 > `~/.workbench`（详见下方说明） |
| `WORKBENCH_RECEIPT_TOOL` | 开 | `=0` 关闭 MCP 回执工具通道 |
| `WORKBENCH_GLOBAL_MCP` | 开 | `=0` 关闭向 `~/.claude.json` 与 `~/.codex/config.toml` 自动注册 workbench MCP server |

`WORKBENCH_WORKDIR` 由装配根 `resolveWorkdir`（`packages/bundle/base/src/workdir.ts`）解析，支持 `~` 前缀，相对值按 `cwd`
解析并 `mkdirSync` 创建，创建失败记日志退回 `cwd`；它不作 `Runtime` 实体字段（`Runtime` 无 `workdir`），只作默认目录
任务、脚本 `cwd` 留空时的默认执行目录。

启动日志说明口令来源（环境变量或口令文件），绝不打印口令本身。

连接器平台凭据走宿主进程环境（不属于 `WORKBENCH_*` 配置）：GitHub 取 `GH_TOKEN` > `GITHUB_TOKEN` > `gh auth token`
（API 基址 `GITHUB_API_URL`），GitLab 取 `GITLAB_TOKEN`（API 基址 `GITLAB_API_URL` > `CI_SERVER_URL` 派生 > 远端主机派生），
只由宿主连接器解析与使用、不写库不进任务环境；口径见 [SPEC-code-host-connector.md](./SPEC-code-host-connector.md)「凭据解析」。

## HTTP 契约

路由路径常量 `API_PATHS` 与请求/应答类型集中在 `packages/core/protocol/src/http.ts`。客户端 bridge 的三动词是
`dispatch` / `query` / `subscribe`（见 [SPEC-host.md](./SPEC-host.md)「客户端接口（`window.workbench`）」）：HTTP 侧
`dispatch` 与 `query` 分别是 `POST /api/dispatch` 与 `POST /api/query`，`subscribe` 对应 `GET /api/events`（SSE 事件流），
HTTP 路由名不叫 `subscribe`。具名辅助路由（`health` / `session` / `info` / `lark` / `notify` / `fs/dirs`）如下表所列，全部集中在
`packages/api/http/src/http.ts` 注册。所有 `/api` 非 SSE 应答统一信封：

```json
{ "ok": true, "value": {} }
{ "ok": false, "error": { "code": "conflict", "message": "任务已被领取" } }
```

<!-- prettier-ignore -->
| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/health` | 否 | 存活探测：`{status:'ok', clients}` |
| POST | `/api/session` | 口令 | `{token}` → `Set-Cookie: wb_session=…`；错口令或未配 token 时 401 |
| GET | `/api/info` | 是 | 版本、内核版本、数据目录、默认工作目录、在线客户端数、pid |
| POST | `/api/dispatch` | 是 | `{command}` → 本次事实摘要与实体值 |
| POST | `/api/query` | 是 | `{view, params?}` → 视图切片 |
| POST | `/api/lark` | 是 | 飞书连接管理动作（不写事实日志） |
| POST | `/api/notify` | 是 | `{title, body?}` → 向所有在线页面广播 `notice` |
| GET | `/api/fs/dirs?path=` | 是 | 列本机目录：`{path, parent, roots, entries}`；`roots` 为盘符 |
| GET | `/api/events` | 是 | SSE：facts / stream / stream-end / notice |
| POST | `/api/connector/submit-change` | 连接器令牌 | 提交变更（推送分支 + 建/更新 PR/MR），见连接器 SPEC |
| POST | `/api/connector/ci-status` | 连接器令牌 | 查询 CI 状态与检查明细 |
| POST | `/api/connector/merge-status` | 连接器令牌 | 查询合并状态（可合并性） |
| POST | `/api/connector/merge` | 连接器令牌 | 执行平台合并并删除源分支 |
| POST | `/api/connector/merge-guard` | 连接器令牌 | 合并护栏：核对确认卡、CI、head 与可合并性后合并 |
| GET/HEAD | `/` 或其它非 `/api/` 路径 | — | 静态产物（规则见下）；纯 API 模式下仅 `/` 返回 200 说明，其余 404 |

错误码与 HTTP 状态：

<!-- prettier-ignore -->
| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `invalid_json` / `invalid_body` | 请求体不是 JSON / 缺字段 |
| 401 | `unauthorized` | 没带口令或口令错（连接器路由为令牌无效或已撤销） |
| 403 | `forbidden_origin` | 写请求的 `Origin` 与 `Host` 不一致 |
| 404 | `not_found` | 未知接口 / 文件不存在 |
| 405 | `method_not_allowed` | 静态路径收到非 GET/HEAD；连接器路由收到非 POST |
| 413 | `payload_too_large` | 请求体 > 1 MiB |
| 500 | `StoreError.code` 或 `internal` | 命令/查询被拒或内部异常 |
| 501 | `unsupported` | 未装配的能力（如无 `lark-cli` 的飞书管理、连接器未装配） |

连接器五条路由的其余错误码（`invalid_request`、`not_a_repo`、`missing_credentials`、`platform_error`、`rate_limited` 等）
与 HTTP 状态映射见 [SPEC-code-host-connector.md](./SPEC-code-host-connector.md)「HTTP 路由与鉴权边界」。

## 鉴权

- 共享 token 比较先做 SHA-256 再 `timingSafeEqual`；支持 `x-workbench-token` 头、`Authorization: Bearer <token>` 与 `wb_session`
  cookie。
- 浏览器用 `POST /api/session` 换 cookie（`HttpOnly; SameSite=Strict; Path=/; Max-Age=30d`），此后同源 `fetch` 与 `EventSource`
  自动携带；未配置 token（回环免鉴权模式）时业务接口免鉴权，`POST /api/session` 因无口令可校验恒返回 401，客户端无需换取 cookie。
  浏览器不使用 localStorage / sessionStorage 存 token，token 也不进 URL 或日志。
- 写请求带 `Origin` 时必须与 `Host` 同源（`403 forbidden_origin`）。
- 连接器路由只认 `Authorization: Bearer <wbc_ 令牌>`（宿主为阶段运行签发的短期令牌，只放行连接器路由）：主 API 口令、
  `x-workbench-token` 与浏览器会话不能调用连接器路由，连接器令牌也不能调用主 API 路由；连接器路由不查主 API 口令。
  令牌只经请求头传递，不进 URL、日志或前端存储；连接器服务未装配时返回 `501 unsupported`。

## 事件流（SSE）与静态托管

- `GET /api/events` 为 `text/event-stream`：首帧 `retry: 3000`，每 15 秒发注释心跳 `: ping`；响应头带
  `X-Accel-Buffering: no`（反向代理须关缓冲）。
- `notice` 消息形状 `{kind:'notice', title, body, target?}`：页面弹轻提示，`target` 非空时跳转。
- 断线由浏览器 `EventSource` 自动重连；服务端只踢掉写失败的连接，不影响其它客户端与写路径。
- 静态托管只许 GET/HEAD（非 `/api/` 路径收到其它方法返回 405）；纯 API 模式（`WORKBENCH_UI=off` 或缺 `index.html` 使 `dir=null`）下
  `GET /` 返回 200 `text/plain` 纯 API 说明，其它非 `/api/` 路径不回落 `index.html`、返回 404 JSON 信封。
- 挂了界面时按 `resolveStaticFile` 解析：先 `decodeURIComponent`，畸形编码路径无扩展名时回落 `index.html`、有扩展名时返回 404；
  解码后含 NUL 或解析后越出 `webDir`（如 `..`）返回 404 JSON `not_found`；解码后无扩展名（SPA 深链）回落 `index.html`；
  带扩展名的文件不存在或不是普通文件时返回 404（不回退 `index.html`）。
- 静态缓存按扩展名判定（`cacheControlOf`）：`.html` 为 `no-cache`，其余所有静态文件一律 `public, max-age=31536000, immutable`；
  静态响应固定 `X-Content-Type-Options: nosniff`。

## 插件 secret

主密钥 `<dataDir>/secret.key`（32 字节随机，`0600`，懒加载），密文格式 `v1.<iv>.<tag>.<ciphertext>`（AES-256-GCM，base64url）。
密钥不可用（目录只读或文件损坏）时 `available()=false`，写 secret 拒绝且不落明文，日志只记一次不含密钥的原因。
丢失或更换 `secret.key` 会让已存 secret 解不开：属可恢复失败，重新填写即可。

## 装配与退出顺序

内部装配与启停步骤顺序见
[ARCHITECTURE-插件宿主与运行链路.md](../architecture/ARCHITECTURE-插件宿主与运行链路.md)「装配与启停顺序」，外部可观察承诺同
[SPEC-host.md](./SPEC-host.md)「启动、关闭与生效时机」：实例锁先于装配获取、装配完成后才监听 HTTP/SSE（监听成功后把实际地址回填给
连接器，供阶段子进程调用）；SIGINT / SIGTERM 幂等退出总上限 10 s，退出时尽力取消在跑 run 写取消终态、撤销全部连接器令牌、释放实例锁，
正常退出、清理异常与超时兜底均以退出码 0 结束。

## 部署与已知边界

- systemd：`Type=simple`、`Restart=always`、`EnvironmentFile` 注入 `WORKBENCH_TOKEN`。容器：挂数据卷，`WORKBENCH_HOST=0.0.0.0` 配
  token。
- 反向代理：终止 TLS、SSE 关缓冲、原样透传 `Host` 头（同源判定依赖它）。
- 构建产物：`pnpm build` 同时产出服务入口 `out/server/index.js` 与连接器 CLI 单文件 `out/server/workbench-code-host.cjs`
  （宿主经 `WORKBENCH_CONNECTOR_CLI` 注入其绝对路径）。
- 边界：不做接口速率限制（自用回环前提）；SSE 单广播无连接级权限隔离与客户端数硬上限；目录浏览不做路径沙箱（上限为服务进程账号的文件读权限）。
