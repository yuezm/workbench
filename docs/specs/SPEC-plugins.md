---
type: spec
status: active
---

# Spec: plugins（插件体系）

> Module id：`plugins`。索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)；
> 总纲见 [ARCHITECTURE.md](../architecture/ARCHITECTURE.md)。
> 内核之外的事件来源、运行时协议适配、通知通道与界面都由插件提供；插件只实现接口，不在内核里加分支。
> 本文件只做分册导航；改口径就地改对应分册。

## plugins 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 模型与注册 | [SPEC-plugins-模型与注册.md](./SPEC-plugins-模型与注册.md) | 四类插件、目录与注册、SDK 与能力门控、Manifest |
| source/executor | [SPEC-plugins-接口-source与executor.md](./SPEC-plugins-接口-source与executor.md) | 来源与执行器契约、回执键 |
| channel/app | [SPEC-plugins-接口-channel与app.md](./SPEC-plugins-接口-channel与app.md) | 通道接口与投递账、飞书多连接、app 插件契约 |
| 内置与扩展 | [SPEC-plugins-内置与扩展.md](./SPEC-plugins-内置与扩展.md) | 内置插件行为、外部插件子进程与授权、插件边界 |
