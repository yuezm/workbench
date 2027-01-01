---
type: reference
status: active
---

# 编码与架构边界规则

> 约束写代码的人与 agent：规定「代码放哪、能 import 谁、副作用写在哪一层」，不定义系统对外行为。
> 内核、前端与安全的外部行为承诺见 [SPEC-kernel-安全与重建.md](../specs/SPEC-kernel-安全与重建.md) 等 SPEC；
> 包分层现状与调用链见 [ARCHITECTURE-内核与分层.md](../architecture/ARCHITECTURE-内核与分层.md)；
> 带数字的质量底线见 [CONSTRAINTS.md](../../CONSTRAINTS.md)。

## 内核纯度与确定性

- `packages/core/kernel/src/**` 不得 import Node IO（`node:fs`、`node:child_process`、`node:http`）或调用
  `fetch`、`Date.now()`、`Math.random()`、`randomUUID()`；时间、ID、规则版本与密钥只能作为 `decide` 入参使用。
- `core/` 不得 import `scopes/`；`decide.ts` 只做表驱动分派，不写业务分支；业务分支按域放进 `scopes/` 纯函数。
- 内核源码与依赖不出现具体产品名与第三方运行时依赖；新增外部协议差异一律写成插件。

机检：ESLint `no-restricted-imports`、`tests/kernel/purity.test.ts`、`scripts/check/kernel-budget.mjs`。

## 依赖方向与副作用归属

- 只有 `host`（含 `host-store`）能写库、spawn 子进程与发通知；`server` 只做装配、传输、鉴权与生命周期，不写业务表。
- `packages/client/*` 与 `apps/web` 不得 import Node 内置或服务端包；浏览器侧传输只经 `@workbench/client-bridge`。
- 插件不得 import 宿主内部实现或其它插件（含相对路径互引），也不得直接开 SQLite；副作用只经 `@workbench/capabilities` 且声明 `capabilities`。
  禁止通过运行时拼接路径绕过静态注册表装载内置插件；只有装配根 import 注册表并注入宿主。
- 跨插件复用只放 `@workbench/plugins-kit` 纯函数（协议帧、参数转 argv 等）；类型与能力只来自协议与能力包；
  宿主不 import 具体插件实现，只按 `runtime.executorKey` 查注册表。
- app 之间不互相 import，app 只依赖 shell（`AppPlugin` 契约 + 桥接）——暂无自动检查，靠 code review。
- 前端编码纪律：React 函数组件 + hooks；命名导出（入口文件除外）；组件 PascalCase、函数/变量 camelCase、常量 UPPER_SNAKE_CASE；
  不额外引入状态管理或路由库；UI 文案用简体中文；表单草稿等 UI 状态只存本地 state，不用 effect 做双向同步冗余 state。

机检：ESLint `no-restricted-imports`、`tests/architecture.test.ts`、
`scripts/check/packages.mjs`、`scripts/check/ui-rules.mjs`。

## 视图装载与输入边界

- 在 `viewSpec(input)` 为新输入声明投影切片，禁止全表装载（契约要求见
  [SPEC-kernel-契约与输入.md](../specs/SPEC-kernel-契约与输入.md)「类型契约」）。
- 决策性能按「装载 + `decide`」一起计量，只优化 `decide` 而不看 `viewSpec` 装载成本视为未达标。

机检：`tests/architecture.test.ts`「契约一致」既查每个输入都有 `viewSpec` 分支，也限制单输入装载表数上限以拦截全表装载。

## 代码注释

注释只写三类，缺省不写：

- 外部链接或文档指针（整条原样保留）
- 局部 why / 硬约束：代码推不出来、别处也没有承载的，压到一行
- 工具侧指令与生成标记（`prettier-ignore`、`v8 ignore`、lint 行内指令等）

规格条款、口径复述、批次号（`M\d+`）与迁移/变更记录不进注释：契约归 `docs/specs/`，历史归 git，
行为归测试与类型。删掉注释还能从代码推出行为，就不写。
改到含旧批次号或口径复述注释的代码时顺手删掉该注释，不单独开清理批次。

## npm scripts 与验证纪律

- 闸门命名与四区约定见 `README.md`「命令」：`gate:<阶段>` 是生命周期闸门，`check:<维度>` 是单维度检查，不复述清单。
- 不为单次调试或局部场景往 `package.json` 新增零散 script；一次性脚本放 `.scratch/` 或用 `node scripts/...` 直接跑。

## 测试与源码目录边界

- 包内 `src/` 只放产品代码；测试统一放 `tests/` 按层镜像包路径
  （如 `packages/api/http/src/http.ts` ↔ `tests/server/http.test.ts`），夹具放 `tests/support/`。
  `tests/e2e/` 是 Playwright 浏览器 E2E（`*.spec.ts`）；需要真实宿主装配或子进程、但不需浏览器的集成 E2E
  放 `tests/host/*-e2e.test.ts`（Vitest）。
  测试分层与单档命令见 [TESTING-分层与命令.md](../testing/TESTING-分层与命令.md)。

## 评审维护纪律

- 新增架构边界时先加或扩展可执行检查（ESLint、architecture/purity 测试、`check-packages.mjs`），不在文档单独立口头禁令。
- 门禁已强制的质量数值不在本文件复述或放松；放宽门槛只走 `CONSTRAINTS.md` 的 Exceptions 通道。
