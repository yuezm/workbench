/** 不抛异常，失败归一为回执；超时/取消走 session/cancel 再杀进程树，timeout 用 errorCode；续接重试由宿主负责。 */
import type { RunErrorCode, RunEvent, RunUsage } from '@workbench/protocol/entities'
import { permissionModeOfAccess } from '@workbench/protocol/entities'
import type { ExecutorIO, Receipt, Turn } from '@workbench/protocol/executor'
import type { ExecutorContext } from '@workbench/capabilities/types'
import { addReceiptIssues, applyReceiptBlock } from '@workbench/plugins-kit/receipt-block'
import type { ReceiptBlock, ReceiptDrop } from '@workbench/plugins-kit/receipt-fields'
import { applyReceiptFields } from '@workbench/plugins-kit/receipt-fields'
import type { NormalizedRunStatus } from '@workbench/plugins-kit/status'
import { withStderr } from '@workbench/plugins-kit/text'
import {
  ACP_PROTOCOL_VERSION,
  CANCEL_GRACE_MS,
  KILL_GRACE_MS,
  PROBE_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  RUN_TIMEOUT_MS,
} from './constants'
import {
  applyPromptUsage,
  handleSessionUpdate,
  mapStopReason,
  decidePermission,
  STOP_REASON_NOTES,
  type HermesRunState,
} from './frames'
import { hermesManifest } from './manifest'
import { errMsg, startProcess, type HermesOptions } from './process'
import { applySessionConfig, initializeAcp, openSession, type AcpSessionState } from './session'
import { connect } from './wire'

export type { HermesOptions } from './process'

interface HermesRunOutcome {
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

interface RunFailure {
  code: RunErrorCode
  message: string
}

const emptyUsage = (): RunUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})

function toReceipt(turn: Turn, outcome: HermesRunOutcome): Receipt {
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
  base: Omit<HermesRunOutcome, 'status' | 'errorCode' | 'error'>,
  errorCode: RunErrorCode,
  message: string,
): HermesRunOutcome {
  return {
    ...base,
    status:
      errorCode === 'timeout' ? 'timeout' : errorCode === 'cancelled' ? 'cancelled' : 'failed',
    errorCode,
    error: message,
  }
}

const protocolVersionMessage = (actual: number | null): string =>
  `不兼容的协议版本：${actual === null ? '缺失' : String(actual)}（需要 ${ACP_PROTOCOL_VERSION}）`

