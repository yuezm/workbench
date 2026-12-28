import { isCronRule, type AutomationRule } from '@workbench/protocol/rules'

/** 定时任务页只管理 cron 规则；写回整批规则集时保留事件规则原位置。 */
export function replaceCronRules(
  existing: readonly AutomationRule[],
  nextCron: readonly AutomationRule[],
): AutomationRule[] {
  const nextById = new Map(nextCron.map((rule) => [rule.id, rule]))
  const used = new Set<string>()
  const out: AutomationRule[] = []
  for (const rule of existing) {
    if (!isCronRule(rule)) {
      out.push(rule)
      continue
    }
    const replacement = nextById.get(rule.id)
    if (replacement === undefined) continue
    out.push(replacement)
    used.add(rule.id)
  }
  for (const rule of nextCron) {
    if (!used.has(rule.id)) out.push(rule)
  }
  return out
}
