---
type: index
status: active
---

# 测试用例目录（TEST-CASES）

> SPEC 业务规则 ↔ 自动化测试的映射索引。规则本体以 [SPEC-shell](../specs/SPEC-shell.md) /
> [SPEC-ai-workflow](../specs/SPEC-ai-workflow.md) 为准；改动业务规则时**先改 SPEC，再同步此表与测试**。
>
> 「测试位置」列均相对 `tests/` 根目录（测试与 `packages/*/src`、`apps/*/src` 同构镜像，2026-11-04 起）。
> 现行自动化测试以 `tests/` 下可执行用例为准；本目录只保留仍维护的清单。

## 编号规则

- 前缀四类：`TC-SHL`（shell 注册与契约）、`TC-AIW`（ai-workflow 可自动化层）、`TC-E2E`（构建产物端到端）、`TC-MAN`（手动验收）。
- 手动验收段沿用 `TC-AIW-090…153`：编号跟业务规则走，不跟层次走；同一条规则在自动层与手动层各有一条，是两条用例。
- 同一编号出现两次时，第二条加字母后缀（`TC-MAN-009b`、`TC-AIW-122b`），两条事实都留，不合并。
- 编号不复用、不重排：外部文档按编号引用，改号即死链；已归档清单里的编号仍按原号追溯，不再扩编。

## shell（注册机制与跨进程契约）

- [TC-SHL-001](./TEST-CASES-shell.md) · 8 条

## E2E（构建产物 + 独立服务进程 + Chromium）

- [TC-E2E-001](./TEST-CASES-e2e.md) · 13 条

## 已归档清单（只读，不作现行契约）

ai-workflow 与手动验收两组旧清单于 2026-12-19 归档：条目多数是里程碑当时的验证记录，已随 M 系列演进，且测试代码不引用其中的 TC 编号。
需要追溯「当时测了什么」时读归档；现行行为以 `tests/` 与 `docs/specs/` 为准。

- [ai-workflow（工作流与执行）旧清单](./archive/TEST-CASES-ai-workflow.md) · 87 条 · 归档
- [手动验收清单（感官/系统行为）旧清单](./archive/TEST-CASES-manual.md) · 73 条 · 归档

## 归档记录

- 2026-12-19：`TEST-CASES-ai-workflow`（3 册）与 `TEST-CASES-manual`（4 册）连同子索引移入 `docs/testing/archive/`，
  `status: archived`；保留 TC 编号与正文原样，只停止维护。
