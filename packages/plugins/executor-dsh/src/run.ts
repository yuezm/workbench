/** 超时/取消走 cancel 帧再杀进程树；异常归一为回执，timeout 用 errorCode；续接重试由宿主负责。 */
import type { RunErrorCode, RunEvent, RunUsage } from '@workbench/protocol/entities'
import { permissionModeOfAccess } from '@workbench/protocol/entities'
import type { ExecutorIO, Receipt, Turn } from '@workbench/protocol/executor'
import type { ExecutorContext } from '@workbench/capabilities/types'
import { createLineReader, parseFrame } from '@workbench/plugins-kit/jsonl'
import { addReceiptIssues, applyReceiptBlock } from '@workbench/plugins-kit/receipt-block'
import type { ReceiptBlock, ReceiptDrop } from '@workbench/plugins-kit/receipt-fields'
import { applyReceiptFields } from '@workbench/plugins-kit/receipt-fields'
import { dshReceiptMcpServers } from '@workbench/plugins-kit/receipt-mcp-config'
import { mapResultStatus, type NormalizedRunStatus } from '@workbench/plugins-kit/status'
import { tail, withStderr } from '@workbench/plugins-kit/text'
import {
  CANCEL_GRACE_MS,
  DSH_PROTOCOL_VERSION,
  KILL_GRACE_MS,
  OUTPUT_TAIL_LIMIT,
  RUN_TIMEOUT_MS,
} from './constants'
import { handleFrame, type DshFrame, type DshRunState } from './frames'
import { dshEnv, errMsg, startProcess, type DshOptions } from './process'

export type { DshOptions } from './process'

interface DshRunOutcome {
  status: NormalizedRunStatus
  output: string
  error: string | null
  errorCode: RunErrorCode | null
  exitCode: number | null
  sessionId: string | null
  resumeRejected: boolean
  usage: RunUsage
  durationMs: number
  toolReceipt: ReceiptBlock | null
  toolReceiptDrops: ReceiptDrop[]
}

const emptyUsage = (): RunUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})

export interface ExecutorTimers {
  timeout?: ReturnType<typeof setTimeout>
  cancelGrace?: ReturnType<typeof setTimeout>
  kill?: ReturnType<typeof setTimeout>
}

export function clearExecutorTimers(timers: ExecutorTimers): void {
  if (timers.timeout !== undefined) clearTimeout(timers.timeout)
  if (timers.cancelGrace !== undefined) clearTimeout(timers.cancelGrace)
  if (timers.kill !== undefined) clearTimeout(timers.kill)
}

function toReceipt(turn: Turn, outcome: DshRunOutcome): Receipt {
  const receipt: Receipt = {
    status: outcome.status === 'timeout' ? 'failed' : outcome.status,
    leaseId: turn.leaseId,
    turn: turn.turn,
    output: outcome.output,
    usage: outcome.usage,
    durationMs: outcome.durationMs,
  }
  if (outcome.sessionId !== null) receipt.sessionId = outcome.sessionId
  if (outcome.error !== null) receipt.error = outcome.error
  if (outcome.errorCode !== null) receipt.errorCode = outcome.errorCode
  if (outcome.exitCode !== null) receipt.exitCode = outcome.exitCode
  if (outcome.resumeRejected) receipt.resumeRejected = true
  // 先按文本通道解析回执，再用工具通道覆盖；结构化参数优先，二者都不改终态与 output。
  applyReceiptBlock(receipt, outcome.output)
  if (outcome.toolReceipt !== null) applyReceiptFields(receipt, outcome.toolReceipt)
  addReceiptIssues(receipt, outcome.toolReceiptDrops)
  return receipt
}

function failureOutcome(
  base: Omit<DshRunOutcome, 'status' | 'errorCode' | 'error'>,
  errorCode: RunErrorCode,
  message: string,
): DshRunOutcome {
  return {
    ...base,
    status:
      errorCode === 'timeout' ? 'timeout' : errorCode === 'cancelled' ? 'cancelled' : 'failed',
    errorCode,
    error: message,
  }
}

