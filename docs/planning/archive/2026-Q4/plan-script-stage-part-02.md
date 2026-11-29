---
type: plan
status: archived
---

# 计划：脚本阶段（Script Stage）（第 2/2 部分）

> 返回 [plan-script-stage.md](./plan-script-stage.md)

## 补口（2026-11-17，M42）：脚本变成步骤序列 + 脚本窗口按连接

**起因**：M41 让脚本闸门能消费回执块里的 `checks`，但一份「类型检查 + 单测 + lint」还是要手写一个包装脚本去 echo 回执块——证据是真的，脚本文件却是模型管不到的第二份真相源。这一步把组合搬进阶段配置：
**同一连接上的 N 组 argv**，每步实测一条退出码。

**契约**

```ts
export interface ScriptStep {
  label: string // 证据标签，落 checks[].cmd（空串 = 执行器用「命令 + 参数」拼）
  args: readonly string[] // 逐项 argv，不经 shell
  acceptance?: number // 1 基验收序号；省略 = 与验收无关的环境检查
}

export interface StageScript {
  runtimeId: string // 连接唯一：命令仍只来自 runtime.command
  steps: readonly ScriptStep[] // 1..8 步，按顺序执行
  cwd: string | null
  env: Record<string, string>
  timeoutMs: number | null // **整轮预算**（所有步骤共用），不是每步
  runAll?: boolean // 缺省 true：全部跑完再判；false = 首个非 0 即停
}

// Turn：args → steps + runAll（缺省用运行时 argsTemplate 展开成一步）
export interface TurnStep {
  label: string
  args: readonly string[]
  acceptance?: number
}
```

<!-- prettier-ignore -->
| 取舍 | 选择 | 理由 |
| --- | --- | --- |
| 命令是否跟着步骤走 | **否**，步骤只给 argv | 一条命令两处可写就是第二份真相源（M40 撤 `command` 的同一条理由）。要跑别的可执行文件 = 另建一条运行时 |
| 超时按步还是按轮 | **按轮** | 看板上「这一轮最多跑 10 分钟」才是人能预判的承诺；按步会变成「10 分钟 × 8」 |
| 失败停不停 | 缺省全跑，可关 | 闸门要的是证据完整性；日常快反馈才关（关掉后证据不全，闸门会显示少了哪条） |
| 自报 `checks` | 被实测覆盖 | 执行器手里有真实退出码，没有理由再采信 echo 出来的 |

**内核 / 执行器**

- `gateVerdictOf` 的脚本分支不变形：退出码是硬结论（非 0 = fail、`null` = 没给结论），退出码 0 时再按 `checks` 逐条核对验收（M41 已落）。M42 只让 `checks`
  变成「实测」而不是「自报」。
- `stage-validation#validateScriptAcceptance`：脚本闸门声明验收时，**每条验收都要有步骤指向它**；先查「步骤指向不存在的验收」（第 n 条越界），再查「第 n 条验收没有步骤指向它」。
- `sameScript` 逐字段比 `steps`（含顺序、label、acceptance、逐项 argv）与 `runAll`。
- `command` 执行器：逐步 spawn，多步时每步在输出与事件流里带 `## 步骤标签` 段头；整轮预算耗尽 → 不再开新步骤、按 `timeout` 收口（`exitCode=null`）；聚合退出码 = 首个非 0；
  提示词只在第一步写 stdin（脚本读 stdin 的老行为）。
- 投影 `normalizeScript`（`host/store/projection-apply.ts`）：老事实的 `args` 归一成「一步」、`runAll` 缺省 true，`args` 键随之脱落；不需要新列，
  也不需要动 `KERNEL_VERSION`（重建即归一）。

**并发窗口（P0 修复）**：`pickClaims` 原来把所有脚本 run 挂在 `agentId=null` 这一个键上、窗口 1 —— 等于**全系统脚本共用一个并发位**，一条 `pnpm test` 就让别的工作流的
lint 闸门干等。改成脚本 / 脏行（`agentId=null`）按 `runtimeId` 计窗口（每连接 1 个），智能体仍按 `maxConcurrent`；线程闸门保持，
且**只有两道闸门都过了才占位**（原来先占位后判线程会让被挡掉的候选吃掉并发位——M42 实现过程中被 `decide.thread` 的既有用例当场抓住）。

