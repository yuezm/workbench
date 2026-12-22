# SPEC：线程详情去掉绑定入口，任务说明改描述改为纯图标按钮

## 目标

1. 线程详情页不再提供「绑定入口」：不渲染绑定区块、绑定表单与「绑定」按钮，线程详情只留任务列表、笔记、线程信息与底部动作区。
2. 任务详情页「任务说明」的「修改描述」入口改为纯图标按钮（`ghost` 变体、`icon-sm` 尺寸、`EditIcon`，`aria-label="修改描述"`，无可见文字、无 tooltip）。

## 验收标准

- **AC1 线程详情无绑定入口**：`ThreadDetailPage` 不渲染 `aria-label="绑定入口"` 区块，没有「入口来源」「外部入口键」输入框与「绑定」按钮；未绑定线程（`externalRef: null`）也不出现绑定表单，右栏「线程信息」照常展示来源与外部入口（未绑定显示「未绑定」）。
- **AC2 线程详情既有能力不变**：任务列表（根任务 / 子任务 / 承接自 / 点击进任务详情）、笔记（新增 / 空态 / 失败留输入）、线程信息（来源 / 外部入口 / 状态 / 并发 / 创建 / 线程 ID / 复制）、归档与删除线程（确认弹窗 / 失败文案）保持可用；写入进行中笔记、归档、删除线程一并禁用并显示「正在提交…」。
- **AC3 任务说明改描述是纯图标按钮**：停在「待办」阶段时，`任务说明` 卡片给出可点击的「修改描述」纯图标按钮（`data-variant="ghost"`、`data-size="icon-sm"`、内含 `EditIcon`，`aria-label="修改描述"`，无可见文字、无 tooltip），保存走 `task.update` 的既有行为不变；其它阶段仍只读。
- **AC4 门禁与文档**：`tests/renderer/src/apps/ai-workflow/components/{ThreadDetailPage,TaskBrief}.test.tsx` 与 `tests/e2e/thread.spec.ts` 覆盖上述条目并通过；`pnpm check:fast` 通过；`docs/specs/SPEC-ai-workflow-目标与界面.md`、`docs/specs/SPEC-ai-workflow-质量与边界.md` 与 `docs/testing/TEST-CASES-e2e.md` 同步。

## 边界

- 只改渲染层 `packages/client/app-ai-workflow/src/components/{ThreadDetailPage,TaskBrief}.tsx`、对应渲染层测试、e2e 线程用例与文档；不动 `thread.bind` 命令、协议、内核、宿主、投影表，不改线程信息里的外部入口展示。
- 不改 `TaskBrief.tsx` 的交互（就地编辑、保存 / 取消 / 失败留输入）与阶段放行规则；不新增依赖、组件或基础设施。
