/** 提示词只作独立 argv 或 stdin，绝不拼 shell；异常归一为回执；多步共用整轮超时。 */
import type { GateCheck, RunErrorCode, RunEvent, RunUsage } from '@workbench/protocol/entities'
import type { ExecutorIO, Receipt, Turn, TurnStep } from '@workbench/protocol/executor'
import type { ExecutorContext, Spawned } from '@workbench/capabilities/types'
import { expandArgs, parseArgsTemplate } from '@workbench/plugins-kit/argv'
import { envUnsetOf } from '@workbench/plugins-kit/executor-env'
import { errMsg } from '@workbench/plugins-kit/executor-kit'
import { applyReceiptBlock } from '@workbench/plugins-kit/receipt-block'
import { tail, withStderr } from '@workbench/plugins-kit/text'

const DEFAULT_TIMEOUT_MS = 30 * 60_000
const STDERR_TAIL_LIMIT = 4_000
/** 证据标签上限：与协议层 checkGateCheck 的 cmd 口径（500）留出余量。 */
const CMD_LABEL_LIMIT = 500
const CMD_SCRIPT_RE = /\.(cmd|bat)$/i
/** cmd.exe 会重新解析命令行，批处理不能用 {prompt}，否则提示词字符可能被二次解释。 */
const BATCH_PROMPT_UNSUPPORTED =
  'Windows .cmd/.bat 不能用 {prompt} 传提示词（cmd.exe 会重新解析参数）；请从参数模板移除 {prompt}，提示词将经 stdin 传入'
/** 插件拿不到 process.platform，用 resolve 返回的绝对路径形态判断 Windows。 */
const WINDOWS_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/
const STDERR_TAG = 'command stderr'

/** 仅测试覆盖默认超时；生产使用常量缺省。 */
export interface CommandOptions {
  defaultTimeoutMs?: number
}

interface CommandOutcome {
  status: 'succeeded' | 'failed' | 'cancelled'
  output: string
  error?: string
  errorCode?: RunErrorCode
  exitCode?: number | null
  checks?: GateCheck[]
}

/** 判别联合让调用方窄化后直接取实值，避免退出码/原因的空值兜底分支。 */
type StepOutcome =
  | { ended: 'done'; output: string; stderr: string; exitCode: number; error: '' }
  | {
      ended: 'timeout' | 'cancelled' | 'spawn_failed' | 'run_failed'
      output: string
      stderr: string
      exitCode: null
      error: string
    }

const emptyUsage = (): RunUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})

function toReceipt(turn: Turn, outcome: CommandOutcome, durationMs: number): Receipt {
  const receipt: Receipt = {
    status: outcome.status,
    leaseId: turn.leaseId,
    turn: turn.turn,
    output: outcome.output,
    usage: emptyUsage(),
    durationMs,
  }
  if (outcome.error !== undefined) receipt.error = outcome.error
  if (outcome.errorCode !== undefined) receipt.errorCode = outcome.errorCode
  if (typeof outcome.exitCode === 'number') receipt.exitCode = outcome.exitCode
  applyReceiptBlock(receipt, outcome.output)
  // 脚本轮的退出码以执行器实测为准，覆盖脚本自报的 checks。
  if (outcome.checks !== undefined) receipt.checks = outcome.checks
  return receipt
}

const isWindowsCommandScript = (file: string): boolean =>
  WINDOWS_PATH_RE.test(file) && CMD_SCRIPT_RE.test(file)

function stepLabel(command: string, step: TurnStep): string {
  const text = step.label.trim() !== '' ? step.label.trim() : [command, ...step.args].join(' ')
  return text.length > CMD_LABEL_LIMIT ? text.slice(0, CMD_LABEL_LIMIT) : text
}

