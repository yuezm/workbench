/** 投影即送达：收到 onCard 立即 ack（含终态），避免 hub 反复重问。 */
import type { ChannelContext, ChannelPlugin } from '@workbench/protocol/channels'
import { inAppManifest } from './manifest'

export { inAppManifest } from './manifest'

export const inAppChannel: ChannelPlugin = {
  async start(ctx: ChannelContext): Promise<() => void> {
    const off = ctx.onCard((card) => {
      void ctx.delivered(card.id, card.version, inAppManifest.id)
    })

    let disposed = false
    const dispose = (): void => {
      if (disposed) return
      disposed = true
      off()
      ctx.signal.removeEventListener('abort', dispose)
    }
    ctx.signal.addEventListener('abort', dispose, { once: true })
    if (ctx.signal.aborted) dispose()
    return dispose
  },
}
