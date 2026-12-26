import { useId, useState, type ReactElement } from 'react'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  ChevronsDownIcon,
  ChevronsUpIcon,
  InfoIcon,
} from 'lucide-react'
import type {
  GateCheck,
  Run,
  RunErrorCode,
  RunEvent,
  RunStatus,
  RunUsage,
  WorkflowStage,
} from '@workbench/protocol/entities'
import { permissionModeOfAccess } from '@workbench/protocol/entities'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { ReviewReport } from '@workbench/protocol/review'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { Badge, type BadgeTone } from '@workbench/client-ui-kit/badge'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { cn } from '@workbench/client-ui-kit/cn'
import { Markdown } from '@workbench/client-ui-kit/markdown'
import { formatLocalDateTime } from '@workbench/client-ui-kit/time'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { formatDuration } from '../model/display'
import { PERMISSION_LABEL } from './AgentDialog'

const TOOL_TEXT_MAX = 120

/** 正文缩略上限：最多 6 行（多阶段任务每阶段一轮 run，全文会把整页冲垮） */
export const SUMMARY_MAX_LINES = 6

export const SUMMARY_MAX_CHARS = 400

export const STATUS_LABEL: Record<RunStatus, string> = {
  queued: '排队中',
  running: '运行中',
  waiting: '等待回答',
  succeeded: '成功',
  failed: '失败',
  cancelled: '已取消',
}

const STATUS_BADGE_TONE: Record<RunStatus, BadgeTone> = {
  queued: 'info',
  running: 'info',
  waiting: 'info',
  succeeded: 'success',
  failed: 'danger',
  cancelled: 'neutral',
}

