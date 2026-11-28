---
type: reference
status: active
---

# 测试与质量保障体系（TESTING）（第 1/3 部分）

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
  口径以[CONSTRAINTS.md](../../CONSTRAINTS.md)「Enforced with numbers」的覆盖率两行为准，`pnpm verify:coverage` 未达标即 finding，
  pre-commit 直接拒绝提交。
- M2 起 `runs` / `run_events` / `conversations` / `messages` 是事实投影：崩溃恢复用例在 `tests/e2e/crash-recovery.spec.ts`（临时数据目录 +
  残留 pid + 重启服务），租约/退避/超时在 `tests/kernel/decide.run.test.ts`，调度/取消/帧在 `tests/host/{scheduler,cancel}.test.ts`。

## 常用命令

<!-- prettier-ignore -->
| 命令 | 作用 |
| --- | --- |
| `pnpm verify:test` / `pnpm exec vitest` | 全部单测+契约测试（本机 20–22s / 198 文件 / 3489 用例）/ 监听模式 |
| `pnpm verify:coverage` | 同上 + 覆盖率阈值门禁 + 改动行覆盖率 ≥ 100% |
| `pnpm verify:lint` / `pnpm exec eslint . --fix` | ESLint（含 react-hooks 规则） |
| `pnpm format` / `pnpm exec prettier --check .` | Prettier 全仓写 / 只检查 |
| `pnpm verify:types` | tsc node + web 双工程（含 e2e 与测试文件） |
| `pnpm verify:e2e -- --ui` | Playwright UI 模式调试单条用例 |
| `pnpm verify:all` | 全闸门 + E2E：人工验收前一条命令（见 [ACCEPTANCE](./ACCEPTANCE.md)） |
| `pnpm verify:e2e -- tests/e2e/ui-geometry.spec.ts` | 只跑界面几何审计（含构建），改完 UI 用 |
| `pnpm exec playwright test tests/e2e/startup.spec.ts` | 只跑启动健康三路径（先 `pnpm build`） |

E2E 说明：`tests/e2e/helpers/launch.ts` 用 `WORKBENCH_DATA_DIR` 临时目录 + `WORKBENCH_PORT=0` 起 `out/server/index.js`，解析
stdout 的 `workbench listening on ...` 取实际地址，再用 Playwright Chromium 打开页面；因此**每次先构建再测**；不需要下载任何 Playwright
浏览器（pnpm默认也阻止了该下载）。

人工验收前另有两关专用 spec：`tests/e2e/startup.spec.ts`（冷启动 / 重载 / 二次冷启动零异常、零兜底页）与 `tests/e2e/ui-geometry.spec.ts`（七类几何判据 +
审计器自检，报告落 `.scratch/acceptance/ui-geometry.md`）。用法、需求覆盖矩阵与 30 分钟走查表见 [ACCEPTANCE](./ACCEPTANCE.md)。

> 质量门禁的数值与命令单一来源为根目录 [CONSTRAINTS.md](../../CONSTRAINTS.md)：`verify` 供编辑后快跑，`verify:coverage` 供任务结束（覆盖率阈值 + 改动行），
> `verify:all` 供交付 / 推送（上面全部 + E2E）。复核记录、例外理由与基线演进在 [CONSTRAINTS-HISTORY](./CONSTRAINTS-HISTORY.md)，新记录追加到那边。

## Git hooks（husky，提交即门禁）

### `pre-commit`

- **内容**：lint-staged（暂存文件 eslint --fix + prettier）→ `pnpm verify:guards` → `pnpm verify:types`
- **拦截什么**：风格漂移、类型错误、hooks 违规

### `commit-msg`

- **内容**：commitlint（Conventional Commits：`feat:` / `fix:` / `test:` …）
- **拦截什么**：不合规范的提交信息

### `pre-push`

- **内容**：`pnpm verify:all`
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

## 性质测试与变异测试（假绿防护）

覆盖率到 100% 之后，「覆盖率」这个度量对「测试是否真能抓 bug」的信息量基本归零；而 AI 写的实现与 AI 写的测试容易共享同一个错误理解，全绿的断言并不等于断言有效。因此另有两个**有效性**度量：

