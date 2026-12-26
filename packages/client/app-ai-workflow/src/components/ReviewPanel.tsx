import { useId, useState, type ReactElement } from 'react'
import { ChevronsDownIcon, ChevronsUpIcon } from 'lucide-react'
import type { WorkflowStage } from '@workbench/protocol/entities'
import {
  isBlockingSeverity,
  type ReviewFinding,
  type ReviewReport,
} from '@workbench/protocol/review'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { badgeCls } from '@workbench/client-ui-kit/panel'
import { FormError } from '@workbench/client-ui-kit/form-error'

const SEVERITY_LABEL: Record<ReviewFinding['severity'], string> = {
  blocker: '阻断',
  high: '高',
  medium: '中',
  low: '低',
}

const STATUS_LABEL: Record<ReviewFinding['status'], string> = {
  open: '待处理',
  addressed: '已修',
  rejected: '不改',
  deferred: '延后',
}

const VERDICT_LABEL: Record<'pass' | 'fail', string> = {
  pass: '通过',
  fail: '未通过',
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export interface ReviewPanelProps {
  reports: ReviewReport[]
  /** 所属工作流的阶段表：用来在标题行标出报告来自哪个阶段 */
  stages?: readonly WorkflowStage[]
  onExport: (reportId: string) => Promise<string>
}

/**
 * 评审结论面板（M14 的 S5）：任务详情里把「这份任务被评过什么」摆出来。
 *
 * 只读投影：判定、判定证据、待改清单与逐条状态都在这里。清单正文在 `<userData>/artifacts`
 * （应用数据，不进仓库），需要进仓库时人点「写入工作区文档」→ 宿主写到 `<工作区>/docs/reviews/`。
 * 最新一版默认折叠，展开后显示判定证据与待改清单；历史版本只给一行计数。
 * 「待处理」只统计 open 的阻断项（blocker/high）；medium/low 归「建议」，只留痕不拦推进。
 */
export function ReviewPanel({ reports, stages = [], onExport }: ReviewPanelProps): ReactElement {
  const latest = reports[reports.length - 1]
  if (latest === undefined) {
    return (
      <section aria-label="评审结论" className="flex flex-col gap-2">
        <h3 className="text-base font-semibold text-foreground">评审结论</h3>
        <p className="rounded-xl border border-dashed border-border bg-muted/30 px-3 py-2 text-sm text-faint-foreground">
          暂无评审结论。
        </p>
      </section>
    )
  }
  const stageName = stages.find((stage) => stage.id === latest.stageId)?.name
  return (
    <ReviewPanelContent
      key={latest.id}
      latest={latest}
      stageName={stageName}
      historyCount={reports.length - 1}
      onExport={onExport}
    />
  )
}

function ReviewPanelContent({
  latest,
  stageName,
  historyCount,
  onExport,
}: {
  latest: ReviewReport
  stageName: string | undefined
  historyCount: number
  onExport: (reportId: string) => Promise<string>
}): ReactElement {
  const [busy, setBusy] = useState(false)
  const [path, setPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const contentId = useId()
  const blockingOpen = latest.findings.filter(
    (finding) => finding.status === 'open' && isBlockingSeverity(finding.severity),
  ).length
  const advisoryOpen = latest.findings.filter(
    (finding) => finding.status === 'open' && !isBlockingSeverity(finding.severity),
  ).length
  const toggleLabel = expanded ? '收起评审结论' : '展开评审结论'
  const verdictText = latest.verdict === null ? '无判定' : VERDICT_LABEL[latest.verdict]
  const verdictCls =
    latest.verdict === 'fail'
      ? 'text-warning'
      : latest.verdict === 'pass'
        ? 'text-success'
        : 'text-muted-foreground'
  const exportHint = `将${stageName === undefined ? '' : `「${stageName}」`}第 ${latest.rev} 版评审结论（${verdictText}）写入所属工作区的 docs/reviews/，不会自动提交 Git。`

  const exportDoc = (): void => {
    setBusy(true)
    setError(null)
    setPath(null)
    void onExport(latest.id)
      .then((target) => setPath(target))
      .catch((e: unknown) => setError(errMsg(e)))
      .finally(() => setBusy(false))
  }

  return (
    <section aria-label="评审结论" className="flex flex-col gap-3">
      <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
        评审结论
        {stageName !== undefined && <span className={badgeCls}>{stageName}</span>}
        <span className={badgeCls}>第 {latest.rev} 版</span>
        <span className={`rounded-sm px-1.5 py-0.5 text-xs ${verdictCls}`}>{verdictText}</span>
        {blockingOpen > 0 && <span className={badgeCls}>待处理 {blockingOpen}</span>}
        {advisoryOpen > 0 && (
          <span className="text-xs text-faint-foreground">建议 {advisoryOpen}</span>
        )}
        {historyCount > 0 && (
          <span className="text-xs text-faint-foreground">
            仅显示最新版（历史 {historyCount} 版）
          </span>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="ml-auto"
              aria-label={toggleLabel}
              aria-expanded={expanded}
              aria-controls={expanded ? contentId : undefined}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? (
                <ChevronsUpIcon className="size-4" aria-hidden="true" />
              ) : (
                <ChevronsDownIcon className="size-4" aria-hidden="true" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{toggleLabel}</TooltipContent>
        </Tooltip>
      </h3>

      {expanded && (
        <div id={contentId} className="flex flex-col gap-3">
          {latest.checks.length > 0 && (
            <ul aria-label="判定证据" className="flex flex-col gap-1">
              {latest.checks.map((check) => (
                <li
                  key={`${check.cmd}-${check.exitCode}`}
                  className="text-xs text-muted-foreground"
                >
                  <code className="rounded-sm bg-accent px-1 py-0.5">{check.cmd}</code> → 退出码{' '}
                  <span className={check.exitCode === 0 ? 'text-success' : 'text-warning'}>
                    {check.exitCode}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {latest.findings.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border bg-muted/30 px-3 py-2 text-sm text-faint-foreground">
              没有待改条目。
            </p>
          ) : (
            <ul aria-label="待改清单" className="flex flex-col gap-1.5">
              {latest.findings.map((finding) => (
                <li key={finding.id} className="flex flex-col gap-1 rounded-lg bg-accent px-3 py-2">
                  <div className="flex items-center gap-2 text-sm text-foreground">
                    <span className="shrink-0 font-medium">{finding.key}</span>
                    <span
                      className={
                        finding.severity === 'blocker' || finding.severity === 'high'
                          ? 'shrink-0 rounded-sm bg-warning/15 px-1.5 py-0.5 text-xs text-warning'
                          : 'shrink-0 rounded-sm bg-accent px-1.5 py-0.5 text-xs text-muted-foreground'
                      }
                    >
                      {SEVERITY_LABEL[finding.severity]}
                    </span>
                    {finding.location !== null && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <code className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                            {finding.location}
                          </code>
                        </TooltipTrigger>
                        <TooltipContent>{finding.location}</TooltipContent>
                      </Tooltip>
                    )}
                    <span
                      className={
                        finding.status === 'open'
                          ? 'shrink-0 rounded-sm bg-warning/15 px-1.5 py-0.5 text-xs text-warning'
                          : 'shrink-0 rounded-sm bg-success/15 px-1.5 py-0.5 text-xs text-success'
                      }
                    >
                      {STATUS_LABEL[finding.status]}
                    </span>
                  </div>
                  <p className="text-sm text-foreground">{finding.claim}</p>
                  <p className="text-xs text-muted-foreground">验收：{finding.requiredAction}</p>
                  {finding.note !== null && (
                    <p className="text-xs text-muted-foreground">说明：{finding.note}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-border/70 pt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={exportDoc}>
            {busy ? '正在写入…' : '写入工作区文档'}
          </Button>
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">{exportHint}</p>
        </div>
        {path !== null && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="min-w-0 self-start truncate text-xs text-muted-foreground">
                已写入 {path}
              </span>
            </TooltipTrigger>
            <TooltipContent>{path}</TooltipContent>
          </Tooltip>
        )}
      </div>
      <FormError message={error} />
    </section>
  )
}
