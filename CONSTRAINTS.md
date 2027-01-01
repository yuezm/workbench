# Constraints

Last reviewed: 2026-11-26（lead）。适用于 workbench（个人工作台）。

> 每次交付前读本文件。**改代码不得为过关而放松本文件**；放松门槛必须显式、可追溯（走 Exceptions，附 owner 与到期日）。
>
> 本文件只放**规则**（有命令、可判定）。已下线的历史例外索引归档在 [CONSTRAINTS-HISTORY](docs/testing/CONSTRAINTS-HISTORY.md)，执行证据看测试与 git。

## Floor（永久底线，始终强制，无需额外配置）

- 不新增抑制检查器的注释：`@ts-ignore` / `@ts-nocheck` / `eslint-disable` / `istanbul ignore` / `nosemgrep` 等。
- 不留未实现桩：`throw new Error('Not implemented')`、空 `catch {}`、用 `TODO` 顶替实现。
- 不用 `.skip` / 删除测试 / 删除断言来掩盖失败。
- 源码不含密钥、令牌、私有密钥。
- 本文件不为了过关而放松。

## Enforced with numbers

| 维度               | 规则                                                                                                                                               | 检查命令                                                       | 何时                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------- |
| 类型               | 零类型错误                                                                                                                                         | `pnpm check:types`                                             | 每次编辑 / pre-commit |
| Lint（含架构边界） | 零 error                                                                                                                                           | `pnpm check:lint`                                              | 每次编辑 / pre-commit |
| 覆盖率（项目）     | 全局阈值 statements≥100 / branches≥100 / functions≥100 / lines≥100（产品代码，`tests/**` 不计入分母）                                              | `pnpm check:coverage`                                          | 任务结束 / PR CI      |
| 覆盖率（改动行）   | 改动的可执行源码行 ≥ **100%**                                                                                                                      | `pnpm check:coverage`                                          | 任务结束 / PR CI      |
| 密钥               | diff 内零命中                                                                                                                                      | `pnpm check:guards`                                            | 每次编辑 / pre-commit |
| 依赖漏洞           | 生产依赖无 high 及以上                                                                                                                             | `pnpm audit`                                                   | 任务结束 / CI         |
| Floor              | 零违规                                                                                                                                             | `pnpm check:guards`                                            | 每次编辑 / pre-commit |
| 测试隔离           | 起真实宿主的测试都写入通道停用；声明 `net` / `spawn` 的通道都进 `ISOLATED_CHANNEL_IDS`（规则见 `docs/testing/TESTING-分层与命令.md`）              | `pnpm check:guards`                                            | 每次编辑 / pre-commit |
| UI 规则            | shadcn 基线零违规：只用语义 token 类名、零调色板外色值、无重玻璃；前景对比度 foreground≥12 / muted-foreground≥8 / faint-foreground≥4.5 / brand≥4.5 | `pnpm check:guards`                                            | 每次编辑 / pre-commit |
| 文档体检           | `doc-lint` 零 error、零 warn（阈值表见 `docs/rules/RULE-docs.md`）                                                                                 | `node scripts/check/doc-lint.mjs docs`                         | 每次编辑 / pre-commit |
| 变异分数（试点）   | `packages/core/kernel/src/core/cron.ts` 变异评分 ≥ **80**（killed+timeout 占总变异体比例；基线 2026-11-13 实测 85.61）                             | `pnpm check:mutation -- packages/core/kernel/src/core/cron.ts` | 合并前 / CI 定时      |

每一行都写出产生判定的命令；没有命令的维度只是愿望，不是约束。

### 架构边界（由 ESLint `no-restricted-imports` 强制）

- `packages/client/**` 禁止 import Node 内置（`node:*`）与 `apps/server/**`；浏览器侧只有 `packages/client/bridge` 一个传输实现（`window.workbench`）。
- `apps/server/**`（+ `packages/api/http/**`）禁止 import `renderer`，也不得直接 import 具体插件实现（只经 `plugins/registry`；依赖方向 server → host + 注册表单向）。
- 测试同层同规：`tests/renderer/**` 禁 Node 内置与服务端 import，`tests/server/**` 禁 import 前端包（`@workbench/client-*`）与具体插件实现（ESLint 按同一规则集执行，门禁强度不因测试目录搬家而下降）。
- app 之间不互相 import、app 只依赖 shell（`AppPlugin` 契约 + 桥接）——**暂无自动检查，靠 code review**。

