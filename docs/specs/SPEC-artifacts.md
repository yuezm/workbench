---
type: spec
status: active
---

# SPEC-artifacts：执行记录落盘

> 回答「库里存什么、文件里存什么、怎么从目录找回某一轮」。

## 1. 边界：库是状态，文件是正文

<!-- prettier-ignore -->
| 层 | 存什么 | 谁写 |
| --- | --- | --- |
| 事实日志 | 实体、状态、决策与因果（可重放） | 内核 `decide` → 宿主 store |
| 投影表 | 运行态与查询数据（可由事实重建） | 宿主 `project` |
| 文件 | 一轮正文的快照：提示词、全帧流水、产出、评审报告、元数据、线程索引 | 宿主落盘器 |

- 派生方向单向：库先写，文件是投影物化出的正文快照，不回写库；改结论只能追加事实让投影重算。不能把 `prompt.md` / `output.md` 当输入修库。
- `runs.prompt` / `runs.output` / `run_events` 留在库里供运行期读取与重建（派发要读提示词、索引要摘要、时间线要帧）；它们与文件不是两套真相源。
- `output.md` 同时是跨阶段/跨任务上下文的载体：提示词约定正文自包含（结论、契约、落盘文件、未决项），并给后续轮次路径按需读取。

## 2. 目录与格式

目录根为 `<dataDir>/artifacts`（默认 `~/.workbench/artifacts`），线程子目录：

```
<dataDir>/artifacts/threads/<threadId>/
  index.md                  ← 人/模型入口（只链 output.md）
  runs/<runId>/
    prompt.md               派发提示词（HTML 注释表头 + 原文）
    transcript.jsonl        全帧流水（thinking / text / tool_call / tool_result / status）
    output.md               本轮正文
    review.md               评审报告正文（有评审内容时才有）
    meta.json               机器可读元数据（含 files 列表与 schema 版本）
```

- 目录名只用 `threadId` 与 `runId`：派发前落盘时标题、阶段名、轮次等标签尚未齐；人类可读信息写进 `meta.json` 与 `index.md`。
- 选这些格式的原因：`prompt.md` 与正文用 Markdown 方便整段复制（不用 YAML front-matter 添噪）；`transcript.jsonl` 便于按行过滤与追加；
  `meta.json` 承载稳定机器字段。`thinking` 不另出单独文件，需要时按 `seq` 从 `transcript.jsonl` 合并相邻帧读取。
- 索引表只给 `output.md` 一个链接；`prompt.md` / `transcript.jsonl` 体积大、只作排查材料，按 `runId` 进目录查看；`meta.files` 记录全部存在文件。

## 3. 归档范围与写入时机

只归档 `purpose='stage'` 且 `threadId` 非空的 run（聊天轮正文在 `messages`，无阶段/轮次目录语义）：

1. **派发前**（执行器 `run` 前）写 `prompt.md`：保证进程崩溃也留得下「这轮给了什么」。
2. **终态**（`run.receipt` 结算前）写 `output.md`、按需写 `review.md`，再写 `transcript.jsonl` / `meta.json` 并重建 `index.md`：
   `meta.files` 只列实际写成功的文件。

另外，启动时会按库内已有正文回填缺失的 `output.md`，并支持从已有目录里的 `meta.json` 重建索引。

## 4. 失败语义与边界

- 所有文件写入都是原子写（`.tmp` → `rename`）；写失败清理临时文件并返回失败/空，**不抛错、不改回执、不阻塞任务推进**。
- 单条 `meta.json` 损坏只在索引里跳过或降级该条，不影响整表；索引时间列用 UTC（与事实日志同源）。
- `index.md` 只链 `output.md`，有评审报告的行带 `·review` 文本标记；评审正文由提示词「待修复清单」段引导，不靠索引链接。
- **清理边界**：删线程（`thread.removed`，含删掉线程最后一个任务连带删线程）会清理 `<artifacts>/threads/<threadId>/`；
  只删线程内部分任务（保留线程）不删对应 run 目录（审计材料保留，可手工清理）。崩溃对账收尾（未经 `run.receipt`）不补归档，其 `prompt.md` 与库内帧仍在。

## 5. 排查用法（PowerShell）

```powershell
$root = "$HOME\.workbench\artifacts\threads"
notepad "$root\<threadId>\index.md"                       # 按阶段找轮次，点 output.md 看正文
notepad "$root\<threadId>\runs\<runId>\prompt.md"         # 看本轮实际提示词
Get-Content "$root\<threadId>\runs\<runId>\transcript.jsonl" |
  ForEach-Object { $_ | ConvertFrom-Json } | Where-Object type -eq 'tool_call'
```
