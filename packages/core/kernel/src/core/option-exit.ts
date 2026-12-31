/** 卡片选项去向的纯判据：core/ 与 scopes/ 共用（next-wake 与 expiredCardFacts 都靠它判过期）。 */
import type { Card } from '@workbench/protocol/entities'

/** 任一选项带去向的卡永不过期：超时时钟不关闭它、不替它续跑。 */
export const hasOptionExit = (card: Pick<Card, 'optionActions'>): boolean =>
  card.optionActions?.some((action) => action !== null && action !== undefined) ?? false
