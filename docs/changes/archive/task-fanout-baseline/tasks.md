---
type: tasks
status: archived
change: task-fanout-baseline
---

# Tasks: task-fanout 规格基线化

- [x] 1. 用当前实现核对旧说明的核心事实
  - 验收：派生物化、护栏、汇聚动作、投影字段与 UI 消费点都有代码或测试依据
  - 验证：核对 `packages/core/kernel/src/scopes/spawn.ts`、协议校验与 `tests/kernel/scopes/spawn.test.ts`
- [x] 2. 重写活体规格为需求与场景
  - 验收：`R-TASK-FANOUT-001` 至 `R-TASK-FANOUT-008` 都有可观察场景，规格不含源码路径、表结构、批次号与里程碑
  - 验证：`node scripts/doc-lint.mjs docs`
- [x] 3. 迁移内部实现到架构分册
  - 验收：`docs/specs/ARCHITECTURE-任务派生与汇聚.md` 覆盖组件、数据、派生、汇聚、护栏与测试锚点；规格链接到它
  - 验证：`node scripts/doc-lint.mjs docs`
- [x] 4. 更新引用并交付 delta
  - 验收：母索引、规格互链与测试注释指向新锚点；delta 并入活体规格后归档
  - 验证：`node scripts/doc-lint.mjs docs`；`git grep` 查旧实现分册引用
- [x] 5. 运行验证
  - 验收：文档体检、类型检查、lint 与相关测试通过
  - 验证：`node scripts/doc-lint.mjs docs`；`pnpm check:fast`
