/** 系统反馈的人话摘要：机器协议原文仍保留在折叠区，智能体上下文里的原文不变。 */
export interface SystemCommentView {
  summary: string
  detail: string
}

const BLOCKED_RE = /^评审清单（报告 rev (\d+)）还有未处置条目（阻断级）：(.+?)。在回执块/
const ADVISORY_RE = /另有 (\d+) 条建议项（medium\/low）只留痕，不拦推进。$/
const GATE_RE = /^闸门「([^」]+)」没给结论：/
const UNCOVERED_RE = /第 (\d+) 条验收没有全 0 的证据/
const STAGE_RE = /^阶段「([^」]+)」/

function blockingCountOf(list: string): number {
  const many = / 等 (\d+) 条$/.exec(list)
  return many === null ? list.split('、').length : Number(many[1])
}

function describeBlocked(text: string): SystemCommentView | null {
  const match = BLOCKED_RE.exec(text)
  if (match === null) return null
  const rev = match[1] as string
  const blocking = blockingCountOf(match[2] as string)
  const advisoryMatch = ADVISORY_RE.exec(text)
  const advisory = advisoryMatch === null ? 0 : Number(advisoryMatch[1])
  const summary =
    `第 ${rev} 版评审还有 ${blocking} 条阻断问题待处理` +
    (advisory > 0 ? `，另有 ${advisory} 条建议` : '') +
    '。处理完才能进入下一阶段。'
  return { summary, detail: text }
}

function gateProblemSummary(stage: string, text: string): string | null {
  if (text.includes('本轮回执里没有 `verdict`')) {
    return `闸门「${stage}」还没给出结论：本轮没有提交判定结果。`
  }
  if (text.includes('一条 `checks` 都没有')) {
    return `闸门「${stage}」判定通过，但没有附上验收证据。`
  }
  if (text.includes('但证据里有非 0 退出码')) {
    return `闸门「${stage}」判定通过，但验收证据里有失败步骤。`
  }
  const uncovered = UNCOVERED_RE.exec(text)
  if (uncovered !== null) {
    return `闸门「${stage}」还缺第 ${uncovered[1]} 条验收的通过证据。`
  }
  if (text.includes('这一轮没拿到退出码')) {
    return `闸门「${stage}」这一轮没拿到退出码。`
  }
  if (text.includes('回执里有字段被拒收')) {
    return `闸门「${stage}」提交的回执未被接收，部分字段不合格。`
  }
  return null
}

function describeGateNoConclusion(text: string): SystemCommentView | null {
  const match = GATE_RE.exec(text)
  if (match === null) return null
  const stage = match[1] as string
  const problem = gateProblemSummary(stage, text)
  if (problem === null) return null
  const ending = text.includes('已自动补一轮回执')
    ? '系统已自动补一轮回执。'
    : '任务已停住，等你处理。'
  return { summary: `${problem}${ending}`, detail: text }
}

function describeStageErrored(text: string): SystemCommentView | null {
  const match = STAGE_RE.exec(text)
  if (match === null) return null
  const stage = match[1] as string
  if (text.startsWith(`阶段「${stage}」无法推进：`)) {
    const summary = text.includes('仍缺逐条处置')
      ? `阶段「${stage}」暂时无法推进：评审问题还没逐条处理完，任务已移到「已阻塞」。`
      : `阶段「${stage}」暂时无法推进：补交回执的次数已用完，任务已移到「已阻塞」。`
    return { summary, detail: text }
  }
  if (text.startsWith(`阶段「${stage}」补过一轮回执仍没有可用结论：`)) {
    return {
      summary: `阶段「${stage}」暂时无法推进：补交的回执仍未给出有效结论，任务已移到「已阻塞」。`,
      detail: text,
    }
  }
  return null
}

export function describeSystemComment(text: string): SystemCommentView | null {
  return describeBlocked(text) ?? describeGateNoConclusion(text) ?? describeStageErrored(text)
}
