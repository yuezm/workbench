# SPEC：UI 展示形态（评审结论折叠 / 验收结论按 Markdown 渲染）

## 目标

1. 任务详情里的「评审结论」（智能体闸门产物）不再默认铺开占高：默认折叠，给展开 / 收起图标按钮。
2. 智能体闸门的最终结论（任务详情执行记录里的智能体轮次正文，含缩略摘要与展开全文）按 Markdown 渲染，便于快速判断能不能合并。

## 验收标准

- **AC1 评审结论默认折叠可展开**：`ReviewPanel` 有报告时默认只渲染标题行（`rev` / 判定 / 待处理 / 历史版本计数）与纯图标展开按钮（`ghost`、`icon-sm`、`ChevronsDownIcon`、`aria-label="展开评审结论"`、`aria-expanded="false"`、折叠态不输出 `aria-controls`）；点击后渲染判定证据与待改清单（空清单给占位文案），图标变 `ChevronsUpIcon`、`aria-label="收起评审结论"`、`aria-controls` 指向内容区，再点收起回标题行；最新报告 id 变化（含清空后重新出现）时回到折叠态；「提升为文档」仍在面板底部；无报告时仍给「暂无评审结论。」空态。
- **AC2 智能体正文按 Markdown 渲染**：`packages/client/ui-kit/src/markdown.tsx` 导出 `Markdown`，支持段落与换行、1–6 级标题、无序 / 有序列表、粗体 / 斜体 / 行内代码、仅 `http(s)` 链接、围栏代码块、引用、分隔线与 GFM 表格；`TaskActivity` 对 `agentId !== null` 的轮次用 `Markdown` 渲染缩略摘要、展开正文与无事件时的 `output` 回落，脚本轮次（`agentId === null`）保持纯文本；空或只有空白的文本不渲染容器，超过 100,000 字符降级为纯文本，未闭合的行内标记原样输出，HTML 按纯文本转义。
- **AC3 门禁与文档**：新增 / 更新的渲染层测试通过，`pnpm check:all` 通过；`docs/specs/SPEC-ai-workflow-目标与界面.md`、`docs/specs/SPEC-review-handoff-闭环与边界.md`、`docs/specs/SPEC-ai-workflow-质量与边界.md` 同步。

## 边界

- 只改客户端渲染层（`packages/client/ui-kit`、`packages/client/app-ai-workflow`）、对应渲染层测试与文档。
- 不动 `ReviewReport` / `Run` / `Task` 协议、内核、宿主、投影表与 `task.update` 行为；不新增依赖。
- 既有测试里与新口径冲突的「展开态默认可见」断言随实现更新，且新增断言数不少于移除数。
