import type { ReactElement } from 'react'
import type { WorkflowTier } from '@workbench/protocol/entities'
import type { StageMetric } from '@workbench/protocol/views'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { cn } from '@workbench/client-ui-kit/cn'
import { useKernelView } from '@workbench/client-shell/useKernelView'

/** 档位用完整名称：指标表是给人看的，「快 / 标 / 全」像内部代号 */
const TIER_LABEL: Record<WorkflowTier, string> = { quick: '快速', standard: '标准', full: '完整' }

function tierLine(stage: StageMetric): string {
  return stage.byTier
    .filter((entry) => entry.runs > 0)
    .map((entry) => `${TIER_LABEL[entry.tier]} ${entry.runs}`)
    .join(' · ')
}

/** 指标表头：术语带一句解释，手机/读屏也能通过聚焦打开 Tooltip */
function MetricHead({
  label,
  hint,
  className,
}: {
  label: string
  hint: string
  className: string
}): ReactElement {
  return (
    <th className={cn('py-1.5 font-normal whitespace-nowrap', className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="cursor-help underline decoration-dotted underline-offset-2">
            {label}
          </span>
        </TooltipTrigger>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
    </th>
  )
}

export interface StageMetricsProps {
  /** 新建草稿还没落库：没有可查的阶段数据 */
  workflowId: string | null
}

/** 未选中阶段时的属性面板内容：只读展示该工作流的阶段指标 */
export function StageMetrics({ workflowId }: StageMetricsProps): ReactElement {
  const metrics = useKernelView(
    'workflow.stage-metrics',
    workflowId === null ? null : { workflowId },
  )
  const measured = (metrics?.stages ?? []).filter(
    (stage) => stage.runs > 0 || stage.asks > 0 || stage.humanComments > 0,
  )

  return (
    <section aria-label="阶段指标" className="rounded-xl border border-border">
      <div className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-2">
        <h3 className="text-base font-semibold text-foreground">阶段指标</h3>
        <p className="text-xs text-faint-foreground">累计值</p>
      </div>
      {measured.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-faint-foreground">还没有阶段指标</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-faint-foreground">
              <th className="px-4 py-1.5 font-normal whitespace-nowrap">阶段</th>
              <MetricHead
                label="运行轮次"
                hint="每个阶段跑过的轮次；小字是按档位（快速 / 标准 / 完整）拆分的数量"
                className="px-2 text-right"
              />
              <MetricHead
                label="验收结果"
                hint="验收通过 / 未通过的轮次数量；没走过验收显示 —"
                className="px-2 text-right"
              />
              <MetricHead
                label="重试后放行"
                hint="重试到上限后仍放行并留痕的次数"
                className="px-2 text-right"
              />
              <MetricHead
                label="向你提问"
                hint="执行中向你提问的次数"
                className="px-2 text-right"
              />
              <MetricHead
                label="你的评审意见"
                hint="你在评审里写下意见的条数"
                className="px-4 text-right"
              />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {measured.map((stage) => (
              <tr key={stage.stageId} className="text-foreground">
                <td className="px-4 py-1.5 whitespace-nowrap">{stage.stageName}</td>
                <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                  {stage.runs}
                  {/* 按档拆行：样本分布能看出档位过滤是否设错 */}
                  {tierLine(stage) !== '' && (
                    <span className="block font-normal whitespace-nowrap text-faint-foreground">
                      {tierLine(stage)}
                    </span>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                  {stage.verdicts.pass + stage.verdicts.fail === 0
                    ? '—'
                    : `通过 ${stage.verdicts.pass} · 未通过 ${stage.verdicts.fail}`}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{stage.degraded}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{stage.asks}</td>
                <td className="px-4 py-1.5 text-right tabular-nums">{stage.humanComments}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
