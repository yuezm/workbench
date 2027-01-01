---
type: index
status: active
---

# 决策记录（ADR）

只收同时满足三条的决策：改回去的代价高、不看记录会问「为什么这样」、当时有真替代方案被放弃。
其余的设计理由留在对应 SPEC 的「取舍 / 非目标」节，不上这里。

## 清单

- [ADR：内核不读时钟、随机数、文件与网络](./ADR-kernel-is-pure.md) · 2026-11-04
- [ADR：事实日志只追加，投影表可重建](./ADR-facts-append-only.md) · 2026-11-04
- [ADR：传输只有一处——api-http 三动词 + SSE](./ADR-single-transport.md) · 2026-11-04
- [ADR：代码托管连接器内置在宿主](./ADR-code-host-connector-in-host.md) · 2027-01-01
- [ADR：等 CI 走独立脚本阶段并用 later 复查](./ADR-ci-wait-script-stage-later.md) · 2027-01-01
- [ADR：拍板卡选项带去向，带去向的卡不过期](./ADR-card-option-exit.md) · 2027-01-01
- [ADR：代码交付后段收敛为单脚本阶段「合代码」](./ADR-merge-delivery-single-stage.md) · 2027-01-01

## 写法

- 文件名固定 `ADR-<主题>.md`，不带数字编号；`<主题>` 用小写英文 kebab-case 短语概括决策内容。
  引用其它决策时写它的标题或直接链到对应 `.md` 文件。
- 正文五节：背景、决策、替代方案、后果、强制手段。「强制手段」写具体脚本或测试名，不写「靠评审」。
- 决策被推翻时不删旧文件：新 ADR 链接旧文件，旧文首行加 `Superseded by:` 并链到新文件。
