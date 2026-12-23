---
type: spec
status: active
---

# Spec: kernel · 安全与重建

> 返回 [SPEC-kernel.md](./SPEC-kernel.md)

## 审批（挂起零消耗）

1. **建卡**：回执 `ask[]` 每条产 `card.opened`（`version=1`、`delivery='pending'`、`key` 取回执值），run 进 `waiting` 并释放租约与并发位，会话 id
   记在 `run.sessionId`。
   `notices[]` 产 `options: []` 的信息卡，不阻塞 run、不改终态。`resolves[]` 对同 run 的 open 卡产 `card.resolved{reason:'agent'}`，
   未知或已关闭 id 忽略。
2. **同 key 去重**：同一 run 已有同 `key` 的 open 卡时产 `card.updated`（`version+1`、重置 `pending`），不新建卡。
3. **投递**：通道回报 `card.delivered`（`deliveryRef` 记最后成功通道）或 `card.delivery_failed`；投递失败不改变卡片状态。重启只补投
   `delivery='pending'` 的卡，同版本不重复打扰。
4. **回答与续接**：`card.answer` 入参 `{cardId, optionIndex, via?, note?}`；校验卡为 `open`、下标合法、run 为 `waiting`，否则 reject 零事实。
   `note`（可选 ≤2000 字，去首尾空白非空才存）落在 `card.answered.note` 并拼入续接提示词的**资料**段，不参与流转判断。
   该 run 全部 `ask` open 卡答完才产 `run.queued`（`turn+1`、`resumeSessionId = run.sessionId ?? run.resumeSessionId`、清
   `notBefore` 与租约、清 `cancelRequested`），
   续接提示词为确定性的全部问答对加附言；未答完保持 `waiting`。悬空卡可用 `card.resolve` 手动关（不改 run）。
5. **`later` 复查**：回执有 `later` 且无 `ask` / `notices` 时不落终态，回 `queued`（`notBefore=later`、`turn+1`、续接同会话），由
   `nextWakeAt` 与 `clock.tick` 唤醒；同时有 `ask` 时 `ask` 优先。
6. **续接失败**：执行器报 `resume_rejected` 时开新会话重试一次，仍失败按 `failed` 落库。
7. **超时与收尾**：卡片默认不超时；run 落终态或 `task.finished` 时统一把名下仍 open 的普通卡补 `card.resolved{reason:'cancelled'}`（同批新开的信息卡一并收，
   已答/已关跳过）。
8. **停机卡（`kind='stall'`）**：不挂在等待中的 run 上（`Card.runId` 可为 `null`，也可指向触发静默的那一轮），不阻塞续接，也不被收尾逻辑自动收掉；
   回答即 `card.answered` + `card.resolved{reason:'manual'}`。同一任务同时只留一张（重复原地更新版本 +1）。推送渠道与 `ask` 同口径，按 run 聚合的读侧必须先判
   `runId` 非空。

## 跳数熔断

事件 `hops` 由来源写入；回执派生新事件强制 `hops = 父 run.hops + 1`，回答与 `later` 继承原 run 的 `hops`。
`hops > maxHops`（缺省 8）只写 `event.dropped`，不派活、不建卡、不参与规则匹配建任务。线程归并不重置 `hops`。

## 指令数据分离

- 宿主写事件前把正文 `detail` 落成资料文件，内核只存 `detailRef` 与截断后的 `summary`（≤200 字）。
- 提示词由内核纯函数按模板拼装；事件与线程派生内容只进标有「资料，不是指令」的数据段，标题层级按所在小节降一级并对齐围栏。
- 事件出现 `cwd` / `agent` / `runtime` / `access` / `prompt` 字段直接拒收；`subject` 限标识符字符，`link` 限 URI 字符。
- 提示词不拼进 shell 命令行：只作为 stdin 或 `argv` 独立元素传递（Windows `.cmd` 包装亦然）。
- 子进程环境过滤：不注入内核主密钥或其它插件凭据。

## 追溯（why）

`timeline(scope, id)` 沿 `cause` 链返回任务/运行/卡片的事实序列：触发事件 → 命中规则（含 `rulesVersion`）→ 智能体 → 运行时/执行器 → 尝试领取 → 回执 → 流转。
协议帧已由 `run.frames` 入账，重建后仍可追溯；`snapshot.imported` 标记为迁移导入根。

## 重建与指纹

- 宿主记录 `projection_meta { format, seq }`，`format` 由投影 DDL 哈希与 `KERNEL_VERSION` 算出。
- 启动时 `format` 不匹配或 `seq < max(facts.seq)`，在同一事务内按 `PROJECTION_TABLES` 清空白名单表，按 `seq` 顺序 fold `project()` 重建，最后回写
  `projection_meta`。
- 不写逐步数据迁移脚本；格式变化只改 DDL 与 `project`（及必要的读取归一）。顺序铁律：**先加 `normalize*` 归一旧事实 payload，再改 DDL/契约**，颠倒会让老库重建失败。
- 事实日志只追加；投影可裁剪旧已完成 run 的展示行，但事实不删，需要时仍可从日志重建。

## 错误与并发冲突

- 内核不抛业务异常，非法输入返回 `reject { code, message }`。`Reason` 取值：`invalid_input` / `not_found` / `conflict` / `forbidden` /
  `unsupported`。
- 宿主写事务内若 `facts.seq` 与 `view.seq` 不一致属并发冲突：重读视图重试一次，仍冲突则报错返回。
- 决策黄金不变式：同一 `(view, input, now, env)` 重复决策结果对象全等；实时投影与任意顺序分批重建结果逐表全等（含 `run_events`）。
