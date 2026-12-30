/** 定位按阶段图并从父链上溯，不读 runs.output；finding id 与评审硬门由内核判定，仅阻断项阻止推进。 */
import type { GateCheck, GateVerdict, RunRow, Task } from '@workbench/protocol/entities'
import type { Receipt } from '@workbench/protocol/inputs'
import type {
  FindingAddress,
  ReviewArtifact,
  ReviewFinding,
  ReviewFindingInput,
  ReviewReport,
} from '@workbench/protocol/review'
import { isBlockingSeverity, REVIEW_LIMITS } from '@workbench/protocol/review'
import type { ThreadRow } from '@workbench/protocol/thread'
import type { Actor, FactDraft, Id, Iso, View } from '../core/types'

/** 报告定位与处置的结果：`facts` 直接并入回执决策，`blocked` 决定是否停住阶段流转。 */
export interface ReviewOutcome {
  facts: FactDraft[]
  /** 有未处置的**阻断**评审条目（硬门）：调用方不得推进阶段 */
  blocked: boolean
  /** 同批新产评审尚未入视图，须携报告交给后续步骤，避免 locateReport 漏掉 addresses 出口与清单。 */
  report?: ReviewReport
}

const EMPTY: ReviewOutcome = { facts: [], blocked: false }

/** 该报告的所属阶段是否把任务打到 `stageId`：看出口表的 `failed` / `errored` 是不是指过去。 */
export type ReviewLocatorView = Pick<View, 'stages' | 'tasks' | 'reviewReports'>

export function reportTargetsStage(
  view: Pick<View, 'stages'>,
  report: ReviewReport,
  stageId: Id,
): boolean {
  const stage = view.stages.get(report.stageId)
  if (stage === undefined) return false
  const failed = stage.exits.failed
  const errored = stage.exits.errored
  return (
    (failed?.do === 'goto' && failed.stageId === stageId) ||
    (errored?.do === 'goto' && errored.stageId === stageId)
  )
}

/** 仍为 `open` 的条目（不限严重度；提示词与导出看这一份）。 */
export function openFindings(report: ReviewReport): ReviewFinding[] {
  return report.findings.filter((finding) => finding.status === 'open')
}

/** 只有仍 open 的阻断项参与硬门、漏项评论与线程待办；medium/low 仅留痕，不阻推进。 */
export function blockingFindings(report: ReviewReport): ReviewFinding[] {
  return openFindings(report).filter((finding) => isBlockingSeverity(finding.severity))
}

/** 仍为 `open` 的建议项（`medium` / `low`）：可读、可处置，但不拦推进。 */
export function advisoryFindings(report: ReviewReport): ReviewFinding[] {
  return openFindings(report).filter((finding) => !isBlockingSeverity(finding.severity))
}

/** 同一报告最多自动补 3 轮 addresses；它是补可机读结论的窄通道，到顶交人而非无限续命。 */
export const REPAIR_BUDGET = 3

/** 轮次取报告创建与任务最后改动较晚时刻之后的 run 数；人工拖回会重置预算，纯派生无需计数列。 */
export function repairRounds(view: View, task: Task, stageId: Id, report: ReviewReport): number {
  const anchor = report.createdAt > task.updatedAt ? report.createdAt : task.updatedAt
  let rounds = 0
  for (const run of view.runs.values()) {
    if (run.purpose !== 'stage' || run.taskId !== task.id || run.stageId !== stageId) continue
    if (run.createdAt < anchor) continue
    rounds += 1
  }
  return rounds
}

/** 同一 `(taskId, stageId)` 上已有的最大 `rev`；没有报告时为 0。 */
export function latestRev(view: View, taskId: Id, stageId: Id): number {
  let rev = 0
  for (const report of view.reviewReports.values()) {
    if (report.taskId !== taskId || report.stageId !== stageId) continue
    if (report.rev > rev) rev = report.rev
  }
  return rev
}

/** 报告排序：`createdAt` 新者优先，其次 `rev` 大，最后 id 大（确定性取最大）。 */
const newerReport = (a: ReviewReport | undefined, b: ReviewReport): ReviewReport => {
  if (a === undefined) return b
  if (b.createdAt !== a.createdAt) return b.createdAt > a.createdAt ? b : a
  if (b.rev !== a.rev) return b.rev > a.rev ? b : a
  return b.id > a.id ? b : a
}

/** 某任务名下被打回「当前阶段」的那份报告（没有则 undefined）。 */
const reportForStage = (view: ReviewLocatorView, task: Task): ReviewReport | undefined => {
  if (task.currentStageId === null) return undefined
  let found: ReviewReport | undefined
  for (const report of view.reviewReports.values()) {
    if (report.taskId !== task.id) continue
    if (!reportTargetsStage(view, report, task.currentStageId)) continue
    found = newerReport(found, report)
  }
  return found
}

