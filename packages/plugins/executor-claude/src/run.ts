/** 提示词只走 stdin；无 cancel 帧故杀进程树；异常归一为回执，timeout 用 errorCode；续接重试由宿主负责。 */
import type { PermissionMode, RunErrorCode, RunEvent, RunUsage } from '@workbench/protocol/entities'
import { permissionModeOfAccess } from '@workbench/protocol/entities'
import type { ExecutorIO, Receipt, Turn } from '@workbench/protocol/executor'
import type { ExecutorContext } from '@workbench/capabilities/types'
import { createLineReader, parseFrame } from '@workbench/plugins-kit/jsonl'
import { claudeMcpConfigJson } from '@workbench/plugins-kit/receipt-mcp-config'
import { ALL_FULL_MCP_TOOL_NAMES } from '@workbench/plugins-kit/mcp-tools'
import { mapResultStatus, type NormalizedRunStatus } from '@workbench/plugins-kit/status'
import { tail, withStderr } from '@workbench/plugins-kit/text'
import { KILL_GRACE_MS, OUTPUT_TAIL_LIMIT, RUN_TIMEOUT_MS } from './constants'
import { emptyUsage, handleFrame, type ClaudeFrame, type ClaudeRunState } from './frames'
import { errMsg, startProcess, type ClaudeOptions } from './process'

export type { ClaudeOptions } from './process'

interface ClaudeRunOutcome {
  status: NormalizedRunStatus
  output: string
  error: string | null
  errorCode: RunErrorCode | null
  exitCode: number | null
  sessionId: string | null
  resumeRejected: boolean
  usage: RunUsage
  durationMs: number
}

/** 越界操作交给 CLI 自己判定，插件只映射三种模式。 */
const PERMISSION_ARGS: Record<PermissionMode, string> = {
  'read-only': 'plan',
  'workspace-write': 'acceptEdits',
  'danger-full-access': 'bypassPermissions',
}

const RESUME_REJECT_RE = /no conversation found|session.*not found|could not find session/i

/** 仅放开仓库内查询/构建/测试前缀；白名单只决定是否需审批，不构成沙箱，终端/网络/发布命令一律不入表。 */
export const WORKSPACE_ALLOWED_TOOLS: readonly string[] = [
  'Bash(pnpm:*)',
  'Bash(npx:*)',
  'Bash(node:*)',
  'Bash(python:*)',
  'Bash(python3:*)',
  'Bash(pip:*)',
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git rev-parse:*)',
  'Bash(ls:*)',
  'Bash(cat:*)',
  'Bash(grep:*)',
  'Bash(rg:*)',
  'Bash(find:*)',
  'Bash(sed:*)',
  'Bash(head:*)',
  'Bash(tail:*)',
  'Bash(wc:*)',
]

/** 参数逐项进 argv，不做 shell 拼接；固定 --permission-prompts none，避免无人工审批时挂起超时。 */
export function claudeArgs(
  permissionMode: PermissionMode,
  model: { provider: string; id: string } | null,
  effort: string | null,
  resumeSessionId: string | null,
  mcpConfigJson: string | null = null,
): string[] {
  const args = [
    '--print',
    '--output-format',
    'stream-json',
    // print + stream-json 下 --verbose 必需，否则 CLI 直接拒跑。
    '--verbose',
    '--permission-mode',
    PERMISSION_ARGS[permissionMode],
    '--permission-prompts',
    'none',
  ]
  // 无审批面时，MCP 工具须显式进 allowed-tools，否则 --permission-prompts none 会直接拒调。
  if (mcpConfigJson !== null) args.push('--mcp-config', mcpConfigJson)
  if (permissionMode === 'workspace-write') {
    const allowed = [
      ...WORKSPACE_ALLOWED_TOOLS,
      ...(mcpConfigJson !== null ? ALL_FULL_MCP_TOOL_NAMES : []),
    ]
    args.push('--allowed-tools', ...allowed)
  } else if (mcpConfigJson !== null) {
    args.push('--allowed-tools', ...ALL_FULL_MCP_TOOL_NAMES)
  }
  // --model 不吃 provider/id，只传模型名。
  if (model) args.push('--model', model.id)
  if (effort) args.push('--effort', effort)
  if (resumeSessionId) args.push('--resume', resumeSessionId)
  return args
}

export function mapResultSubtype(
  subtype: string | undefined,
  isError: boolean,
): NormalizedRunStatus {
  const value = (subtype ?? '').trim().toLowerCase()
  if (/cancel|abort/.test(value)) return 'cancelled'
  if (isError) return 'failed'
  return mapResultStatus(value)
}

function toReceipt(turn: Turn, outcome: ClaudeRunOutcome): Receipt {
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
  return receipt
}

function failureOutcome(
  base: Omit<ClaudeRunOutcome, 'status' | 'errorCode' | 'error'>,
  errorCode: RunErrorCode,
  message: string,
): ClaudeRunOutcome {
  return {
    ...base,
    status:
      errorCode === 'timeout' ? 'timeout' : errorCode === 'cancelled' ? 'cancelled' : 'failed',
    errorCode,
    error: message,
  }
}

