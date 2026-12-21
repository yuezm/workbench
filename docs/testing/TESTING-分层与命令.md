---
type: reference
status: active
---

# 测试与质量保障体系 · 分层与命令

> 返回 [TESTING.md](./TESTING.md)

## 分层策略

<!-- prettier-ignore -->
| 层 | 位置 | 工具 | 职责 |
| --- | --- | --- | --- |
| 静态检查 | 根配置 | tsc（node/web 双工程）、ESLint flat、Prettier | 类型、hooks 规则、格式一致 |
| 单元 | `tests/**`（与 `packages/*/src`、`apps/*/src` 同构） | Vitest + jsdom + RTL | 纯逻辑与孤立组件；业务规则 100% 落在 machine.ts 并分支全测 |
| 集成/契约 | `tests/host/`、`tests/server/` | Vitest（node 环境 + 假 HTTP/SSE） | 路由、应答信封、SSE 帧与桥接 API 形状不漂移 |
| E2E | `tests/e2e/*.spec.ts` | Playwright + 每用例独立服务进程 | 构建产物（`out/server` + `out/web`）里真实服务的关键路径 |
| 性质/变异 | 性质用例内联在 `tests/**`；变异范围见 `stryker.config.json` | fast-check / Stryker | 不变量穷举 + 断言有效性自检（防假绿） |

目录约定（2026-11-04 起）：

- 测试统一放 `tests/`，与源码 **同构镜像**：`packages/core/kernel/src/decide.ts` ↔ `tests/kernel/decide.test.ts`，
  `packages/client/app-ai-workflow/src/model/entity-order.ts`
  ↔`tests/renderer/src/apps/ai-workflow/model/entity-order.test.ts`。
- `packages/*/src` 与 `apps/*/src` 只放产品代码；测试夹具（如 `test-support.ts`、`fake-kernel.ts`）也随测试放进 `tests/`。
- E2E 放 `tests/e2e/`（`helpers/launch.ts` 按用例起独立服务进程 + Chromium 页面）；没有打包产物冒烟，`tests/e2e-packaged/` 已删除。

约定：

- 契约测试**只守卫不改**：`WorkbenchApi` / `AppPlugin` / `protocol/http` 的载荷形状变更时，先改契约与消费方，再让测试跟随契约走。
- E2E **有意不覆盖**阶段完成与知会（真实等待 ≥60s 且脆），该路径由阶段机 / 调度单测 + 手动验收覆盖。
- **E2E 不得碰真实外部身份**（2026-11-16）：`launchApp` 的临时数据目录隔离不到本机 `~/.lark-cli` 的登录态——装过并登录 `lark-cli` 的人跑 e2e，飞书通道会按 legacy
  单连接拿到真实 open_id，把种子库里 `delivery='pending'` 的 ask 卡**真的发到本人飞书**。因此每次启动前由 `tests/support/channel-isolation.ts`往测试库写一条
  `plugins.replace`（`feishu` → `enabled:false`），`channels.startAll()` 因而不启动它：不 spawn `lark-cli`、不挂事件长连接、不发卡。隔离在
  spec自己的 `prepare` **之后**执行，种子也没法把它打开；`in-app` 与 `desktop` 留在测试里（前者就是被测对象，后者只经 SSE 推知会）。
  守则由`tests/e2e/isolation.spec.ts`三条断言看着，新增通道先问「它会不会把消息交给一个真人」，会就加进 `ISOLATED_CHANNEL_IDS`。
- **环境按「要不要 DOM」分工**：真正 render 的用例留在默认 jsdom；纯逻辑用例（`kernel` / `protocol` / `host` / `server` / `plugins` / `renderer`
  下不 render 的 model 与 lib，以及 server 的 HTTP/SSE 契约测试）首行标 `// @vitest-environment node`。jsdom 是逐文件冷启动（本机 0.7–1.3s/文件），
  多标一个 node 就少付一份环境成本；`vitest.setup.ts` 也只在有 DOM 时加载 RTL 与 jest-dom。
- **不要用 `pool: 'vmThreads'` 或 `isolate: false` 换速度**：本仓有用例在文件内改 `window.location`、
  `vi.stubGlobal('document', undefined)`，环境复用后同一 worker 里跨文件互相污染（实测 2 条用例直接失败）。诊断里的 Isolate 提示按此忽略。
- 覆盖率阈值门禁：statements / branches / functions / lines 全 **100**（`vitest.config.mts` 的 `thresholds`，`tests/**` 不进分母），改动行
  **≥100%**（`scripts/check-diff-coverage.mjs` 的 `MIN_DIFF_COVERAGE` 默认值）；
  口径以[CONSTRAINTS.md](../../CONSTRAINTS.md)「Enforced with numbers」的覆盖率两行为准，`pnpm check:coverage` 未达标即 finding，
  pre-commit 直接拒绝提交。
- M2 起 `runs` / `run_events` / `conversations` / `messages` 是事实投影：崩溃恢复用例在 `tests/e2e/crash-recovery.spec.ts`（临时数据目录 +
  残留 pid + 重启服务），租约/退避/超时在 `tests/kernel/decide.run.test.ts`，调度/取消/帧在 `tests/host/{scheduler,cancel}.test.ts`。

## 常用命令