/** 某任务名下最新的报告（不区分阶段）。 */
const latestReportOf = (
  _view: Pick<View, 'reviewReports'>,
  taskId: Id,
): ReviewReport | undefined => {
  let found: ReviewReport | undefined
  for (const report of _view.reviewReports.values()) {
    if (report.taskId !== taskId) continue
    found = newerReport(found, report)
  }
  return found
}

/** 定位依次找打回当前阶段的报告、本任务最新报告，再沿交接/父任务上溯；不读 runs.output。 */
export function locateReport(view: ReviewLocatorView, task: Task): ReviewReport | undefined {
  let current: Task | undefined = task
  for (let depth = 0; depth < 8 && current !== undefined; depth += 1) {
    const hit = reportForStage(view, current) ?? latestReportOf(view, current.id)
    if (hit !== undefined) return hit
    const parentId: Id | null = current.handoffFromTaskId ?? current.parentTaskId
    current = parentId === null ? undefined : view.tasks.get(parentId)
  }
  return undefined
}

/** 线程优先展示仍有 open 项的报告，其次最新；逐任务定位以覆盖交接/派生上游结论。 */
export function reportForThread(view: View, thread: ThreadRow): ReviewReport | undefined {
  let best: ReviewReport | undefined
  let bestPending = false
  for (const taskId of thread.taskIds) {
    const task = view.tasks.get(taskId)
    if (task === undefined) continue
    const report = locateReport(view, task)
    if (report === undefined) continue
    const pending = blockingFindings(report).length > 0
    if (best === undefined) {
      best = report
      bestPending = pending
      continue
    }
    if (pending !== bestPending) {
      if (pending) {
        best = report
        bestPending = true
      }
      continue
    }
    best = newerReport(best, report)
  }
  return best
}

/** 外部传进来的正文引用（宿主落盘后的结果）；缺省视为「正文没落盘」。 */
export type ArtifactRef = ReviewArtifact | null

const toFinding = (input: ReviewFindingInput, reportId: string, now: Iso): ReviewFinding => ({
  id: `${reportId}#${input.key.trim()}`,
  key: input.key.trim(),
  severity: input.severity,
  location: input.location?.trim() ? input.location.trim() : null,
  claim: input.claim.trim(),
  evidence: input.evidence?.trim() ? input.evidence.trim() : null,
  requiredAction: input.requiredAction.trim(),
  status: 'open',
  note: null,
  addressedByRunId: null,
  updatedAt: now,
})

/** 严重度序号（越大越重）：用于「不许把上一版的重条目降级」。 */
const SEVERITY_WEIGHT: Record<ReviewFinding['severity'], number> = {
  blocker: 3,
  high: 2,
  medium: 1,
  low: 0,
}

/** 报告主键含每轮不同的 runId，本阶段上一版只能按 (taskId, stageId) 取最大 rev。 */
function previousReport(view: View, taskId: Id, stageId: Id): ReviewReport | undefined {
  let best: ReviewReport | undefined
  for (const report of view.reviewReports.values()) {
    if (report.taskId !== taskId || report.stageId !== stageId) continue
    if (best === undefined || report.rev > best.rev) best = report
  }
  return best
}

/** 新报告不得把未显式处置的阻断项降级，防止自评悄悄把 P1 改成 P2；rejected/deferred 解除下限。 */
function guardSeverity(
  next: ReviewFindingInput['severity'],
  previous: ReviewFinding | undefined,
): ReviewFindingInput['severity'] {
  if (previous === undefined || previous.status === 'addressed') return next
  if (previous.status === 'rejected' || previous.status === 'deferred') return next
  return SEVERITY_WEIGHT[next] < SEVERITY_WEIGHT[previous.severity] ? previous.severity : next
}

/** 由内核递增 rev、拼 finding id 并执行严重度冻结，不接受智能体自报身份或悄悄降级。 */
export function buildReport(
  view: View,
  run: RunRow,
  taskId: Id,
  stageId: Id,
  verdict: GateVerdict | undefined,
  checks: readonly GateCheck[],
  findings: readonly ReviewFindingInput[],
  artifact: ArtifactRef,
  now: Iso,
): ReviewReport {
  const rev = latestRev(view, taskId, stageId) + 1
  const id = `${run.id}:${rev}`
  const previous = rev > 1 ? previousReport(view, taskId, stageId) : undefined
  const previousByKey = new Map<string, ReviewFinding>()
  // 同一份报告里 `key` 唯一（`toFinding` 用它拼 id），重复时后写覆盖即可，不必判重
  for (const finding of previous?.findings ?? []) previousByKey.set(finding.key, finding)
  return {
    id,
    taskId,
    stageId,
    runId: run.id,
    threadId: run.threadId,
    rev,
    verdict: verdict ?? null,
    checks: [...checks],
    findings: findings.slice(0, REVIEW_LIMITS.maxFindings).map((finding) => {
      const guarded: ReviewFindingInput = {
        ...finding,
        severity: guardSeverity(finding.severity, previousByKey.get(finding.key.trim())),
      }
      return toFinding(guarded, id, now)
    }),
    artifact,
    createdAt: now,
    updatedAt: now,
  }
}

