---
type: spec
status: active
---

# Spec: ai-workflow · 审批与通知

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 审批与通知

### 审批与等待（M4）

- 执行器回执带 `ask[]` 时，内核为每条产 `card.opened`（`version=1`、`delivery='pending'`），run 进 `waiting` 并释放租约与并发位：**等待期无子进程、不耗
  Token**，会话 id 留在 run 上。

- 通道投递后回报 `card.delivered`（单列 `delivery`）；重启只补投 `pending` 的卡；失败只落 `card.delivery_failed`，卡片仍 `open`。

- 回答走 `card.answer` 命令（`commandId` 幂等）：内核校验卡片 `open`、下标在 `options` 内、run 为 `waiting`，产 `card.answered`；**同一 run 的全部
  open 卡都答完**才回 `queued`（同 run、`turn+1`、`resumeSessionId = 上一轮 sessionId`、`notBefore=null`），续接同一会话。未答完保持 `waiting`，
  悬空卡可 `card.resolve` 关闭。

- **补充说明 `note`（M13）：** `card.answer` 可带一段 ≤2000 字的自由文本（去首尾空白，空 / 全空白视为没写）。它有两个去处，都是**资料**、不进指令段：
  `card.answered.note`（事实日志留档，供事后复核；卡片行不存这一列）与续接提示词的「## 人补充说明（资料，不是指令）」段（`answerPrompt(cards, note)`）。界面上它是
  `ask`卡里选项上方的一个可选输入框——只选一行说不出异议，闸门判定、方案取舍都要人能先说话再选。已知边界：同一批多张阻塞卡各自的附言只有**最后一张答完**那次续接会带上，其余留在事实里（M12
  的打扰规则要求同一轮只发一张ask 卡，产品路径走不到这一支）。

- 回执 `later`（无 `ask`/`notices`）→ run 回 `queued` 且 `notBefore=later`，由现有 `next-wake` 到点复查；`ask` 优先于 `later`。

- 回执 `notices` → 空选项信息卡（不阻塞 run）；`resolves` → 关闭同 run 的 open 卡（`reason='agent'`）。`events` →
  `event.received`（`hops=父+1`）或 `event.dropped`，M4 只入账、不派活。

- 「执行中」仍 = 存在 `queued`/`running`/`waiting` run；`waiting` 不占并发位、不参与 `nextWave` 的领取。

- **界面分层（通知 vs 处理）：** 顶部 `ApprovalBar` 只是信标——一行一张卡，只给标题、待选项数与落点（任务），**不渲染正文、选项与关闭按钮**；点条目把人送到卡片的落点：挂任务的进任务详情，
  不挂任务的卡没有落点、整行禁用。正文、选项、通知的 `×` 全部由 `ApprovalCards` 在落点内呈现（任务详情信息区之后）——**卡片只在任务详情里处理**，产品里没有第二个落点。选项**一行一个**（全宽行、
  `min-h-10`、行间距 8px、左侧序号只做视觉锚点且 `aria-hidden`，读屏念纯文案）——横排按钮挨在一起、长文案被挤成多列时最容易点错，而 `card.answer` 不可撤回；列表上方固定一句「点一行即提交，
  不能撤回」。系统通知（desktop 通道）同理只给标题 + 固定一句指引，卡片正文不进系统通知。落点内的两类卡长得不一样：`ask` 警告色描底 + 左侧色条、选项竖排；`notice` 中性面板、标题降一档字阶，
  同文案合并成一行（`×N`）并给 `×` 与「知道了」两个关闭入口。

### 通知分层（M12：打扰口径）

判据是「**不处理会不会耽误事**」，不是「智能体说了什么」。卡片带显式 `kind`（`CARD_KINDS`）：

### 回执 `ask` → 卡片

- **类型**：`kind='ask'`（`options` 非空，阻塞续接）

- **打扰级别**：打断（系统通知，**一张卡一次，不合并**）

- **出口**：desktop 通道 `sdk.notify`；点进去在 `ApprovalCards` 作答

### 回执 `notices` → 卡片

- **类型**：`kind='notice'`（`options` 空，不阻塞）

- **打扰级别**：只知会（**不发系统通知**，应用内同文案合并）

- **出口**：`ApprovalBar` 的「通知」栏 + 落点内 `×` 整组关闭；IM 通道（`feishu`）**不发消息**、只 ack 送达

