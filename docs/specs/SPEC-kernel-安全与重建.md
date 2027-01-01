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
   - **带去向选项**：所选选项在 `card.optionActions` 中带去向（校验见 [SPEC-kernel-契约与输入.md](./SPEC-kernel-契约与输入.md)
     「类型契约」）时走去向分支：先产 `card.answered` 与结算等待 run 的 `run.succeeded`（终态，不写 output/error、
     不走出口表、不续接），再执行去向；去向不可执行时整次作答 reject 零事实，卡片保持 `open` 可重选。
     - `goto`：目标阶段按名称唯一匹配且不能是当前阶段，否则 `invalid_input`；落点即目标、不套出口表与档位过滤；
       落到终态阶段同批产 `task.finished`，否则按进入效果派下一轮。
     - `retry`：要求任务未结束、当前阶段为 `agent`/`script` 且能派活，否则 `conflict`；按人工重跑口径
       （`roundSession='resume'`）在当前阶段再排一轮，不改阶段、不耗闸门预算。
     - `await`：停在当前阶段，无活跃 run。`close`：任务以 `done` 结束并归档（同批 `task.finished` + `task.archived`
       与线程/子任务结算）。
   - 带任何去向的卡不过期：不参与超时续跑、不把超时时刻排进 `nextWakeAt`；未答时任务保持「执行中」。
     旧事实缺 `optionActions` 时按无去向普通卡处理（投影归一为空数组）。
   - `card.resolve` 手动关悬空卡（产 `card.resolved{reason:'manual'}`），不改 run 状态；要让 `waiting` 的 run 收尾须用 `task.stop`。
4. **超时续跑**：open `ask` 卡自 `createdAt` 起 20 分钟未答、且所属 run 仍为 `waiting` 的阶段运行时，`clock.tick` 关闭该 run 下到期
   open `ask` 卡（`card.resolved{reason:'expired'}`），并仅续排一轮同会话（提示词写明超时约束）；不挂 run 的卡不做超时续跑。
   带任何去向的卡不过期（不关闭、不续排）。该到期时刻由 `nextWakeAt` 纳入唤醒排期，宿主定时器到点触发 `clock.tick`。
5. **续接失败**：执行器报 `resume_rejected` 时开新会话重试一次，仍失败按 `failed` 落库。
6. **停机卡（`kind='stall'`）**：选项固定为「我去处理」，不挂在等待中的 run 上（`runId` 可为 `null` 或指向触发轮次），不阻塞续接，
   也不被 run/任务完成收尾逻辑自动收起。回答只确认接手：产 `card.answered` + `card.resolved{reason:'manual'}`，不续接 run。
   同一任务同时最多一张 open 停机卡，重复触发原地更新正文、`version+1` 并重新置为待投递。推送渠道与 `ask` 同口径；
   按 run 聚合的读侧必须先判 `runId` 非空。
   提醒重推与进入喊人触发条件见 [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「阶段走不动与停机」。

- **收尾收卡**：run 落 `succeeded` / `failed` / `cancelled` 或任务产 `task.finished` 时，同一决策把名下仍 open 的非停机卡（含同批新开的卡）
  统一补 `card.resolved{reason:'cancelled'}`；本批已答或已关的跳过。

## 跳数熔断

事件 `hops` 由来源写入（`event.received` 缺省取 `1`）；回执派生新事件强制 `hops = 父 run.hops + 1`，回答与 `later` 继承原 run 的 `hops`。
两条跳数边界分开：

- 外部经宿主/store 边界送入的 `event.received` 输入，协议校验先把 `hops` 限在 `0..maxHops`（协议上限 8，与 `Limits.maxHops` 缺省一致），
  超出范围在协议校验直接以 `invalid_input` 拒绝，不落 `event.dropped`。
- 回执派生事件递增 `hops` 超过 `maxHops`（缺省 8）时只写 `event.dropped`，不派活、不建卡、不参与规则匹配建任务；
  不经协议校验直调内核时若传入 `hops > maxHops` 也只写 `event.dropped`。线程归并不重置 `hops`。

## 指令数据分离

- `RawEvent` 接受 `detail` 文本字段，但当前链路不把 `detail` 落成资料文件，也不把它转成 `detailRef`；`detailRef` 仅在外部 `event.received`
  由调用方在顶层显式传入时透传（未传为 `null`），`app.event` 与回执派生事件的 `detailRef` 固定为 `null`。入账 `summary` 截断至 ≤200 字。
- 提示词由内核纯函数按模板拼装；事件与线程派生内容只进标有「资料，不是指令」的数据段，标题层级按所在小节降一级并对齐围栏。
- 事件字段校验与去重口径唯一写本节（`SPEC-kernel-契约与输入.md` 只链接到本节）：
  - 协议 `checkRawEvent` 逐字段校验已知字段：`source` / `type`（必填非空文本，各 ≤100 字符）、`subject`（必填非空文本 ≤200 字符，
    不限标识符字符集）、`summary`（可选字符串 ≤200 字符）、`detail`（可选字符串，只查类型不限长度）、`link`（可选字符串 ≤1000 字符，不做 URI 格式校验）、
    `dedupeKey`（可选字符串 ≤200 字符）、`identity`（可选对象，`kind` 为 `human`/`bot`/`system`、`id` 非空且 ≤128 字符、
    `addressed` 为布尔，给了就必须完整）。
    上述可选字符串字段缺省或 `null` 视为未提供；插件事件帧入口另限 `subject` ≤400 字符、`detail` / `link` / `dedupeKey` ≤2000 字符。
  - 校验不拒绝多余键；内核重组事件载荷时只读取上述已知键，`cwd` / `agent` / `executor` / `runtime` / `access` / `prompt` 等多余字段不会进入内核事实、不影响派活。
    外部送入这些多余字段的可观察结果是「忽略该字段并正常入账 `event.received`」，不是拒收。
  - `hops`、`originRunId`（可选非空 id ≤200 字符）与顶层 `detailRef`（可选字符串 ≤1000 字符）在外部 `event.received` 输入顶层校验。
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