/** 校验一条处置是否成立：`fixed` 要有退出码 0 的 `checkRef`，其余要有理由。 */
function dispositionValid(
  address: FindingAddress,
  checks: readonly GateCheck[],
  /** 该报告此前入行的 `checks`：补轮只重贴结论、不重跑门禁，历史退出码同样算证据 */
  verified: readonly GateCheck[],
): boolean {
  if (address.disposition === 'fixed') {
    const ref = address.checkRef?.trim() ?? ''
    if (ref === '') return false
    return [...checks, ...verified].some(
      (check) => check.cmd.trim() === ref && check.exitCode === 0,
    )
  }
  return (address.note?.trim() ?? '') !== ''
}

/** 只处置仍 open 的已知条目，重复、未知或条件不足的地址一律跳过以保证幂等。 */
export function applyAddresses(
  report: ReviewReport,
  addresses: readonly FindingAddress[],
  checks: readonly GateCheck[],
  runId: Id,
  now: Iso,
): { report: ReviewReport; addressed: Id[] } {
  const byId = new Map<string, FindingAddress>()
  for (const address of addresses.slice(0, REVIEW_LIMITS.maxAddresses)) {
    if (byId.has(address.findingId)) continue
    byId.set(address.findingId, address)
  }
  const addressed: Id[] = []
  const findings = report.findings.map((finding) => {
    const address = byId.get(finding.id)
    if (address === undefined || finding.status !== 'open') return finding
    if (!dispositionValid(address, checks, report.checks)) return finding
    addressed.push(finding.id)
    return {
      ...finding,
      status: address.disposition === 'fixed' ? 'addressed' : address.disposition,
      note: address.note?.trim() ? address.note.trim() : null,
      addressedByRunId: runId,
      updatedAt: now,
    } satisfies ReviewFinding
  })
  if (addressed.length === 0) return { report, addressed }
  return { report: { ...report, findings, updatedAt: now }, addressed }
}

/** 漏项评论：把还没处置的**阻断项**写进任务上下文（人一眼能看到卡在哪）。 */
export function blockedCommentText(report: ReviewReport, open: readonly ReviewFinding[]): string {
  const ids = open
    .slice(0, 10)
    .map((finding) => finding.id)
    .join('、')
  const more = open.length > 10 ? ` 等 ${open.length} 条` : ''
  const advisory = advisoryFindings(report).length
  return (
    `评审清单（报告 rev ${report.rev}）还有未处置条目（阻断级）：${ids}${more}。` +
    '调用 `submit_addresses` 工具逐条回应（`fixed` 需带 `checkRef`，`rejected` / `deferred` 需写 `note`）后才会进入下一阶段。' +
    (advisory === 0 ? '' : `另有 ${advisory} 条建议项（medium/low）只留痕，不拦推进。`)
  )
}