<!-- prettier-ignore -->
| 命令 | 作用 |
| --- | --- |
| `pnpm check:test` / `pnpm exec vitest` | 全部单测+契约测试（本机 20–22s / 198 文件 / 3489 用例）/ 监听模式 |
| `pnpm check:coverage` | 同上 + 覆盖率阈值门禁 + 改动行覆盖率 ≥ 100% |
| `pnpm check:lint` / `pnpm exec eslint . --fix` | ESLint（含 react-hooks 规则） |
| `pnpm exec prettier --write .` / `pnpm exec prettier --check .` | Prettier 全仓写 / 只检查 |
| `pnpm check:types` | tsc node + web 双工程（含 e2e 与测试文件） |
| `pnpm check:e2e -- --ui` | Playwright UI 模式调试单条用例 |
| `pnpm check:all` | 全闸门 + E2E：人工验收前一条命令（见 [ACCEPTANCE](./ACCEPTANCE.md)） |
| `pnpm check:e2e -- tests/e2e/ui-geometry.spec.ts` | 只跑界面几何审计（含构建），改完 UI 用 |
| `pnpm exec playwright test tests/e2e/startup.spec.ts` | 只跑启动健康三路径（先 `pnpm build`） |

E2E 说明：`tests/e2e/helpers/launch.ts` 用 `WORKBENCH_DATA_DIR` 临时目录 + `WORKBENCH_PORT=0` 起 `out/server/index.js`，解析
stdout 的 `workbench listening on ...` 取实际地址，再用 Playwright Chromium 打开页面；因此**每次先构建再测**；不需要下载任何 Playwright
浏览器（pnpm默认也阻止了该下载）。

人工验收前另有两关专用 spec：`tests/e2e/startup.spec.ts`（冷启动 / 重载 / 二次冷启动零异常、零兜底页）与 `tests/e2e/ui-geometry.spec.ts`（七类几何判据 +
审计器自检，报告落 `.scratch/acceptance/ui-geometry.md`）。用法、需求覆盖矩阵与 30 分钟走查表见 [ACCEPTANCE](./ACCEPTANCE.md)。

> 质量门禁的数值与命令单一来源为根目录 [CONSTRAINTS.md](../../CONSTRAINTS.md)：`check:fast` 供快速判断，`check:coverage` 供任务结束（覆盖率阈值 + 改动行），
> `check:all` 供交付 / 推送（上面全部 + E2E）。复核记录、例外理由与基线演进在 [CONSTRAINTS-HISTORY](./CONSTRAINTS-HISTORY.md)，新记录追加到那边。

## Git hooks（husky，提交即门禁）

### `pre-commit`

- **内容**：lint-staged（暂存文件 eslint --fix + prettier）→ `pnpm check:guards` → `pnpm check:types`
- **拦截什么**：风格漂移、类型错误、hooks 违规

### `commit-msg`

- **内容**：commitlint（Conventional Commits：`feat:` / `fix:` / `test:` …）
- **拦截什么**：不合规范的提交信息

### `pre-push`

- **内容**：`pnpm check:all`
- **拦截什么**：推送前全量：类型/风格/覆盖率阈值/E2E

- hook 文件在 `.husky/`，必须保持 **LF** 行尾（`.gitattributes` 已强制）。
- 覆盖率阈值只在实际跑覆盖率时生效（`check` / `pre-push` 会强制）。
- diff 基线（`floor-guard` / `check-secrets` / `check-diff-coverage` 共用 `scripts/base-ref.mjs`）：`--base` →
  `CONSTRAINTS_BASE` → `origin/HEAD` → `origin/main` → `origin/master` → `main` → `master`，全不成立即 exit 2。**不写死分支名**：
  写死`master` 时仓库实际走 `main`，`merge-base` 会退到一个月的旧提交，把早已推送的历史当成「本次放松」报红（2026-11-24 实测：
  已上线的`tests/kernel/cards.test.ts`删除被误报，pre-push 全红且真问题被淹没）。

## 何时写哪层测试

1. **新业务规则**（如新的状态转移、钳制规则）→ 先写 machine 单测（假时钟），再实现；UI 只订阅不写规则。
2. **新跨层能力**（`WorkbenchApi` 加方法）→ 三处同步：契约 + 桥接测试（`tests/renderer/src/shared/bridge.test.ts`）+
   服务端路由测试（`tests/server/http.test.ts`），路径与载荷一处定义（`packages/core/protocol/src/http.ts`）。
3. **新 app** → registry 契约测试自动覆盖（遍历断言）；app 内按 1 执行；E2E 视交互复杂度补关键路径。
4. **新 UI 基元**（`components/ui/`）→ variant/size/语义类名测试，作为后续使用方的契约锚点。
5. **某条分支在产品路径上到不了**（防御守卫、脏投影兜底）→ 优先用**正常业务场景**覆盖；场景不成立时，
   把判定**抽成模块级导出函数**再单测它（产品路径的守卫一字不改，只是判定可测），
   或与别处**等价的守卫合并**到一处。禁止删保护性守卫，也禁止加覆盖率抑制注释（`ignore` 类）来绕过。
   逐条口径见 [COVERAGE-UNREACHABLE](./COVERAGE-UNREACHABLE.md)。

## 与 SPEC 的关系

- SPEC-shell 的 Testing Strategy 写明「v1 不做 E2E」；2026-10-30 按需求**升级**为引入 Playwright E2E，本文件为准。SPEC 中其余测试要求（registry 遍历断言、
  machine 分支全覆盖、知会走 mock）全部保持有效。
- 服务启停、知会轻提示、铃声等真实感官行为仍以手动验收为准，清单见 [TEST-CASES.md](./TEST-CASES.md)。
