# 评审规范入口（Code Review）

> 供代码评审（`/code-review`、工作流「审代码」阶段等）读取：本文件只放导航指针与无自动检查的判定点，
> 规则正文以链接目标为唯一真相源，不在此复述。

## 必读规范

- 编码与架构边界：[docs/rules/RULE-coding.md](docs/rules/RULE-coding.md)（内核纯度、副作用分层、依赖方向、前端状态纪律）
- UI 与组件契约：[docs/rules/RULE-ui.md](docs/rules/RULE-ui.md)（组件归属、样式 token、交互与可访问性纪律）
- 质量底线与 Floor：[CONSTRAINTS.md](CONSTRAINTS.md)（测试、覆盖率、文档体检等硬性门禁）
- 领域术语口径：[GLOSSARY.md](GLOSSARY.md)（禁用同义词与概念命名）
- 文档写法与槽位：[docs/rules/RULE-docs.md](docs/rules/RULE-docs.md)（仅当 diff 触及 `docs/` 或注释节级指针时阅读）

## 机器门禁覆盖不到、评审必须判的项

- **app 之间不互相 import，app 只依赖 shell**（`AppPlugin` 契约 + 桥接）：暂无自动检查，见
  `CONSTRAINTS.md` 与 `RULE-coding.md`「依赖方向与副作用归属」。
- **任务隔离纪律**：开发改动应在 `feat/<topic>` 分支内完成——小任务可在主工作区短分支完成，其余用
  `node scripts/git/wt.mjs` 建的同级 `workbench-wt-<topic>` 任务树（判定见 `AGENTS.md`「开发隔离」）；
  评审发现提交直接落在主工作区 `main` 上（非合并提交、非文档/发版准备），指出这一流程偏差。
- **不绕过既有 SPEC 自定业务规则、不保留已废弃字段兼容**：发现与 `docs/specs/` 冲突或为旧字段留双写兼容代码时判阻断。
