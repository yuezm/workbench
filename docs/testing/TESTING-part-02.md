---
type: reference
status: active
---

# 测试与质量保障体系（TESTING）（第 2/2 部分）

> 返回 [TESTING.md](./TESTING.md)

## 性质测试与变异测试（假绿防护）

### CI 下的范围解析

CI 里代码已经提交、工作区是干净的，**`git diff HEAD` 查不到任何东西**——范围必须以 MR 的目标分支为基准来算，否则「查不到改动」会被误判成「没改内核」而放行。

基准解析顺序（`scripts/mutation-scope.mjs`）：

<!-- prettier-ignore -->
| 顺序 | 来源 | 说明 |
| --- | --- | --- |
| 1 | `--base <ref>` | 显式指定，最可控 |
| 2 | `MUTATION_BASE` | 环境变量写法 |
| 3 | `CI_MERGE_REQUEST_DIFF_BASE_SHA` | GitLab MR 流水线（目标分支提交） |
| 4 | `CI_COMMIT_BEFORE_SHA` | GitLab 普通流水线（上次提交） |
| 5 | `GITHUB_BASE_REF` | GitHub Actions（PR 目标分支） |
| 6 | 工作区改动 | 仅本地：已改 + 已暂存 + 未跟踪 |

- **CI 里解析不到基准 → 直接失败（exit 2），不放行。** 范围不可知就不能让门禁假绿；请显式传 `--base` 或设 `MUTATION_BASE`。

- 浅克隆会算不出差异：GitHub Actions 的 `actions/checkout` 要 `fetch-depth: 0`，GitLab 要 `GIT_DEPTH: 0`；否则报「无法与基准比较」。

- 「值得做变异测试的代码集合」= (`packages/core/kernel/src` ∪ `packages/core/protocol/src`) − 排除名单。`packages/host`、`apps/server`、
  `packages/client` 不在内：IO 密集，变异大多被 mock 吸收。只改这些层的 MR 会打印「范围内没有可变异的产品代码」并跳过——这是有意的，不是漏跑。

- 空范围分两种：**算出来的空**（确实没改内核）→ exit 0 跳过；**算不出来的空**（CI 缺基准）→ exit 2 失败。

固定只盯一个文件是错的用法——范围要**随改动自动扩张**。三层分工：

<!-- prettier-ignore -->
|层|命令|范围|何时|成本|
|---|---|---|---|---|
|MR 门禁层|`pnpm verify:mutation`|本次改动碰过的模块（git diff 自动圈定）|每次 MR|∝ 改动量|
|定点复核层|`pnpm verify:mutation -- packages/core/kernel/src/core/cron.ts -- --incremental`|指定模块 + 增量缓存|迭代复验|~45s|
|全量扫描层|`pnpm verify:mutation -- --scan`|内核全部 + `protocol/validate.ts`（33 个文件）|定期 / 夜间|~110min|

先用 `pnpm verify:mutation -- --scan -- --dry-run` 打印扫描范围再决定要不要跑。

扫描范围**排除**纯类型 / 纯常量 / 纯路由（变异只产噪音）：`kernel/types.ts`、`kernel/decide.ts`（规则都在 `commands/*`）、`kernel/view-spec.ts`、
`protocol/` 下：`entities`、`facts`、`commands`、`inputs`、`ipc`、`views`、`plugins`、`rules`、
`review`、`thread`、`task-comment`、`receipt-keys`、`channels`、`manifest`、`executor`、`worker`、
`model-id`、`plugin-host`（均 `.ts`）。

### e2e 没有变异测试器：两条替代手段（2026-11-13）

Stryker 只能变异**被测源码**再跑单测 runner（vitest/jest 一类）；`tests/e2e/*.spec.ts` 靠 Playwright 起真实服务进程与 Chromium，没有任何变异测试器能驱动它。
于是「e2e 全绿」这件事本身不被自己证明——断言写歪、选择器恒真、等错元素都会得到一片绿。补两处：

### 断言强度 lint

- **抓什么**：空断言、漏 `await` 的断言、`force: true`、被跳过（skip / fixme）的用例、**没有断言的用例**、`isVisible()` 取布尔再断言

- **命令 / 位置**：`pnpm verify:lint`（`eslint.config.mjs` 末两段：playwright / vitest 插件）

- **进快链**：是

### `protocol/validate` 负向性质

- **抓什么**：任意不可信输入下不抛错、结论二元完备、必填键与形状被破坏必拒且点名到键

- **命令 / 位置**：`pnpm verify:test`（`tests/protocol/validate.test.ts` 末尾的负向性质组）

- **进快链**：是

两条 lint 门槛只对测试文件生效，严重度沿用上游 recommended，只有两处按本仓库口径调整：`vitest/valid-expect` 放开 `maxArgs: 2`（`expect(value, message)`
是合法签名，用来标注「哪个键、哪条规则」）、`vitest/no-conditional-expect` 降到 warn（性质用例与表驱动用例按生成物形状分支断言是真的，逐条改写成不断言的形态只会更难读；
真·空转用例由`expect-expect` 兜住）。`expect-expect` 是这两段里唯一**加严**的地方：提升到 error，并认 `expectDispatched` 这类包装断言。

### 哪些模块值得优先覆盖

按仓库事实排序（规则密度 = 条件表达式数，改动/修复 = git 历史）：

### `packages/core/protocol/src/validate.ts`

- **行数**：1264

- **规则数**：264

- **改动**：33

- **修复**：0

- **估算变异体**：~1390

- **判断**：**最高**：规则密度全仓第一，校验错=放行非法输入

