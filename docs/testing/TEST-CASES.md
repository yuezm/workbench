---
type: index
status: active
---

# 测试用例目录（TEST-CASES）

> SPEC 业务规则 ↔ 自动化测试的映射索引。规则本体以 [SPEC-shell](../specs/SPEC-shell.md) /
> [SPEC-ai-workflow](../specs/SPEC-ai-workflow.md) 为准；改动业务规则时**先改 SPEC，再同步此表与测试**。
>
> 「测试位置」列均相对 `tests/` 根目录（测试与 `packages/*/src`、`apps/*/src` 同构镜像，2026-11-04 起）。
> 全书 180 条，按 SPEC 模块分段；每段内按用例 ID 顺序，单册 ≤270 行。

## shell（注册机制与跨进程契约）

- [TC-SHL-001](./TEST-CASES-shell.md) · 8 条

## ai-workflow（工作流与执行）

- [TC-AIW-001 – TC-AIW-035](./TEST-CASES-ai-workflow-part-01.md) · 31 条
- [TC-AIW-036 – TC-AIW-064](./TEST-CASES-ai-workflow-part-02.md) · 29 条
- [TC-AIW-065 – TC-AIW-090](./TEST-CASES-ai-workflow-part-03.md) · 26 条

## E2E（构建产物 + 独立服务进程 + Chromium）

- [TC-E2E-001](./TEST-CASES-e2e.md) · 13 条

## 手动验收清单（感官/系统行为，无法自动化）

- [TC-MAN-005 – TC-AIW-105](./TEST-CASES-manual-part-01.md) · 24 条
- [TC-AIW-106 – TC-AIW-121](./TEST-CASES-manual-part-02.md) · 16 条
- [TC-AIW-122 – TC-AIW-136](./TEST-CASES-manual-part-03.md) · 16 条
- [TC-AIW-137 – TC-AIW-153](./TEST-CASES-manual-part-04.md) · 17 条