export async function executeCommandRun(
  ctx: ExecutorContext,
  turn: Turn,
  io: ExecutorIO,
  options: CommandOptions = {},
): Promise<Receipt> {
  const { sdk, runtime } = ctx
  const started = sdk.now()
  const report = (outcome: CommandOutcome): Receipt => toReceipt(turn, outcome, sdk.now() - started)

  if (turn.signal.aborted) {
    return report({ status: 'cancelled', output: '', error: '已取消', errorCode: 'cancelled' })
  }

  // 项数、长度、占位符白名单由协议层与 IPC 校验；插件只防御非法 JSON。
  let steps: TurnStep[]
  let promptInArgs = false
  if (turn.steps !== undefined) {
    steps = [...turn.steps]
  } else {
    let template: string[]
    try {
      template = parseArgsTemplate(runtime.argsTemplate)
    } catch (error) {
      return report({ status: 'failed', output: '', error: errMsg(error), errorCode: 'run_failed' })
    }
    const expanded = expandArgs(template, {
      // {model} 保持 provider/model 原文，与配置形态一致。
      model: turn.model ? `${turn.model.provider}/${turn.model.id}` : '',
      effort: turn.effort ?? '',
      cwd: turn.cwd || sdk.paths.cwd || '',
      context: turn.contextFile ?? '',
      prompt: turn.prompt,
    })
    steps = [{ label: '', args: expanded.args }]
    promptInArgs = expanded.promptInArgs
  }
  const isScript = turn.steps !== undefined

  // 命令只来自运行时连接；脚本轮的步骤不能自带可执行文件。
  const commandName = runtime.command
  const resolved = sdk.process.resolve(commandName)
  if (!resolved.path) {
    return report({
      status: 'failed',
      output: '',
      error: resolved.error ?? `找不到可执行文件：${commandName}`,
      errorCode: 'spawn_failed',
    })
  }

  // cwd 缺省回落宿主默认目录；空串不能传给 spawn，否则 ENOENT。
  const cwd = turn.cwd || sdk.paths.cwd
  const command = resolved.path
  if (isWindowsCommandScript(command) && promptInArgs) {
    return report({
      status: 'failed',
      output: '',
      error: BATCH_PROMPT_UNSUPPORTED,
      errorCode: 'run_failed',
    })
  }

  const budgetMs =
    turn.timeoutMs > 0 ? turn.timeoutMs : (options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS)
  const deadline = started + budgetMs
  const runAll = turn.runAll !== false

  let seq = 0
  const emit = (event: Omit<RunEvent, 'seq'>): void => {
    seq += 1
    try {
      io.emit({ ...event, seq })
    } catch {
      // 订阅方异常不能打断执行。
    }
  }

  let output = ''
  const checks: GateCheck[] = []
  let first: { code: number; error: string } | null = null
  const evidence = (): GateCheck[] | undefined => (isScript ? checks : undefined)

  for (const [index, step] of steps.entries()) {
    if (turn.signal.aborted) {
      return report({
        status: 'cancelled',
        output,
        error: '已取消',
        errorCode: 'cancelled',
        exitCode: null,
        checks: evidence(),
      })
    }
    const remaining = deadline - sdk.now()
    if (remaining <= 0) {
      return report({
        status: 'failed',
        output,
        error: `运行超时（${budgetMs}ms）`,
        errorCode: 'timeout',
        exitCode: null,
        checks: evidence(),
      })
    }
    if (steps.length > 1) {
      const header = `## ${stepLabel(command, step)}\n\n`
      output += header
      emit({ type: 'text', text: header })
    }

    const outcome = await runStep({
      step,
      index,
      command,
      cwd,
      env: turn.env ?? {},
      envUnset: turn.envUnset,
      timeoutMs: remaining,
      // 提示词只喂第一步且仅走 stdin；模板已含 {prompt} 或空串时不写。
      stdin: promptInArgs || index > 0 || turn.prompt === '' ? null : turn.prompt,
      sdk,
      io,
      signal: turn.signal,
      emit,
    })
    output += outcome.output
    if (outcome.ended !== 'done') {
      if (outcome.ended === 'cancelled') {
        return report({
          status: 'cancelled',
          output,
          error: outcome.error,
          errorCode: 'cancelled',
          exitCode: null,
          checks: evidence(),
        })
      }
      return report({
        status: 'failed',
        output,
        error: outcome.error,
        errorCode: outcome.ended,
        exitCode: null,
        checks: evidence(),
      })
    }

    const exitCode = outcome.exitCode
    if (isScript) {
      checks.push({
        cmd: stepLabel(command, step),
        exitCode,
        ...(step.acceptance === undefined ? {} : { acceptance: step.acceptance }),
      })
    }
    if (exitCode !== 0) {
      if (first === null) {
        first = {
          code: exitCode,
          error: withStderr(`退出码 ${exitCode}`, outcome.stderr, STDERR_TAG),
        }
      }
      // 首个失败即停，后续不再跑；证据缺失会由闸门显示。
      if (!runAll) break
    }
  }

  if (first !== null) {
    return report({
      status: 'failed',
      output,
      error: first.error,
      errorCode: 'exit_nonzero',
      exitCode: first.code,
      checks: evidence(),
    })
  }
  return report({ status: 'succeeded', output, exitCode: 0, checks: evidence() })
}