### `packages/core/kernel/src/commands/run.ts`

- **行数**：559

- **规则数**：95

- **改动**：14

- **修复**：1

- **估算变异体**：~615

- **判断**：高：运行生命周期（预算/租约/退避/超时）

### `packages/core/kernel/src/thread-context.ts`

- **行数**：590

- **规则数**：100

- **改动**：11

- **修复**：0

- **估算变异体**：~649

- **判断**：高：上下文截断/预算段规则密

### `packages/core/kernel/src/commands/workflow.ts`

- **行数**：414

- **规则数**：94

- **改动**：13

- **修复**：1

- **估算变异体**：~455

- **判断**：高：阶段校验与转移

### `packages/core/kernel/src/review.ts`

- **行数**：467

- **规则数**：79

- **改动**：4

- **修复**：1

- **估算变异体**：~514

- **判断**：高：评审闭环判定

### `packages/core/kernel/src/rules.ts`

- **行数**：471

- **规则数**：71

- **改动**：8

- **修复**：0

- **估算变异体**：~518

- **判断**：高：规则触发（cronDue 恰好一次）

### `packages/core/kernel/src/commands/task.ts`

- **行数**：374

- **规则数**：61

- **改动**：13

- **修复**：1

- **估算变异体**：~411

- **判断**：高：任务派生与 rollup

### `packages/core/kernel/src/run.ts`

- **行数**：382

- **规则数**：59

- **改动**：11

- **修复**：2

- **估算变异体**：~420

- **判断**：高：修复密度第一（2 次）

### `packages/core/kernel/src/prompt.ts`

- **行数**：428

- **规则数**：33

- **改动**：24

- **修复**：1

- **估算变异体**：~471

- **判断**：中高：改动最频繁

### `packages/core/kernel/src/scopes/workflow/stage-machine.ts`

- **行数**：280

- **规则数**：50

- **改动**：11

- **修复**：0

- **估算变异体**：~308

- **判断**：中：阶段状态机

### `packages/core/kernel/src/project.ts`

- **行数**：277

- **规则数**：28

- **改动**：21

- **修复**：1

- **估算变异体**：~305

- **判断**：中：项目维度（改动频繁）

`packages/client/**` 与 `packages/host/host/src/**` **不做变异测试**：IO 密集，变异大多被 mock 吸收，噪音远大于信号；
那里的价值用**性质测试**（纯函数的格式化/裁剪不变量）拿更划算。

### 性能实测（`packages/core/kernel/src/cron.ts`，278 个变异体，2026-11-13）

<!-- prettier-ignore -->
| 方式 | 耗时 | 说明 |
| --- | --- | --- |
| `concurrency: 2` | 5m15s | 初版配置，机器基本空转 |
| `concurrency: 10` | 3m10s | 本机甜点：20 逻辑核留一半给系统 |
| `concurrency: 19`（Stryker 默认 cpu-1） | 6m37s | 过载反而更慢：并发不是越高越好 |
| `concurrency: 10` + `--incremental` | 44.6s | 命中增量缓存（测试与源码都没变） |

- **并发别写死 2**：Stryker 默认是 `cpuCount - 1`，但本机 20 逻辑核下 19 个 worker 过载，比 10 慢一倍。`stryker.config.json` 里固定
  `concurrency: 10`。

- **增量缓存是迭代场景的大杀器**：缓存文件在 `.scratch/mutation/incremental.json`（一次性产物，已 git 忽略），源码与测试都没变时 3m10s → 44.6s；
  改了测试只会重跑受影响的变异体。

- **高并发需要更宽的 per-test 超时**：每个变异体都要起一次 vitest 进程，并发 10 时单个变异体墙钟约 5 秒，vitest 默认 5 秒的 per-test 超时会把「跑得慢」误判成「用例失败」，而
  Stryker 把超时计作 killed、评分会虚高。变异测试用独立的 `vitest.mutation.config.mts`（继承主配置的 include / setupFiles，只放宽 `testTimeout`
  到30s）。

- **换机器要重新标定**：`concurrency` 与超时是本机实测值，不是通用最优。

### 试点实测（`packages/core/kernel/src/cron.ts`，2026-11-13）

<!-- prettier-ignore -->
| 轮次 | 性质用例数 | 变异评分 | 说明 |
| --- | --- | --- | --- |
| 仅示例用例 | 0 | 82.73% | 已有用例看似全绿，48 个变异体存活 |
| + 边界 / 严格性断言（严格晚于 / 分钟对齐 / 字段升序 / domStar 语义 / 正则与越界） | 20 | 85.61% | 多杀 8 个变异体：排序、domStar 语义、越界与正则校验类 |
| + 夏令时切换日断言（非重叠墙钟恰好一个瞬间） | 28 | 85.61% | 未再杀新变异体——剩余存活项经人工判定为等价变异体 |

存活下来的多数是**等价变异体**（V8 二分插入排序下恒正比较器不改顺序、时区偏移采样冗余、魔数 ±1），不是断言漏洞；但 106–110 行那批（墙钟一致性校验）在切换日确实能被改坏而无人发现——这类缺口正是变异测试要暴露的东西。

## 与 SPEC 的关系

- SPEC-shell 的 Testing Strategy 写明「v1 不做 E2E」；2026-10-30 按需求**升级**为引入 Playwright E2E，本文件为准。SPEC 中其余测试要求（registry 遍历断言、
  machine 分支全覆盖、知会走 mock）全部保持有效。
- 服务启停、知会轻提示、铃声等真实感官行为仍以手动验收为准，清单见 [TEST-CASES.md](./TEST-CASES.md)。
