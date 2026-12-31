---
type: reference
status: active
---

# 假绿防护（性质测试与变异测试）

> 返回 [TESTING.md](./TESTING.md)

覆盖率到 100% 后只说明「代码被执行过」，不说明「断言能抓错」；AI 写的实现与测试还可能共享同一错误理解。
因此用性质测试与变异测试度量**断言有效性**。

| 手段     | 工具       | 回答的问题                   | 产物                                      |
| -------- | ---------- | ---------------------------- | ----------------------------------------- |
| 性质测试 | fast-check | 随机输入下内核不变量还成立吗 | 普通 vitest 用例，随 `pnpm check:test` 跑 |
| 变异测试 | Stryker    | 把源码改坏，测试会红吗       | 评分报告落在 `.scratch/mutation/`         |

## 性质测试怎么写

- 与示例用例**同文件**（如 `tests/kernel/core/cron.test.ts`），用 `fc.assert(fc.property(...))`；失败时照抄收缩后的最小反例做回归。
- **固定种子**（`FC_SEED` 环境变量可覆盖），保证门禁可复现；`numRuns` 取 50–300，单文件预算 < 1s，靠生成器质量而非次数。
- 只挑**内核纯函数不变量**（钳制、幂等、单调、解析↔执行往返），不把实现重写一遍当性质。
- **预言机走独立路径**：例如「下一次触发时刻」用逐分钟穷举核对内核的按天→按时→按分扫描。
- **生成器要能构造边界形状**：纯字符随机撞不出「围栏带尾随空白」「围栏不在行首」，要用 `fc.oneof(字符级随机, 按行结构化随机)`。
- `fc.date` 默认会生成 Invalid Date，要合法时刻须显式传 `noInvalidDate: true`。
- 不写性质的层：UI 组件（随机 DOM 只添噪声）、桥接契约（枚举穷举更准）、`host` 装配与 E2E（涉真实 IO 时序，随机化只会制造 flaky）。
  例外是 `protocol/validate.ts` 的**负向性质**：`fc.anything()` 专抓枚举想不到的坏输入，断言不抛错、必填键破坏必拒且点名到键。

## 断言强度（对变异杀伤是决定性的）

- 对字面量与结构，优先整段 `toBe` 或逐条对账（事件类型序列 + payload 逐字），而不是 `toContain('片段')`、条数或抽样字段——
  后者抓不住 `join('\n')` 改 `join('')`、payload 变 `{}` 这类变异。
- **别拿实现导出的常量断言它自己**（如 `expect(label).toBe(IMPORT_ROOT_LABEL)`）——改坏常量时两边一起错，要断言字面量。

## 变异测试的范围与运行

「哪些代码值得变异」单一来源是 `scripts/mutation/targets.mjs`（`SCAN_ROOTS` / `SCAN_EXCLUDE` / `mutateGlobs()`），
三处消费方由 `pnpm check:guards` 的 `scripts/check/mutation-scope.mjs` 核对一致：

| 消费方                             | 用法                                                  |
| ---------------------------------- | ----------------------------------------------------- |
| `scripts/mutation/run.mjs`         | 按 `SCAN_ROOTS − SCAN_EXCLUDE` 过滤本次改动文件       |
| `stryker.config.json`              | `mutate` 由 `mutateGlobs()` 展开，`break` 为 80       |
| `scripts/check/mutation-scope.mjs` | 核对配置与清单一致、清单路径存在、`ignoreStatic` 开启 |

- 只变异 `packages/core/kernel/src` 与 `packages/core/protocol/src` 减去排除名单：host / server / client 的 IO 变异大多被 mock 吸收。
- 排除纯类型、纯常量、纯路由与纯查表文件（如 `packages/core/kernel/src/decide.ts` 只做命令路由），否则只产变异噪音。
- **路径必须写全仓相对路径**（`packages/core/...`）：写 `src/...` 旧路径会让排除过滤静默失效，纯类型文件照样被变异。
- `ignoreStatic: true` 的理由：静态变异体（模块级常量）每个都要重跑全量用例，却只占变异体小头、占耗时大头；
  关掉后常量改用**字面量边界断言**钉住，代价是改错常量不再由变异测试兜底。