export async function executeClaudeRun(
  ctx: ExecutorContext,
  turn: Turn,
  io: ExecutorIO,
  options: ClaudeOptions = {},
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
    })
  }

  // 运行配置来自宿主折算的 Turn；cwd 缺省回落到宿主注入的默认目录。
  const modelSelection = turn.model ?? null
  const cwd = turn.cwd || sdk.paths.cwd
  const resumeSessionId = turn.resumeSessionId ?? null
  const mcpTool = sdk.paths.receiptTool ?? null
  const mcpConfigJson = mcpTool === null ? null : claudeMcpConfigJson(mcpTool, turn.mcpEnv)
  const launched = startProcess(
    sdk,
    runtime.command,
    claudeArgs(
      permissionModeOfAccess(turn.access),
      modelSelection,
      turn.effort ?? null,
      resumeSessionId,
      mcpConfigJson,
    ),
    cwd,
    turn.env ?? {},
    turn.envUnset,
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
    })
  }
  const child = launched.process
  // pid 是崩溃对账的唯一线索：spawn 成功立即上报。
  if (child.pid !== undefined) io.process?.(child.pid)
  const state: ClaudeRunState = {
    ready: false,
    sessionId: null,
    cliVersion: null,
    text: '',
    usage,
    toolNames: {},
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

  const killTreeOrChild = (signal: NodeJS.Signals): void => {
    if (child.pid !== undefined) sdk.process.killTree(child.pid, signal)
    else child.kill(signal)
  }

  return await new Promise<Receipt>((resolve) => {
    let settled = false
    let closed = false
    let exitCode: number | null = null
    let stderrText = ''
    let timedOut = false
    let cancelRequested = false
    let spawnError: Error | null = null
    const timers: {
      timeout?: ReturnType<typeof setTimeout>
      kill?: ReturnType<typeof setTimeout>
    } = {}

    const lines = createLineReader((line) => {
      const frame = parseFrame<ClaudeFrame>(line)
      if (!frame) return
      handleFrame(frame, state, emit)
    })

    const clearTimers = (): void => {
      clearTimeout(timers.timeout)
      if (timers.kill !== undefined) clearTimeout(timers.kill)
    }

    const terminate = (): void => {
      if (closed) return
      cancelRequested = true
      killTreeOrChild('SIGTERM')
      timers.kill = setTimeout(() => {
        // 重复 terminate 会留下已排定的旧定时器；进程退出后 closed 守卫避免误杀已回收 pid。
        if (closed) return
        killTreeOrChild('SIGKILL')
      }, options.grace?.kill ?? KILL_GRACE_MS)
    }

    const onAbort = (): void => terminate()

    const buildOutcome = (): ClaudeRunOutcome => {
      const output = state.result?.output ? state.result.output : state.text
      const sessionId = state.result?.sessionId ?? state.sessionId
      const versionTag = state.cliVersion ? `（claude ${state.cliVersion}）` : ''
      const base = {
        output,
        exitCode,
        sessionId,
        resumeRejected:
          Boolean(resumeSessionId) && state.result === null && RESUME_REJECT_RE.test(stderrText),
        usage: state.usage,
        durationMs: sdk.now() - started,
      }
      if (state.result) {
        const status = mapResultSubtype(state.result.subtype ?? undefined, state.result.isError)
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
            : status === 'cancelled'
              ? '已取消'
              : withStderr(
                  `执行未成功（subtype=${state.result.subtype ?? '空'}` +
                    `${state.result.isError ? '，is_error=true' : ''}）`,
                  stderrText,
                  'claude stderr',
                )
        return { ...base, status, errorCode, error: message }
      }

      if (timedOut) return failureOutcome(base, 'timeout', `运行超时（${timeoutMs}ms）`)
      if (cancelRequested) return failureOutcome(base, 'cancelled', '已取消')
      if (spawnError) {
        return failureOutcome(
          base,
          'spawn_failed',
          withStderr(errMsg(spawnError), stderrText, 'claude stderr'),
        )
      }
      if (!state.ready) {
        return failureOutcome(
          base,
          'protocol_error',
          withStderr('运行时协议未就绪进程就退出了（未收到 init 帧）', stderrText, 'claude stderr'),
        )
      }
      if (exitCode !== null && exitCode !== 0) {
        return failureOutcome(
          base,
          'exit_nonzero',
          withStderr(`退出码 ${exitCode}${versionTag}`, stderrText, 'claude stderr'),
        )
      }
      return failureOutcome(
        base,
        'no_result',
        withStderr(`进程结束但没有返回终态结果${versionTag}`, stderrText, 'claude stderr'),
      )
    }

    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimers()
      turn.signal.removeEventListener('abort', onAbort)
      try {
        child.stdin?.end()
      } catch {
        // 管道已关闭：无需收尾。
      }
      const outcome = buildOutcome()
      if (outcome.sessionId !== null) io.session?.(outcome.sessionId)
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

    try {
      child.stdin?.write(turn.prompt)
      child.stdin?.end()
    } catch (e) {
      // 写不进 stdin 说明子进程已退出：按启动失败收口，避免悬挂。
      spawnError = new Error(`无法写入提示词（子进程已退出）：${errMsg(e)}`)
      killTreeOrChild('SIGKILL')
      finish()
    }
  })
}
