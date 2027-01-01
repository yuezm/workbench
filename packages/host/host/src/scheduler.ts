/** 宿主只负责领取与执行收尾；领取顺序由内核决定，执行器异常或无回执必须补兜底终态。 */
import { MAIN_BRANCH_ENV_KEY } from '@workbench/protocol/branch'
import { CONNECTOR_ENV_KEYS, CONNECTOR_RESERVED_ENV_KEYS } from '@workbench/protocol/connector'
import { RUN_ERROR_CODES } from '@workbench/protocol/entities'
import type {
  Agent,
  RunErrorCode,
  RunEvent,
  RunEventRow,
  RunRow,
  Runtime,
  StageScript,
} from '@workbench/protocol/entities'
import type {
  ExecutorIO,
  ExecutorPort,
  Receipt,
  Turn,
  TurnStep,
} from '@workbench/protocol/executor'
import type { Fact, Id, Iso } from '@workbench/kernel/core/types'
import { parseModelId } from '@workbench/protocol/model-id'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'
import { PLATFORM_CREDENTIAL_ENV_KEYS } from '@workbench/plugins-kit/executor-env'
import {
  MCP_ENV_LEASE_ID,
  MCP_ENV_RUN_ID,
  MCP_ENV_STAGED_FILE,
  MCP_ENV_TOOLS,
  stagedFileNameForLease,
} from '@workbench/plugins-kit/mcp-tools'
import { applyReceiptFields } from '@workbench/plugins-kit/receipt-fields'

/** 只属于回执 MCP 上下文的键：智能体配置里即使同名也不放进其进程环境。 */
const RESERVED_MCP_KEYS: ReadonlySet<string> = new Set([
  MCP_ENV_RUN_ID,
  MCP_ENV_LEASE_ID,
  MCP_ENV_TOOLS,
  MCP_ENV_STAGED_FILE,
])
import { readAndClearStagedReceipt } from './mcp-server'
import { killPidTree, tail } from './process'
import {
  archiveRunTerminal,
  withRunArtifacts,
  writeRunPrompt,
  type RunArchiveLabels,
} from './artifacts'
import type { ProcessRegistry } from './process-registry'
import type { DispatchResult } from '@workbench/host-store/index'

export interface SchedulerStore {
  dispatch(input: unknown): DispatchResult
}

export interface SchedulerExecutors {
  forRuntime(runtime: Runtime): ExecutorPort | null
}

/** 与 kernel/types 的 Limits 同值，装配根传 DEFAULT_LIMITS。 */
export interface SchedulerLimits {
  heartbeatMs: number
  runTimeoutMs: number
  maxFramesPerBatch: number
  /** 取消宽限：abort 后等执行器自己收尾的时长（缺省 3s，见 SPEC-kernel-契约与输入.md） */
  cancelGraceMs?: number
  killAfterMs?: number
}

export interface SchedulerTimer {
  setInterval(callback: () => void, delayMs: number): unknown
  clearInterval(handle: unknown): void
  setTimeout?(callback: () => void, delayMs: number): unknown
  clearTimeout?(handle: unknown): void
}

/** 帧批量入账的默认时间窗（毫秒）：16ms ≈ 一帧，避免每来一条帧都写一次库。 */
export const DEFAULT_FRAME_FLUSH_MS = 16

/** 连接器令牌签发绑定：装配根实现（见 bundle-base 的 connector-wiring），调度器只认此形状。 */
export interface ConnectorSchedulerBinding {
  issue(
    run: RunRow,
    leaseId: string,
  ): {
    url: string
    token: string
    /** 「等CI」检查命令跨轮保存状态用的宿主数据目录（不在用户仓库内）。 */
    stateDir?: string
    /** 连接器 CLI 单文件产物绝对路径（宿主解析，供智能体指令调用）。 */
    cliPath?: string
  }
  revoke(runId: Id): void
}

