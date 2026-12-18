/** 只认本插件发出的按钮回调，表单、下拉与他人的卡片一律不计答案。 */
import type { FeishuClickValue } from './render'

export interface ClickedOption {
  cardId: string
  choice: number
  operator: string
  messageId: string | null
}

/** 飞书可能把 action_value 下发为对象或 JSON 字符串。 */
function readValue(raw: unknown): FeishuClickValue | null {
  let value: unknown = raw
  if (typeof raw === 'string') {
    if (raw.trim() === '') return null
    try {
      value = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const card = record['card']
  const choice = record['choice']
  if (typeof card !== 'string' || card.trim() === '') return null
  if (typeof choice !== 'number' || !Number.isInteger(choice) || choice < 0) return null
  return { card, choice }
}

/** 飞书对缺省字段给空串，空串按缺失处理。 */
function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/** 只解析本插件的按钮回调：表单按钮或他人卡片返回 null。 */
export function readClick(event: Record<string, unknown>): ClickedOption | null {
  const tag = event['action_tag']
  if (typeof tag === 'string' && tag !== 'button') return null
  const form = event['form_value']
  if (typeof form === 'string' && form.trim() !== '' && form.trim() !== '{}') return null
  const value = readValue(event['action_value'])
  if (value === null) return null
  const operator = text(event['operator_id'])
  if (operator === null) return null
  return {
    cardId: value.card,
    choice: value.choice,
    operator,
    messageId: text(event['message_id']),
  }
}
