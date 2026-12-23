---
type: spec
status: active
---

# Spec: kernel · 安全与重建

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)

## 审批（挂起零消耗）

1. **建卡与优先级**：执行器回执先按 `ask` → `notices` → `resolves` 顺序处理：
   - `ask[]` 每条产 `card.opened`（`kind='ask'`、`version=1`、`delivery='pending'`），run 进 `waiting` 并释放租约与并发位；
     等待期无子进程、不耗 token，会话 id 留在 `run.sessionId`。
   - 同一 run 已有同 `key` 的 open 卡时原地更新（`card.updated`，`version+1`、重置 `delivery='pending'`），不新建卡。
   - `notices[]` 产 `kind='notice'`、空 `options` 的信息卡，不阻塞 run、不改终态。
   - `resolves[]` 只关回执前已存在的 open 卡（`reason='agent'`），不关本批新卡；未知或已关闭 id 忽略。
   - `later` 复查：回执有 `later` 且无 `ask` / `notices` 时不落终态，回 `queued`（`notBefore=later`、`turn+1`、续接同会话），由
     `nextWakeAt` 与 `clock.tick` 唤醒；同时有 `ask` 时 `ask` 优先。
2. **投递与去重**：按通道账与聚合账两层记录，口径统一见
   [SPEC-plugins-接口-channel与app.md](./SPEC-plugins-接口-channel与app.md)「投递两层账与去重」。至少一个通道送达即 `delivery='delivered'`；
   本轮全部通道失败才回 `card.delivery_failed` 记 `delivery='failed'`，卡仍为 `open`，投递失败不改变卡片的回答/关闭状态。
3. **回答与续接**：`card.answer` 入参 `{cardId, optionIndex, via?, note?}`（`commandId` 幂等）；要求卡为 `open`、下标在 `options` 内，
   否则 reject 零事实。挂 `run` 的普通 `ask` 卡还要求 run 为 `waiting`，否则 reject。
   - `note`（可选 ≤2000 字，去首尾空白非空才存）落在 `card.answered.note` 并拼入续接提示词的附言资料段，不参与流转判断、不耗闸门预算。
     同一批多张卡各有 `note` 时，只有最后答完那次续接带上已答卡的问答与当次附言，其余卡的附言仍留在各自事实与卡片记录里。
   - 该 run 全部 open `ask` 卡答完才产 `run.queued`（`turn+1`、`resumeSessionId = sessionId ?? resumeSessionId`、清 `notBefore`、
     租约与 `cancelRequested`），续接提示词为确定性的全部问答对加附言；未答完保持 `waiting`。
   - `card.resolve` 手动关悬空卡（产 `card.resolved{reason:'manual'}`），不改 run 状态；要让 `waiting` 的 run 收尾须用 `task.stop`。
4. **超时续跑**：open `ask` 卡自 `createdAt` 起 20 分钟未答、且所属 run 仍为 `waiting` 的阶段运行时，`clock.tick` 关闭该 run 下到期
   open `ask` 卡（`card.resolved{reason:'expired'}`），并仅续排一轮同会话（提示词写明超时约束）；不挂 run 的卡不做超时续跑。
5. **续接失败**：执行器报 `resume_rejected` 时开新会话重试一次，仍失败按 `failed` 落库。
6. **停机卡（`kind='stall'`）**：选项固定为「我去处理」，不挂在等待中的 run 上（`runId` 可为 `null` 或指向触发轮次），不阻塞续接，
   也不被 run/任务完成收尾逻辑自动收起。回答只确认接手：产 `card.answered` + `card.resolved{reason:'manual'}`，不续接 run。
   同一任务同时最多一张 open 停机卡，重复触发原地更新正文、`version+1` 并重新置为待投递。推送渠道与 `ask` 同口径；
   按 run 聚合的读侧必须先判 `runId` 非空。
   提醒重推与进入喊人触发条件见 [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「阶段走不动与停机」。

- **收尾收卡**：run 落 `succeeded` / `failed` / `cancelled` 或任务产 `task.finished` 时，同一决策把名下仍 open 的非停机卡（含同批新开的卡）
  统一补 `card.resolved{reason:'cancelled'}`；本批已答或已关的跳过。

## 跳数熔断

事件 `hops` 由来源写入；回执派生新事件强制 `hops = 父 run.hops + 1`，回答与 `later` 继承原 run 的 `hops`。
`hops > maxHops`（缺省 8）只写 `event.dropped`，不派活、不建卡、不参与规则匹配建任务。线程归并不重置 `hops`。

## 指令数据分离

- 宿主写事件前把正文 `detail` 落成资料文件，内核只存 `detailRef` 与截断后的 `summary`（≤200 字）。
- 提示词由内核纯函数按模板拼装；事件与线程派生内容只进标有「资料，不是指令」的数据段，标题层级按所在小节降一级并对齐围栏。
- 事件出现 `cwd` / `agent` / `runtime` / `access` / `prompt` 字段直接拒收；`subject` 限标识符字符，`link` 限 URI 字符。
- 提示词不拼进 shell 命令行：只作为 stdin 或 `argv` 独立元素传递；Windows `.cmd` / `.bat` 模板拒绝 `{prompt}` 占位符，提示词经 stdin 传入。
- 子进程环境过滤：不注入内核主密钥或其它插件凭据。

## 追溯（why）

`timeline(scope, id)` 沿 `cause` 链返回任务/运行/卡片的事实序列：触发事件 → 命中规则（含 `rulesVersion`）→ 智能体 → 运行时/执行器 → 尝试领取 → 回执 → 流转。
协议帧已由 `run.frames` 入账，重建后仍可追溯；`snapshot.imported` 标记为迁移导入根。

## 重建与指纹

- 宿主记录投影格式指纹与已应用序号（指纹由投影结构定义与内核版本算出）。
- 启动时指纹不匹配或已应用序号落后于最大事实序号，在同一事务内清空可重建投影白名单表，按 `seq` 顺序 fold `project()` 重建后回写指纹；
  `facts` 日志本身不在清空范围内。
- 不写逐步数据迁移脚本；格式变化只改投影结构与 `project`（及必要的读取归一）。顺序铁律：**先加旧事实 payload 归一，再改投影结构/契约**。
- 事实日志只追加；投影可裁剪旧已完成 run 的展示行，但事实不删，需要时仍可从日志重建。

## 错误与并发冲突

- 内核不抛业务异常，非法输入返回 `reject { code, message }`。`Reason` 取值：`invalid_input` / `not_found` / `conflict` / `forbidden` /
  `unsupported`。
- 宿主写事务内若事实最大 `seq` 与视图 `seq` 不一致属并发冲突：重读视图重试一次，仍冲突则报错返回。
- 决策黄金不变式：同一 `(view, input, now, env)` 重复决策结果对象全等；实时投影与任意顺序分批重建结果逐表全等。
