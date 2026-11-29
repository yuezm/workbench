---
type: plan
status: archived
---

# 计划：吸纳 agent-autoloop 的工程优点（M35–M37）（第 2/2 部分）

> 返回 [plan-m35-m37.md](./plan-m35-m37.md)

## 执行记录（续）

### 2026-11-14

- **项**：F
- **交付**：规则预演：内核 `previewEvent` / `nextRuleFires` + `rules.preview` / `rules.next` 两条视图 + 规则页「试跑事件」面板与「下次触发」
- **验证**：

  ```bash
  pnpm vitest run tests/kernel/preview.test.ts tests/host/rule-preview-views.test.ts \
    tests/renderer/src/apps/ai-workflow/components/RulePreviewPanel.test.tsx
  ```

  （13 passed）；`pnpm check` exit 0

- **备注**：预演不判断当前并发 / 线程状态，只回答「会不会被接、落到哪」；试跑结果不落库

### 2026-11-14

- **项**：G
- **交付**：性能基线：`scripts/bench.mjs`（造数批量事务、装载 + decide / tick 分位、重建、启动增量、库体积、`--json`）+
  `docs/testing/PERF.md` + 冒烟用例
- **验证**：`node scripts/bench.mjs`；`pnpm vitest run tests/tools/bench.test.ts`（2 passed）
- **备注**：基线指出「装载 + decide p99 56 ms」与验收表 8 ms 差 7 倍，瓶颈是按需装载缺失，另立改造项（同日完成，见下条）

### 2026-11-14

- **项**：G+
- **交付**：按需装载 `tasks`：`View.tasks` 改惰性 Map（`get`/`has` 按 id 单行查库，全量遍历才整表），语义与一次性装载等价
- **验证**：`node scripts/bench.mjs`：装载 + decide p50 47.3→4.0 ms、p99 56.0→8.0 ms，tick p99 51.1→1.2 ms；
  `pnpm vitest run tests/host/store` 218 passed；`tests/host/store/lazy-tasks.test.ts` 覆盖各方法
- **备注**：整表 5000 行（≈40 ms）装载瓶颈消除；`floor-guard` 补登 M37 cron 测试搬家（rename 阈值退化成 delete+add）；
  PERF.md 基线同批更新

### 2026-11-14

- **项**：H
- **交付**：数据目录收紧（`host/secure-dir`，Unix 0700 / Windows icacls，失败不阻断）+ 启动接线 + env 凭据点名用例 +
  SPEC-host 安全边界
- **验证**：`pnpm vitest run tests/host/secure-dir.test.ts tests/host/plugins/env.test.ts`（15 passed）；`pnpm check` exit 0
- **备注**：`pnpm e2e` 必须补跑一次（改了主进程启动路径），排在 M37 收尾

## 验收总表

列序：`#` · 里程碑 · 交付物 · 判定命令（M37 行另有备注）。

### 2026-11-14 · M37

- **交付物**：内核拆两层：`core/`（640 行）+ `scopes/`（域文件 + `commands/` + `workflow/`），`decide.ts` 表驱动
  95 行；预算门禁进 `check:fast`；ESLint 禁 `core → scopes`；ARCHITECTURE / SPEC-kernel / CAPABILITY-MAP 同步
- **判定命令**：`pnpm check` exit 0（212 文件 / 3593 用例，改动行 2720/2729 = 99.67%）；`pnpm e2e` 27 passed
- **备注**：未按计划的 `scopes/<域>/` 子目录落地（扁平域文件 + `commands/` 已按域命名），差异与理由见 M37「实际落地」

### A · M35

- **交付物**：`tests/sim/*`、`scripts/sim-crash.mjs`
- **判定命令**：`pnpm vitest run tests/sim`、`node scripts/sim-crash.mjs 200`

### B · M35

- **交付物**：`tests/architecture.test.ts`
- **判定命令**：`pnpm vitest run tests/architecture.test.ts`（故意改坏能红）

### C · M35

- **交付物**：投递重试账（三列 + 曲线 + 唤醒）
- **判定命令**：`pnpm vitest run tests/host/channels.test.ts tests/kernel/next-wake.test.ts`

### D · M35

- **交付物**：`events` 投影 + `event.skipped` + `rule.replay`
- **判定命令**：`pnpm vitest run tests/kernel/decide.rules.test.ts tests/host/commands.test.ts` + e2e

### E · M36

- **交付物**：`RunUsage.costUsd` + `usage.*` 视图 + 用量栏
- **判定命令**：`pnpm vitest run tests/host/store/views.test.ts` + e2e

### F · M36

- **交付物**：`previewEvent` + `rule.preview` + `rules.next`
- **判定命令**：`pnpm vitest run tests/kernel/preview.test.ts` + e2e

### G · M36

- **交付物**：`scripts/bench.mjs` + `docs/testing/PERF.md`
- **判定命令**：`node scripts/bench.mjs`

### H · M36

- **交付物**：启动 ACL 收紧 + env 白名单断言
- **判定命令**：`pnpm vitest run tests/main tests/host/plugins/env.test.ts`

### I · M37

- **交付物**：`core/` + `scopes/` + 预算门禁
- **判定命令**：`node scripts/check-kernel-budget.mjs`、`pnpm check`、`pnpm e2e`