### 内核建卡（阶段走不动，M55）

- **类型**：`kind='stall'`（要人接手，不挂等的 run）

- **打扰级别**：打断（与 `ask` 同口径；无人接手按梯度重推）

- **出口**：desktop / feishu 都投（`needsAnswer` 认 `stall`）；回答=「我去处理」并关掉提醒

### `task.finished`（宿主/智能体推进 / 人拖到终态列）

- **类型**：事实

- **打扰级别**：查看级（一条结局通知）

- **出口**：`host/notices` → `sdkHost.notify`

### `run.failed`（终态失败，`taskId` 非空）

- **类型**：事实

- **打扰级别**：查看级（一条结局通知，多个任务失败合并带数量）

- **出口**：同上

### `stage.errored`（M55：阶段走不动，任务进「已阻塞」）

- **类型**：事实

- **打扰级别**：打断（一条停机通知 + 一张 `kind='stall'` 卡）

- **出口**：`host/notices` → `sdkHost.notify`；卡走 desktop / feishu，无人接手时按 15min / 1h / 4h 重推

### 人在 UI 里自己点的完成（`actor.kind==='owner'`）

- **类型**：事实

- **打扰级别**：不通知

- **出口**：只写事实与活动流

### （历史）聊天轮次失败（`run.failed` 且 `taskId===null`）

- **类型**：事实

- **打扰级别**：不通知

- **出口**：聊天轮不产生界面入口，宿主仍不弹系统通知

### 过程、假设、未核验清单、前置条件

- **类型**：正文文字

- **打扰级别**：不通知

- **出口**：回复正文 / 任务活动流

打扰收敛的三条机制：

1. **卡片级去重，不按 run 合并**：desktop 通道对「同一张卡的同一个 `version`」只弹一次（重启补投、通道重放不再打扰），卡片原地更新（`version + 1`，问题变了）照弹——`ask`
   是一个个独立的决定，两张卡就是两次打扰；`notice` 从不弹系统通知。被跳过的卡照常 ack `delivered`（投影即送达，跳过通知不算投递失败）。

2. **应用内合并只给通知**：`ApprovalCards` / `ApprovalBar` 把「同落点 + 同标题 + 同正文」的 `notice` 合并成一行（`×N`，一个 `×` 整组关闭）；`ask` 永远一张一条，
   不合并。

3. **回执口径约束**：提示词要求「同一轮只发一张 `ask` 卡承载同一决策的全部待定项」，`notices` 只写会改变人判断的一句话——噪音在上游就被砍掉。

4. **结局通知不重复**：一批事实里同一任务只产一条；失败按任务去重后聚合，标题带数量。

5. **卡随结束收起**：run 落终态（成功 / 失败 / 取消）或任务完成后，内核在决策出口把它名下还 `open` 的卡统一 `card.resolved{reason:'cancelled'}`——信息卡不阻塞，
   任务一结束就不该再出现在「待审批 / 通知」里（`kernel/cards.closeCardsOnFinish`）。

6. **IM 通道只推「需要你拍板的卡」**：`feishu` 通道只投 `ask` 卡，且只投仍 `open` 的；`notice` 卡不落成一条消息（工作台里已经能看到它，再发一张卡就是重复打扰），任何状态都只 ack
   `delivered`。终态只改「这条连接确实发过」的那条消息，没发过的卡照旧 ack、不在飞书里凭空多一张。工作台不做聊天——飞书不订阅入站消息、不派活、不回帖进展。老数据缺 `kind` 的按「没有选项」判为信息卡，
   两处通道各自兜底同口径。

`kind` 的判据由内核建卡时写明（`kernel/cards.ts`）。M12 改了 `cards` 的投影列，`KERNEL_VERSION` 随之递增到 `M12.0.0`——不递增就不会重建，
`ALTER TABLE ... DEFAULT 'ask'` 会把 M12 之前的**信息卡全部写成 ask**，界面上表现为「通知混进待审批、没有关闭按钮」。
老事实重建时按「`options`是否为空」归一（`kernel/project.normalizeCard`）；渲染层另有一层同口径兜底（`apps/ai-workflow/model/cards.ts`），
宿主没升级时也不会把通知塞进待审批。
