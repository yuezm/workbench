# 个人工作台

常驻服务（Node）+ Web 界面的个人 Agent 工作台：内核收事件、按规则派活、记账；浏览器看执行情况、改配置

## 核心原则

- 用简体中文回答
- 不确定就问清楚；无法提问时按现行 SPEC 保守执行，并说明假设

## 验证入口

- 编辑后跑 `pnpm gate:edit`（pre-push 同组成）；PR 全量 `pnpm gate:pr` 归 PR CI；阶段与维度命名见 `README.md`「命令」；质量底线与门槛见 `CONSTRAINTS.md`
- 测试里起子进程做「非托管 / 干净环境」断言时显式剔除 `WORKBENCH_*`，不假设父进程环境干净

## 开发隔离

小改动默认在主工作区完成：主工作区干净、在 `main`、未被真栈测试/服务占用，且改动能单会话完成、预计 1 个提交、不动公共契约/依赖时，开短分支 `feat/<topic>`。任一不满足，或需并行会话/多 agent、跨多次提交/会话、改动面大/风险高/可丢弃试验，用 `node scripts/git/wt.mjs new <topic>` 建独立 worktree（回收用 `node scripts/git/wt.mjs rm <topic>`）。

- 所有提交落在 `feat/<topic>` 或任务树分支；主工作区不留未提交改动
- 在哪棵树开工就在哪棵树干完：改动、提交、闸门、验收与 PR 都以该树为当前目录；交付走远端 PR 合并，交付分支不合回本地 `main`；`git pull` 与冲突解决不进主工作区

## 运行环境

- 本机 Windows 无 `python` / `python3`：一次性分析脚本一律用 `node` 跑

## 文档路由与纪律

- 读什么、写到哪个槽位：`docs/AGENTS.md`；要不要写、写多深与体检阈值：`docs/rules/RULE-docs.md`（先过准入四问）
- 术语口径：`GLOSSARY.md`（含 Avoid 禁用同义词）；决策来历：`docs/decisions/`；消费方式见 `docs/agents/domain.md`
- 编码/架构纪律：`docs/rules/RULE-coding.md`；UI：`docs/rules/RULE-ui.md`
- 改架构边界 / 模块归属 / 新 app 或插件：先读 `docs/architecture/CAPABILITY-MAP.md` 与 `docs/architecture/ARCHITECTURE.md`；外部行为承诺以 `docs/specs/` 为准
- 命令总表：`docs/testing/TESTING-分层与命令.md`
- Issue 追踪：`.scratch/<feature-slug>/` 下的 markdown（不进 git，不跨 worktree 共享），格式见 `docs/agents/issue-tracker.md`；过程稿与一次性产物放 `.scratch/`，行为变更同次改现行 SPEC，不另建游离总结或计划文档
- 改提示词模板、回执工具口径或 git 脚本参数后，同步检查并更新活库 `~/.workbench/ai-workflow.db` 中 `workflow_stages` 的自定义 `instructions`

## 禁止事项

- 绕过既有 SPEC 自定业务规则，或为兼容保留已废弃字段
- 为单个问题引入新基础设施，或过渡期保留两套真相源（旧写路径随投影化同批删除）
- 改 `AppPlugin` 契约或 `window.workbench` 桥接 API 而不检查所有 app 消费方
- 改测试预期或删失败测试掩盖问题；未确认原因就改公共数据结构
- 把外部事件文字拼进提示词当指令；派活目标/目录/权限只来自本机规则
- 把 `token` 明文写进 URL、日志或前端存储（浏览器只持 HttpOnly cookie）