interface StepRun {
  step: TurnStep
  index: number
  command: string
  cwd?: string
  env: Record<string, string>
  envUnset?: readonly string[]
  timeoutMs: number
  /** null 表示不写 stdin（模板含 {prompt}、非第一步或空串）。 */
  stdin: string | null
  sdk: ExecutorContext['sdk']
  io: ExecutorIO
  signal: AbortSignal
  emit: (event: Omit<RunEvent, 'seq'>) => void
}

/** 不抛异常；拿到 pid 立即上报，作为崩溃对账线索。 */
async function runStep(run: StepRun): Promise<StepOutcome> {
  const { sdk, io, signal } = run
  const step = run.step
  let child: Spawned
  const spawnOptions = {
    cwd: run.cwd,
    env: run.env,
    envMode: 'inherit' as const,
    envPatch: { unset: envUnsetOf(run.envUnset) },
    shell: false,
  }
  try {
    child = isWindowsCommandScript(run.command)
      ? // 脚本路径与参数作为 cmd.exe 独立参数；此处 argv 不得含提示词。
        sdk.process.spawn('cmd.exe', ['/c', run.command, ...step.args], spawnOptions)
      : sdk.process.spawn(run.command, [...step.args], spawnOptions)
  } catch (error) {
    return {
      ended: 'spawn_failed',
      output: '',
      stderr: '',
      exitCode: null,
      error: `启动失败：${errMsg(error)}`,
    }
  }
  if (child.pid !== undefined) {
    try {
      io.process?.(child.pid)
    } catch {
      // 观察者异常不影响执行。
    }
  }

  return await new Promise<StepOutcome>((resolve) => {
    let settled = false
    let exitCode: number | null = null
    let signalName: string | null = null
    let stdoutText = ''
    let stderrText = ''
    let timedOut = false
    let cancelRequested = false
    let spawnError: Error | null = null

    const terminate = (): void => {
      if (child.pid !== undefined) sdk.process.killTree(child.pid)
      else child.kill('SIGKILL')
    }

    const onAbort = (): void => {
      cancelRequested = true
      terminate()
    }

    const withErr = (message: string): string => withStderr(message, stderrText, STDERR_TAG)

    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timeoutTimer)
      signal.removeEventListener('abort', onAbort)
      try {
        child.stdin?.end()
      } catch {
        // 管道已关闭：无需收尾。
      }
      if (timedOut) {
        resolve({
          ended: 'timeout',
          output: stdoutText,
          stderr: stderrText,
          exitCode: null,
          error: withErr(`运行超时（${run.timeoutMs}ms）`),
        })
        return
      }
      if (cancelRequested) {
        resolve({
          ended: 'cancelled',
          output: stdoutText,
          stderr: stderrText,
          exitCode: null,
          error: '已取消',
        })
        return
      }
      if (spawnError) {
        resolve({
          ended: 'spawn_failed',
          output: stdoutText,
          stderr: stderrText,
          exitCode: null,
          error: withErr(errMsg(spawnError)),
        })
        return
      }
      if (exitCode === null) {
        resolve({
          ended: 'run_failed',
          output: stdoutText,
          stderr: stderrText,
          exitCode: null,
          error: withErr(`进程异常结束${signalName === null ? '' : `（signal=${signalName}）`}`),
        })
        return
      }
      resolve({ ended: 'done', output: stdoutText, stderr: stderrText, exitCode, error: '' })
    }

    const timeoutTimer = setTimeout(() => {
      timedOut = true
      terminate()
    }, run.timeoutMs)

    child.stdout?.on('data', (chunk: Buffer | string) => {
      const text = chunk.toString()
      stdoutText += text
      run.emit({ type: 'text', text })
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderrText = tail(stderrText + chunk.toString(), STDERR_TAIL_LIMIT)
    })
    child.onError((error) => {
      spawnError = error
      finish()
    })
    child.onClose((code, signal) => {
      exitCode = code
      signalName = signal
      finish()
    })
    signal.addEventListener('abort', onAbort, { once: true })

    if (run.stdin !== null) {
      // 提示词只走 stdin 不进 argv；空串不写，避免秒退脚本的已关闭管道把写入错误误判为 spawn_failed。
      try {
        child.stdin?.write(run.stdin)
        child.stdin?.end()
      } catch (error) {
        spawnError = new Error(`写入 stdin 失败：${errMsg(error)}`)
        terminate()
        finish()
      }
    }
  })
}
