/** 卡片读侧视图：老数据缺 kind 时按是否有选项兜底；ask 永不合并且逐卡拍板 */
import type { Card } from '@workbench/protocol/entities'

export function isNoticeCard(card: Card): boolean {
  const kind = (card as { kind?: Card['kind'] }).kind
  return kind === 'notice' || (kind === undefined && card.options.length === 0)
}

export interface NoticeGroup {
  id: string
  notice: Card
  cards: Card[]
}

/** 同落点同标题同正文的信息卡合并，不同文案不合并，避免重复堆叠又藏信息 */
export function groupNotices(notices: readonly Card[]): NoticeGroup[] {
  const groups = new Map<string, Card[]>()
  for (const card of notices) {
    const key = [card.taskId ?? '', card.conversationId ?? '', card.title, card.text].join('\u0000')
    const bucket = groups.get(key)
    if (bucket === undefined) groups.set(key, [card])
    else bucket.push(card)
  }
  return [...groups.values()].map((cards) => ({
    id: cards[0].id,
    notice: cards[0],
    cards,
  }))
}

/** 协议无自由输入标记，只能按措辞认；误判只多要求说明，不会堵死正常选项 */
const FREE_FORM_OPTION =
  /(其他|其它|自定义|自己(写|填|说)|说点|另说|另填|手动(输入|填写)|other|something else)/i

export function isFreeFormOption(option: string): boolean {
  return FREE_FORM_OPTION.test(option)
}
