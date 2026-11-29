/**
 * 闸门回执的判定与补救（P0/P2/P3）。
 *
 * 三件事放一起，因为它们读的是同一份东西——「这一轮到底有没有给出可机检的结论」：
 *
 * 1. **判定归一**（`gateVerdictOf`）：`checks` 全 0 且逐条覆盖验收才算 `pass`；
 *    缺字段、证据为空、验收没覆盖一律归成「没给结论」，并**说出具体原因**；
 * 2. **归因**（`invalid_fields`）：插件层对坏字段是「丢掉、继续」，原因经
 *    `receipt.receiptIssues` 传到这里。少了这一段，模型把 `verdict` 写成 `passed`
 *    时界面只说「没有 verdict」，补一轮也只会照原样再错一次；
 * 3. **补救**（`receiptRetryFacts`）：预算内自动补一轮回执（续接会话、提示词带原因），
 *    补过仍不行就收口进「已阻塞」+ 停机卡。业务上并没有「没过」，所以**不**翻译成
 *    `verdict=fail`——伪造 fail 会让修复轮拿到空清单，白跑或自行扩大改动。
 *
 * 单独成文件而不是继续堆在 `commands/run.ts`：域可以多文件，单文件有行数预算
 * （`scripts/check-kernel-budget.mjs`）。
 *
 * 全部纯函数：不读时钟、不读文件、不查库、不取随机数。
 */
import type { GateCheck, GateVerdict, RunRow, WorkflowStage } from '@workbench/protocol/entities'
import type { Receipt, ReceiptIssue } from '@workbench/protocol/inputs'
import type { Environment, FactDraft, Id, Iso, View } from '../core/types'
import type { SettledRun } from './run'
import { HOST_SCHEDULER } from './commands/common'
import { RECEIPT_REPAIR_PROMPT_REF, entryRunFacts } from './task-effects'
import { stageErroredFacts } from './stall'

/**
 * 「没给结论」的具体原因（R4）：文案要能指向真正的问题。
 *
 * 旧口径只知道「没有 verdict」，文案却一律落到验收覆盖分支——本轮明明一条证据都没有，
 * 却提示「第 1 条验收没有全 0 的证据」，把排查带到了补证据上。
 */
export type GateNoConclusion =
  | { kind: 'missing_verdict' }
  | { kind: 'no_checks' }
  | { kind: 'checks_not_zero' }
  | { kind: 'uncovered'; index: number; total: number }
  | { kind: 'no_exit_code'; errorCode: string | null }
  | { kind: 'invalid_fields'; issues: ReceiptIssue[] }

/** 闸门判定真正依赖的字段：只有这两个被拒时，才该把它们的原因顶到最前面。 */
const GATE_RECEIPT_KEYS: ReadonlySet<string> = new Set(['verdict', 'checks'])

/** 闸门相关字段被拒的记录（其它键被拒不影响判定，不在这里报）。 */
function gateIssuesOf(receipt: Receipt): ReceiptIssue[] {
  return (receipt.receiptIssues ?? []).filter((issue) => GATE_RECEIPT_KEYS.has(issue.key))
}

/** 闸门判定归一的结果：给结论，或给出「为什么没结论」。 */
export type GateOutcome = { verdict: GateVerdict } | { noConclusion: GateNoConclusion }

/**
 * 闸门判定归一（M11/M34/M40）：两条闸门共用一套证据口径——`checks[]`（逐条退出码）
 * 加 `acceptance: n`（1 基序号指向验收条目），缺证据就是**没给结论**。
 *
 * - 智能体闸门：结论来自回执 `verdict`；`pass` 要求至少一条 `checks`、退出码全 0、
 *   且每条验收都被一条全 0 的证据指向；
 * - 脚本闸门：结论来自进程退出码。非 0 是进程事实，脚本自报的 `checks` 再好看也不翻案；
 *   退出码 0 且脚本给了 `checks` 时，同样要求全 0 并逐条覆盖验收（漏一条算没给结论）；
 *   退出码 0 而脚本没给 `checks` 时，退出码就是全部结论（此时验收条目只是配置记录）。
 *
 * 不给结论时不消耗 `fail` 预算（失败本身就是要修），由 `receiptRetryFacts` 决定补轮或收口。
 */
