/** 无结论不是业务失败；不得伪造 fail，否则修复轮会拿到空清单而白跑或扩大改动。 */
import type { GateCheck, GateVerdict, RunRow, WorkflowStage } from '@workbench/protocol/entities'
import type { Receipt, ReceiptIssue } from '@workbench/protocol/inputs'
import { isBlockingSeverity } from '@workbench/protocol/review'
import type { Environment, FactDraft, Id, Iso, View } from '../core/types'
import type { SettledRun } from './run'
import { HOST_SCHEDULER } from './commands/common'
import { RECEIPT_REPAIR_PROMPT_REF, entryRunFacts } from './task-effects'
import { stageErroredFacts } from './stall'

/** 无结论要说出具体原因，不能一律报成验收缺证据。 */
export type GateNoConclusion =
  | { kind: 'missing_verdict' }
  | { kind: 'missing_findings' }
  | { kind: 'no_checks' }
  | { kind: 'checks_not_zero' }
  | { kind: 'uncovered'; index: number; total: number }
  | { kind: 'no_exit_code'; errorCode: string | null }
  | { kind: 'invalid_fields'; issues: ReceiptIssue[] }

const GATE_RECEIPT_KEYS: ReadonlySet<string> = new Set(['verdict', 'checks'])

function gateIssuesOf(receipt: Receipt): ReceiptIssue[] {
  return (receipt.receiptIssues ?? []).filter((issue) => GATE_RECEIPT_KEYS.has(issue.key))
}

export type GateOutcome = { verdict: GateVerdict } | { noConclusion: GateNoConclusion }

/** 无结论不消耗 fail 预算；由 receiptRetryFacts 决定补轮或收口。 */
export function gateVerdictOf(receipt: Receipt, stage: WorkflowStage, run: RunRow): GateOutcome {
  const checks = receipt.checks ?? []
  const uncovered = (): GateOutcome => {
    const index = coversAcceptance(checks, stage)
    return index === null
      ? { verdict: 'pass' }
      : { noConclusion: { kind: 'uncovered', index, total: checks.length } }
  }
  if ((run.script ?? null) !== null) {
    if (run.exitCode === null) {
      return { noConclusion: { kind: 'no_exit_code', errorCode: run.errorCode ?? null } }
    }
    if (run.exitCode !== 0) return { verdict: 'fail' }
    if (checks.length === 0) return { verdict: 'pass' }
    if (!checks.every((check) => check.exitCode === 0)) return { verdict: 'fail' }
    return uncovered()
  }
  const verdict = receipt.verdict
  // 先报被拒的 verdict/checks 及原因，避免只报缺少 verdict 导致下一轮原样写错。
  const issues = gateIssuesOf(receipt)
  if (verdict === undefined) {
    return issues.length > 0
      ? { noConclusion: { kind: 'invalid_fields', issues } }
      : { noConclusion: { kind: 'missing_verdict' } }
  }
  if (verdict === 'fail') {
    const blocking = (receipt.findings ?? []).some((finding) =>
      isBlockingSeverity(finding.severity),
    )
    return blocking ? { verdict: 'fail' } : { noConclusion: { kind: 'missing_findings' } }
  }
  if (checks.length === 0) {
    return issues.length > 0
      ? { noConclusion: { kind: 'invalid_fields', issues } }
      : { noConclusion: { kind: 'no_checks' } }
  }
  if (!checks.every((check) => check.exitCode === 0)) {
    return { noConclusion: { kind: 'checks_not_zero' } }
  }
  return uncovered()
}

/** 返回第一条未被任一全 0 证据覆盖的验收序号；越界不算覆盖。 */
function coversAcceptance(checks: readonly GateCheck[], stage: WorkflowStage): number | null {
  const covered = new Set(
    checks.map((check) => check.acceptance).filter((no): no is number => no !== undefined),
  )
  const index = (stage.acceptance ?? []).findIndex((_, position) => !covered.has(position + 1))
  return index < 0 ? null : index + 1
}

function issueReasonText(issues: readonly ReceiptIssue[]): string {
  const shown = issues.slice(0, 3).map((issue) => issue.reason)
  const more = issues.length > 3 ? ` 等 ${issues.length} 条` : ''
  return `${shown.join('；')}${more}`
}