## Exceptions（放松门槛的唯一通道）

每条例外必须带 owner 与到期时点，理由与关闭结论写在例外行内。

覆盖率是**绝对阈值**（四元组 100 + 改动行 100，见上表），不再有「不得低于基线」这种相对机制，因此「覆盖率基线」类例外失去对象：EX-001…EX-020 已全部关闭并随机制下线，精简索引留在 [CONSTRAINTS-HISTORY](docs/testing/CONSTRAINTS-HISTORY.md) 备查。

- 例外索引行已下线（2026-11-26）：EX-001…EX-020 只在 CONSTRAINTS-HISTORY 的明细里出现；路径列当时写 src/**，2026-11-19 包拆分后对应 packages/** 与 apps/**。

| ID     | 规则 | 路径 | Owner | 到期 / 复核时点 |
| ------ | ---- | ---- | ----- | --------------- |
| （无） |      |      |       |                 |

## 检查链（生命周期）

| 阶段        | 命令                                                                          | 内容                                                                                                                                                                          | 预算            |
| ----------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 编辑后      | `pnpm gate:edit`                                                              | 类型 + lint(含架构边界) + guards（floor / kernel / secrets / ui / packages / paths / 测试隔离）+ 单测                                                                         | 半分钟          |
| 提交前      | `lint-staged` + `pnpm gate:pre-commit`（`.husky/pre-commit`）                 | 暂存文件 lint/format + 机械守卫 + 类型；覆盖率四元组 100% + 改动行 100% 双闸门移交 PR CI 阶段                                                                                 | ≤ ~90s          |
| 任务结束    | `pnpm check:coverage` + `pnpm audit --prod --audit-level=high`                | 项目覆盖率 + 改动行覆盖率 + 依赖审计                                                                                                                                          | ≤ ~90s          |
| 交付 / 推送 | `pnpm gate:pre-push`（pre-push 并行执行各步骤）；`pnpm gate:pr` 由 PR CI 执行 | `gate:pre-push` 类型 + lint + guards + 单测；`gate:pr` 再加覆盖率、依赖审计与 `check:e2e` 的真实服务进程 + Chromium 关键路径（先 build 再跑；每条用例独立临时数据目录与端口） | 半分钟 / 分钟级 |
| 服务冒烟    | `node out/server/index.js`                                                    | 构建产物起真服务：启动行、`/api/health`、`/api/info`、静态首页都通                                                                                                            | 分钟级          |
| 数据备份    | `pnpm db:export --db <库> --out <文件>`                                       | 只读导出全表 JSON，确定性输出（M1 前回滚点）                                                                                                                                  | 秒级            |
| 合并前      | `pnpm gate:merge`（MR 层）                                                    | Stryker 变异评分（假绿自检；`pnpm check:mutation -- --scan` 为定期全量层）                                                                                                    | 分钟级          |

## 维护须知

- 改本文件的**规则行**时，保留原行、另起一行补充，不要就地改写措辞：`floor-guard` 按行文本匹配规则，措辞改写会被判成 `rule-removed`（收紧也会误报）。
- 表格的**首列宽度不能变**：`floor-guard` 用表格首格当规则键，Prettier 对齐表格时会改分隔行的破折号——首列一变宽，分隔行首格就变 → 判 `rule-removed`。改本文件表格时保持首列文字宽度不变（新增行可以加长后面的列）。
- 新的复核记录、例外理由、基线演进一律追加到 [CONSTRAINTS-HISTORY](docs/testing/CONSTRAINTS-HISTORY.md)，不再写进本文件：本文件是每次交付前必读的规则页，只放「有命令、可判定」的条目。
- 规则行不得直接迁出本文件（`floor-guard` 只认本文件的规则行与历史台账归档，迁到其它详情页不豁免 `rule-removed`）；确需改写时须在 `scripts/check/floor.mjs` 的 `REWRITTEN_RULES` 登记旧键到新键的等价替代。