export function gateVerdictOf(receipt: Receipt, stage: WorkflowStage, run: RunRow): GateOutcome {
  const checks = receipt.checks ?? []
  const uncovered = (): GateOutcome => {
    const index = coversAcceptance(checks, stage)
    return index === null
      ? { verdict: 'pass' }
      : { noConclusion: { kind: 'uncovered', index, total: checks.length } }
  }
  if ((run.script ?? null) !== null) {
    // 拿不到退出码（超时 / 被杀 / 起不来）：没给结论
    if (run.exitCode === null) {
      return { noConclusion: { kind: 'no_exit_code', errorCode: run.errorCode ?? null } }
    }
    // 非 0 是进程事实：先钉死，再看证据
    if (run.exitCode !== 0) return { verdict: 'fail' }
    // 没给证据：退出码即结论
    if (checks.length === 0) return { verdict: 'pass' }
    // 证据里有非 0：脚本自己报了没过，按没过算（不回退成退出码 0 的通过）
    if (!checks.every((check) => check.exitCode === 0)) return { verdict: 'fail' }
    return uncovered()
  }
  const verdict = receipt.verdict
  // P0：插件层拒收过 verdict / checks 时先报「哪个字段、为什么」。
  // 只说「没有 verdict」会把排查带到补证据上，模型下一轮也只会照原样再写错一次。
  const issues = gateIssuesOf(receipt)
  if (verdict === undefined) {
    return issues.length > 0
      ? { noConclusion: { kind: 'invalid_fields', issues } }
      : { noConclusion: { kind: 'missing_verdict' } }
  }
  if (verdict === 'fail') return { verdict: 'fail' }
  // `pass` 必须有全 0 的证据；没有证据的「通过」不算结论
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

/**
 * 每条验收是否都被一条 `checks` 用 `acceptance: n`（1 基）指向。
 *
 * 全被覆盖返回 `null`；否则返回第一条没被覆盖的 1 基序号（由调用方给文案）。
 * 调用方已保证「证据全 0」与「至少一条证据」；验收为空时恒成立，序号越界
 * （指向不存在的验收）不算覆盖。
 */
function coversAcceptance(checks: readonly GateCheck[], stage: WorkflowStage): number | null {
  const covered = new Set(
    checks.map((check) => check.acceptance).filter((no): no is number => no !== undefined),
  )
  const index = (stage.acceptance ?? []).findIndex((_, position) => !covered.has(position + 1))
  return index < 0 ? null : index + 1
}

/** 拒收原因压成一句：最多三条，多的折成「等 n 条」。 */
function issueReasonText(issues: readonly ReceiptIssue[]): string {
  const shown = issues.slice(0, 3).map((issue) => issue.reason)
  const more = issues.length > 3 ? ` 等 ${issues.length} 条` : ''
  return `${shown.join('；')}${more}`
}

/**
 * 闸门「没给结论」的留痕文案（M49 / R4）：任务停住时说明为什么，别让人只看到「不动」。
 *
 * 每种原因分开说：没有 verdict、pass 但没证据、证据里有非 0、某条验收没被覆盖、
 * 脚本闸门拿不到退出码、回执字段被拒收（P0：带上插件层给的原因）。
 * `retrying` 为真时尾巴改成「已自动补一轮」——P2 之后机器会自己再要一次，
 * 再写「停在原地」会让人以为还得手动点。
 */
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

/**
 * 该阶段「最近一轮」是不是补回执轮（P2 的预算判据）。
 *
 * 只看最近一轮而不是「历史上出现过」：人工把任务拖回该阶段重新跑一轮时，
 * 那一轮不是补回执轮，预算就该重新给一次——否则拖回也救不回来。
 */
function latestStageRunIsReceiptRepair(view: View, taskId: Id, stageId: Id): boolean {
  let latest: RunRow | undefined
  for (const item of view.runs.values()) {
    if (item.taskId !== taskId || item.stageId !== stageId) continue
    if (latest === undefined || item.createdAt > latest.createdAt) latest = item
  }
  return latest?.promptRef === RECEIPT_REPAIR_PROMPT_REF
}

/** 被拒字段：只有 `invalid_fields` 带，其余原因没有字段级原因可交代。 */
function receiptIssuesOf(reason: GateNoConclusion): ReceiptIssue[] {
  return reason.kind === 'invalid_fields' ? [...reason.issues] : []
}

/** 收口文案：为什么交人（不是业务没过）。 */
function receiptInvalidText(stage: WorkflowStage, reason: GateNoConclusion): string {
  const body =
    reason.kind === 'invalid_fields'
      ? `回执字段被拒收——${issueReasonText(reason.issues)}`
      : '回执里仍没有可用的 `verdict` / `checks`'
  return `阶段「${stage.name}」补过一轮回执仍没有可用结论：${body}。`
}

/**
 * P2/P3：闸门「没给结论 / 回执结构不对」的有界补救。
 *
 * 为什么不能再停在原地：判定者的格式错误不是业务结论，人也不该为此等 10 分钟静默哨兵。
 * 这里给一次自动补回执（同阶段、续接会话、提示词带上被拒原因）；补过仍给不出可用结论，
 * 就按「机器停了」收口——进内置「已阻塞」+ 停机卡，由人决定重跑还是放行。
 *
 * 为什么**不**翻译成 `verdict=fail`：业务上确实没有「没过」的结论。伪造一条 fail 会让修复轮
 * 拿到一份空的待改清单，白跑一轮或自行扩大改动。脚本闸门的结论来自退出码，补回执没有意义，
 * 直接走收口。
 */
export function receiptRetryFacts(
  view: View,
  run: SettledRun,
  stage: WorkflowStage,
  reason: GateNoConclusion | undefined,
  now: Iso,
  env: Environment,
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
