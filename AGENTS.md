# 个人工作台

常驻服务（Node）+ Web 界面的个人 Agent 工作台：内核收事件、按规则派活、记账；浏览器看执行情况、改配置

## 核心原则

- 使用`简体中文`进行回答
- 如果不确定，就问清楚，而不是猜测；无法提问时，按已有 Spec 和保守选择执行，并明确说明假设

## 验证入口

- 日常改动与推送前跑 `pnpm check:fast`（`pre-push` 同此）；全量 `pnpm check:all` 由 PR 的 GitHub Actions 执行（质量底线与数字门槛见 `CONSTRAINTS.md`）。

## 开发隔离

- 默认不建 worktree：小改动（单次会话可完成、预计 1 个提交、改动集中且不动公共契约/依赖）且主工作区干净、当前在 `main`、未被真栈测试或服务占用时，在主工作区开短分支 `feat/<topic>` 完成，提交后合并回 `main` 并删分支。
- 出现任一情况改用独立 worktree：主工作区不干净或不在 `main`；正在跑真栈测试/服务或可能被他人占用；需要并行会话或多个 agent；预计跨多次提交或跨会话；改动面大、风险高或需要可整体丢弃的试验；不确定时也建树。
- 绝不在主工作区留未提交的开发改动，也不直接提交到 `main`。
- worktree 建在项目同级、命名 `<project>-wt-<topic>`，分支 `feat/<topic>`；改动、提交、闸门都在任务树里；建树与回收用 `node scripts/git/wt.mjs new <topic>`、`node scripts/git/wt.mjs rm <topic>`。
- 大改/多提交任务的交付分支保留到 PR 合并在远端完成，不把分支合回本地 `main`；主工作区不混入外部 `git pull`/冲突解决，审核、补回执、验收与提 PR 一律在任务 worktree 为当前目录下执行。
- 测试里起子进程做「非托管 / 干净环境」断言时显式剔除 `WORKBENCH_*`，不能假设父进程环境干净。

## 运行环境

- 本机 Windows 没有 `python` / `python3`：一次性分析脚本一律用 `node` 跑，不依赖 Python。

## 文档路由与纪律

- 读什么 / 写到哪个槽位的唯一入口：`docs/AGENTS.md`；要不要写、写多深与体检阈值：`docs/rules/RULE-docs.md`（先过准入四问）
- 领域术语口径唯一来源：`GLOSSARY.md`（术语定义与 Avoid 禁用同义词；模块归属与契约入口见 `docs/architecture/CAPABILITY-MAP.md`）
- 编码、注释与 UI 开发纪律：`docs/rules/`（代码纪律见 `RULE-coding.md`，UI 见 `RULE-ui.md`）
- 改架构边界 / 模块归属 / 新 app 或插件：先读 `docs/architecture/CAPABILITY-MAP.md` 与 `docs/architecture/ARCHITECTURE.md`；外部行为承诺以 `docs/specs/` 为准
- 完整命令表（构建 / 检查 / 工具 / 其他）：`README.md`「命令」与 `docs/testing/TESTING-分层与命令.md`
- 一次性日志、临时产物、临时测试文件：`.scratch/`（不进 git）；写文档先过 `RULE-docs.md` 四问，行为变更同次改现行 SPEC，不另建游离过程总结或计划文档
- 改提示词模板、回执工具口径或 git 脚本参数后，同步检查并更新活库里工作流阶段的自定义 `instructions`（`~/.workbench/ai-workflow.db` 的 `workflow_stages`），避免库里旧提示词与代码漂移

## 禁止事项

- 不得绕过既有 Spec 自行定义业务规则，也不得为了兼容保留已经废弃的错误字段
- 不得为了修复单个问题引入新的基础设施，或在过渡期保留两套真相源（旧写路径必须随投影化同步删除）
- 不得修改 `AppPlugin` 契约或 `window.workbench` 桥接 API 而不检查所有消费方（app 侧）
- 不得通过修改测试预期或删除失败测试来掩盖代码问题，或在未确认原因时修改公共数据结构
- 不得把外部事件里的文字拼进提示词当指令；派活目标/目录/权限只能来自本机规则
- 不得把 `token` 明文写进 URL、日志或前端存储（浏览器只持 HttpOnly cookie）

## Agent skills

### Issue tracker

Issues live as markdown files under `.scratch/<feature-slug>/` in this repo (untracked; not shared across worktrees). See `docs/agents/issue-tracker.md`. Cross-session deliverables update `docs/specs/` per `RULE-docs.md`; drafts stay in `.scratch/`.

### Domain docs

Single-context layout: one `GLOSSARY.md` and `docs/decisions/` at the repo root. See `docs/agents/domain.md`.
