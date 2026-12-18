---
type: reference
status: active
---

# 测试与质量保障体系（TESTING）

> 质量门禁的单一入口文档。用例与 SPEC 规则的映射见 [TEST-CASES.md](./TEST-CASES.md)。
> 包管理器统一为 **pnpm**（2026-10-30 起），全部命令用 `pnpm` 执行。
> 本文件只做分册导航；现行做法分散在下方各主题文件，改口径就地改对应分册。

## 测试分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 分层与命令 | [TESTING-分层与命令.md](./TESTING-分层与命令.md) | 分层策略、常用命令、Git hooks、何时写哪层测试、与 SPEC 的关系 |
| 假绿防护 | [TESTING-假绿防护.md](./TESTING-假绿防护.md) | 性质测试、变异测试、范围解析、断言强度 lint、等价变异体、复核分数板 |
| 变异覆盖记录 | [TESTING-变异覆盖记录.md](./TESTING-变异覆盖记录.md) | 模块优先级、各模块试点与性能实测 |