/** 仅在报告打回当前阶段且处置后仍有 open 项时触发硬门并附漏项评论，其它场景不误伤。 */
export function reviewFactsOf(
  view: View,
  run: RunRow,
  receipt: Receipt,
  artifact: ArtifactRef,
  actor: Actor,
  now: Iso,
): ReviewOutcome {
  if (run.purpose !== 'stage' || run.taskId === null) return EMPTY
  const task = view.tasks.get(run.taskId)
  if (task === undefined || run.stageId === null) return EMPTY
  const facts: FactDraft[] = []
  const declared = receipt.findings ?? []
  // 闸门判 fail 却没有阻断 findings 按无结论处理（走补回执），不得先落一份空 fail 报告误导修复轮。
  const stage = view.stages.get(run.stageId)
  const invalidGateFail =
    receipt.verdict === 'fail' &&
    stage?.judge !== null &&
    stage?.judge !== undefined &&
    !declared.some((finding) => isBlockingSeverity(finding.severity))
  let reported: ReviewReport | undefined
  if (!invalidGateFail && (receipt.verdict !== undefined || declared.length > 0)) {
    const report = buildReport(
      view,
      run,
      task.id,
      run.stageId,
      receipt.verdict,
      receipt.checks ?? [],
      declared,
      artifact,
      now,
    )
    reported = report
    facts.push({ type: 'review.reported', actor, at: now, payload: { report } })
  }
  const target = locateReport(view, task)
  // 同批刚建的报告不在视图里：把它带回去，调用方派下一轮时直接内联，不再查视图。
  if (target === undefined) return { facts, blocked: false, report: reported }
  const applied = applyAddresses(target, receipt.addresses ?? [], receipt.checks ?? [], run.id, now)
  if (applied.addressed.length > 0) {
    facts.push({
      type: 'review.addressed',
      actor,
      at: now,
      payload: { report: applied.report, addressed: applied.addressed },
    })
  }
  const open = blockingFindings(applied.report)
  const blocked =
    open.length > 0 && reportTargetsStage(view, applied.report, task.currentStageId ?? '')
  // 没被硬门挡住时把「本批刚建的报告」优先交出去：`locateReport` 读的是批处理前的视图，
  // 打回轮的待修复清单来自上一版 rev，`findingId` 与真正要修的那条对不上
  // （实测清单写 `:2#R6`，阻断项是 `:3#R6`）。硬门分支仍交被处置的那份——那才是漏项清单。
  if (!blocked) return { facts, blocked: false, report: reported ?? applied.report }
  facts.push({
    type: 'task.comment_added',
    actor,
    at: now,
    payload: {
      comment: {
        id: `review-blocked-${run.id}`,
        taskId: task.id,
        author: 'system',
        text: blockedCommentText(applied.report, open),
        createdAt: now,
      },
    },
  })
  return { facts, blocked: true, report: applied.report }
}
/** 导出定位按 reportId 取且越权视作不存在；缺省沿用修复阶段的最新报告定位。 */
export function findReportForExport(
  view: View,
  taskId: Id,
  reportId?: string,
): ReviewReport | undefined {
  if (reportId !== undefined) {
    const report = view.reviewReports.get(reportId)
    return report === undefined || report.taskId !== taskId ? undefined : report
  }
  const task = view.tasks.get(taskId)
  return task === undefined ? undefined : locateReport(view, task)
}

/** 文件名里不允许出现的字符（Windows 保留字符）；连续空白也并成 `-`。 */
const UNSAFE_FILENAME = /[\\/:*?"<>|]+/g

/** 控制字符（Unicode `Cc`）同样不能进文件名；用属性转义而不是字面量，避免源码里出现控制符。 */
const CONTROL_CHARS = /\p{Cc}+/gu

/** 导出文件名带任务 id 和 rev 保证多版共存，标题只做可读性，净化后为空回退 review。 */
export function reviewDocFileName(taskTitle: string, taskId: Id, rev: number): string {
  const slug = taskTitle
    .replace(UNSAFE_FILENAME, '-')
    .replace(CONTROL_CHARS, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
  const prefix = slug === '' ? 'review' : slug
  return `${prefix}-${taskId.slice(0, 8)}-r${rev}.md`
}

/** 清单条目的渲染块（导出文档用；`open` 在前面，其余按原顺序）。 */
const findingDocBlock = (finding: ReviewFinding): string[] => {
  const place = finding.location === null ? '' : ` ${finding.location}`
  const lines = [
    `### ${finding.key} [${finding.severity}]${place} — ${finding.status}`,
    `- 断言：${finding.claim}`,
  ]
  if (finding.evidence !== null) lines.push(`- 证据：${finding.evidence}`)
  lines.push(`- 验收：${finding.requiredAction}`)
  if (finding.note !== null) lines.push(`- 处置说明：${finding.note}`)
  if (finding.addressedByRunId !== null) lines.push(`- 处置轮次：${finding.addressedByRunId}`)
  return lines
}

/** 导出文本确定性且不含导出时刻；结论与命令/退出码证据置前，便于人与外部单位先读判定。 */
export function reviewMarkdown(taskTitle: string, report: ReviewReport): string {
  const open = openFindings(report)
  const verdict = report.verdict === null ? '（无判定）' : report.verdict
  const lines = [
    `# 评审报告：${taskTitle}`,
    '',
    `- 判定：${verdict}`,
    `- 报告：\`${report.id}\`（rev ${report.rev}）`,
    `- 评审阶段：\`${report.stageId}\`｜运行：\`${report.runId}\``,
    `- 时间：${report.createdAt}（更新 ${report.updatedAt}）`,
    '',
    '## 判定证据',
    '',
  ]
  if (report.checks.length === 0) lines.push('（未给出复核命令）')
  for (const check of report.checks) lines.push(`- \`${check.cmd}\` → 退出码 ${check.exitCode}`)
  lines.push('', `## 待改清单（open ${open.length} / 共 ${report.findings.length}）`, '')
  if (report.findings.length === 0) lines.push('（这份评审没有列条目）')
  const ordered = [...open, ...report.findings.filter((finding) => finding.status !== 'open')]
  for (const finding of ordered) {
    lines.push(...findingDocBlock(finding), '')
  }
  return lines.join('\n').trimEnd() + '\n'
}