<!-- prettier-ignore -->
| 手段 | 工具 | 回答的问题 | 产物 |
| --- | --- | --- | --- |
| 性质测试（property test） | fast-check 4.x | 随机输入下内核不变量还成立吗 | 普通 vitest 用例，随 `pnpm verify:test` 一起跑 |
| 变异测试（mutation test） | Stryker 10.x | 把源码改坏，测试会红吗（红 = 断言有效） | 变异评分，报告落在 `.scratch/mutation/` |

### 已覆盖的性质（2026-11-13）

<!-- prettier-ignore -->
| 模块 | 不变量 |
| --- | --- |
| `kernel/cron.ts` | 解析域、严格晚于、最早命中（逐分钟穷举预言机）、步长 / 区间 / 周 0-7 归一 |
| `kernel/review.ts#applyAddresses` | 只动 open、已处置不被改写、幂等、去重后顺序无关、未知 id / 不合法处置零变化 |
| `kernel/cards.ts#closeCardsOnFinish` | 只收本批结束 run / 任务的开卡、非 open 不收、本批已答已关不收、重复调用幂等 |
| `kernel/thread-context.ts#headTailSplit` / `dropToFit` | 头尾恰好用满预算、`dropped = len - max`、从低重要性段开始丢、段内保新弃旧 |
| `kernel/workflow/stage-machine.ts` | `completeExits` 幂等且形状封闭、悬空 / 自指 goto 零流转、判定预算累计口径 |
| `kernel/project.ts#normalizeTask` / `normalizeCard` | 归一幂等、老字段全部补齐且已有值不改、`kind` 按「有没有选项」兜底 |
| `kernel/prompt.ts` | 反馈段顺序无关 / 只留最近 N / 不超预算、来源工单保尾、回答提示词的问答对排序 |
| `kernel/scopes/markdown.ts` | 围栏长于正文最长反引号游程（手写状态机预言机）、`dataBlock` 首末围栏同长且扫完不残留开围栏、`balanceFences` 幂等且只补那一条 |
| `kernel/core/next-wake.ts` | 结果 = 候选清单（running 的租约 / 超时、queued 的退避、卡的重投排期、停机卡的提醒梯度）里最早的未来时刻；清单空即 null |
| `kernel/core/stall.ts` | 六条判据同时成立才盯、按 id 稳定排序、取 `endedAt` 最大的终态轮、到点 = 结束 + 静默阈值 |
| `kernel/scopes/handoff-source.ts` | 取来源任务在来源阶段 `at` 最大的终态轮（活跃轮不算）、显式 runId 优先、纯函数（两次解析逐字相同） |
| `protocol/validate.ts`（负向） | 任意值不抛错且结论二元完备、合法命令二次校验逐字相同（封闭）、必填键与形状被破坏必拒且点名到具体键 |

不写性质的层：`renderer/**` 与 `components/ui/**`（随机 DOM 只添噪声）、桥接契约（枚举穷举比随机准）、`host/**` 装配（要真实 SQLite 时序）、`e2e`（随机化等于制造
flaky）。`protocol/validate.ts` 是例外：合法形状仍以枚举为主，另加一组**负向**性质——枚举写不出「我没想到的坏输入」，而校验层面对的是 renderer 传来的不可信数据，
`fc.anything()`正好覆盖那片空白（见下节）。单文件性质用例预算 < 1s，`numRuns` 50–300，靠生成器质量而不是 runs 数；不进 `pnpm verify:all` 快链。

### 怎么写性质测试

- 性质用例与示例用例**同文件**（例：`tests/kernel/cron.test.ts`），用 `fc.assert(fc.property(...))`。

- **固定种子**：种子写死（`FC_SEED` 环境变量可覆盖）→ 同一份输入永远给出同一条反例，门禁可复现，不会时红时绿。

- 失败时 fast-check 会打印**收缩后的最小反例**，可直接照抄成回归用例。

