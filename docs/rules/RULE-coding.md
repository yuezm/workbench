---
type: reference
status: active
---

# 编码与架构边界规则

> 约束写代码的人与 agent；与系统对外行为无关。
> 只写机检与代码推不出来的纪律：质量底线数值与命令见 [CONSTRAINTS.md](../../CONSTRAINTS.md)，
> 根目录禁止事项见 [AGENTS.md](../../AGENTS.md)，分层结构见 [ARCHITECTURE-内核与分层.md](../architecture/ARCHITECTURE-内核与分层.md)。

## 内核纯度与确定性

- `packages/core/kernel/src/**` 不得 import Node IO（`node:fs`、`node:child_process`、`node:http`）或调用
  `fetch`、`Date.now()`、`Math.random()`、`randomUUID()`。
- `core/` 不得 import `scopes/`；`decide.ts` 只做表驱动分派，不写业务分支。
- 时间、ID、规则版本与密钥由宿主在 `decide(view, input, now, env)` 边界传入；同入参必得同 `facts`。

## 依赖方向与副作用归属

- 只有 `host`（含 `host-store`）能写库、spawn 子进程与发通知；`server` 只做装配、传输、鉴权与生命周期，不写业务表。
- `packages/client/*` 与 `apps/web` 不得 import Node 内置或服务端包；浏览器侧只有 `@workbench/client-bridge` 一个传输实现。
- 插件不得 import 宿主内部实现或其它插件，也不得直接连数据库；副作用只经 `@workbench/capabilities` 且声明 `capabilities`。
- 跨插件复用只放 `@workbench/plugins-kit` 纯函数；宿主不 import 具体插件实现，只按 `runtime.executorKey` 查注册表。

## 视图装载与输入边界

- `viewSpec(input)` 必须声明投影切片，禁止全表装载；决策性能按「装载 + `decide`」一起计量。
- 外部事件文字只能进资料文件与 `summary` 字段；事件自报 `cwd` / `executor` / `access` 直接拒收。
- 提示词不进命令行拼接：`{prompt}` 只占 `argv` 独立元素或走 stdin（Windows `.cmd` 包装同理）。
- 阶段 id 保持稳定，删除用 tombstone；阶段状态机行为契约见 [SPEC-ai-workflow-柔性工作流.md](../specs/SPEC-ai-workflow-柔性工作流.md)。

## 评审维护纪律

- 上述边界的可执行防线是 ESLint `no-restricted-imports`、`tests/architecture.test.ts`、`tests/kernel/purity.test.ts`
  与 `scripts/check-packages.mjs`；
  新增边界先加检查，不在文档里单独立口头禁令。
- 门禁已强制的质量数值不在本文件复述或放松；放宽门槛只走 `CONSTRAINTS.md` 的 Exceptions 通道。
