/** 验收条目只做确定性归一，不因写长拒绝自由文本；非闸门阶段携带条目等结构问题由校验拒收。 */
import { stripAcceptanceOrdinal } from '@workbench/protocol/acceptance'
import { ACCEPTANCE_LIMITS } from '@workbench/protocol/entities'

/** 归一：trim → 剥行首列表序号 → 丢空 → 去重 → 逐条截断 → 整体截断。 */
export function normalizeAcceptance(items: readonly string[] | null | undefined): string[] {
  if (!items || items.length === 0) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    const text = stripAcceptanceOrdinal(item.trim()).trim()
    if (text === '') continue
    const chars = Array.from(text)
    const clipped =
      chars.length > ACCEPTANCE_LIMITS.maxChars
        ? chars.slice(0, ACCEPTANCE_LIMITS.maxChars).join('')
        : text
    if (seen.has(clipped)) continue
    seen.add(clipped)
    out.push(clipped)
    if (out.length >= ACCEPTANCE_LIMITS.maxItems) break
  }
  return out
}

/** 深比较（缺省与空数组视为同值）：用于 `stage.updated` 的差量判定。 */
export function sameAcceptance(
  a: readonly string[] | null | undefined,
  b: readonly string[] | null | undefined,
): boolean {
  const left = a ?? []
  const right = b ?? []
  return left.length === right.length && left.every((item, index) => item === right[index])
}
