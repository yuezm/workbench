---
type: spec
status: active
---

# SPEC：服务器形态（`apps/server`）

> 内核契约见 [SPEC-kernel.md](./SPEC-kernel.md)，宿主层见 [SPEC-host.md](./SPEC-host.md)，外壳见 [SPEC-shell.md](./SPEC-shell.md)
> 。

## 服务端定位

一个 Node 进程装好内核、宿主与插件，提供同源 HTTP（三动词 + SSE）并托管 Web 产物；浏览器是唯一界面，进程管理器负责常驻与自启。

**做**：单进程跑完事件、规则、派活、执行、通道、审批、用量与历史聊天数据；看板/详情/时间线与配置界面；单用户共享口令；可在容器里跑。
**不做**：多租户与角色权限、用户注册登录、集群或多实例共享数据目录、桌面窗口/托盘/安装包。

## 进程与数据目录

启动命令形如 `node --disable-warning=ExperimentalWarning out/server/index.js`（`--disable-warning` 用于屏蔽 `node:sqlite`
的实验警告）。
启动成功打印一行 `workbench listening on http://HOST:PORT`（`pnpm start` / `pnpm dev` 已内置参数；e2e 与运维脚本解析该行取地址）。

数据目录（默认 `~/.workbench`，启动时 `mkdir -p`）：

<!-- prettier-ignore -->
| 路径 | 内容 |
| --- | --- |
| `ai-workflow.db` | 事实日志 + 投影（`node:sqlite`） |
| `artifacts/` | 运行产物（`output.md` / `review.md` / `prompt.md` / 线程索引） |
| `ai-workflow/sessions/` | 执行器会话（跨轮续接） |
| `plugins/` | 用户目录插件（与内置合并，同名覆盖） |
| `secret.key` | 插件 secret 主密钥（32 字节，`0600`） |
| `token` | 可选共享口令文件（`WORKBENCH_TOKEN` 未设时读取） |
| `logs/` | 结构日志（按天轮转，保留 7 天） |

同一数据目录只允许一个服务实例（实例锁见 [SPEC-host.md](./SPEC-host.md)「存储与进程形态」）。要并行运行就各用独立目录与端口。

## 配置

<!-- prettier-ignore -->
| 变量 | 默认 | 约束 |
| --- | --- | --- |
| `WORKBENCH_HOST` | `127.0.0.1` | 非回环时必须配 token，否则启动失败（`ConfigError`，退出码 1） |
| `WORKBENCH_PORT` | `3000` | `0..65535`；`0` 表示系统分配 |
| `WORKBENCH_DATA_DIR` | `~/.workbench` | 相对路径按 `cwd` 解析 |
| `WORKBENCH_WEB_DIR` | `out/web` | 不存在只 warn，API 仍可用 |
| `WORKBENCH_TOKEN` | 无 | ≥16 字符；优先级高于 `<dataDir>/token` |
| `WORKBENCH_WORKDIR` | `~/.workbench` | 运行时与智能体 workdir 留空时的默认执行目录（与数据目录相互独立） |
| `WORKBENCH_RECEIPT_TOOL` | 开 | `=0` 关闭回执工具通道 |

启动日志说明口令来源（环境变量或口令文件），绝不打印口令本身。

## HTTP 契约

路由路径常量与请求/应答类型集中在协议包 HTTP 契约中维护。所有 `/api` 应答统一信封：

```json
{ "ok": true, "value": {} }
{ "ok": false, "error": { "code": "conflict", "message": "任务已被领取" } }
```

