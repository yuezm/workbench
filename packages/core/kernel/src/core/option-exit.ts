/** 卡片选项去向的纯判据：core/ 与 scopes/ 共用（next-wake 与 expiredCardFacts 都靠它判过期）。 */
import type { Card } from '@workbench/protocol/entities'

/** 任一选项带去向的卡永不过期：超时时钟不关闭它、不替它续跑。 */
export const hasOptionExit = (card: Pick<Card, 'optionActions'>): boolean =>
  card.optionActions?.some((action) => action !== null) ?? false

/**
 * 等待中的 run 若还有任一 open 且带去向的 ask 卡，整个 run 都不参与超时续跑：
 * 否则普通卡超时会把 run 重新入队，带去向卡仍 open 却再也答不了。
 */
export const runHasOptionExitCard = (
  cards: Iterable<Pick<Card, 'runId' | 'status' | 'kind' | 'optionActions'>>,
  runId: Card['runId'],
): boolean => {
  for (const card of cards) {
    if (card.runId !== runId || card.status !== 'open' || card.kind !== 'ask') continue
    if (hasOptionExit(card)) return true
  }
  return false
}
