---
type: spec
status: active
---

# Spec: plugins（插件体系）

> Module id：`plugins`。索引见 [CAPABILITY-MAP.md](./CAPABILITY-MAP.md)。总纲见 [ARCHITECTURE.md](./ARCHITECTURE.md)。
> 一句话：**内核之外的一切都是插件**；插件是能力的声明与实现，不是内核的分支。
> 本文件只做分册导航；现行契约分散在下方各特性文件，改口径就地改对应分册。

## plugins 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 模型与注册 | [SPEC-plugins-模型与注册.md](./SPEC-plugins-模型与注册.md) | 四类插件、目录与注册、SDK 与能力、Manifest |
| source/executor | [SPEC-plugins-接口-source与executor.md](./SPEC-plugins-接口-source与executor.md) | 两类插件接口、上下文与约定 |
| channel/app | [SPEC-plugins-接口-channel与app.md](./SPEC-plugins-接口-channel与app.md) | 两类插件接口与约定 |
| 内置与扩展 | [SPEC-plugins-内置与扩展.md](./SPEC-plugins-内置与扩展.md) | 内置插件清单、外部插件、边界与审查、测试 |
