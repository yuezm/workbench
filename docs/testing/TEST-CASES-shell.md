---
type: reference
status: active
---

# 测试用例目录：shell（注册机制与跨进程契约）

> 返回 [TEST-CASES-shell.md](./TEST-CASES-shell.md)

## shell（注册机制与跨进程契约）

### TC-SHL-001

- **SPEC 规则**：registry：id 唯一、必填字段齐全、kebab-case

- **层级**：单元

- **测试位置**：`renderer/src/shell/registry.test.ts`

### TC-SHL-002

- **SPEC 规则**：TopBar：渲染全部注册 app 标签、点击切换、高亮当前项（aria-current）、版本号

- **层级**：单元

- **测试位置**：`renderer/src/shell/components/TopBar.test.tsx`

### TC-SHL-008

- **SPEC 规则**：TopBar 右侧有主题切换器（全局入口，hover 弹亮色/暗色/跟随系统）

- **层级**：单元

- **测试位置**：`renderer/src/shell/components/TopBar.test.tsx`

### TC-SHL-003

- **SPEC 规则**：Workbench：内容区挂载当前 app

- **层级**：单元

- **测试位置**：`renderer/src/shell/Workbench.test.tsx`

### TC-SHL-004

- **SPEC 规则**：知会：`/api/notify` 收到标题后推一条 SSE `notice`（空标题丢弃、标题/正文按上限截断、带 `target` 时落点透传）

- **层级**：契约

- **测试位置**：`server/notify.test.ts`（node 环境）

### TC-SHL-005

- **SPEC 规则**：桥接：`createWebBridge()` 实现的 `WorkbenchApi` 形状与契约一致（dispatch/query/subscribe/onNotice/listDirs/info/lark/n
  otify）、信封解包与错误文案、`subscribe` 单条 EventSource、`notify` 发完就忘

- **层级**：契约

- **测试位置**：`renderer/src/shared/bridge.test.ts`（假 fetch / 假 EventSource）

### TC-SHL-006

- **SPEC 规则**：renderer 不 import `apps/server` 或 Node 内置；`window.workbench` 全局类型与契约一致

- **层级**：静态

- **测试位置**：编译期保证（`api.d.ts` + tsc）

### TC-SHL-007

- **SPEC 规则**：UI 基元：Button variant/size/基座语义；cn 合并语义

- **层级**：单元

- **测试位置**：`renderer/src/components/ui/button.test.tsx`、`renderer/src/lib/cn.test.ts`
