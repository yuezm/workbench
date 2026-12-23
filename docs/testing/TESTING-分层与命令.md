---
type: reference
status: active
---

# 测试分层与边界

> 返回 [TESTING.md](./TESTING.md)

## 分层职责

<!-- prettier-ignore -->
| 层 | 位置 | 工具 | 职责 |
| --- | --- | --- | --- |
| 单元 | `tests/**`（镜像 `packages/*/src`） | Vitest | 纯逻辑与孤立组件；内核状态转移与钳制规则 |
| 契约 | `tests/server/`、`tests/api/` 等 | Vitest（node 环境） | 三动词载荷、应答信封、SSE 帧与桥接形状不漂移 |
| E2E | `tests/e2e/*.spec.ts` | Playwright + 独立服务进程 | 构建产物真实服务与 Chromium 的关键路径 |
| 性质/变异 | 内联在 `tests/**`；范围见 `scripts/mutation-targets.mjs` | fast-check / Stryker | 不变量穷举与断言有效性自检（见假绿防护分册） |

测试文件统一放 `tests/`，夹具放 `tests/support/`，包内 `src/` 只放产品代码。

## 代码推不出来的测试边界

- **契约测试只守卫不放宽**：桥接或协议载荷形状变更时，先改契约与全部消费方，再让测试跟随契约；不为让测试变绿收窄断言。
- **E2E 不得触碰真实外部身份**：临时 `WORKBENCH_DATA_DIR` 隔离不了本机 `~/.lark-cli` 的登录态——若启动真实飞书通道，
  种子库里待投递的消息会真的发给真人。因此 `tests/support/channel-isolation.ts` 在每条 spec 的 `prepare` **之后**写入停用设置，
  由 `tests/e2e/isolation.spec.ts` 守卫。新增会把消息交给真人的通道时，必须加入其中的 `ISOLATED_CHANNEL_IDS`。
- **DOM 环境按文件声明**：真正 render 的用例用默认 jsdom；纯逻辑与 HTTP/SSE 契约测试在文件首行标
  `// @vitest-environment node`。jsdom 逐文件冷启动成本高，`vitest.setup.ts` 只在有 DOM 时加载 RTL。
- **不用 `pool: 'vmThreads'` 或 `isolate: false` 换速度**：有用例会改 `window.location` 或 stub 掉 `document`，
  环境复用会让同 worker 跨文件互相污染。
- **Radix `Dialog` / `Select` 的断言方式**：`DialogContent` 是真模态（打开时背景 `aria-hidden` 且禁指针），测试先关弹窗再操作背景、
  只断言弹窗内元素（不用 `hidden: true` 绕过），点浮层外部用 `pointerEventsCheck: 0` 或 `fireEvent`。`Select` 触发器无 `value` 属性，
  断言选中态看触发器可见文案，或打开浮层查 `data-state="checked"`。
- **E2E 每次先构建再测**：`tests/e2e/helpers/launch.ts` 用临时 `WORKBENCH_DATA_DIR` 与 `WORKBENCH_PORT=0` 启动
  `out/server/index.js`，从 stdout 解析实际监听地址；只跑单条 spec 前也要先 `pnpm build`。
- **覆盖率不达标时的合法处理顺序**（阈值为 100%，见 `CONSTRAINTS.md`）：
  1. 正常业务场景能触发 → 直接补用例；
  2. 守卫与别处严格等价（重复）→ 合并到一处，保留可达的那一处；
  3. 守卫只在不可构造状态下成立 → 把纯判定抽成模块级导出函数单测，产品路径上的守卫原样保留。
  - 唯一允许留在未覆盖名单里的类型是编译器强制的穷尽断言 `default`（如 `packages/host/host/src/commands.ts` 的
    `valueOf`：新增命令漏写分支时编译失败，属类型闸门而非运行时路径），它由类型检查而非覆盖率保证。
  - 禁止删保护性守卫或加覆盖率抑制注释来凑数字。

## 提交钩子

- `pre-commit`：lint-staged → `pnpm check:guards` → `pnpm check:types` → 覆盖率四元组与改动行 100%（按 `--staged` 口径）。
- `commit-msg`：commitlint（Conventional Commits）。
- `pre-push`：`pnpm check:all`。
- `.husky/` 下钩子文件必须保持 LF 行尾。
