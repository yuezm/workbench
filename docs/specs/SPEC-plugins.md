---
type: spec
status: active
---

# Spec: plugins（插件体系）

> Module id：`plugins`。索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)；
> 总纲见 [ARCHITECTURE.md](../architecture/ARCHITECTURE.md)。
> 内核之外的事件来源、运行时协议适配、通知通道与界面都由插件提供；插件只实现接口，不在内核里加分支。
> 本文件只做分册导航；改口径就地改对应分册。

## 包边界与依赖方向

- 具体插件包命名前缀为 `@workbench/executor-*`、`@workbench/source-*`、`@workbench/channel-*`；共享纯函数与内置静态清单包分别是
  `@workbench/plugins-kit`（`packages/plugins/kit`）与 `@workbench/plugins-registry`（`packages/plugins/registry`）。
- 具体插件之间互不 import；跨插件复用只放 `@workbench/plugins-kit` 纯函数。
- `plugins/registry` 是装配清单例外：它 import 各具体内置插件包并导出 `executors` / `channels` / `sources` 清单，由
  `scripts/check-packages.mjs` 的包依赖白名单放行；宿主只收注入清单，不 import 具体插件实现。

## plugins 分册

<!-- prettier-ignore -->
| 特性 | 分册 | 覆盖 |
| --- | --- | --- |
| 模型与注册 | [SPEC-plugins-模型与注册.md](./SPEC-plugins-模型与注册.md) | 四类插件、目录与注册、SDK 与能力门控、Manifest |
| source/executor | [SPEC-plugins-接口-source与executor.md](./SPEC-plugins-接口-source与executor.md) | 来源与执行器契约、回执键 |
| channel/app | [SPEC-plugins-接口-channel与app.md](./SPEC-plugins-接口-channel与app.md) | 通道接口与投递账、飞书多连接、app 插件契约 |
| 内置与扩展 | [SPEC-plugins-内置与扩展.md](./SPEC-plugins-内置与扩展.md) | 内置插件行为、外部插件子进程与授权、插件边界 |