export async function executeDshRun(
  ctx: ExecutorContext,
  turn: Turn,
  io: ExecutorIO,
  options: DshOptions = {},
): Promise<Receipt> {
  const { sdk, runtime } = ctx
  const started = sdk.now()
  const usage = emptyUsage()
  const timeoutMs = turn.timeoutMs > 0 ? turn.timeoutMs : (options.timeouts?.run ?? RUN_TIMEOUT_MS)

  if (turn.signal.aborted) {
    return toReceipt(turn, {
      status: 'cancelled',
      output: '',
      error: '已取消',
      errorCode: 'cancelled',
      exitCode: null,
      sessionId: null,
      resumeRejected: false,
      usage,
      durationMs: 0,
      toolReceipt: null,
      toolReceiptDrops: [],
    })
  }

  const modelSelection = turn.model ?? null

  // dsh 要求 execute.cwd 为非空绝对路径，空串回落到宿主默认目录 sdk.paths.cwd。
  const cwd = turn.cwd || sdk.paths.cwd
  const launched = startProcess(
    sdk,
    runtime.command,
    ['--profile', runtime.profile, '--stdio'],
    cwd,
    dshEnv(permissionModeOfAccess(turn.access), sdk.paths.sessionRoot, turn.env),
  )
  if ('error' in launched) {
    return toReceipt(turn, {
      status: 'failed',
      output: '',
      error: launched.error,
      errorCode: 'spawn_failed',
      exitCode: null,
      sessionId: null,
      resumeRejected: false,
      usage,
      durationMs: 0,
      toolReceipt: null,
      toolReceiptDrops: [],
    })
  }
  const child = launched.process
  // pid 是崩溃对账的唯一线索：spawn 成功立即上报。
  if (child.pid !== undefined) io.process?.(child.pid)
  const state: DshRunState = {
    ready: false,
    sessionId: null,
    protocolError: '',
    text: '',
    usage,
    receipt: null,
    receiptDrops: [],
    result: null,
  }

  let seq = 0
  const emit = (event: Omit<RunEvent, 'seq'>): void => {
    seq += 1
    try {
      io.emit({ ...event, seq })
    } catch {
      // 订阅方异常不能打断协议读取。
    }
  }

  const writeFrame = (frame: Record<string, unknown>): boolean => {
    try {
      child.stdin?.write(JSON.stringify(frame) + '\n')
      return true
    } catch {
      // stdin 已关闭时写入失败返回 false，由调用点按启动失败收口。
      return false
    }
  }

  const requestId = turn.leaseId

  return await new Promise<Receipt>((resolve) => {
    let settled = false
    let closed = false
    let exitCode: number | null = null
    let stderrText = ''
    let timedOut = false
    let cancelRequested = false
    let spawnError: Error | null = null
    let reportedSession: string | null = null
    const timers: ExecutorTimers = {}

    const lines = createLineReader((line) => {
      const frame = parseFrame<DshFrame>(line)
      if (!frame) return
      handleFrame(frame, requestId, state, emit)
      // 会话 id 一到就上报，不能等终态：租约被回收时没有回执，重领只能从零重读仓库。
      if (state.sessionId !== null && state.sessionId !== reportedSession) {
        reportedSession = state.sessionId
        io.session?.(reportedSession)
      }
    })

    const terminate = (): void => {
      if (closed) return
      cancelRequested = true
      writeFrame({ v: DSH_PROTOCOL_VERSION, type: 'cancel', request_id: requestId })
      timers.cancelGrace = setTimeout(() => {
        if (closed) return
        if (child.pid !== undefined) sdk.process.killTree(child.pid, 'SIGTERM')
        else child.kill('SIGTERM')
        timers.kill = setTimeout(() => {
          if (closed) return
          if (child.pid !== undefined) sdk.process.killTree(child.pid, 'SIGKILL')
          else child.kill('SIGKILL')
        }, options.grace?.kill ?? KILL_GRACE_MS)
      }, options.grace?.cancel ?? CANCEL_GRACE_MS)
    }

    const onAbort = (): void => terminate()

    const buildOutcome = (): DshRunOutcome => {
      const output = state.result?.output ? state.result.output : state.text
      const sessionId = state.result?.sessionId ?? state.sessionId
      const base = {
        output,
        exitCode,
        sessionId,
        resumeRejected: state.result?.resumeRejected ?? false,
        usage,
        durationMs: sdk.now() - started,
        toolReceipt: state.receipt,
        toolReceiptDrops: state.receiptDrops,
      }
      if (state.result) {
        const status = mapResultStatus(state.result.status)
        const errorCode: RunErrorCode | null =
          status === 'succeeded'
            ? null
            : status === 'cancelled'
              ? 'cancelled'
              : status === 'timeout'
                ? 'timeout'
                : 'run_failed'
        const message =
          status === 'succeeded'
            ? null
            : state.result.error ||
              state.protocolError ||
              (status === 'cancelled'
                ? '已取消'
                : `执行未成功（status=${state.result.status ?? '空'}）`)
        return {
          ...base,
          status,
          errorCode,
          error: message,
        }
      }

      if (timedOut) return failureOutcome(base, 'timeout', `运行超时（${timeoutMs}ms）`)
      if (cancelRequested) return failureOutcome(base, 'cancelled', '已取消')
      if (spawnError) {
        return failureOutcome(base, 'spawn_failed', withStderr(errMsg(spawnError), stderrText))
      }
      if (state.protocolError) {
        return failureOutcome(base, 'protocol_error', withStderr(state.protocolError, stderrText))
      }
      if (!state.ready) {
        return failureOutcome(
          base,
          'protocol_error',
          withStderr('运行时协议未就绪进程就退出了（profile 是否支持 --stdio？）', stderrText),
        )
      }
      if (exitCode !== null && exitCode !== 0) {
        return failureOutcome(base, 'exit_nonzero', withStderr(`退出码 ${exitCode}`, stderrText))
      }
      return failureOutcome(base, 'no_result', withStderr('进程结束但没有返回终态结果', stderrText))
    }

    const finish = (): void => {
      if (settled) return
      settled = true
      clearExecutorTimers(timers)
      turn.signal.removeEventListener('abort', onAbort)
      try {
        child.stdin?.end()
      } catch {
        // 管道已关闭：无需收尾。
      }
      const outcome = buildOutcome()
      if (outcome.sessionId !== null && outcome.sessionId !== reportedSession) {
        reportedSession = outcome.sessionId
        io.session?.(outcome.sessionId)
      }
      resolve(toReceipt(turn, outcome))
    }

    timers.timeout = setTimeout(() => {
      timedOut = true
      terminate()
    }, timeoutMs)
    child.stdout?.on('data', (chunk: Buffer | string) => {
      lines.push(chunk.toString())
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderrText = tail(stderrText + chunk.toString(), OUTPUT_TAIL_LIMIT)
    })
    child.onError((error) => {
      spawnError = error
      finish()
    })
    child.onClose((code) => {
      closed = true
      exitCode = code
      lines.flush()
      finish()
    })
    turn.signal.addEventListener('abort', onAbort, { once: true })

    const executeFrame: Record<string, unknown> = {
      v: DSH_PROTOCOL_VERSION,
      type: 'execute',
      request_id: requestId,
      prompt: turn.prompt,
      // 回执工具 server 仅在可用时注入；缺省或注入失败退回 []，纯文本通道照常工作。
      mcp_servers: dshReceiptMcpServers(sdk.paths.receiptTool),
    }
    if (cwd !== undefined) executeFrame.cwd = cwd
    if (modelSelection) executeFrame.model = modelSelection
    if (turn.effort) executeFrame.reasoning_effort = turn.effort
    if (turn.resumeSessionId) executeFrame.resume_session_id = turn.resumeSessionId
    if (!writeFrame(executeFrame)) {
      // 写不进 execute 帧说明子进程已退：按启动失败收口，避免悬挂。
      spawnError = new Error('无法写入 execute 帧（子进程已退出）')
      if (child.pid !== undefined) sdk.process.killTree(child.pid)
      else child.kill('SIGKILL')
      finish()
    }
  })
}