- fast-check v4 的 `fc.date` **默认会生成 Invalid Date**（`noInvalidDate` 默认 false）；要合法时刻必须显式 `noInvalidDate: true`。

- 性质要挑**内核不变量**（钳制、幂等、单调、解析↔执行往返），不是把实现再写一遍——内核是纯函数、不读时钟，性质才立得住。

- 预言机要与被测实现**走两条路径**：例如「下一次触发时刻」用逐分钟穷举扫墙钟，独立核对内核的「按天→按时→按分」扫描。

- **生成器要能造出真正卡住实现的输入**：字符级随机撞不出「闭合围栏带尾随空白」「围栏不在行首」这类边界行，所以 `markdown.ts` 的性质用
  `fc.oneof(字符级随机, 按行拼的结构型随机)`——一路覆盖「想不到的坏字符」，一路覆盖「想不到的坏边界」。

- **断言强度对变异测试是决定性的**（2026-11-26 实测）：

  - `toContain('某段文字')` 对字符串字面量变异几乎无效——把 `case 'run.succeeded':` 改成 `case '':`、把 `join('\n')` 改成 `join('')`，
    `toContain` 全绿；改成**整段逐字**（`toBe` 整段提示词）或**全表覆盖**（每个事实类型一条样本 + 不该命中的 scope）才杀得掉。

  - 反过来，拿实现自己导出的常量来断言是自证（`expect(label).toBe(IMPORT_ROOT_LABEL)` 改坏常量时两边一起错），要比字面量。

  - 事实批次要**逐条对账**（类型序列 + payload 逐字），只断言「条数 / 抽样字段」时，`payload` 整体变成 `{}`、`nextId('task')` 变成 `nextId('')` 都测不出来。

### 怎么跑变异测试

- 增量与预演不单开脚本，直接透传标志：`pnpm verify:mutation -- packages/core/kernel/src/core/cron.ts`（定点复核 cron 试点）、
  `pnpm verify:mutation -- --incremental`（命中 `.scratch/mutation/incremental.json` 缓存，迭代复验用）、
  `pnpm verify:mutation -- --scan --dry-run`（只打印范围）。

- 报告落在 `.scratch/mutation/`（一次性产物，已 git 忽略）。

- 变异测试比单测慢一个数量级（每个变异体跑一遍相关测试），**不进 `pnpm verify` 快链**，只在合并前 / CI 定时跑。

- pnpm 的隔离布局下 Stryker 从 core 包自己的同级目录找插件、找不到 runner，`stryker.config.json`
  里用显式路径声明插件（`./node_modules/@stryker-mutator/vitest-runner/dist/src/index.js`）。

- 成本与变异体数近似线性（本机 concurrency 10）：**约 0.2 s / 变异体**。实测（2026-11-26，`ignoreStatic: true`）：7 个内核模块 992 个变异体 3 分 50 秒；
  `--scan` 全量 44 个文件 11757 个变异体（按此推算 30–40 分钟，属定期层，别在编辑循环里跑）。

- 范围圈定：`pnpm verify:mutation` 只变异「本次改动碰过的内核模块」（`scripts/mutation-scope.mjs` 按 git diff 圈定，未触及内核就跳过并放行）；CI 里用
  `MUTATION_BASE=origin/main` 把分支差异也算进来。

### 变异范围的单一来源

「哪些代码值得做变异」只写一份：`scripts/mutation-targets.mjs`（`SCAN_ROOTS` / `SCAN_EXCLUDE` / `mutateGlobs()`）。

<!-- prettier-ignore -->
|消费者|用法|
|---|---|
|`scripts/mutation-scope.mjs`|按 `SCAN_ROOTS − SCAN_EXCLUDE` 过滤改动文件|
|`stryker.config.json`|`mutate` 由 `mutateGlobs()` 展开（无参 `stryker run` 的范围）|
|`scripts/check-mutation-scope.mjs`|`pnpm verify:guards` 的一环：核对配置与清单一致、清单不指向不存在的文件、`break` 不低于 80、`ignoreStatic` 开着|

2026-11-26 复核时在这块翻出两处**静默失效**（已修，护栏就是为它们加的）：