const ERROR_CODE_LABEL: Record<RunErrorCode, string> = {
  spawn_failed: '命令启动失败',
  exit_nonzero: '非零退出',
  timeout: '超时',
  cancelled: '已取消',
  protocol_error: '协议错误',
  no_result: '没有终态结果',
  runtime_missing: '运行时不存在',
  runtime_disabled: '运行时已停用',
  executor_lost: '执行器失联',
  run_failed: '执行失败',
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function BodyText({ text, markdown }: { text: string; markdown: boolean }): ReactElement {
  if (markdown) return <Markdown source={text} className="text-muted-foreground" />
  return <p className="text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">{text}</p>
}

function RunEventLine({
  event,
  markdown,
}: {
  event: RunEvent
  markdown: boolean
}): ReactElement | null {
  switch (event.type) {
    case 'text':
      return <BodyText text={event.text ?? ''} markdown={markdown} />
    case 'thinking':
      return (
        <p className="text-xs wrap-anywhere whitespace-pre-wrap text-faint-foreground italic">
          {event.text}
        </p>
      )
    case 'tool_call':
      return (
        <p className="rounded-md bg-muted px-2 py-1 font-mono text-xs wrap-anywhere text-muted-foreground">
          {['工具调用：' + (event.tool ?? '未知工具'), truncate(event.input ?? '', TOOL_TEXT_MAX)]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )
    case 'tool_result':
      return (
        <p
          className={cn(
            'rounded-md bg-muted px-2 py-1 font-mono text-xs wrap-anywhere text-muted-foreground',
            event.isError === true && 'text-destructive',
          )}
        >
          {['工具结果：' + (event.tool ?? '未知工具'), truncate(event.output ?? '', TOOL_TEXT_MAX)]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )
    default:
      return null
  }
}

function UsageLine({ usage }: { usage: RunUsage }): ReactElement {
  return (
    <span className="tabular-nums">
      输入 {usage.inputTokens} / 输出 {usage.outputTokens} tokens
    </span>
  )
}

const isProcessEvent = (event: RunEvent): boolean =>
  event.type === 'thinking' || event.type === 'tool_call' || event.type === 'tool_result'

function summarizeBody(text: string): string {
  const head = text.split('\n').slice(0, SUMMARY_MAX_LINES).join('\n')
  return head.length > SUMMARY_MAX_CHARS ? head.slice(0, SUMMARY_MAX_CHARS) : head
}

function ProcessFold({ process }: { process: RunEvent[] }): ReactElement {
  return (
    <details className="rounded-lg bg-muted/60 px-2.5 py-1.5">
      <summary className="cursor-pointer text-xs text-faint-foreground select-none">
        过程 · {process.length} 条（思考 / 工具调用与结果）
      </summary>
      <div className="mt-1.5 flex flex-col gap-1.5">
        {process.map((event) => (
          <RunEventLine key={event.seq} event={event} markdown={false} />
        ))}
      </div>
    </details>
  )
}

function ContentToggle({
  expandLabel,
  expanded,
  contentId,
  onToggle,
}: {
  expandLabel: string
  expanded: boolean
  contentId: string
  onToggle: () => void
}): ReactElement {
  const label = expanded ? '收起' : expandLabel
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="self-center"
          aria-label={label}
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={onToggle}
        >
          {expanded ? (
            <ChevronsUpIcon className="size-4" aria-hidden="true" />
          ) : (
            <ChevronsDownIcon className="size-4" aria-hidden="true" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function RunEvents({ run }: { run: Run }): ReactElement | null {
  const state = useKernelViewState('run.events', { runId: run.id })
  const [expanded, setExpanded] = useState(false)
  const contentId = useId()
  const events = state.data ?? []
  const markdown = run.agentId !== null

  if (state.error !== null) {
    return <FormError message={`事件流加载失败：${state.error}`} className="mt-2" />
  }
  if (events.length > 0) {
    const body = events.filter((event) => !isProcessEvent(event))
    const process = events.filter(isProcessEvent)
    const bodyText = body
      .filter((event) => event.type === 'text')
      .map((event) => event.text ?? '')
      .join('\n')

    if (bodyText === '') {
      return process.length === 0 ? null : (
        <div className="mt-2 flex flex-col gap-1.5">
          <ProcessFold process={process} />
        </div>
      )
    }

    const summary = summarizeBody(bodyText)
    // 尾随换行 / 空白不构成可展开内容，否则点开看不到任何新增文本
    const hidden = bodyText.trimEnd() !== summary.trimEnd() || process.length > 0
    const expandLabel = `展开全部（约 ${bodyText.length} 字）`

    if (!hidden) {
      return (
        <div className="mt-2 flex flex-col gap-1">
          <div id={contentId} className="min-w-0">
            <BodyText text={summary} markdown={markdown} />
          </div>
        </div>
      )
    }

    if (!expanded) {
      return (
        <div className="mt-2 flex flex-col gap-1">
          <div id={contentId} className="min-w-0">
            <BodyText text={summary} markdown={markdown} />
          </div>
          <ContentToggle
            expandLabel={expandLabel}
            expanded={false}
            contentId={contentId}
            onToggle={() => setExpanded(true)}
          />
        </div>
      )
    }

    return (
      <div className="mt-2 flex flex-col gap-1">
        <div id={contentId} className="flex flex-col gap-1.5">
          {body.map((event) => (
            <RunEventLine key={event.seq} event={event} markdown={markdown} />
          ))}
          {process.length > 0 && <ProcessFold process={process} />}
        </div>
        <ContentToggle
          expandLabel={expandLabel}
          expanded
          contentId={contentId}
          onToggle={() => setExpanded(false)}
        />
      </div>
    )
  }
  if (run.output === '') return null
  if (markdown) {
    return (
      <div className="mt-2 max-h-40 overflow-auto rounded-lg bg-muted p-2.5">
        <Markdown source={run.output} className="text-muted-foreground" />
      </div>
    )
  }
  return (
    <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-muted p-2.5 text-xs whitespace-pre-wrap text-muted-foreground">
      {run.output}
    </pre>
  )
}

/** 提权结果 → 中文标签；未知值原样显示（会话日志是外部数据，不锁词表） */
const APPROVAL_LABEL: Record<string, string> = {
  'allowed-once': '已自动放行',
  rejected: '已拒绝',
  cancelled: '已取消',
  unavailable: '无人应答',
}

/** 提权记录只读展示 run 的真实授权，让自动放行可复核；无记录时不占版面 */
function RunApprovals({ runId }: { runId: string }): ReactElement | null {
  const state = useKernelViewState('run.approvals', { runId })
  const approvals = state.data ?? []
  if (approvals.length === 0) return null

  return (
    <ul aria-label="提权记录" className="mt-2 flex flex-col gap-1">
      {approvals.map((item) => (
        <li
          key={item.id}
          className="rounded-md border border-warning/20 bg-warning/[0.06] px-2 py-1 text-sm text-warning"
        >
          <span className="font-medium">提权 · {item.tool === '' ? '未知工具' : item.tool}</span>
          <span className="ml-1.5 text-faint-foreground">
            {item.outcome === null ? '未落定' : (APPROVAL_LABEL[item.outcome] ?? item.outcome)}
          </span>
          {item.reason !== '' && (
            <span className="mt-0.5 block text-faint-foreground">{item.reason}</span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** 判定证据逐步展示标签、退出码与对应验收，便于定位哪一步没过 */
function RunChecks({ checks }: { checks: readonly GateCheck[] }): ReactElement | null {
  if (checks.length === 0) return null
  return (
    <ul aria-label="判定证据" className="mt-2 flex flex-col gap-1">
      {checks.map((check, index) => (
        <li
          key={`${index}:${check.cmd}`}
          className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border border-border bg-muted px-2 py-1 text-sm"
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 rounded-full',
              check.exitCode === 0 ? 'bg-success' : 'bg-destructive',
            )}
          />
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{check.cmd}</span>
          <span
            className={cn(
              'tabular-nums',
              check.exitCode === 0 ? 'text-success' : 'text-destructive',
            )}
          >
            退出码 {check.exitCode}
          </span>
          {check.acceptance !== undefined && (
            <span className="text-xs text-faint-foreground tabular-nums">
              第 {check.acceptance} 条验收
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

export type StageRef = {
  id: string
  name: string
  entryMode?: WorkflowStage['entryMode']
  judge?: WorkflowStage['judge']
  acceptance?: WorkflowStage['acceptance']
}

export interface RunOutcome {
  label: string
  tone: BadgeTone
  /** 闸门阶段按业务结论显示（通过 / 未通过），非闸门阶段按执行状态显示 */
  gate: boolean
  verdict: 'pass' | 'fail' | null
}

/** 执行器跑完不等于闸门通过：闸门阶段按退出码 / 回执给出业务结论，避免「成功后退回」的误读。 */
export function runOutcome(
  run: Run,
  stage: StageRef | undefined,
  reports: readonly ReviewReport[] = [],
): RunOutcome {
  if (run.status !== 'succeeded' || stage?.judge == null) {
    return {
      label: STATUS_LABEL[run.status],
      tone: STATUS_BADGE_TONE[run.status],
      gate: false,
      verdict: null,
    }
  }
  if (stage.entryMode === 'script') {
    const checks = run.checks ?? []
    if (run.exitCode === null) {
      return { label: '未判定', tone: 'neutral', gate: true, verdict: null }
    }
    if (run.exitCode !== 0 || checks.some((check) => check.exitCode !== 0)) {
      return { label: '未通过', tone: 'danger', gate: true, verdict: 'fail' }
    }
    const covered = new Set(
      checks.map((check) => check.acceptance).filter((no): no is number => no !== undefined),
    )
    const uncovered = (stage.acceptance ?? []).some((_, index) => !covered.has(index + 1))
    return uncovered
      ? { label: '未判定', tone: 'neutral', gate: true, verdict: null }
      : { label: '通过', tone: 'success', gate: true, verdict: 'pass' }
  }
  const report = reports.find((item) => item.runId === run.id)
  if (report === undefined || report.verdict === null) {
    return { label: '未判定', tone: 'neutral', gate: true, verdict: null }
  }
  return report.verdict === 'pass'
    ? { label: '通过', tone: 'success', gate: true, verdict: 'pass' }
    : { label: '未通过', tone: 'danger', gate: true, verdict: 'fail' }
}

function stageLabelOf(stages: ReadonlyArray<StageRef>, stageId: string | null): string {
  if (stageId === null) return '未知阶段'
  return stages.find((item) => item.id === stageId)?.name ?? '未知阶段'
}

function RunBlock({
  run,
  turn,
  stages,
  reports,
  nextStageId,
  defaultOpen,
  collapsible,
}: {
  run: Run
  /** 同任务内 run 的序号（1 基，按 createdAt；IPC Run 没有 turn 字段，轮次由活动流算） */
  turn: number
  stages: ReadonlyArray<StageRef>
  reports: readonly ReviewReport[]
  /** 闸门未通过后去往的阶段（下一轮或任务当前阶段）；未流转为 null */
  nextStageId: string | null
  /** 最新一轮默认展开；更早轮次默认折叠为一行摘要，避免历史输出把当前结果顶出首屏 */
  defaultOpen: boolean
  /** 只有一轮时不给收起入口，保持活动流安静 */
  collapsible: boolean
}): ReactElement {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const detailsId = useId()
  const [open, setOpen] = useState(defaultOpen)
  const bodyId = useId()
  const showBody = !collapsible || open
  const stage = stages.find((item) => item.id === run.stageId)
  const outcome = runOutcome(run, stage, reports)
  const returnStageName =
    outcome.gate &&
    outcome.verdict === 'fail' &&
    nextStageId !== null &&
    nextStageId !== run.stageId
      ? stageLabelOf(stages, nextStageId)
      : null
  /** 墙钟含排队与重排；durationMs 只是最后一轮自报耗时，两者不能互推 */
  const wallMs = run.endedAt === null ? null : Date.parse(run.endedAt) - Date.parse(run.createdAt)
  const idleMs =
    wallMs !== null && run.durationMs !== null ? Math.max(0, wallMs - run.durationMs) : null
  const details: Array<[string, string]> = [
    ['权限', PERMISSION_LABEL[permissionModeOfAccess(run.access)]],
    ...(wallMs !== null ? [['墙钟', formatDuration(wallMs)] as [string, string]] : []),
    ...(run.durationMs !== null
      ? [['执行', formatDuration(run.durationMs)] as [string, string]]
      : []),
    ...(idleMs !== null && idleMs >= 1_000
      ? [['等待/重排', formatDuration(idleMs)] as [string, string]]
      : []),
    ...(run.exitCode !== null ? [['退出码', String(run.exitCode)] as [string, string]] : []),
  ]
  return (
    <div className="rounded-xl border border-border/70 bg-card bg-linear-to-b from-highlight/[0.04] to-transparent px-4 py-3">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-xs text-faint-foreground tabular-nums">第 {turn} 轮</span>
            <span className="text-sm font-medium text-foreground">
              {stageLabelOf(stages, run.stageId)}
            </span>
            <Badge tone={outcome.tone}>{outcome.label}</Badge>
            {returnStageName !== null && (
              <span className="text-xs text-muted-foreground">已退回 {returnStageName}</span>
            )}
            {/* 内核存 ISO（UTC），这里给人看本机时刻：直接渲染原文会让界面比真实时间早 8 小时 */}
            <span className="ml-auto text-xs text-faint-foreground tabular-nums">
              {formatLocalDateTime(run.startedAt ?? run.createdAt)}
            </span>
          </div>
          {showBody ? (
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint-foreground">
                {run.durationMs !== null && (
                  <span className="tabular-nums">耗时 {formatDuration(run.durationMs)}</span>
                )}
                {run.durationMs !== null && run.usage !== null && <span aria-hidden="true">·</span>}
                {run.usage !== null && <UsageLine usage={run.usage} />}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="-my-1 -mr-1.5 ml-auto"
                      aria-label={detailsOpen ? '收起详情' : '详情'}
                      aria-expanded={detailsOpen}
                      aria-controls={detailsOpen ? detailsId : undefined}
                      onClick={() => setDetailsOpen((value) => !value)}
                    >
                      <InfoIcon className="size-3.5" aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{detailsOpen ? '收起详情' : '本轮详情'}</TooltipContent>
                </Tooltip>
              </div>
              {detailsOpen && (
                <dl
                  id={detailsId}
                  aria-label="本轮详情"
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
                >
                  {details.map(([label, value]) => (
                    <div key={label} className="flex items-center gap-1">
                      <dt className="text-faint-foreground">{label}</dt>
                      <dd className="tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          ) : (
            run.errorCode !== null && (
              <span className="text-xs text-destructive">{ERROR_CODE_LABEL[run.errorCode]}</span>
            )
          )}
        </div>
        {collapsible && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="-mt-0.5 -mr-1"
                aria-label={open ? `收起第 ${turn} 轮` : `展开第 ${turn} 轮`}
                aria-expanded={open}
                aria-controls={showBody ? bodyId : undefined}
                onClick={() => setOpen((value) => !value)}
              >
                {open ? (
                  <ChevronUpIcon className="size-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDownIcon className="size-3.5" aria-hidden="true" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{open ? '收起本轮' : '展开本轮'}</TooltipContent>
          </Tooltip>
        )}
      </div>

      {showBody && (
        <div id={bodyId}>
          <FormError message={run.error} className="mt-2" />

          <RunChecks checks={run.checks ?? []} />

          <RunApprovals runId={run.id} />

          <RunEvents run={run} />
        </div>
      )}
    </div>
  )
}

function CommentBlock({ comment }: { comment: TaskComment }): ReactElement {
  const owner = comment.author === 'owner'
  return (
    <div className="rounded-xl border border-border/70 bg-card bg-linear-to-b from-highlight/[0.04] to-transparent px-4 py-3">
      <div className="flex items-center gap-2 text-xs text-faint-foreground">
        <Badge tone={owner ? 'info' : 'neutral'}>{owner ? '我' : '系统'}</Badge>
        <span className="ml-auto tabular-nums">{formatLocalDateTime(comment.createdAt)}</span>
      </div>
      <p className="mt-1.5 text-sm whitespace-pre-wrap text-muted-foreground">{comment.text}</p>
    </div>
  )
}

/** 反馈先于触发的运行：同毫秒时人工留言是起因，运行是结果 */
type ActivityItem =
  | { kind: 'run'; at: string; id: string; run: Run; turn: number }
  | { kind: 'comment'; at: string; id: string; comment: TaskComment }

/** 同毫秒时的类别次序：反馈在前（起因），运行在后（结果） */
const ACTIVITY_KIND_RANK: Record<ActivityItem['kind'], number> = { comment: 0, run: 1 }

/** 同任务内 run 的轮次（1 基）：按 createdAt、同毫秒按 id 排，与活动流顺序一致 */
export function sortRuns(runs: readonly Run[]): Run[] {
  return [...runs].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  )
}

function mergeActivity(runs: readonly Run[], comments: readonly TaskComment[]): ActivityItem[] {
  const items: ActivityItem[] = [
    ...sortRuns(runs).map((run, index): ActivityItem => ({
      kind: 'run',
      at: run.createdAt,
      id: run.id,
      run,
      turn: index + 1,
    })),
    ...comments.map((comment): ActivityItem => ({
      kind: 'comment',
      at: comment.createdAt,
      id: comment.id,
      comment,
    })),
  ]
  return items.sort(
    (a, b) =>
      a.at.localeCompare(b.at) ||
      ACTIVITY_KIND_RANK[a.kind] - ACTIVITY_KIND_RANK[b.kind] ||
      a.id.localeCompare(b.id),
  )
}

export interface TaskActivityProps {
  runs: Run[]
  comments: TaskComment[]
  stages: ReadonlyArray<StageRef>
  reports?: readonly ReviewReport[]
  /** 任务当前阶段：闸门未通过且暂无下一轮时用来指明退回目标 */
  currentStageId?: string | null
}

export function TaskActivity({
  runs,
  comments,
  stages,
  reports = [],
  currentStageId = null,
}: TaskActivityProps): ReactElement {
  const items = mergeActivity(runs, comments)
  if (items.length === 0) {
    return (
      <div className="grid place-items-center rounded-xl border border-dashed border-border bg-muted/30 py-8 text-sm text-faint-foreground">
        还没有运行记录或反馈
      </div>
    )
  }
  const sortedRuns = sortRuns(runs)
  const latestRunId = sortedRuns.at(-1)?.id
  const collapsible = runs.length > 1

  return (
    <ol aria-label="上下文" className="flex flex-col gap-3">
      {items.map((item) => {
        if (item.kind !== 'run') {
          return (
            <li key={`${item.kind}:${item.id}`}>
              <CommentBlock comment={item.comment} />
            </li>
          )
        }
        const position = sortedRuns.findIndex((run) => run.id === item.run.id)
        const nextStageId =
          sortedRuns[position + 1]?.stageId ??
          (currentStageId !== null && currentStageId !== item.run.stageId ? currentStageId : null)
        return (
          <li key={`${item.kind}:${item.id}`}>
            <RunBlock
              // 新一轮出现后旧「最新」换 key 重挂载：自动收回折叠态，不保留上一轮的展开
              key={item.run.id === latestRunId ? `${item.run.id}:latest` : `${item.run.id}:past`}
              run={item.run}
              turn={item.turn}
              stages={stages}
              reports={reports}
              nextStageId={nextStageId}
              defaultOpen={item.run.id === latestRunId}
              collapsible={collapsible}
            />
          </li>
        )
      })}
    </ol>
  )
}