**验证**：`tests/plugins/executors/command/command.test.ts`（10 例：单步证据 / 多步分段与逐条 checks / 默认全跑 / 首个失败即停 / 整轮预算 / 自报被覆盖 /
stdin 只喂第一步 / 模板退回不产 checks）、`tests/kernel/scopes/workflow/stage-validation.test.ts`（验收 ↔ 步骤对应三条）、
`tests/kernel/decide.run.test.ts`（脚本窗口按连接 2 例）、`tests/kernel/decide.test.ts`、
`tests/host/scheduler.test.ts`（`Turn.steps` + `runAll` + 快照）、`tests/host/store/projection-apply.test.ts`（老 `args`→一步）、
`tests/renderer/**`（编辑器步骤列表 / 验收序号 / 跑法 / `cleanScript` 升级）。

**未做（下一批）**：`scripts` 表与复用（原 M41 计划）、闸门试跑（`script.tryrun`）、步骤拖拽排序（当前只能删了重加）、同阶段「先脚本后智能体」的 precheck。

## 补口（2026-11-17，M49）：判定证据落库、无结论留痕、脚本配置复制

**起因**：M42 把脚本闸门的证据从「一个退出码」扩到「每步一条 `checks`」，但 `checks` 只在结算时被读一次——`RunRow` 没有这个字段、`run.receipt` 也不产事实，脚本闸门跑完 3 步后，
界面上只剩 `output.md` 里的 `## 标签` 段和一句「退出码 2」。**证据生成即丢弃**，恰好把「脚本比智能体准确」的立足点（可核对）丢掉了。同一轮还补了两个小口子：闸门原地停下时不说话、
同一套脚本配置在多个阶段各抄一遍。

**口径**

### 证据随 run 落库

- **落点**：`Run.checks` / `runs.checks_json` / `normalizeRun`
- **说明**：结算时从回执带（空证据不写键，投影统一补 `[]`）；老事实 / 非闸门轮次为 `[]`；列走 `RUN_M2_ADDED_COLUMNS` 的 ALTER 路径，不递增 `KERNEL_VERSION`

### 任务详情证据表

- **落点**：`TaskActivity#RunChecks`
- **说明**：每行：标签 / 退出码 / 对应第 n 条验收；没有证据不占版面

### 无结论留痕

- **落点**：`noConclusionCommentText` + `stageTransitionFacts`
- **说明**：只在「判定没给结论且任务没离开本阶段」时追加一条 `task.comment_added`：拿不到退出码（带 errorCode）/ 第 n 条验收没有全 0 证据（带本轮证据条数）/ 证据不足。
  跟着去向走（errored 出口）不加噪音

### 复制脚本配置

- **落点**：编辑器脚本块「复制自」
- **说明**：同草稿里其它有步骤的脚本阶段，整套复制 steps / cwd / env / timeout / runAll（连接不在候选里时保留原连接）；`ScriptLinesField` 按刷新代号重挂载，
  避免本地原文盖住新值

**为什么不是卡**：闸门停下需要的是「知道为什么 + 一个可读的下一步」，不是又一个要人点的选项；卡片要回答语义（选项 → 命令），成本是 comment 的十倍，先不加。

**验证**：`tests/kernel/decide.run.test.ts`（证据随 `run.succeeded` 落库、四种「没给结论」都留痕、文案三分支）、
`tests/host/store/projection-apply.test.ts`（`checks_json` 落库与老行补 `[]`）、
`tests/renderer/.../TaskActivity.test.tsx`（证据表两行 / 无证据不渲染）、`tests/renderer/.../WorkflowEditor.test.tsx`（整套复制 + 重挂载）、
`tests/protocol/entities.test.ts`（IPC 形状锁：`Run.checks` 可选）。
