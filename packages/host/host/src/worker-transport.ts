/** 进程内假传输，不碰网络或子进程；取消后立即回执并丢弃后续事件。 */
import type { RunEvent } from '@workbench/protocol/entities'
import type { ExecutorIO, Receipt, Turn } from '@workbench/protocol/executor'
import type { RemoteTransport } from '@workbench/protocol/worker'

export interface MemoryTurnContext {
  turn: Turn
  signal: AbortSignal
  /** 取消或结束后返回 false 且丢弃事件，与真实传输一致。 */
  emit(event: RunEvent): boolean
}

export interface MemoryRemoteTransportOptions {
  onTurn(context: MemoryTurnContext): Promise<Receipt> | Receipt
}

export interface MemoryTransportCall {
  turn: Turn
  events: RunEvent[]
  receipt: Receipt | null
  cancelled: boolean
}

export interface MemoryRemoteTransport {
  transport: RemoteTransport
  calls: MemoryTransportCall[]
  cancels: string[]
}

const cancelledReceipt = (turn: Turn): Receipt => ({
  status: 'cancelled',
  leaseId: turn.leaseId,
  turn: turn.turn,
  output: '',
  error: '已取消',
  errorCode: 'cancelled',
})

export function createMemoryRemoteTransport(
  options: MemoryRemoteTransportOptions,
): MemoryRemoteTransport {
  const calls: MemoryTransportCall[] = []
  const cancels: string[] = []
  const pending = new Map<string, () => void>()

  const execute = async (turn: Turn, io: ExecutorIO, signal: AbortSignal): Promise<Receipt> => {
    const call: MemoryTransportCall = { turn, events: [], receipt: null, cancelled: false }
    calls.push(call)

    if (signal.aborted) {
      call.cancelled = true
      call.receipt = cancelledReceipt(turn)
      return call.receipt
    }

    return await new Promise<Receipt>((resolve, reject) => {
      let settled = false

      const settle = (outcome: () => void): void => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', cancel)
        pending.delete(turn.runId)
        outcome()
      }

      const finish = (receipt: Receipt): void => {
        settle(() => {
          call.receipt = receipt
          resolve(receipt)
        })
      }

      const fail = (error: unknown): void => settle(() => reject(error))

      const cancel = (): void => {
        call.cancelled = true
        finish(cancelledReceipt(turn))
      }

      const emit = (event: RunEvent): boolean => {
        if (settled) return false
        call.events.push(event)
        io.emit(event)
        return true
      }

      pending.set(turn.runId, cancel)
      signal.addEventListener('abort', cancel, { once: true })

      void (async () => {
        try {
          finish(await options.onTurn({ turn, signal, emit }))
        } catch (error) {
          fail(error)
        }
      })()
    })
  }

  return {
    transport: {
      execute,
      async cancel(runId: string): Promise<void> {
        cancels.push(runId)
        pending.get(runId)?.()
      },
    },
    calls,
    cancels,
  }
}
