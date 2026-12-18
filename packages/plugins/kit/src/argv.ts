/** 模板每项始终是独立 argv 元素，只替换项内占位符，不拆分拼接；非法输入抛 Error，空串视为无参数。 */
import { ARGV_PLACEHOLDERS, type ArgvPlaceholder } from '@workbench/protocol/entities'

export type ArgvVars = Record<ArgvPlaceholder, string>

/** 只匹配白名单占位符，未知占位符原样保留，由协议层拒绝。 */
const PLACEHOLDER_RE = new RegExp(`\\{(${ARGV_PLACEHOLDERS.join('|')})\\}`, 'g')

/** 只防御非法 JSON；项数、长度、占位符由协议层校验，空串返回 []。 */
export function parseArgsTemplate(text: string): string[] {
  if (text.trim() === '') return []
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('argsTemplate 不是合法的 JSON 文本')
  }
  if (!Array.isArray(parsed)) throw new Error('argsTemplate 必须是 JSON 字符串数组')
  for (const [index, item] of parsed.entries()) {
    if (typeof item !== 'string') {
      throw new Error(`argsTemplate[${index}] 必须是字符串`)
    }
  }
  return parsed as string[]
}

export interface ExpandedArgs {
  args: string[]
  /** 模板含 {prompt} 时提示词已在 argv，不应再写 stdin。 */
  promptInArgs: boolean
}

/** 用函数回调替换，变量里的 $& 不会被当作替换模式；promptInArgs 只要项包含 {prompt} 即为真。 */
export function expandArgs(items: readonly string[], vars: ArgvVars): ExpandedArgs {
  const promptInArgs = items.some((item) => item.includes('{prompt}'))
  const args = items.map((item) =>
    item.replace(PLACEHOLDER_RE, (_match, name: string) => vars[name as ArgvPlaceholder]),
  )
  return { args, promptInArgs }
}
