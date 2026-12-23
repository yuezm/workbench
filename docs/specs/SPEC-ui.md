---
type: spec
status: active
---

# Spec: UI 设计规则（workbench）

> Module id：`ui`。索引见 [CAPABILITY-MAP.md](./CAPABILITY-MAP.md)。
> 基线为 shadcn/ui v4（Radix 底座），本文件族只定主题 token 与项目覆盖层契约；机械校验由 `pnpm check:guards`（`scripts/check-ui-rules.mjs`）执行。
> 机器事实来源是 `global.css` 与检查脚本；分册沿用原章号（§1–§14），跨文件 `§N` 引用据此对齐。

## UI 分册

- [SPEC-ui-基础与组件.md](./SPEC-ui-基础与组件.md)：§1 方向与分层、§2–§3 色彩与扩展 token、§4 组件覆盖层与弹窗尺寸
- [SPEC-ui-视觉与交互规范.md](./SPEC-ui-视觉与交互规范.md)：§5–§10 圆角、质感、字阶、状态与检查、§11 表单校验、§12 可点性、§13 新建任务弹窗、§14 删除二次确认