export interface SchedulerDeps {
  dispatch: SchedulerStore['dispatch']
  runtimes: () => Runtime[]
  agents: () => Agent[]
  executors: SchedulerExecutors
  claimsPerPump?: number
  timer?: SchedulerTimer
  limits?: SchedulerLimits
  frameFlushMs?: number
  /** 生产必须接 clock.rearm，否则运行期新出现的租约与超时不会被定时器看到。 */
  rearmClock?: () => void
  /** 重启重跑同一 run 时从已有最大 seq 继续，保证 (run_id,seq) 单调。 */
  lastFrameSeq?: (runId: Id) => number
  registry?: Pick<ProcessRegistry, 'begin' | 'attachPid' | 'remove' | 'pidOf'>
  now?: () => Iso
  killPid?: (pid: number) => boolean
  /** 聊天帧入账前先实时旁路给 renderer，只对 chat run 生效。 */
  onChatStream?: (runId: string, conversationId: string, event: RunEvent) => void
  /** 聊天终态事实写完后发一次，通知 renderer 本轮结束。 */
  onChatStreamEnd?: (runId: string, conversationId: string) => void
  artifactsRoot?: string
  describeRun?: (run: RunRow) => RunArchiveLabels
  framesOf?: (runId: Id) => RunEvent[]
  /** 聊天续接失效时重试用的完整历史；不提供则退回当前 prompt。 */
  chatFallbackPrompt?: (run: RunRow) => string | null
  /** 当前工作区主分支；返回 null/空白表示未设置（不注入 WORKBENCH_MAIN_BRANCH）。 */
  mainBranchOf?: (run: RunRow) => string | null
  /** 代码托管连接器：每轮签发绑定 run/任务/阶段的短期令牌，运行结束撤销。 */
  connector?: ConnectorSchedulerBinding
  /** 写入口吞掉单次失败后必须从这里留痕，否则回执写不进去时外部完全看不到。 */
  log?: (line: string) => void
  /** MCP 回执工具暂存配置：注入子进程 env，run 正常结束时把暂存块合并进 Receipt。 */
  receiptMcp?: {
    stagedDir: string | null
    toolNamesOf: (run: RunRow) => readonly string[]
  }
}

export interface Scheduler {
  wake(): void
  start(run: RunRow): void
  cancel(runId: Id): void
  cancelAll(): void
  active(): Id[]
  idle(): Promise<void>
}

export interface CancelChain {
  grace: unknown
  kill: unknown
}

/** 已落终态就不再写：终态事实只追加一次，重复写会脏投影。 */
export function settleCancelledOnce(finished: boolean, settle: () => void): void {
  if (finished) return
  settle()
}

/** 已落终态或取消链路已在跑时忽略：迟到取消不重写终态，重复取消不重启链路。 */
export function startCancelChain(
  finished: boolean,
  chain: CancelChain | null,
  start: (chain: CancelChain) => void,
): void {
  if (finished || chain !== null) return
  start({ grace: null, kill: null })
}

/** 链路已收口就不再排强杀：run 已落终态。 */
export function scheduleKill(
  chain: CancelChain | null,
  schedule: (chain: CancelChain) => void,
): void {
  if (chain === null) return
  schedule(chain)
}

const DEFAULT_SCHEDULER_LIMITS: SchedulerLimits = {
  heartbeatMs: 30_000,
  runTimeoutMs: 3_600_000,
  maxFramesPerBatch: 500,
  cancelGraceMs: 3_000,
  killAfterMs: 2_000,
}

