import type { ReactElement } from 'react'
import { UserRoundCheckIcon } from 'lucide-react'
import type { Run } from '@workbench/protocol/entities'
import { isBlockingSeverity, type ReviewReport } from '@workbench/protocol/review'
import { cn } from '@workbench/client-ui-kit/cn'
import { Badge } from '@workbench/client-ui-kit/badge'
import { formatDuration } from '../model/display'
import { runOutcome, sortRuns, type StageRef } from './TaskActivity'

export interface TaskSummaryProps {
  runs: Run[]
  reports: ReviewReport[]
  stages: ReadonlyArray<StageRef>
  executing: boolean
  /** 未结束且停在 user 阶段：等用户拍板 */
  waitingUser: boolean
}

const VERDICT_LABEL = { pass: '通过', fail: '未通过' } as const

/**
 * 任务详情顶部摘要：把「成了没 / 评了没 / 要不要我处理」提到首屏，
 * 明细仍在下方评审结论与执行记录里，这里只给一行结论，不重复清单。
 */
export function TaskSummary({
  runs,
  reports,
  stages,
  executing,
  waitingUser,
}: TaskSummaryProps): ReactElement {
  const sorted = sortRuns(runs)
  const latestRun = sorted.at(-1)
  const latestOutcome =
    latestRun === undefined
      ? null
      : runOutcome(
          latestRun,
          stages.find((stage) => stage.id === latestRun.stageId),
          reports,
        )
  const latestReport = reports.at(-1)
  /** 闸门轮已按评审结论出徽标时，不再在评审区重复同一个判定 */
  const verdictRedundant =
    latestRun !== undefined &&
    latestOutcome !== null &&
    latestOutcome.gate &&
    latestOutcome.verdict !== null &&
    latestReport !== undefined &&
    latestReport.runId === latestRun.id &&
    latestReport.verdict === latestOutcome.verdict
  const blockingOpen =
    latestReport === undefined
      ? 0
      : latestReport.findings.filter(
          (finding) => finding.status === 'open' && isBlockingSeverity(finding.severity),
        ).length

  return (
    <section
      aria-label="任务摘要"
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg bg-muted px-4 py-2.5 text-xs text-muted-foreground"
    >
      {executing && (
        <span className="inline-flex items-center gap-1.5 text-brand">
          <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />
          正在执行
        </span>
      )}
      {!executing && waitingUser && (
        <span className="inline-flex items-center gap-1.5 text-warning">
          <UserRoundCheckIcon className="size-3 translate-y-px" aria-hidden="true" />
          等你处理
        </span>
      )}
      {latestRun === undefined ? (
        <span>还没有执行记录</span>
      ) : (
        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span>最近一轮</span>
          <span className="text-faint-foreground tabular-nums">第 {sorted.length} 轮</span>
          {latestOutcome !== null && (
            <Badge tone={latestOutcome.tone}>
              {latestOutcome.gate ? `评审${latestOutcome.label}` : latestOutcome.label}
            </Badge>
          )}
          {latestRun.durationMs !== null && (
            <span className="tabular-nums">执行 {formatDuration(latestRun.durationMs)}</span>
          )}
        </span>
      )}
      {latestReport !== undefined && (!verdictRedundant || blockingOpen > 0) && (
        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span>评审结论</span>
          {!verdictRedundant &&
            (latestReport.verdict === null ? (
              <span className="text-muted-foreground">无判定</span>
            ) : (
              <span
                className={cn(
                  'rounded-sm px-1.5 py-0.5',
                  latestReport.verdict === 'fail' ? 'text-warning' : 'text-success',
                )}
              >
                {VERDICT_LABEL[latestReport.verdict]}
              </span>
            ))}
          {blockingOpen > 0 && (
            <span className="text-warning tabular-nums">待处理 {blockingOpen}</span>
          )}
        </span>
      )}
    </section>
  )
}
