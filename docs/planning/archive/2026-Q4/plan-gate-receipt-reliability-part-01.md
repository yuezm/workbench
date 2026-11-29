---
type: plan
status: archived
---

# 计划：闸门回执可靠性与提示词数据隔离（第 1/3 部分）

> 返回 [plan-gate-receipt-reliability.md](./plan-gate-receipt-reliability.md)

## 故障结论

这一轮**不是模型没做判断，也不是提示词格式坏了**：它确实调用了回执工具，`ask` / `findings` / `deliverables` 都在，但 `findings[].severity` 用了 review skill
的词汇（`Required` / `Optional` / `Nit`），协议只认 `blocker|high|medium|low`，`receiptFromObject` 一票否决把**整份回执**（连 `ask` 一起）丢掉了；
而回执工具 server 不做校验、照样回「回执已收到」，模型于是在正文里写了「已发 gate-verdict 卡」——事实里从来没有这张卡。

四个独立缺陷按这个顺序修：

1. **回执校验不再一票否决**：逐键容错 + 阻塞键单独判（P0，立刻解除这类卡死）；
2. **工具不再假成功**：schema 带枚举、server 回可读的错误（P0，让模型当轮自纠）；
3. **闸门无结论可诊断、可补一轮**：文案分流 + 人工触发的「补一次回执」（P1）；
4. **提示词数据层隔离**：派生正文装进按内容算长的围栏，先截断后包裹（P1，结构从此不可能被结果内容改坏）。

## 事件与证据链

### 1

- **事实**：`seq 185` `tool_call mcp__workbench__receipt`，3511 字符，`JSON.parse` 正常，键 `ask` / `findings` / `deliverables`
- **位置**：`runs/be923a5a…/transcript.jsonl`

### 2

- **事实**：`seq 186` `tool_result`：`回执已收到`，`isError:false`
- **位置**：同上

### 3

- **事实**：`findings` 7 条 severity = `Required` / `Optional` / `Nit`；协议枚举 = `blocker` / `high` /
  `medium` / `low`
- **位置**：`kernel` 段全部未收到

### 4

- **事实**：`parseFindings` 返回 null → `receiptFromObject` 返回 null → **整块丢弃**
- **位置**：`packages/plugins/kit/src/receipt-fields.ts:182`

### 5

- **事实**：`state.receipt` 保持 null；正文又没有 ```json 块（模型以为工具已成功）
- **位置**：`packages/plugins/executor-dsh/src/frames.ts:111`

### 6

- **事实**：内核 `verdict === undefined` → 零流转、不消耗 `gateFails`；M49 文案落到「第 1 条验收」分支
- **位置**：`kernel/scopes/workflow/stage-machine.ts:188`、`commands/run.ts:205`

### 7

- **事实**：产物其实**已落盘**（`prompt.md` / `transcript.jsonl` / `output.md` / `meta.json`），只缺 `review.md`（没有 verdict /
  findings）
- **位置**：`runs/be923a5a…/`、`host/host/src/artifacts.ts:139`

另有两个非代码问题：提示词里落单的 ```（截断把围栏切开）、以及本机同时跑着两份 dev 实例共写 `.scratch/dev-data` 与 `out/server`。

## 问题清单

### R1

- **级别**：P0
- **症状**：一份合法回执因一个坏子字段被整块丢弃
- **根因**：`receiptFromObject` 全有或全无（`receipt-fields.ts:218`）

### R2

- **级别**：P0
- **症状**：模型以为交上去了，正文宣称「已发卡」
- **根因**：回执 server 不校验就回「回执已收到」（`receipt-mcp-server.cjs:110`）

### R3

- **级别**：P0
- **症状**：模型无从知道 `severity` 的合法值
- **根因**：工具 schema 把 `findings` 声明成 `array of object`，无嵌套枚举（`receipt-tool.ts:52`）

### R4

- **级别**：P1
- **症状**：「第 1 条验收没有全 0 的证据」把人引向补证据
- **根因**：`noConclusionCommentText` 不区分「没有 verdict」与「pass 但漏覆盖」（`commands/run.ts:205`）

### R5

- **级别**：P1
- **症状**：卡住的闸门只能重跑整轮（重读仓库）或人工拖卡片
- **根因**：没有「同一会话、只补回执」的路径

### R6

- **级别**：P1
- **症状**：结果正文里的行首构造会改坏提示词结构（三反引号 / `#` / `<div>` / `---` / `\|`）
- **根因**：派生正文平铺进 Markdown；截断按字符切，会切出落单围栏（`thread-context.ts:45`）

### R7

- **级别**：P1
- **症状**：闸门要求「必须给 verdict」，回执段标题却写「（可选）」且说「照常结束、不报错」
- **根因**：`RECEIPT_BLOCK_INTRO` / `heading(level,'回执块（可选）')`（`scopes/prompt.ts:114,131`）

### R8

- **级别**：P1
- **症状**：review skill 用 Critical/Required/Optional/Nit，协议用 blocker/high/medium/low，无映射
- **根因**：`findings` 文案只有示例没有枚举（`protocol/receipt-keys.ts:89`）

### R9

- **级别**：P2
- **症状**：两个 `scripts/dev.mjs` 同时写同一个库与 `out/server`，旧实例 server 不监听
- **根因**：dev 脚手架没有单实例保护

### R10

- **级别**：P3
- **症状**：输出侧同样拿 Markdown 当协议（只认最后一个 ```json 块）
- **根因**：`receipt-block.ts` 解析口径