- 变异测试比单测慢一个数量级，不进 `gate:edit` / `gate:pre-push`，只在合并前或定期任务跑。

### 怎么跑

- `pnpm check:mutation`：只变异本次改动碰过的模块（按 git diff 圈定，未碰内核则跳过）。
- `pnpm check:mutation -- packages/core/kernel/src/core/cron.ts --incremental`：定点复核单文件并复用增量缓存。
- `pnpm check:mutation -- --scan --dry-run`：先打印全量扫描范围再决定是否真跑（全量成本为数十分钟级）。

### CI 基准解析顺序（`scripts/mutation/run.mjs`）

| 顺序 | 来源                             | 说明                           |
| ---- | -------------------------------- | ------------------------------ |
| 1    | `--base <ref>`                   | 显式指定                       |
| 2    | `MUTATION_BASE`                  | 环境变量                       |
| 3    | `CI_MERGE_REQUEST_DIFF_BASE_SHA` | GitLab MR 目标分支提交         |
| 4    | `CI_COMMIT_BEFORE_SHA`           | GitLab 普通流水线上次提交      |
| 5    | `GITHUB_BASE_REF`                | GitHub Actions PR 目标分支     |
| 6    | 工作区改动                       | 仅本地：已改 + 已暂存 + 未跟踪 |

- CI 里代码已提交，`git diff HEAD` 为空；**解析不到基准必须 exit 2 失败**，不能把「基准缺失」当「没改内核」放行。
- 浅克隆算不出 merge-base：GitHub Actions `fetch-depth: 0`，GitLab `GIT_DEPTH: 0`。

## E2E 没有变异测试器：两条替代手段

Stryker 驱动的是 vitest 单测，驱动不了 Playwright 真实服务 + Chromium，因此 E2E 的假绿靠：

1. **E2E 断言强度 lint**（`pnpm check:lint`，`eslint.config.mjs` 中 `tests/e2e/**/*.spec.ts` 段）：启用
   `playwright.configs['flat/recommended']`（抓 `force: true` 强点、跳过用例、漏 `await` 的异步断言、条件断言等），
   并加 `playwright/expect-expect: error` 拦无断言用例；该段未配专门禁止 `isVisible()` 的规则。
2. **单测断言强度 lint**（`tests/**/*.test.{ts,tsx}` 段，与单测一起生效）：启用 `vitest.configs.recommended`，
   另配 `vitest/valid-expect`（`maxArgs: 2`、`minArgs: 1`，支持 `expect(value, message)` 备注）、
   `vitest/no-conditional-expect: warn`（性质与表驱动用例按生成物分支断言，空转仍由 `expect-expect` 拦截），
   以及 `vitest/expect-expect: error`（除 `expect` 外识别包装断言 `expectDispatched` 与类型级 `expectTypeOf`）。
3. **`protocol/validate` 负向性质**（随单测进快链）：对不可信输入的不抛错与必拒保证兜底。

## 等价变异体（不要重复排查）

以下变异改坏后行为不变，评分里显示 survived 属正常，不要为杀它们写假断言：

| 模式                                                      | 为什么等价                                 |
| --------------------------------------------------------- | ------------------------------------------ |
| `x === null ? undefined : map.get(x)` → 直接 `map.get(x)` | `Map.get(null)` 恒为 `undefined`           |
| 取最小值时的 `a < b` → `a <= b`                           | 并列时赋的是同一个值                       |
| 按行切分后的正则去掉 `$`                                  | 行内已无换行，`$` 不起约束作用             |
| `case 'x': return []` 分支删掉                            | 落到下一个同样 `return []` 的出口          |
| `truncate(v, max)` 的 `>` → `>=`                          | 长度恰好为 max 时 `slice(0, max)` 原样返回 |
| 环保护的第二道深度闸                                      | `seen` 集合在更早处已截住环                |
