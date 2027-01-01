---
type: adr
status: active
---

# ADR：等 CI 走独立脚本阶段并用 later 复查

> Superseded by: [ADR：代码交付后段收敛为单脚本阶段「合代码」](./ADR-merge-delivery-single-stage.md)
> （「独立脚本阶段」编排被取代；`later` 复查、CI 判定与合并复核口径保留）。

> 决策日期 2027-01-01。相关：代码交付工作流「提PR → 等CI → 确认合并 → 合并」。

## 背景

PR/MR 建好后线上 CI 通常要跑几分钟到几十分钟，期间不能直接发合并确认。可选做法各有代价：
智能体阶段用 `schedule_recheck` 轮询每轮烧一次模型；脚本阻塞等待会长期占用脚本并发位，重启即中断；
宿主后台轮询并回流事件要给内核新增等待与输入语义。内核现有 `later` 回执会把 run 按 `notBefore`
重新入队且持久化，不占并发位，重启不丢。

## 决策

- 「等CI」是独立脚本阶段：连接器命令查询 CI 状态；未出结论时脚本回执 `later` 定时复查；
  通过或无 CI 走 `done` 进「确认合并」；失败或等待超时由脚本直接发带选项去向的失败卡，不另起智能体阶段。
- CI 判定：平台配置了必过检查 / 必须流水线成功时只看必过项；没有配置保护或读不到保护规则时把 PR 上出现的
  全部检查当门槛，任一失败即失败。给平台挂载检查的宽限期后仍无任何检查才算无 CI；GitLab 以 `head_pipeline` 为准。
- 轮询间隔、宽限期、总等待上限、超时与分支更新（head SHA 变化重置）的数值写进对应 SPEC。
- 确认合并前与实际调合并 API 前各复核一次：CI 仍绿、head SHA 未变、平台报告可合并。

## 替代方案

| 方案                               | 为什么没选                                             |
| ---------------------------------- | ------------------------------------------------------ |
| 智能体阶段 `schedule_recheck` 轮询 | 每轮一次模型调用，等待越久烧得越多，任务长期显示执行中 |
| 脚本进程阻塞等待                   | 占脚本并发位，宿主重启即中断，超时靠进程计时器         |
| 宿主后台轮询并回流事件             | 不必占阶段槽位，但要给内核新增等待/输入语义，改动最大  |
| 平台 Webhook 推送到本机            | 个人本机没有公网可达地址，需要额外隧道设施             |

## 后果

- 等待期间任务有 `queued`（`notBefore` 在未来）的 run，显示「执行中」但不占模型与并发位。
- 每轮复查产生一条很短的脚本 run 记录。
- 失败卡与确认卡的内容由阶段各自产生：脚本发结构化失败卡，智能体发带评审/验收摘要的确认卡。

## 强制手段

- `tests/kernel/decide.card.test.ts`：`later` 复查回队、`ask` 优先于 `later`、脚本轮 `later` 保留原 prompt 且不续接。
- `tests/host/code-host-ci-wait.test.ts`、`tests/host/code-host-ci-wait-e2e.test.ts`：必过/全量检查、宽限期无 CI、超时、head 变化重置。
- `tests/host/code-host-ci-status.test.ts`：CI 状态查询与检查归一。
- `tests/host/code-host-merge-guard.test.ts`、`tests/host/code-host-ci-merge-e2e.test.ts`：合并前复核 CI 与 head SHA。
- `tests/host/code-host-workflow-e2e.test.ts`：假 GitHub 与假 GitLab 走通「等CI → 确认合并 → 合并 → 已完成」。