/** retrying 时文案说明已自动补一轮，避免让人误以为仍停在原地需要手动处理。 */
export function noConclusionCommentText(
  stage: WorkflowStage,
  reason: GateNoConclusion,
  options: { retrying?: boolean } = {},
): string {
  const head = `闸门「${stage.name}」没给结论：`
  const tail =
    options.retrying === true ? '已自动补一轮回执，按上面的口径重交即可。' : '已停住等人处理。'
  switch (reason.kind) {
    case 'missing_verdict':
      return `${head}本轮回执里没有 \`verdict\`（也没有被接收的 \`ask\`）。补一次判定，或重跑这一轮。${tail}`
    case 'missing_findings':
      return `${head}给了 \`fail\` 但没有 blocker / high 的 findings，修复阶段不知道该改什么。先调用 \`report_findings\` 列出阻断项，再判 \`fail\`；确实没问题就改判 \`pass\`。${tail}`
    case 'no_checks':
      return `${head}给了 \`pass\` 但一条 \`checks\` 都没有；\`pass\` 必须带全 0 的证据。补证据后重跑这一轮。${tail}`
    case 'checks_not_zero':
      return `${head}给了 \`pass\`，但证据里有非 0 退出码。先修再判，不要为了让流程前进而填 pass。${tail}`
    case 'uncovered':
      return `${head}第 ${reason.index} 条验收没有全 0 的证据（本轮 ${reason.total} 条）。给这条验收补一步，或重跑这一轮。${tail}`
    case 'no_exit_code':
      return `${head}这一轮没拿到退出码（${reason.errorCode ?? '原因未知'}）。看本轮步骤证据后重跑，或改脚本配置。${tail}`
    case 'invalid_fields':
      return `${head}回执里有字段被拒收——${issueReasonText(reason.issues)}。按上面的口径改对后再交一次。${tail}`
  }
}

/** 只看最近一轮；人工拖回阶段重跑时预算应重新给一次，否则拖回也救不回来。 */
function latestStageRunIsReceiptRepair(view: View, taskId: Id, stageId: Id): boolean {
  let latest: RunRow | undefined
  for (const item of view.runs.values()) {
    if (item.taskId !== taskId || item.stageId !== stageId) continue
    if (latest === undefined || item.createdAt > latest.createdAt) latest = item
  }
  return latest?.promptRef === RECEIPT_REPAIR_PROMPT_REF
}

function receiptIssuesOf(reason: GateNoConclusion): ReceiptIssue[] {
  return reason.kind === 'invalid_fields' ? [...reason.issues] : []
}

function receiptInvalidText(stage: WorkflowStage, reason: GateNoConclusion): string {
  const body =
    reason.kind === 'invalid_fields'
      ? `回执字段被拒收——${issueReasonText(reason.issues)}`
      : reason.kind === 'missing_findings'
        ? '判 `fail` 仍没有 blocker / high 的 findings'
        : '回执里仍没有可用的 `verdict` / `checks`'
  return `阶段「${stage.name}」补过一轮回执仍没有可用结论：${body}。`
}

/** 格式错误由一次自动补回执处理，仍无可用结论则收口交人；脚本闸门直接收口。 */
export function receiptRetryFacts(
  view: View,
  run: SettledRun,
  stage: WorkflowStage,
  reason: GateNoConclusion | undefined,
  now: Iso,
  env: Environment,
  delivery?: { worktree?: string | null; branch?: string | null },
): FactDraft[] {
  if (reason === undefined || stage.judge === null) return []
  const task = run.taskId === null ? undefined : view.tasks.get(run.taskId)
  if (task === undefined) return []
  const retried = latestStageRunIsReceiptRepair(view, task.id, stage.id)
  const retry =
    retried || stage.entryMode !== 'agent'
      ? []
      : entryRunFacts(view, task, now, env, HOST_SCHEDULER, undefined, {
          roundSession: 'resume',
          receiptRepair: 'verdict',
          receiptIssues: receiptIssuesOf(reason),
          worktree: delivery?.worktree ?? null,
          branch: delivery?.branch ?? null,
        })
  if (retry.length > 0) return retry
  return stageErroredFacts(
    view,
    { taskId: task.id, stageId: stage.id, runId: run.id },
    { facts: [], blocked: true },
    now,
    env,
    { reason: 'receipt_invalid', text: receiptInvalidText(stage, reason) },
  )
}