const systemTimer: SchedulerTimer = {
  setInterval: (callback, delayMs) => setInterval(callback, delayMs),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** 缺省登记表：宿主没接对账时执行链照常跑，只少了崩溃恢复线索。 */
const noopRegistry: Pick<ProcessRegistry, 'begin' | 'attachPid' | 'remove' | 'pidOf'> = {
  begin: () => undefined,
  attachPid: () => undefined,
  remove: () => undefined,
  pidOf: () => null,
}

/** 缺 deadlineAt 回落全局值；已过期给 1ms，负值会被执行器当成「永不超时」。 */
export const remainingRunMs = (deadlineAt: string | null, now: Iso, fallbackMs: number): number => {
  if (deadlineAt === null) return fallbackMs
  const left = Date.parse(deadlineAt) - Date.parse(now)
  return left > 0 ? left : 1
}

/** 必须经 parseModelId 解码 %2F，否则会把编码后的模型名原样发给运行时。 */
const modelOf = (agent: Agent): Turn['model'] => parseModelId(agent.model ?? '')

const framePayload = (event: RunEvent): Omit<RunEventRow, 'runId' | 'seq' | 'type'> => {
  const { seq: _seq, type: _type, ...payload } = event
  return payload
}

export function createScheduler(deps: SchedulerDeps): Scheduler {
  const timer = deps.timer ?? systemTimer
  const injectedSetTimeout = timer.setTimeout?.bind(timer)
  const injectedClearTimeout = timer.clearTimeout?.bind(timer)
  const setOneShot = (callback: () => void, delayMs: number): unknown =>
    injectedSetTimeout === undefined
      ? setTimeout(callback, delayMs)
      : injectedSetTimeout(callback, delayMs)
  const clearOneShot = (handle: unknown): void => {
    if (injectedClearTimeout === undefined) clearTimeout(handle as ReturnType<typeof setTimeout>)
    else injectedClearTimeout(handle)
  }
  const limits = deps.limits ?? DEFAULT_SCHEDULER_LIMITS
  const frameFlushMs = deps.frameFlushMs ?? DEFAULT_FRAME_FLUSH_MS
  const lastFrameSeq = deps.lastFrameSeq ?? (() => 0)
  const registry = deps.registry ?? noopRegistry
  const now = deps.now ?? (() => new Date().toISOString())
  const killPid = deps.killPid ?? killPidTree
  const cancelGraceMs = limits.cancelGraceMs ?? 3_000
  const killAfterMs = limits.killAfterMs ?? 2_000

  /** 聊天旁路只是显示，订阅端异常不能打断执行或落库。 */
  const emitChat = (runId: string, conversationId: string, event: RunEvent): void => {
    try {
      deps.onChatStream?.(runId, conversationId, event)
    } catch {
      // 订阅端异常不能打断执行：旁路只是显示
    }
  }
  const emitChatEnd = (runId: string, conversationId: string): void => {
    try {
      deps.onChatStreamEnd?.(runId, conversationId)
    } catch {
      // 同上：结束通知失败不影响终态
    }
  }
  const controllers = new Map<Id, AbortController>()
  const frameSeq = new Map<Id, number>()
  const idleWaiters: Array<() => void> = []
  let pumping = false
  let wakeAgain = false
  let draining = false

  const settleCancelled = (runId: Id): void => {
    dispatch({
      type: 'run.host_settled',
      runId,
      status: 'cancelled',
      errorCode: 'cancelled',
      error: '已取消',
    })
  }

  /** 写入口不让单次失败打断调度，但把失败原样交回调用方用于终态兜底。 */
  const dispatchOutcome = (input: unknown): { facts: Fact[] } | { error: unknown } => {
    try {
      return { facts: deps.dispatch(input).facts }
    } catch (error) {
      return { error }
    }
  }

  /** 日志只写类型与原因，不带可能很大的载荷。 */
  const failureLine = (type: string, error: unknown): string =>
    `[scheduler] ${type} 写入失败：${error instanceof Error ? error.message : String(error)}`

  const dispatch = (input: unknown): Fact[] => {
    const outcome = dispatchOutcome(input)
    if ('error' in outcome) {
      deps.log?.(failureLine(String((input as { type?: unknown }).type), outcome.error))
      return []
    }
    return outcome.facts
  }

  /** 回执里的 errorCode 未经校验，不认识的必须退回兜底值。 */
  const knownErrorCode = (code: unknown, fallback: RunErrorCode): RunErrorCode =>
    typeof code === 'string' && (RUN_ERROR_CODES as readonly string[]).includes(code)
      ? (code as RunErrorCode)
      : fallback

  /** 终态未入账必须立刻补兜底，否则 run 挂到租约过期并丢失真实错误；文案须按上限截断。 */
  const settleUnrecorded = (run: RunRow, receipt: Receipt, error: unknown): void => {
    deps.log?.(failureLine('run.receipt', error))
    const status = receipt.status === 'succeeded' ? 'failed' : receipt.status
    const fallback = dispatchOutcome({
      type: 'run.host_settled',
      runId: run.id,
      // 只按 turn 匹配已够挡住旧回执；leaseId 为空的分支不可达。
      turn: run.turn,
      status,
      errorCode:
        status === 'cancelled' ? 'cancelled' : knownErrorCode(receipt.errorCode, 'executor_lost'),
      error: tail(receipt.error ?? '终态未入账', COMMAND_LIMITS.runError - 1),
    })
    if ('error' in fallback) deps.log?.(failureLine('run.host_settled', fallback.error))
  }

  const runtimeOf = (run: RunRow): Runtime | undefined =>
    run.runtimeId === null
      ? undefined
      : deps.runtimes().find((runtime) => runtime.id === run.runtimeId)

  const agentOf = (run: RunRow): Agent | undefined =>
    run.agentId === null ? undefined : deps.agents().find((agent) => agent.id === run.agentId)

  /** 脚本取 run 上的入队快照，阶段配置后来改了也不能改变已入队轮的配置。 */
  const targetOf = (
    run: RunRow,
  ): { kind: 'agent'; agent: Agent } | { kind: 'script'; script: StageScript } | null => {
    const script = run.script ?? null
    if (script !== null) return { kind: 'script', script }
    const agent = agentOf(run)
    return agent === undefined ? null : { kind: 'agent', agent }
  }

  const labelsOf = (run: RunRow): RunArchiveLabels =>
    deps.describeRun?.(run) ?? {
      taskId: run.taskId,
      taskTitle: null,
      stageId: run.stageId,
      stageName: null,
      agentId: run.agentId,
      agentName: null,
    }

  const settleFailed = (run: RunRow, errorCode: RunErrorCode, error: string): void => {
    dispatch({
      type: 'run.host_settled',
      runId: run.id,
      leaseId: run.leaseId ?? undefined,
      turn: run.turn,
      status: 'failed',
      errorCode,
      error,
    })
    deps.rearmClock?.()
  }

  const flushFrames = (run: RunRow, frames: readonly RunEvent[]): void => {
    if (frames.length === 0) return
    let seq = Math.max(frameSeq.get(run.id) ?? 0, lastFrameSeq(run.id))
    for (let start = 0; start < frames.length; start += limits.maxFramesPerBatch) {
      const batch: RunEventRow[] = []
      for (const event of frames.slice(start, start + limits.maxFramesPerBatch)) {
        seq += 1
        batch.push({ runId: run.id, seq, type: event.type, ...framePayload(event) })
      }
      dispatch({ type: 'run.frames', runId: run.id, turn: run.turn, frames: batch })
    }
    frameSeq.set(run.id, seq)
  }

  /** 心跳带上已上报的会话 id，租约过期回收后重新领取才能续接同一会话。 */
  const startHeartbeat = (run: RunRow, sessionOf: () => string | null): unknown => {
    if (run.leaseId === null) return null
    const leaseId = run.leaseId
    return timer.setInterval(() => {
      const sessionId = sessionOf()
      dispatch({
        type: 'run.heartbeat',
        runId: run.id,
        leaseId,
        ...(sessionId === null ? {} : { sessionId }),
      })
    }, limits.heartbeatMs)
  }

  /** 本轮暂存路径与上下文 env；未配置暂存根（receiptMcp 未配或 stagedDir 为空）时返回 null。 */
  const stagedMcpOf = (
    run: RunRow,
    leaseId: string,
  ): { file: string; env: Record<string, string> } | null => {
    const receiptMcp = deps.receiptMcp
    const dir = receiptMcp?.stagedDir
    if (receiptMcp === undefined || dir === null || dir === undefined || dir === '') return null
    const file = `${dir.replace(/[\\\\/]+$/, '')}/${stagedFileNameForLease(leaseId)}`
    return {
      file,
      env: {
        [MCP_ENV_RUN_ID]: run.id,
        [MCP_ENV_LEASE_ID]: leaseId,
        [MCP_ENV_STAGED_FILE]: file,
        [MCP_ENV_TOOLS]: receiptMcp.toolNamesOf(run).join(','),
      },
    }
  }

  /** 连接器注入环境；未装配或签发异常返回空对象（连接器不可用不能拦住普通任务）。 */
  const connectorEnvOf = (run: RunRow, leaseId: string): Record<string, string> => {
    if (deps.connector === undefined) return {}
    try {
      const issued = deps.connector.issue(run, leaseId)
      return {
        [CONNECTOR_ENV_KEYS.url]: issued.url,
        [CONNECTOR_ENV_KEYS.tokenKey]: issued.token,
        ...(run.taskId === null ? {} : { [CONNECTOR_ENV_KEYS.taskId]: run.taskId }),
        ...(run.stageId === null ? {} : { [CONNECTOR_ENV_KEYS.stageId]: run.stageId }),
        ...(issued.stateDir === undefined || issued.stateDir === ''
          ? {}
          : { [CONNECTOR_ENV_KEYS.stateDir]: issued.stateDir }),
        ...(issued.cliPath === undefined || issued.cliPath === ''
          ? {}
          : { [CONNECTOR_ENV_KEYS.cli]: issued.cliPath }),
      }
    } catch (error) {
      deps.log?.(
        `[scheduler] 签发连接器令牌失败：${error instanceof Error ? error.message : String(error)}`,
      )
      return {}
    }
  }

  /** deadlineAt 是唯一超时口径；cwd/access 已由内核入队时写入 run，执行配置来自智能体。 */
  const turnOf = (
    run: RunRow,
    leaseId: string,
    target: { kind: 'agent'; agent: Agent } | { kind: 'script'; script: StageScript },
    signal: AbortSignal,
  ): Turn => {
    const staged = stagedMcpOf(run, leaseId)
    const baseEnv = target.kind === 'agent' ? target.agent.env : target.script.env
    const mcpEnv = staged?.env ?? {}
    // 回执上下文只经 mcpEnv 显式写入 MCP 配置：混进智能体进程环境会污染它起的子进程（测试、脚本）。
    const agentEnv: Record<string, string> = Object.fromEntries(
      Object.entries(baseEnv).filter(
        ([key]) =>
          !RESERVED_MCP_KEYS.has(key) &&
          key !== MAIN_BRANCH_ENV_KEY &&
          !CONNECTOR_RESERVED_ENV_KEYS.includes(key),
      ),
    )
    // 工作区主分支是唯一权威：智能体/脚本自带同名键已剔除，只在工作区设置非空时注入。
    const mainBranch = (deps.mainBranchOf?.(run) ?? '').trim()
    if (mainBranch !== '') agentEnv[MAIN_BRANCH_ENV_KEY] = mainBranch
    // 连接器地址与短期令牌只来自宿主签发；子进程自带同名键已剔除，签发失败不注入也不影响本轮执行。
    const connectorEnv = connectorEnvOf(run, leaseId)
    Object.assign(agentEnv, connectorEnv)
    return {
      runId: run.id,
      leaseId,
      turn: run.turn,
      purpose: run.purpose,
      prompt: run.prompt,
      cwd: run.cwd,
      steps: target.kind === 'script' ? turnStepsOf(target.script) : undefined,
      runAll: target.kind === 'script' ? (target.script.runAll ?? true) : undefined,
      access: run.access,
      model: target.kind === 'agent' ? modelOf(target.agent) : null,
      effort: target.kind === 'agent' ? target.agent.reasoningEffort : null,
      env: agentEnv,
      envUnset: PLATFORM_CREDENTIAL_ENV_KEYS,
      mcpEnv,
      resumeSessionId: run.resumeSessionId,
      fallbackPrompt: run.purpose === 'chat' ? (deps.chatFallbackPrompt?.(run) ?? null) : null,
      timeoutMs: remainingRunMs(run.deadlineAt, now(), limits.runTimeoutMs),
      contextFile: run.promptRef,
      signal,
    }
  }

  /** 工具暂存优先：仅成功终态合并本轮暂存字段；任何终态都清理暂存文件，避免下次重试读到旧值。 */
  const withStagedReceipt = (run: RunRow, leaseId: string, receipt: Receipt): Receipt => {
    const staged = stagedMcpOf(run, leaseId)
    if (staged === null) return receipt
    const block = readAndClearStagedReceipt(staged.file)
    if (receipt.status !== 'succeeded' || block === null) return receipt
    const next: Receipt = { ...receipt }
    applyReceiptFields(next, block)
    return next
  }

  /** 逐项拷贝步骤，执行器改不动 run 行上的快照；acceptance 要原样带上供内核核对。 */
  const turnStepsOf = (script: StageScript): TurnStep[] =>
    script.steps.map((step) => ({
      label: step.label,
      args: [...step.args],
      ...(step.acceptance === undefined ? {} : { acceptance: step.acceptance }),
    }))

  const releaseIdle = (): void => {
    if (controllers.size > 0) return
    for (const waiter of idleWaiters.splice(0)) waiter()
  }

  const execute = async (
    run: RunRow,
    target: { kind: 'agent'; agent: Agent } | { kind: 'script'; script: StageScript },
    controller: AbortController,
    port: ExecutorPort,
  ): Promise<void> => {
    let frames: RunEvent[] = []
    let flushTimer: unknown = null
    let framesClosed = false
    let observedSession: string | null = null

    const flushBuffered = (): void => {
      if (flushTimer !== null) {
        clearOneShot(flushTimer)
        flushTimer = null
      }
      const buffered = frames
      frames = []
      flushFrames(run, buffered)
    }

    const armFlushTimer = (): void => {
      if (framesClosed || flushTimer !== null || frames.length === 0) return
      flushTimer = setOneShot(() => {
        flushTimer = null
        flushBuffered()
      }, frameFlushMs)
    }

    const io: ExecutorIO = {
      emit: (event) => {
        // 终态后不再写帧：事实只追加，不补历史。
        if (framesClosed) return
        if (run.purpose === 'chat' && run.conversationId !== null) {
          emitChat(run.id, run.conversationId, event)
        }
        frames.push(event)
        if (frames.length >= limits.maxFramesPerBatch) {
          flushBuffered()
          return
        }
        armFlushTimer()
      },
      session: (id) => {
        observedSession = id
      },
      process: (pid) => registry.attachPid(run.id, pid),
    }
    // spawn 前就登记占位，进程还没起来也不能丢崩溃恢复线索。
    const heartbeat = startHeartbeat(run, () => observedSession)
    let cancelTimers: CancelChain | null = null
    let finished = false

    const clearCancelTimers = (): void => {
      if (cancelTimers === null) return
      if (cancelTimers.grace !== null) clearOneShot(cancelTimers.grace)
      if (cancelTimers.kill !== null) clearOneShot(cancelTimers.kill)
      cancelTimers = null
    }

    const finishOnce = (): void => {
      if (finished) return
      finished = true
      framesClosed = true
      flushBuffered()
      clearCancelTimers()
      if (heartbeat !== null) timer.clearInterval(heartbeat)
      registry.remove(run.id)
      controllers.delete(run.id)
      frameSeq.delete(run.id)
      // 运行结束（成功/失败/取消）即撤销本轮连接器令牌，旧令牌不能再用。
      deps.connector?.revoke(run.id)
      // 先领取下一条再释放空闲等待，顺序反了 idle() 会在下一轮启动前提前返回。
      wake()
      releaseIdle()
      deps.rearmClock?.()
      // 聊天 run：终态事实已写完，通知 renderer 本轮结束（一轮只发一次；对话已删也发）
      if (run.purpose === 'chat' && run.conversationId !== null)
        emitChatEnd(run.id, run.conversationId)
    }

    /** 取消也落盘已产出的帧与部分正文，避免长 run 被取消后无法审计或复用。 */
    const archiveCancelled = (error: string): void => {
      const frames = deps.framesOf?.(run.id) ?? []
      const partial = frames
        .filter((frame) => frame.type === 'text')
        .map((frame) => frame.text)
        .join('')
      const receipt: Receipt = {
        status: 'cancelled',
        leaseId: run.leaseId ?? `${run.id}:${Math.max(1, run.attempt)}`,
        turn: run.turn,
        errorCode: 'cancelled',
        error,
        ...(partial.trim() === '' ? {} : { output: partial }),
        ...(observedSession === null ? {} : { sessionId: observedSession }),
      }
      const withArtifacts = withRunArtifacts(deps.artifactsRoot, run, receipt)
      archiveRunTerminal(deps.artifactsRoot, {
        run,
        labels: labelsOf(run),
        frames,
        receipt: withArtifacts,
        at: now(),
      })
    }

    const settleCancelledRun = (error: string): void => {
      settleCancelledOnce(finished, () => {
        framesClosed = true
        flushBuffered()
        archiveCancelled(error)
        dispatch({
          type: 'run.host_settled',
          runId: run.id,
          leaseId: run.leaseId ?? undefined,
          turn: run.turn,
          status: 'cancelled',
          errorCode: 'cancelled',
          error,
        })
        finishOnce()
      })
    }

    controller.signal.addEventListener(
      'abort',
      () => {
        startCancelChain(finished, cancelTimers, (chain) => {
          cancelTimers = chain
          chain.grace = setOneShot(() => {
            const active = cancelTimers
            if (active === null) return
            active.grace = null
            const pid = registry.pidOf(run.id)
            if (pid !== null) killPid(pid)
            scheduleKill(cancelTimers, (next) => {
              next.kill = setOneShot(() => {
                const current = cancelTimers
                if (current === null) return
                current.kill = null
                settleCancelledRun('已取消')
              }, killAfterMs)
            })
          }, cancelGraceMs)
        })
      },
      { once: true },
    )

    // 领取已入投影后立即 rearm，否则新 run 的租约回收与超时永不触发。
    deps.rearmClock?.()

    const leaseId = run.leaseId ?? `${run.id}:${Math.max(1, run.attempt)}`
    try {
      registry.begin(run.id, now())
      // 派发前先落本轮任务提示词（M16）：中途崩溃 / 失败也能回看「到底给了它什么」
      writeRunPrompt(deps.artifactsRoot, run, labelsOf(run), run.prompt, now())
      const turn = turnOf(run, leaseId, target, controller.signal)
      const receipt = await port.run(turn, io)
      if (finished) return
      // 终态前先关缓冲并 flush，保证 receipt 之前所有帧都已入账。
      framesClosed = true
      flushBuffered()
      // 执行器只经旁路报过 sessionId 时补进回执，让终态行仍可续接。
      const withArtifacts = withRunArtifacts(
        deps.artifactsRoot,
        run,
        receipt.sessionId === undefined && observedSession !== null
          ? { ...receipt, sessionId: observedSession }
          : receipt,
      )
      const finalReceipt = withStagedReceipt(run, turn.leaseId, withArtifacts)
      // 归档必须在 output/review 之后：meta.json 只列已存在文件。
      archiveRunTerminal(deps.artifactsRoot, {
        run,
        labels: labelsOf(run),
        frames: deps.framesOf?.(run.id) ?? [],
        receipt: finalReceipt,
        at: now(),
      })
      const recorded = dispatchOutcome({
        type: 'run.receipt',
        runId: run.id,
        receipt: finalReceipt,
      })
      if ('error' in recorded) settleUnrecorded(run, finalReceipt, recorded.error)
    } catch (error) {
      const staged = stagedMcpOf(run, leaseId)
      if (staged !== null) readAndClearStagedReceipt(staged.file)
      if (finished) return
      framesClosed = true
      flushBuffered()
      const message = error instanceof Error ? error.message : String(error)
      if (controller.signal.aborted) {
        archiveCancelled(message || '已取消')
        dispatch({
          type: 'run.host_settled',
          runId: run.id,
          leaseId: run.leaseId ?? undefined,
          turn: run.turn,
          status: 'cancelled',
          errorCode: 'cancelled',
          error: message || '已取消',
        })
      } else {
        dispatch({
          type: 'run.host_settled',
          runId: run.id,
          leaseId: run.leaseId ?? undefined,
          turn: run.turn,
          status: 'failed',
          errorCode: 'executor_lost',
          error: message,
        })
      }
    } finally {
      finishOnce()
    }
  }

  const start = (run: RunRow): void => {
    if (controllers.has(run.id)) return
    const runtime = runtimeOf(run)
    if (!runtime) {
      settleFailed(run, 'runtime_missing', '运行时不存在（可能已被删除）')
      return
    }
    if (!runtime.enabled) {
      settleFailed(run, 'runtime_disabled', '运行时已停用')
      return
    }
    const target = targetOf(run)
    if (target === null) {
      settleFailed(run, 'run_failed', '智能体或脚本不存在（可能已被删除）')
      return
    }
    // 执行器未注册时用既有 runtime_missing 收口，不新增协议取值；文案带 key 便于定位。
    const port = deps.executors.forRuntime(runtime)
    if (port === null) {
      settleFailed(run, 'runtime_missing', '执行器插件未注册: ' + runtime.executorKey)
      return
    }
    const controller = new AbortController()
    controllers.set(run.id, controller)
    // 收尾统一放 execute 的 finally，取消兜底与正常路径都不能各写一份。
    void execute(run, target, controller, port)
  }

  /** 缺省取 run.claim 的容量上限；实际能领几条由内核按智能体 maxConcurrent 与线程闸门判。 */
  const claimsPerPump = () => deps.claimsPerPump ?? COMMAND_LIMITS.claimCapacity

  const pump = (): void => {
    for (const runtime of deps.runtimes()) {
      if (!runtime.enabled) continue
      const facts = dispatch({
        type: 'run.claim',
        runtimeId: runtime.id,
        capacity: claimsPerPump(),
      })
      for (const fact of facts) {
        if (fact.type === 'run.claimed') start((fact.payload as { run: RunRow }).run)
      }
    }
  }

  function wake(): void {
    if (draining) return
    if (pumping) {
      wakeAgain = true
      return
    }
    pumping = true
    try {
      do {
        wakeAgain = false
        pump()
      } while (wakeAgain)
    } finally {
      pumping = false
    }
  }

  return {
    wake,
    start,
    cancel: (runId) => {
      const controller = controllers.get(runId)
      if (controller === undefined) {
        settleCancelled(runId)
        deps.rearmClock?.()
        return
      }
      controller.abort()
    },
    cancelAll: () => {
      draining = true
      // 直接遍历 entries：controller 就是 Map 里的值，「这轮取不到 controller」在构造上不存在
      for (const [runId, controller] of [...controllers.entries()]) {
        // 退出不等待宽限：直接 abort + 杀进程树 + 写兜底终态（best-effort，不阻塞退出）
        controller.abort()
        const pid = registry.pidOf(runId)
        if (pid !== null) killPid(pid)
        registry.remove(runId)
        controllers.delete(runId)
        frameSeq.delete(runId)
        settleCancelled(runId)
      }
      releaseIdle()
    },
    active: () => [...controllers.keys()],
    idle: () =>
      controllers.size === 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            idleWaiters.push(resolve)
          }),
  }
}
