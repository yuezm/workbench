/**
 * 卡片正文长度控制：连接器脚本输出的 `ask` 回执正文超长会被回执解析整块丢弃，
 * 所以所有失败/确认/不可合并卡的正文都封顶到协议 `COMMAND_LIMITS.description`。
 *
 * 截断只发生在列表或超长字段上，短文本原样输出；head 行（PR/MR 链接、关键原因）优先保留。
 */
import { COMMAND_LIMITS } from '@workbench/protocol/validate'

/** 卡片正文上限：与协议回执 `ask.text` 上限同源。 */
export const CARD_TEXT_LIMIT = COMMAND_LIMITS.description

/** 文本截断到不超过 limit 字符（超出时末尾加 …；不截断时原样返回）。 */
export function clipText(text: string, limit: number): string {
  if (text.length <= limit) return text
  return limit <= 1 ? text.slice(0, Math.max(0, limit)) : `${text.slice(0, limit - 1)}…`
}

/**
 * 卡片正文：head 行在前，列表项逐行在后。放得下全部时原样返回；
 * 放不下时尽量多放列表项，末尾写「…等 N 项」（N 为列表总项数）；
 * 连第一项都放不下（或 head 本身超长）时整体截断到 limit。
 */
export function joinCapped(
  head: readonly string[],
  items: readonly string[],
  limit: number = CARD_TEXT_LIMIT,
): string {
  const fixed = head.join('\n')
  const full = items.length === 0 ? fixed : `${fixed}\n${items.join('\n')}`
  if (full.length <= limit) return full
  if (items.length === 0) return clipText(fixed, limit)
  const marker = `…等 ${items.length} 项`
  const out: string[] = []
  let used = fixed.length
  for (const item of items) {
    const cost = 1 + item.length
    if (used + cost + 1 + marker.length > limit) break
    out.push(item)
    used += cost
  }
  if (out.length > 0) return `${fixed}\n${out.join('\n')}\n${marker}`
  return clipText(`${fixed}\n${items[0]}`, limit)
}

/**
 * 行内列表（以 separator 连接，默认「、」）：放得下全部时原样返回；放不下时尽量多放，
 * 末尾追加「、…等 N 项」（N 为列表总项数）。
 */
export function fitInlineList(items: readonly string[], limit: number, separator = '、'): string {
  const joined = items.join(separator)
  if (joined.length <= limit) return joined
  const marker = `${separator}…等 ${items.length} 项`
  const out: string[] = []
  let used = 0
  for (const item of items) {
    const cost = (out.length > 0 ? separator.length : 0) + item.length
    if (used + cost + marker.length > limit) break
    out.push(item)
    used += cost
  }
  return out.length > 0 ? `${out.join(separator)}${marker}` : clipText(marker, limit)
}
