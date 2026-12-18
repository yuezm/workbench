/** 本插件不 spawn/联网/监听；执行全交 RemoteTransport，无传输回 failed{runtime_missing}，abort 由传输负责。 */
import type { Receipt, Turn } from '@workbench/protocol/executor'
import type { RemoteTransport } from '@workbench/protocol/worker'
import type { ExecutorPlugin } from '@workbench/capabilities/types'

const RUNTIME_MISSING_ERROR = '远端 Worker 传输未配置'

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** 传输漏掉的 leaseId/turn 用本轮 Turn 补齐；不一致值保持原样交内核拒绝。 */
const withLease = (turn: Turn, receipt: Receipt): Receipt => ({
  ...receipt,
  leaseId: receipt.leaseId ?? turn.leaseId,
  turn: receipt.turn ?? turn.turn,
})

export function createRemoteExecutor(transport: RemoteTransport | null): ExecutorPlugin {
  return {
    async run(_ctx, turn: Turn, io): Promise<Receipt> {
      if (transport === null) {
        return {
          status: 'failed',
          leaseId: turn.leaseId,
          turn: turn.turn,
          errorCode: 'runtime_missing',
          error: RUNTIME_MISSING_ERROR,
        }
      }

      try {
        return withLease(turn, await transport.execute(turn, io, turn.signal))
      } catch (error) {
        // 传输异常归一成 failed 回执，不抛给宿主调度。
        return {
          status: 'failed',
          leaseId: turn.leaseId,
          turn: turn.turn,
          errorCode: 'executor_lost',
          error: errMsg(error),
        }
      }
    },
  }
}

export { remoteManifest } from './manifest'
