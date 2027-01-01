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
| 单元 | `tests/**`（主体镜像 `packages/*/src`） | Vitest | 纯逻辑与孤立组件；内核状态转移与钳制规则 |
| 契约 | `tests/server/`、`tests/api/` 等 | Vitest（node 环境） | 三动词载荷、应答信封、SSE 帧与桥接形状不漂移 |
| E2E | `tests/e2e/*.spec.ts` | Playwright + 独立服务进程 | 构建产物真实服务与 Chromium 的关键路径 |
| 集成 E2E | `tests/host/*-e2e.test.ts` | Vitest（node 环境）+ 子进程 | 真实宿主装配或连接器 CLI 子进程，不需浏览器 |
| 性质/变异 | 内联在 `tests/**`；范围见 `scripts/mutation/targets.mjs` | fast-check / Stryker | 不变量穷举与断言有效性自检（见假绿防护分册） |

测试文件统一放 `tests/`，夹具放 `tests/support/`，包内 `src/` 只放产品代码。`tests/e2e/` 专放 Playwright 浏览器 E2E
（`playwright.config.ts` 的 testDir，只匹配 `*.spec.ts`）；`pnpm test`（Vitest）只扫 `tests/**/*.test.ts`，
所以需要真实宿主装配/子进程但不需浏览器的集成 E2E 命名 `tests/host/*-e2e.test.ts`，随单测与覆盖率门禁一起跑。`tests/` 现有目录为
`architecture.test.ts` 与 `e2e/`、`host/`、`kernel/`、`plugins/`、`protocol/`、`renderer/`、`sdk/`、`server/`、`sim/`、
`support/`、`tools/`：其中 `tests/renderer/**`（下含 `shell/`、`src/`）沿用早期 `src/renderer` 布局镜像前端用例，
与按包名镜像的 `tests/host`、`tests/kernel` 等并存。

## 代码推不出来的测试边界

- **契约测试只守卫不放宽**：桥接或协议载荷形状变更时，先改契约与全部消费方，再让测试跟随契约；不为让测试变绿收窄断言。
- **测试不得触碰真实外部身份（测试不能干扰正式环境）**：临时 `WORKBENCH_DATA_DIR` 隔离不了本机 `~/.lark-cli` 的登录态与本机配置——
  若启动真实宿主或真实服务进程，默认启用的内置外部通道会把种子库里的 `ask` / `stall` 卡真的发给真人，或把 webhook 推到外网。因此：
  - 任何起真实宿主的测试（`createWorkbench`、未注入假 `assemble` 的 `startWorkbenchServer`、`spawn` `out/server/index.js`，
    覆盖 `tests/e2e/*.spec.ts`、`tests/host/*-e2e.test.ts`、`tests/server/**`）必须在启动前调用
    `tests/support/channel-isolation.ts` 的 `seedChannelIsolation(<库路径>)` 写入停用设置
    （`tests/e2e/helpers/launch.ts` 在每条 spec 的 `prepare` **之后**写入，覆盖 spec 自己的种子）。
  - 内置通道 manifest（`packages/plugins/channel-*/src/manifest.ts`）声明 `net` / `spawn` 等外部能力时，
    其 id 必须加入 `ISOLATED_CHANNEL_IDS`；通道单测只用假 SDK / 假子进程，不得调用真实 `lark-cli` 或真实网络。
  - 测试里自己起 `git` 子进程时（造临时仓库等）必须用 `tests/support/process.ts` 的 `cleanEnv()` / `gitOk()` 剔除
    `GIT_*`：`pre-push` 钩子会把 `GIT_DIR` 传进测试进程，不清洗会把提交写进外层真实仓库。
  - 以上三条由 `scripts/check/test-isolation.mjs`（`pnpm check:guards`）机械守卫；`tests/e2e/isolation.spec.ts`
    验证 E2E 实际停用生效，`tests/tools/test-isolation.test.ts` 守护守卫本身。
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
  - 编译期穷尽的类型兜底允许豁免覆盖率计数（如 `packages/host/host/src/commands.ts` 的 `valueOf`：switch 内不写 `default:`，
    在 switch 外用 `const unhandled: never = command` 断言穷尽，新增命令漏写分支时编译失败；这段不可达返回放在
    `/* v8 ignore start */ ... /* v8 ignore stop */` 之间由 v8 覆盖率豁免，全量阈值与 `scripts/check/diff-coverage.mjs`
    的改动行阈值都不计它）。它由类型检查而非测试运行保证。
  - 除上述类型穷尽兜底外，禁止删保护性守卫，也不得用 v8 ignore 注释掩盖可测的运行时分支来凑覆盖率数字。

## 提交钩子

- `pre-commit`：`lint-staged` → `pnpm gate:pre-commit`。
- `commit-msg`：commitlint（Conventional Commits）。
- `pre-push`：执行 `gate:pre-push`（`scripts/gate/run.mjs` 并行跑类型 / lint / guards / 单测），任一失败即拒绝推送。
- `gate:edit`：编辑后人工执行，与 `gate:pre-push` 共用同一份步骤定义（`scripts/gate/stages.mjs`）。
- `gate:pr`：重检查只在 PR 的 GitHub Actions（`.github/workflows/pr-check.yml`）执行。
  通过只打摘要；失败只打失败步骤的重跑命令 + 关键输出，完整日志落 `.scratch/checks/`（CI 失败时一并上传 artifact）。
- `.husky/` 下钩子文件必须保持 LF 行尾。
