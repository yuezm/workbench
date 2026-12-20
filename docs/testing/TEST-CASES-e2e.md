---
type: reference
status: active
---

# 测试用例目录：E2E（构建产物 + 独立服务进程 + Chromium）

> 返回 [TEST-CASES-e2e.md](./TEST-CASES-e2e.md)

## E2E（构建产物 + 独立服务进程 + Chromium）

### TC-E2E-001

- **验证点**：启动冒烟：服务起来后首屏出顶部栏，「看板」标签高亮且为当前 app

- **测试位置**：`e2e/smoke.spec.ts`

### TC-E2E-002

- **验证点**：默认挂载第一个注册 app（看板，侧栏工作区列表可见）

- **测试位置**：`e2e/smoke.spec.ts`

### TC-E2E-005

- **验证点**：崩溃恢复：强杀后重启回收 claimed、残留子进程被终止、任务可拖动

- **测试位置**：`e2e/crash-recovery.spec.ts`

### TC-E2E-006

- **验证点**：审批等待期：租约/超时/用量为空、无子进程、`cards.open` 可读；回答后续接同会话、重复回答被拒

- **测试位置**：`e2e/approval.spec.ts`

### TC-E2E-007

- **验证点**：卡片投递：`pending → delivered`，in-app 优先且等待期不走 desktop 通道（不推知会）

- **测试位置**：`e2e/approval.spec.ts`

### TC-E2E-008

- **验证点**：规则闭环（M6）：设置页新建事件规则并保存 → `rules.all` v1 → 注入 app 事件 → 看板出现规则任务；同 subject 再发不重复建

- **测试位置**：`e2e/rules.spec.ts`

### TC-E2E-009

- **验证点**：线程闭环（M6.5）：手工任务隐式线程 → 面板打开 → 补笔记 → 不渲染绑定入口（无 `thread.bound` 事实）→ 归档；
  库内 `threads`/`thread.*` 事实与任务 `thread_id` 一致

- **测试位置**：`e2e/thread.spec.ts`

### TC-E2E-010

- **验证点**：webhook 闭环（M7）：应用内 `plugin.set` 配置回环端口/路径/secret → 重启 → 带 HMAC 的 POST 产 `event.received` 并命中规则建任务；坏签名 401
  零事件

- **测试位置**：`e2e/webhook.spec.ts`

### TC-E2E-011

- **验证点**：派单闭环（M29/M30/M50）：源阶段配 `manual` 派单 → 完成任务后目标工作流出现 `origin='handoff'` 工单；**话题缺省 inherit**（落在源任务同一条话题、话题内 2 张卡、
  `threads.source` 仍是 `manual`），显式 `thread='new'` 仍开 `source='handoff'` 的新话题；源任务 `completed`；同一 `commandId`
  重放不重复建（人工离开不按 `(任务, 阶段)` 去重，重复提交由 `commands` 表回放）

- **测试位置**：`e2e/handoff.spec.ts`

### TC-E2E-012

- **验证点**：任务派生闭环（M8）：应用内 `task.create` 带 `parentTaskId` → 子任务继承父线程；`tasks.byParent` 可见；完成子任务后父任务收到 rollup 通知

- **测试位置**：`e2e/spawn.spec.ts`

### TC-E2E-014

- **验证点**：闸门闭环（**真实子进程执行 + 闸门判定**）：agent 阶段的回执块给 `verdict=pass` 与退出码 0 的证据 → 内核判闸门通过 → 任务进入「通过时进入」的阶段；预算没消耗、无 `gate:
degraded` 标签

- **测试位置**：`e2e/gate-execution.spec.ts`

### TC-E2E-015

- **验证点**：工作区维度（M11）：工作区切换器常驻侧栏顶部且行内只显示名称；切工作区 → 看板任务换回本工作区的（切到甲见甲任务，切到乙只剩乙任务，切回默认目录都不在）

- **测试位置**：`e2e/project-dimension.spec.ts`

### TC-E2E-017

- **验证点**：拖拽排序（**真鼠标**）：设置 → 工作流建两条流程后用 `dragTo` 从抓手拖到另一行 → 清单次序按「占位」变（甲流拖到乙流位置后变成 乙流 / 甲流）→ 刷新窗口后次序仍在（渲染层偏好落
  localStorage）

- **测试位置**：`e2e/drag-reorder.spec.ts`
