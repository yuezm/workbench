/** 评审清单共用同一渲染源，避免修复轮与线程上下文结论不一致；只逐条内联阻断项，建议项仅计数。 */
import {
  isBlockingSeverity,
  REVIEW_LIMITS,
  type ReviewFinding,
  type ReviewReport,
} from '@workbench/protocol/review'
import { THREAD_LIMITS } from '@workbench/protocol/thread'

/** 严重度排序：`blocker` 最前（被截断时也先看到最重的）。 */
const SEVERITY_RANK: Record<ReviewFinding['severity'], number> = {
  blocker: 0,
  high: 1,
  medium: 2,
  low: 3,
}

/** 阻断项索引行含完整 finding id 与位置/断言/验收条件，可直接粘进 addresses；建议项走另一文案。 */
function findingLine(finding: ReviewFinding): string {
  const place = finding.location === null ? '' : ` ${finding.location}`
  const claim = truncate(finding.claim, REVIEW_LIMITS.promptClaimChars)
  const acceptance = ` → 验收：${truncate(finding.requiredAction, REVIEW_LIMITS.promptClaimChars)}`
  return `- ${finding.id} [${finding.severity}]${place} — ${claim}${acceptance}`
}

/** 与线程上下文同口径的按码点截断（不把代理对切成半个字符）。 */
function truncate(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length > max ? chars.slice(0, max).join('') + '…' : text
}

/** 评审报告渲染为确定性待修复清单文本（同报告同文本），level 控制标题级别。 */
export function findingsText(report: ReviewReport, level = 3): string {
  if (report.findings.length === 0 && report.verdict === null) return ''
  const blocking = report.findings
    .filter((finding) => finding.status === 'open' && isBlockingSeverity(finding.severity))
    .sort(
      (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.key.localeCompare(b.key),
    )
  const advisory = report.findings.filter(
    (finding) => finding.status === 'open' && !isBlockingSeverity(finding.severity),
  )
  const done = report.findings.length - blocking.length - advisory.length
  const verdict = report.verdict === null ? '无判定' : report.verdict
  const head =
    `${'#'.repeat(level)} 待修复清单（报告 rev ${report.rev}，${verdict}，` +
    `阻断 ${blocking.length} 条 / 建议 ${advisory.length} 条` +
    (done === 0 ? '）' : `，已处置 ${done}）`)
  const reference =
    report.artifact === null
      ? `（完整清单：报告 ${report.id}，运行 ${report.runId}）`
      : `（完整清单：${report.artifact.path}）`

  const lines: string[] = []
  let used = 0
  let shown = 0
  for (const finding of blocking.slice(0, REVIEW_LIMITS.promptFindings)) {
    const line = findingLine(finding)
    if (used + Array.from(line).length > THREAD_LIMITS.reviewChars) break
    used += Array.from(line).length
    lines.push(line)
    shown += 1
  }
  const rest = blocking.length - shown
  const out = [head, ...lines]
  if (rest > 0) {
    out.push(
      `…（还有 ${rest} 条阻断项未在此列出，是全部待办的一部分，见${reference.slice(1, -1)}）`,
    )
  }
  if (advisory.length > 0) {
    out.push(
      `另有 ${advisory.length} 条建议项（medium/low）：只留痕，不要求处置；` +
        '可用 `submit_addresses` 顺手回应，不拦推进。',
    )
  }
  if (lines.length === 0 && advisory.length === 0) {
    // 判 fail 却没有结构化发现：不能说「已全部处置」，否则修复轮会把空清单当成没有待办。
    out.push(
      report.verdict === 'fail' && report.findings.length === 0
        ? `- 评审判 fail（NO-GO），但本轮没有提交结构化发现（findings 为空）：问题以评审正文为准，逐条修复；不要当作没有待办。${reference}`
        : `- 清单已全部处置。${reference}`,
    )
    return out.join('\n')
  }
  out.push(reference)
  return out.join('\n')
}