export async function executeHermesRun(
  ctx: ExecutorContext,
  turn: Turn,
  io: ExecutorIO,
  options: HermesOptions = {},
): Promise<Receipt> {
  const { sdk, runtime } = ctx
  const started = sdk.now()
  const usage = emptyUsage()
  const handshakeTimeout = options.timeouts?.probe ?? PROBE_TIMEOUT_MS
  const requestTimeout = options.timeouts?.request ?? REQUEST_TIMEOUT_MS
  const graceCancel = options.grace?.cancel ?? CANCEL_GRACE_MS
  const graceKill = options.grace?.kill ?? KILL_GRACE_MS
  const timeoutMs = turn.timeoutMs > 0 ? turn.timeoutMs : (options.timeouts?.run ?? RUN_TIMEOUT_MS)
  const resumeSessionId = turn.resumeSessionId ?? null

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

  // 运行配置来自宿主折算的 Turn；cwd 缺省回落到宿主默认目录。
  const modelSelection = turn.model ?? null
  const cwd = turn.cwd || sdk.paths.cwd
  const launched = startProcess(sdk, runtime.command, ['acp'], cwd, turn.env ?? {})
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

  const state: HermesRunState = {
    sessionId: null,
    text: '',
    usage,
    toolResults: new Set<string>(),
    receipt: null,
    receiptDrops: [],
    result: null,
    resumeRejected: false,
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

  const link = connect(sdk, child, {
    onNotify: (method, params) => {
      if (method !== 'session/update') return
      handleSessionUpdate(params, state, emit)
    },
    onRequest: (method, params) => {
      if (method !== 'session/request_permission') return null
      // 审批请求必须回帧，否则对端一直等待。
      const decision = decidePermission(params, permissionModeOfAccess(turn.access))
      sdk.log(
        `ACP 审批请求（${decision.tool || '未命名工具'}）：${
          decision.allowed ? '允许' : '拒绝'
        }；选项 ${decision.options.join(' / ') || '无'}`,
      )
      emit({
        type: 'tool_call',
        tool: decision.tool,
        callId: decision.callId,
        input: JSON.stringify({ options: decision.options }),
      })
      return decision.result
    },
  })

  const timers: {
    cancelGrace?: ReturnType<typeof setTimeout>
    kill?: ReturnType<typeof setTimeout>
  } = {}
  let terminating = false
  let timedOut = false
  let cancelled = false
  // 在下面同步赋值；! 只让 TS 认可，不引入运行时占位函数。
  let signalStop!: () => void
  const stopSignal = new Promise<void>((resolve) => {
    signalStop = resolve
  })

  // 超时定时器在首个 await 前装好且句柄为 const，收尾可无条件清理。
  const timeoutTimer = setTimeout(() => {
    timedOut = true
    terminate()
  }, timeoutMs)

  const clearTimers = (): void => {
    clearTimeout(timeoutTimer)
    if (timers.cancelGrace !== undefined) clearTimeout(timers.cancelGrace)
    if (timers.kill !== undefined) clearTimeout(timers.kill)
  }

  const terminate = (): void => {
    if (terminating || link.closed()) return
    terminating = true
    if (state.sessionId !== null) link.acp.notify('session/cancel', { sessionId: state.sessionId })
    // 先拒绝等待中的请求；取消期间的 update 仍入事件流，但终态以本函数归一结果为准。
    link.acp.dispose('运行已终止')
    // 进程已退出时 clearTimers 会清掉下面的定时器，无需重复判断 closed()。
    timers.cancelGrace = setTimeout(() => {
      link.kill('SIGTERM')
      timers.kill = setTimeout(() => {
        link.kill('SIGKILL')
        // 对端不吐 close 事件时也必须放行，避免回执悬挂。
        signalStop()
      }, graceKill)
    }, graceCancel)
  }

  const onAbort = (): void => {
    cancelled = true
    terminate()
  }

  const settle = (): void => {
    clearTimers()
    if (link.closed()) return
    try {
      child.stdin?.end()
    } catch {
      // 管道已关闭：无需收尾。
    }
    link.kill('SIGTERM')
    timers.kill = setTimeout(() => {
      link.kill('SIGKILL')
      signalStop()
    }, graceKill)
  }

  const stopping = (): boolean => terminating || link.closed() || link.error() !== null

  turn.signal.addEventListener('abort', onAbort, { once: true })

  let failure: RunFailure | null = null
  let sessionReady = false

  try {
    const info = await initializeAcp(link.acp, hermesManifest.version, handshakeTimeout)
    if (info.protocolVersion !== ACP_PROTOCOL_VERSION) {
      throw new Error(protocolVersionMessage(info.protocolVersion))
    }

    let opened: AcpSessionState | null = null
    if (resumeSessionId !== null) {
      try {
        opened = await openSession(
          link.acp,
          { cwd, resumeSessionId, receiptTool: sdk.paths.receiptTool },
          handshakeTimeout,
        )
      } catch (error) {
        state.resumeRejected = true
        failure = {
          code: 'run_failed',
          message: withStderr(`续接会话被拒：${errMsg(error)}`, link.stderr(), 'hermes stderr'),
        }
      }
    } else {
      opened = await openSession(
        link.acp,
        { cwd, resumeSessionId: null, receiptTool: sdk.paths.receiptTool },
        handshakeTimeout,
      )
    }

    if (failure === null) {
      const sessionId = opened?.sessionId ?? resumeSessionId
      if (sessionId === null) throw new Error('session/new 没有返回 sessionId')
      state.sessionId = sessionId
      io.session?.(sessionId)
      if (opened !== null) {
        await applySessionConfig(link.acp, opened, {
          sessionId,
          permissionMode: permissionModeOfAccess(turn.access),
          model: modelSelection,
          log: (line) => sdk.log(line),
          timeoutMs: requestTimeout,
        })
      }
      // ACP 无 reasoningEffort 方法，hermes acp 也无对应启动参数；不能错拼 --reasoning 改启动命令。
      sessionReady = true
    }
  } catch (error) {
    if (!stopping()) {
      failure = {
        code: 'protocol_error',
        message: withStderr(errMsg(error), link.stderr(), 'hermes stderr'),
      }
    }
  }

  if (sessionReady) {
    try {
      const result = await link.acp.request(
        'session/prompt',
        { sessionId: state.sessionId, prompt: [{ type: 'text', text: turn.prompt }] },
        // prompt 等待多留一次请求超时余量，让 turn 超时先触发并归一为 timeout，而非 run_failed。
        timeoutMs + requestTimeout,
      )
      state.result = {
        stopReason: typeof result.stopReason === 'string' ? result.stopReason : '',
      }
      applyPromptUsage(state, result.usage)
    } catch (error) {
      if (!stopping() && !timedOut) {
        failure = {
          code: 'run_failed',
          message: withStderr(errMsg(error), link.stderr(), 'hermes stderr'),
        }
      }
    }
  }

  if (!terminating) settle()
  await Promise.race([link.exited, stopSignal])
  clearTimers()
  turn.signal.removeEventListener('abort', onAbort)

  const stopReason = state.result?.stopReason ?? null
  const base = {
    output: state.text,
    exitCode: link.exitCode(),
    sessionId: state.sessionId,
    resumeRejected: state.resumeRejected,
    usage: state.usage,
    durationMs: sdk.now() - started,
    toolReceipt: state.receipt,
    toolReceiptDrops: state.receiptDrops,
  }

  if (stopReason !== null) {
    const status = mapStopReason(stopReason)
    if (status === 'succeeded') {
      return toReceipt(turn, {
        ...base,
        status,
        errorCode: null,
        error: STOP_REASON_NOTES[stopReason.trim()] ?? null,
      })
    }
    if (status === 'cancelled') {
      return toReceipt(turn, { ...base, status, errorCode: 'cancelled', error: '已取消' })
    }
    return toReceipt(
      turn,
      failureOutcome(base, 'run_failed', `执行未成功（stopReason=${stopReason || '空'}）`),
    )
  }

  if (timedOut) {
    return toReceipt(turn, failureOutcome(base, 'timeout', `运行超时（${timeoutMs}ms）`))
  }
  if (cancelled) {
    return toReceipt(turn, failureOutcome(base, 'cancelled', '已取消'))
  }
  if (failure !== null) {
    return toReceipt(turn, failureOutcome(base, failure.code, failure.message))
  }
  const spawnError = link.error()
  if (spawnError !== null) {
    return toReceipt(
      turn,
      failureOutcome(
        base,
        'spawn_failed',
        withStderr(errMsg(spawnError), link.stderr(), 'hermes stderr'),
      ),
    )
  }
  if (base.exitCode !== null && base.exitCode !== 0) {
    return toReceipt(
      turn,
      failureOutcome(
        base,
        'exit_nonzero',
        withStderr(`退出码 ${base.exitCode}`, link.stderr(), 'hermes stderr'),
      ),
    )
  }
  return toReceipt(
    turn,
    failureOutcome(
      base,
      'no_result',
      withStderr('进程结束但没有返回终态结果', link.stderr(), 'hermes stderr'),
    ),
  )
}
