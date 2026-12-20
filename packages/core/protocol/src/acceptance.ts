/** 验收条目自带的列表序号前缀（`1.` / `1)` / `1、` / `（1）` / `①`）：与规范 1 基序号叠加会显示成「1. 1.」。 */
const ACCEPTANCE_ORDINAL = /^\s*(?:[（(]\s*\d+\s*[)）]|\d+\s*(?:[)）、．]|\.(?!\d))|[①-⑳])\s*/

/** 只剥行首首个列表序号；剥空时保持原文，避免把只写序号的条目吞掉。 */
export function stripAcceptanceOrdinal(text: string): string {
  const stripped = text.replace(ACCEPTANCE_ORDINAL, '')
  return stripped === '' ? text : stripped
}

/** 提示词与编辑器预览共用：统一 1 基序号，条目自带的列表序号先剥掉。 */
export function numberedAcceptance(items: readonly string[]): string[] {
  return items.map((item, index) => `${index + 1}. ${stripAcceptanceOrdinal(item)}`)
}