<!-- prettier-ignore -->
| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/health` | 否 | 存活探测：`{status:'ok', clients}` |
| POST | `/api/session` | 口令 | `{token}` → `Set-Cookie: wb_session=…`；错口令 401 |
| GET | `/api/info` | 是 | 版本、内核版本、数据目录、默认工作目录、在线客户端数、pid |
| POST | `/api/dispatch` | 是 | `{command}` → 本次事实摘要与实体值 |
| POST | `/api/query` | 是 | `{view, params?}` → 视图切片 |
| POST | `/api/lark` | 是 | 飞书连接管理动作（不写事实日志） |
| POST | `/api/notify` | 是 | `{title, body?}` → 向所有在线页面广播 `notice` |
| GET | `/api/fs/dirs?path=` | 是 | 列本机目录：`{path, parent, roots, entries}`；`roots` 为盘符 |
| GET | `/api/events` | 是 | SSE：facts / stream / stream-end / notice |
| GET | 其它路径 | — | 静态产物，无扩展名路径回落 `index.html` |

错误码与 HTTP 状态：

<!-- prettier-ignore -->
| 状态 | code | 场景 |
| --- | --- | --- |
| 400 | `invalid_json` / `invalid_body` | 请求体不是 JSON / 缺字段 |
| 401 | `unauthorized` | 没带口令或口令错 |
| 403 | `forbidden_origin` | 写请求的 `Origin` 与 `Host` 不一致 |
| 404 | `not_found` | 未知接口 / 文件不存在 |
| 405 | `method_not_allowed` | 静态路径收到非 GET/HEAD |
| 413 | `payload_too_large` | 请求体 > 1 MiB |
| 500 | `StoreError.code` 或 `internal` | 命令/查询被拒或内部异常 |
| 501 | `unsupported` | 未装配的能力（如无 `lark-cli` 的飞书管理） |

## 鉴权

- 共享 token 比较先做 SHA-256 再 `timingSafeEqual`；支持 `x-workbench-token` 头、`Authorization: Bearer <token>` 与 `wb_session`
  cookie。
- 浏览器用 `POST /api/session` 换 cookie（`HttpOnly; SameSite=Strict; Path=/; Max-Age=30d`），此后同源 `fetch` 与 `EventSource`
  自动携带；
  浏览器不使用 localStorage / sessionStorage 存 token，token 也不进 URL 或日志。
- 写请求带 `Origin` 时必须与 `Host` 同源（`403 forbidden_origin`）。

## 事件流（SSE）与静态托管

- `GET /api/events` 为 `text/event-stream`：首帧 `retry: 3000`，每 15 秒发注释心跳 `: ping`；响应头带
  `X-Accel-Buffering: no`（反向代理须关缓冲）。
- `notice` 消息形状 `{kind:'notice', title, body, target?}`：页面弹轻提示，`target` 非空时跳转。
- 断线由浏览器 `EventSource` 自动重连；服务端只踢掉写失败的连接，不影响其它客户端与写路径。
- 静态托管只许 GET/HEAD；规范化路径并拒绝越界（`..`、`%2e%2e`、NUL 一律 404）；`index.html` 不缓存、带指纹资源长缓存；
  固定 `X-Content-Type-Options: nosniff`。

## 插件 secret

主密钥 `<dataDir>/secret.key`（32 字节随机，`0600`，懒加载），密文格式 `v1.<iv>.<tag>.<ciphertext>`（AES-256-GCM，base64url）。
密钥不可用（目录只读或文件损坏）时 `available()=false`，写 secret 拒绝且不落明文，日志只记一次不含密钥的原因。
丢失或更换 `secret.key` 会让已存 secret 解不开：属可恢复失败，重新填写即可。

## 装配与退出顺序

装配顺序：数据目录与 ACL → 产物根与终态正文回填 → 开库与结构升级 → store 与存量导入、投影对账、内置阶段补齐 → 会话根/默认目录/`sdk` 能力面 →
合并插件目录与 secret 加密 → 通道与来源 `startAll` → 时钟、调度器、写路径与命令路由 → 启动对账 → `scheduler.wake()` 与 `clock.start()`。

退出顺序（SIGINT / SIGTERM，幂等，总上限 10 s）：

1. `scheduler.cancelAll()`（杀进程树、写取消终态，不等回执）→ 停时钟。
2. 先停 sources，再停 channels → 停事实 feed → 关 DB。
3. HTTP 先停收新连接、同时关闭 SSE，再清扫空闲 keep-alive 连接，3 s 宽限后强制断开。
   原因：`server.close()` 会等既有连接结束，而 SSE 长连接只有显式关闭才会结束，顺序反了会死锁。
4. 执行装配层清理并显式 `process.exit(0)`，避免插件遗留句柄吊住进程。

## 部署与已知边界

- systemd：`Type=simple`、`Restart=always`、`EnvironmentFile` 注入 `WORKBENCH_TOKEN`。容器：挂数据卷，`WORKBENCH_HOST=0.0.0.0` 配
  token。
- 反向代理：终止 TLS、SSE 关缓冲、原样透传 `Host` 头（同源判定依赖它）。
- 边界：不做接口速率限制（自用回环前提）；SSE 单广播无连接级权限隔离与客户端数硬上限；目录浏览不做路径沙箱（上限为服务进程账号的文件读权限）。
