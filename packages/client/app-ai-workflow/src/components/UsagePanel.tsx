import { useMemo, useState, type ReactElement } from 'react'
import { ChartColumnIcon } from 'lucide-react'
import type { UsageAgentRow, UsageDailyRow } from '@workbench/protocol/views'
import { useKernelView, useKernelViewState } from '@workbench/client-shell/useKernelView'
import { Panel } from '@workbench/client-ui-kit/panel'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'

const DAYS = 7

const EMPTY_AGENT_ROWS: UsageAgentRow[] = []

const numberFormat = new Intl.NumberFormat('zh-CN')

const tokenTotal = (row: UsageDailyRow | UsageAgentRow): number =>
  row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens

const shareOf = (part: number, total: number): number =>
  total === 0 ? 0 : Math.round((part / total) * 100)

interface UsagePanelProps {
  /** 时间源；测试注入固定时刻。窗口时刻只取一次，避免每次渲染都换参数重订阅。 */
  now?: () => string
}

export function UsagePanel({ now }: UsagePanelProps = {}): ReactElement {
  const [at] = useState<string>(() => (now ?? (() => new Date().toISOString()))())
  const params = useMemo(() => ({ days: DAYS, now: at }), [at])

  const dailyState = useKernelViewState('usage.daily', params)
  const byAgent = useKernelView('usage.byAgent', params) ?? EMPTY_AGENT_ROWS
  const agents = useKernelView('agents.all') ?? []
  const daily = dailyState.data ?? []

  const rounds = daily.reduce((sum, row) => sum + row.rounds, 0)
  const tokens = daily.reduce((sum, row) => sum + tokenTotal(row), 0)
  const inputTokens = daily.reduce((sum, row) => sum + row.inputTokens, 0)
  const outputTokens = daily.reduce((sum, row) => sum + row.outputTokens, 0)
  const cacheTokens = daily.reduce(
    (sum, row) => sum + row.cacheReadTokens + row.cacheWriteTokens,
    0,
  )
  const maxDayTokens = daily.reduce((max, row) => Math.max(max, tokenTotal(row)), 0)
  const agentTokens = byAgent.reduce((sum, row) => sum + tokenTotal(row), 0)
  const nameOf = (agentId: string | null): string =>
    agentId === null
      ? '未指定智能体'
      : (agents.find((agent) => agent.id === agentId)?.name ?? agentId)

  const loading = dailyState.loading && dailyState.error === null

  return (
    <Panel className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-medium text-foreground">近 {DAYS} 天</h3>
      </div>

      {dailyState.error !== null && (
        <p className="text-sm text-destructive" role="alert">
          用量读取失败：{dailyState.error}
        </p>
      )}

      {loading && <p className="text-sm text-muted-foreground">读取中…</p>}

      {!dailyState.loading && dailyState.error === null && rounds === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-8 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-accent text-muted-foreground">
            <ChartColumnIcon className="size-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-foreground">还没有已结束的轮次。</p>
          <p className="text-xs text-faint-foreground">
            有任务运行结束后，这里会按天显示轮次与 tokens 用量。
          </p>
        </div>
      )}

      {!dailyState.loading && dailyState.error === null && rounds > 0 && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Kpi label="轮次" value={numberFormat.format(rounds)} sub="已结束的轮次" />
            <Kpi
              label="tokens"
              value={numberFormat.format(tokens)}
              sub={`输入 ${numberFormat.format(inputTokens)} · 输出 ${numberFormat.format(outputTokens)} · 缓存 ${numberFormat.format(cacheTokens)}`}
            />
          </div>

          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <section
              aria-label="每日 tokens"
              className="flex flex-col gap-3 rounded-xl border border-border p-3"
            >
              <h4 className="text-sm font-medium text-foreground">每日 tokens</h4>
              <div
                className="flex h-36 w-full items-end gap-2"
                role="img"
                aria-label="每日 tokens 柱状图"
              >
                {daily.map((row) => (
                  <div
                    key={row.date}
                    className="flex h-full min-w-0 flex-1 flex-col items-center gap-1"
                  >
                    <div className="relative min-h-0 w-full flex-1" data-slot="usage-bar-plot">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <div
                            className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-10 rounded-t-md bg-primary/70"
                            data-slot="usage-bar"
                            style={{
                              height: `${shareOf(tokenTotal(row), maxDayTokens)}%`,
                            }}
                          />
                        </TooltipTrigger>
                        <TooltipContent>
                          {row.date} · {numberFormat.format(tokenTotal(row))} tokens
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <span className="shrink-0 text-xs text-faint-foreground tabular-nums">
                      {row.date.slice(5)}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section
              aria-label="按智能体"
              className="flex flex-col gap-3 rounded-xl border border-border p-3"
            >
              <h4 className="text-sm font-medium text-foreground">按智能体</h4>
              <ul className="flex flex-col gap-3">
                {byAgent.map((row) => (
                  <li key={row.agentId ?? 'none'} className="flex flex-col gap-1">
                    <div className="flex items-baseline gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate text-foreground">
                        {nameOf(row.agentId)}
                      </span>
                      <span className="shrink-0 text-xs text-faint-foreground tabular-nums">
                        {numberFormat.format(tokenTotal(row))} tokens
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${shareOf(tokenTotal(row), agentTokens)}%` }}
                      />
                    </div>
                    <div className="flex items-baseline gap-2 text-xs text-faint-foreground tabular-nums">
                      <span>{row.rounds} 轮</span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </Panel>
  )
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg bg-muted px-3 py-2">
      <span className="text-xs text-faint-foreground">{label}</span>
      <span className="text-lg font-medium text-foreground tabular-nums">{value}</span>
      <span className="truncate text-xs text-faint-foreground">{sub}</span>
    </div>
  )
}
