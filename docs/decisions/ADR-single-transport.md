---
type: adr
status: active
---

# ADR：传输只有一处——api-http 三动词 + SSE

> 决策日期 2026-11-04。契约见 [SPEC-host](../specs/SPEC-host.md) 与 [SPEC-server](../specs/SPEC-server.md)；
> 架构总纲见 [ARCHITECTURE](../architecture/ARCHITECTURE.md)。

## 背景

浏览器里跑多个 app（工作台、工作流、设置……），每个 app 都要读视图、发命令、订阅变化。
如果每个 app 自己发 HTTP、自己解析信封，鉴权、错误文案、事件去重会在 N 个地方各写一遍，
而且内核的命令清单与视图清单就与真实调用点脱钩——加了命令没人调，调了命令没登记。

## 决策

- 传输只有一处：浏览器经 `@workbench/client-bridge` 三动词（`dispatch` / `query` / `subscribe`）访问；
  `@workbench/api-http` 承载 HTTP 的 `dispatch`/`query` 端点与 SSE 事件流。
- 浏览器只经 `@workbench/client-bridge` 访问，app 不发 `/api` 请求，也不 import 服务端包或 Node 内置。
- 命令与输入必须在协议登记并在内核分派表（`HANDLERS`）与 `viewSpec` 分支中一一对应
  （初版为 48 个 `switch case`，现为表驱动，测试核对 `COMMAND_NAMES`/`INPUT_NAMES` 而非固定数字）。

## 替代方案

| 方案                    | 为什么没选                                                     |
| ----------------------- | -------------------------------------------------------------- |
| 每个 app 自写 REST 路由 | 起步最快，但鉴权与错误文案随 app 数量线性重写                  |
| GraphQL 单一端点        | 命令有副作用、要幂等，与查询混进一张 schema                    |
| 直接暴露内核视图给前端  | 省掉一层，但渲染层会依赖内核内部形状，内核改字段就是前端改代码 |

## 后果

- 新增能力必须先进协议再写调用点；绕过协议写请求会被静态检查拦下。
- 每加一个视图要在内核加切片，前端拿不到「临时拼一个查询」这种便利。
- 信封、错误文案、`subscribe` 单条 EventSource 的正确性只有一处要测。

## 强制手段

- `tests/architecture.test.ts`：renderer 不碰 electron/node、命令与分派一一对应、输入与视图切片一一对应。
- `tests/protocol/views.test.ts` 与 `tests/renderer/src/shared/bridge.test.ts`：视图契约与桥接形状。
- `tests/architecture.test.ts` 客户端分层检查与 `eslint.config.mjs` 客户端段 `no-restricted-imports`：
  拦截前端直接 import 服务端包、Electron/Node 内置。
