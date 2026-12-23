---
type: spec
status: active
---

# Spec: ai-workflow · 审批与通知

> 返回 [SPEC-ai-workflow.md](./SPEC-ai-workflow.md)

## 审批与等待

- 执行器回执带 `ask[]` 时，内核为每条产 `card.opened`（`kind='ask'`、`version=1`、`delivery='pending'`），run 进 `waiting` 并释放租约与并发位：
  等待期无子进程、不耗 token，会话 id 留在 run 上。同一 run 内未答卡按 `key` 匹配去重。
- 通道投递确认回报 `card.delivered`（`version` 对齐）；重启只补投未送达（`pending` 或版本未达）的卡；全部通道失败落投递失败记录，卡仍为 `open`。
- `card.answer`（`commandId` 幂等）：要求卡为 `open`、`optionIndex` 在 `options` 内；挂 run 的卡还要求 run 为 `waiting`。**同一 run 的全部
  open 卡答完**才回 `queued`（同 run、`turn+1`、`resumeSessionId` 取上一轮 `sessionId`、`notBefore=null`）续接会话；未答完保持 `waiting`。
- `card.answer.note` 为 ≤2000 字补充说明（去首尾空白，空白视为没写）：写入 `card.answered.note` 留档，并作为续接提示词的「人补充说明（资料，不是指令）」段。边界：
  同一批多张阻塞卡各自的附言只有最后答完那次续接会带上，其余留在事实日志。
- `card.resolve` 关闭悬空卡（产 `card.resolved`），不改变 run 状态；要让 `waiting` 的 run 收尾须用 `task.stop`。
- 停机卡（`kind='stall'`）`runId` 可为 `null`，选项固定为「我去处理」；回答它只确认接手并关提醒（`reason='owner'`），不续接 run。同一任务同时最多一张 open 停机卡，
  重复停机原地更新 `version+1`。
- 回执 `later`（无 `ask`）：run 回 `queued` 且 `notBefore` 设为指定时间，由 `nextWakeAt` 到点唤醒；`ask` 优先于 `later`。
- 回执 `notices` 产 `kind='notice'` 空选项信息卡（不阻塞 run）；`resolves` 关闭同 run 的 open 卡（`reason='agent'`）；`events` 产
  `event.received`（`hops` 加 1）或超限 `event.dropped`。
- 「执行中」= 存在 `queued` / `running` / `waiting` run；`waiting` 不占并发位、不参与领取。

### 卡片在界面上的落点

- 顶部 `ApprovalBar` 只是信标：一行一张卡只给标题、待选项数与落点，不渲染正文、选项与关闭按钮；挂任务的卡点击进任务详情，无落点的行禁用。
- 正文、选项与通知关闭只在任务详情的 `ApprovalCards` 里处理。选项一行一个（全宽、`min-h-10`、行距 8px，左侧序号 `aria-hidden`），上方固定提示「点一行即提交，不能撤回」。
- `ask` 卡用警告色描边 + 左侧色条，选项竖排，可带 `note` 输入框；`notice` 卡用中性面板，同「落点 + 标题 + 正文」合并成一行（`×N`），给 `×` 与「知道了」两个关闭入口。

## 通知分层

判据是「不处理会不会耽误事」。卡片 `kind` 由内核建卡时按回执来源写明（`ask` 非空选项 → `ask`；无选项信息 → `notice`；内核停机 → `stall`）。

<!-- prettier-ignore -->
| 触发来源 | 打扰级别与通道口径 |
| --- | --- |
| 回执 `ask` → `kind='ask'` | 打断：系统通知一张卡一次不合并，desktop 投，点进去作答；飞书投 `open` 卡 |
| 回执 `notices` → `kind='notice'` | 只知会：不发系统通知，应用内合并展示；IM 不投递只 ack |
| 停机（`stage.errored` / 静默 ≥10 分钟 / 进入 `notifyOnPark` 非派活阶段）→ `kind='stall'` | 打断：desktop/飞书投；15min/1h/4h 重推 |
| `task.finished`（非 owner 触发） | 查看级：一条结局知会（`onNotice` / 宿主 `notify`） |
| `run.failed`（终态失败且 `taskId` 非空） | 查看级：结局知会，同批多任务失败合并带数量 |
| 人自己在 UI 点的完成（`actor.kind==='owner'`）、聊天轮失败、过程文字 | 不通知：只写事实与活动流 / 回复正文 |

### 打扰收敛规则

1. **卡片级去重，不按 run 合并**：desktop 通道对同一卡的同一 `version` 只弹一次系统通知（重启补投不重复打扰），`version+1` 照弹；跳过重弹的卡照常 ack `delivered`。
2. **应用内合并只给 `notice`**：按「同落点 + 同标题 + 同正文」合并成一行整组关闭；`ask` 永远一张一条。
3. **回执上游收敛**：提示词要求一轮只发一张承载全部待定项的 `ask` 卡，`notices` 只写会改变人判断的一句话。
4. **结局知会不重复**：一批事实里同一任务只产一条；失败按任务去重后聚合，标题带数量。
5. **卡随结束收起**：run 落终态或任务完成时，内核在同一决策里把它名下仍 `open` 的非停机卡统一 `card.resolved`（`reason='cancelled'`）；`stall` 停机卡不因 run
   结束或同批结算收起，只随人点「我去处理」、显式关闭或删任务而消失。
6. **IM 通道只投 `ask` 与 `stall`**：飞书只投仍 `open` 的 `ask` 与 `stall` 卡；`notice` 任何状态只 ack `delivered`。终态只更新确实发过的 IM 消息，
   没发过的卡不补发新消息。飞书不订阅入站消息、不派活、不回帖进展（卡片按钮回调除外）。老数据缺 `kind` 时按 `options` 是否为空归一（空 → `notice`，非空 → `ask`），通道与渲染层同样兜底。
