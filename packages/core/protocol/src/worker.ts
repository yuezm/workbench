/**
 * 远端 Worker 契约（M7「架构位」）：拉模式 worker 的帧形状与宿主传输端口。
 *
 * **本阶段只落架构位**：不监听任何端口、不实现 daemon、不跨机通信。这里定义的是
 * 「将来远端 worker 用同一形状」的协议面，宿主侧实现由 `RemoteTransport` 端口注入
 * （测试用进程内假传输；生产环境未配置传输时执行器直接回 `runtime_missing`）。
 *
 * 形状与 SPEC-kernel-流程与调度.md「调度」一致：领取按 run 粒度、租约 + 心跳、回执原样带回
 * `leaseId` / `turn`——远端与本地走同一条回执校验链路，不引入第二套终态语义。
 */
import type { RunEvent } from './entities'
import type { ExecutorIO, Receipt, Turn } from './executor'

/** 远端 Worker 协议版本：帧形状变化时递增。 */
export const WORKER_PROTOCOL_VERSION = 1

export const WORKER_FRAME_TYPES = [
  'hello',
  'claim',
  'heartbeat',
  'event',
  'receipt',
  'cancel',
] as const

export type WorkerFrameType = (typeof WORKER_FRAME_TYPES)[number]

/** 支持的执行器键由 worker 自报，不写死产品名。 */
export interface WorkerDescriptor {
  id: string
  name: string
  executorKeys: string[]
}

/** 一次领取：与 `run.claimed` 的租约语义一致。 */
export interface WorkerClaim {
  runId: string
  leaseId: string
  turn: number
  /** 租约到期时刻（ISO）；worker 必须在它之前回执或续租 */
  leaseUntil: string
}

export interface WorkerHelloFrame {
  v: typeof WORKER_PROTOCOL_VERSION
  type: 'hello'
  worker: WorkerDescriptor
}

export interface WorkerClaimFrame {
  v: typeof WORKER_PROTOCOL_VERSION
  type: 'claim'
  claim: WorkerClaim
  turn: Turn
}

/** 续租按 `leaseId` 匹配；迟到心跳不产生事实。 */
export interface WorkerHeartbeatFrame {
  v: typeof WORKER_PROTOCOL_VERSION
  type: 'heartbeat'
  claim: WorkerClaim
}

/** 执行中的增量，与本地执行器的 `ExecutorIO.emit` 同形。 */
export interface WorkerEventFrame {
  v: typeof WORKER_PROTOCOL_VERSION
  type: 'event'
  runId: string
  event: RunEvent
}

/** 终态回执须原样带回 `leaseId` 与 `turn`。 */
export interface WorkerReceiptFrame {
  v: typeof WORKER_PROTOCOL_VERSION
  type: 'receipt'
  runId: string
  receipt: Receipt
}

/** 宿主 → worker：取消（终止与回执由 worker 按本地取消时序完成）。 */
export interface WorkerCancelFrame {
  v: typeof WORKER_PROTOCOL_VERSION
  type: 'cancel'
  runId: string
}

export type HostToWorkerFrame = WorkerClaimFrame | WorkerCancelFrame

export type WorkerToHostFrame =
  WorkerHelloFrame | WorkerHeartbeatFrame | WorkerEventFrame | WorkerReceiptFrame

/** `execute` 必须响应 `signal`：abort 后尽快回 `cancelled`，且不再写帧。 */
export interface RemoteTransport {
  execute(turn: Turn, io: ExecutorIO, signal: AbortSignal): Promise<Receipt>
  /** 取消正在执行的 run（幂等；不存在的 run 直接返回） */
  cancel(runId: string): Promise<void>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseWorkerFrame(line: string): WorkerToHostFrame | null {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  if (!isRecord(value) || value['v'] !== WORKER_PROTOCOL_VERSION) return null
  switch (value['type']) {
    case 'hello': {
      const worker = value['worker']
      if (!isRecord(worker)) return null
      if (typeof worker['id'] !== 'string' || worker['id'].length === 0) return null
      if (typeof worker['name'] !== 'string' || worker['name'].length === 0) return null
      const keys = worker['executorKeys']
      if (!Array.isArray(keys) || keys.some((key) => typeof key !== 'string')) return null
      return {
        v: WORKER_PROTOCOL_VERSION,
        type: 'hello',
        worker: {
          id: worker['id'],
          name: worker['name'],
          executorKeys: keys as string[],
        },
      }
    }
    case 'heartbeat': {
      const claim = value['claim']
      if (!isRecord(claim)) return null
      if (typeof claim['runId'] !== 'string' || typeof claim['leaseId'] !== 'string') return null
      if (typeof claim['turn'] !== 'number' || typeof claim['leaseUntil'] !== 'string') return null
      return {
        v: WORKER_PROTOCOL_VERSION,
        type: 'heartbeat',
        claim: {
          runId: claim['runId'],
          leaseId: claim['leaseId'],
          turn: claim['turn'],
          leaseUntil: claim['leaseUntil'],
        },
      }
    }
    case 'event': {
      const event = value['event']
      if (typeof value['runId'] !== 'string' || !isRecord(event)) return null
      return {
        v: WORKER_PROTOCOL_VERSION,
        type: 'event',
        runId: value['runId'],
        event: event as unknown as RunEvent,
      }
    }
    case 'receipt': {
      const receipt = value['receipt']
      if (typeof value['runId'] !== 'string' || !isRecord(receipt)) return null
      return {
        v: WORKER_PROTOCOL_VERSION,
        type: 'receipt',
        runId: value['runId'],
        receipt: receipt as unknown as Receipt,
      }
    }
    default:
      return null
  }
}

export function encodeWorkerFrame(frame: HostToWorkerFrame): string {
  return JSON.stringify(frame) + '\n'
}