- 排除名单写成 `src/kernel/...` / `src/protocol/...`，而脚本比较的是 `packages/core/kernel/src/...`：过滤器一个都没命中，**等于没有排除**，纯类型 /
  常量文件一直在被变异（噪音还计分）。

- `src/protocol/ipc.ts` 早已改名 `ipc.d.ts`，清单里仍留着那条路径。

`ignoreStatic: true` 的理由：静态变异体（模块级常量）每个都要重跑**全量**用例，实测 250 个变异体里 22 个 static 却占 68% 的耗时。关掉之后常量改用**显式断言**钉住（例：
`EVIDENCE_MAX` 的 300/301 边界、`SPAWN_MAX_ITEMS` 的 32 上限、`STALL_REMIND_DELAYS_MS` 的 15/60/1440 分钟梯度）。代价写清楚：改常量不会被变异测试兜住，
只能靠断言。

### 变异范围的等价变异体（不要重复investigate）

这些改坏之后行为完全不变，杀掉它们没有意义；评分里它们以「survived」出现是正常的：

<!-- prettier-ignore -->
| 模式 | 为什么等价 |
| --- | --- |
| `x === null ? undefined : map.get(x)` → `false ? …` | `Map.get(null)` 恒为 `undefined`，两条路殊途同归 |
| 取最小值时的 `a < b` → `a <= b` | 并列时赋的是同一个值 |
| `/^[ \t]*(…)(.*)$/` 去掉 `$` | 输入已按行切分，`$` 不再起约束作用 |
| `return []` → `return ['…']`（`refsOf` 这类纯枚举引用） | 数组里放字符串时 `ref.scope` 恒 `undefined`，`.some()` 永不命中 |
| `case 'x': return []` 整块删掉 | 落到下一个 `return []` 分支，结果相同 |
| `truncate(v, max)` 的 `>` → `>=` / 恒取 slice 分支 | 长度 ≤ max 时 `slice(0, max)` 原样返回 |
| `depth > 64` 这类「环保护」的第二道闸 | `seen` 集合在更早就截住了环，第二道闸不可达 |

### 本轮复核的分数板（2026-11-26）

起因：`stryker.config.json` 只挂了 `cron.ts` 一个试点，其余内核模块从未被变异过。这一轮对 7 个纯逻辑模块跑了定点变异，按存活体的类型补断言（性质用例 + 事实逐条对账 + 整段逐字对账），再复跑：

<!-- prettier-ignore -->
| 文件 | 变异体 | 改前 | 改后 | 剩余存活 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `scopes/spawn.ts` | 264 | 69.92 | 95.45 | 12 | 全是 `Map.get(null)` / `truncate` / 环保护一类等价体 |
| `scopes/assess.ts` | 182 | 78.69 | 98.35 | 3 | 整段提示词逐字对账 + run 行逐字对账 |
| `scopes/timeline.ts` | 273 | 85.77 | 93.41 | 18 | 新增「每个事实类型 → 归属全表」的行为层覆盖 |
| `scopes/markdown.ts` | 41 | 85.42 | 97.56 | 1 | 结构型生成器（按行拼）才撞得到围栏边界 |
| `core/stall.ts` | 91 | 93.48 | 97.80 | 2 | 六条判据的性质用例 |
| `core/next-wake.ts` | 61 | 96.77 | 96.72 | 2 | 候选清单预言机 |
| `scopes/handoff-source.ts` | 67 | 86.57 | 95.52 | 3 | 「取 at 最大的终态轮」的性质用例 |
| 本轮合计 | 979 | — | 95.81 | 41 | 41 个存活逐个核对过，全部落在上表的等价模式里 |

**还没做的**：`--scan` 清单共 44 个文件、11757 个变异体，本轮只复核了上面 7 个。`scopes/stall.ts`（80.08）、`scopes/commands/*`、`scopes/rules.ts`、
`protocol/validate.ts` 等仍按原样计分——它们下一次被改动时会在门禁上暴露真实分数，届时按同一套路补断言（先看存活体类型，再决定补哪一层）。
