/** 经 lark-cli 持有应用凭证与长连接；子进程只走 sdk，卡片 JSON 只作参数或 stdin，不拼 shell。 */
import type { ChannelSdk, ChannelSpawned } from '@workbench/protocol/channels'
import { createLineReader, parseFrame } from '@workbench/plugins-kit/jsonl'

/** 正常发消息在秒级，30s 仅给较差网络余量。 */
export const LARK_TIMEOUT_MS = 30_000

/** 仅防 CLI 意外输出撑爆内存，卡片响应本身很小。 */
export const STDOUT_LIMIT = 1_048_576

const ERROR_TAIL = 500

export interface LarkTarget {
  kind: 'user' | 'chat'
  id: string
}

/** 剔除其它 agent 的工作区变量，避免 lark-cli 绑定到对方的应用与事件总线。 */
export const LARK_ENV_UNSET = ['HERMES_HOME', 'OPENCLAW_HOME', 'LARK_CHANNEL'] as const

export interface LarkEnvPatch {
  unset?: readonly string[]
  set?: Record<string, string>
}

export interface LarkOptions {
  sdk: ChannelSdk
  program: string
  log: (line: string) => void
  timeoutMs?: number
  /** 默认剔除其它 agent 的工作区变量，避免继承对方的登录态。 */
  envPatch?: LarkEnvPatch
}

export interface Lark {
  send(target: LarkTarget, cardJson: string, idempotencyKey: string): Promise<string>
  patch(messageId: string, cardJson: string): Promise<void>
  owner(): Promise<string>
  watchClicks(
    onEvent: (event: Record<string, unknown>) => void,
    onExit: (reason: string) => void,
  ): () => void
}

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const tail = (text: string, limit: number): string =>
  text.length > limit ? `…${text.slice(-limit)}` : text

/** Windows 下 .cmd/.bat 须经 shell 启动。 */
export const needsShell = (file: string): boolean => /\.(cmd|bat)$/i.test(file)

/** 支持 `lark-cli --profile NAME` 前置参数；多应用需不同 profile 隔离事件长连接。 */
export function programArgs(program: string): { command: string; prefix: string[] } {
  const parts = program
    .trim()
    .split(/\s+/u)
    .filter((part) => part !== '')
  if (parts.length === 0) return { command: program, prefix: [] }
  const [command, ...prefix] = parts
  return { command, prefix }
}

function runOnce(
  sdk: ChannelSdk,
  program: string,
  args: string[],
  stdin: string | undefined,
  timeoutMs: number,
  envPatch: LarkEnvPatch,
): Promise<string> {
  const resolved = sdk.process.resolve(program)
  if (resolved.path === null) {
    return Promise.reject(new Error(`找不到 ${program}：${resolved.error ?? '未在 PATH 中'}`))
  }

  let child: ChannelSpawned
  try {
    child = sdk.process.spawn(resolved.path, args, {
      shell: needsShell(resolved.path),
      envPatch,
    })
  } catch (error) {
    return Promise.reject(error)
  }

  const stdout: string[] = []
  const stderr: string[] = []
  let stdoutLength = 0

  return new Promise<string>((resolve, reject) => {
    let settled = false
    const finish = (outcome: { ok: true } | { ok: false; error: Error }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (outcome.ok) resolve(stdout.join(''))
      else reject(outcome.error)
    }

    const timer = setTimeout(() => {
      // 先结算超时再终止：kill 会同步触发 close，晚一步会被记成退出码错误。
      finish({ ok: false, error: new Error(`${program} 超时（>${timeoutMs}ms）`) })
      if (child.pid !== undefined) sdk.process.killTree(child.pid)
      else child.kill('SIGKILL')
    }, timeoutMs)

    child.stdout?.on('data', (chunk: unknown) => {
      if (stdoutLength >= STDOUT_LIMIT) return
      const text = String(chunk)
      stdoutLength += text.length
      stdout.push(text)
    })
    child.stderr?.on('data', (chunk: unknown) => {
      stderr.push(String(chunk))
    })
    child.onClose((code) => {
      if (code === 0) {
        finish({ ok: true })
        return
      }
      finish({
        ok: false,
        error: new Error(
          `${program} ${args.slice(0, 2).join(' ')} 退出码 ${String(code)}：${tail(stderr.join('').trim(), ERROR_TAIL)}`,
        ),
      })
    })
    child.onError((error) => {
      finish({ ok: false, error })
    })
    // 无论有无 stdin 正文都关闭它，CLI 以 EOF 判断输入结束。
    child.stdin?.end(stdin)
  })
}

function parseOutput(program: string, args: string[], output: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(output)
  } catch {
    throw new Error(
      `${program} ${args.slice(0, 2).join(' ')} 输出不是 JSON：${tail(output.trim(), ERROR_TAIL)}`,
    )
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${program} 输出不是对象：${tail(output.trim(), ERROR_TAIL)}`)
  }
  const record = parsed as Record<string, unknown>
  if (record['ok'] === false || record['error'] !== undefined) {
    throw new Error(
      `${program} ${args.slice(0, 2).join(' ')} 失败：${tail(JSON.stringify(record['error'] ?? record), ERROR_TAIL)}`,
    )
  }
  return record
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const data = record['data']
  const nested =
    data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : null
  const value = nested?.[key] ?? record[key]
  return typeof value === 'string' && value !== '' ? value : null
}

export function ownerOf(status: Record<string, unknown>): string | null {
  const data = status['data']
  const roots = [
    status,
    data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : null,
  ]
  for (const root of roots) {
    if (root === null) continue
    const identities = root['identities']
    if (identities === null || typeof identities !== 'object') continue
    const user = (identities as Record<string, unknown>)['user']
    if (user === null || typeof user !== 'object') continue
    const openId = (user as Record<string, unknown>)['openId']
    if (typeof openId === 'string' && openId !== '') return openId
  }
  return null
}

export function createLark(options: LarkOptions): Lark {
  const { sdk, program, log } = options
  const timeoutMs = options.timeoutMs ?? LARK_TIMEOUT_MS
  const envPatch: LarkEnvPatch = options.envPatch ?? { unset: LARK_ENV_UNSET }
  const { command, prefix } = programArgs(program)

  const runJson = async (args: string[], stdin?: string): Promise<Record<string, unknown>> => {
    const output = await runOnce(sdk, command, [...prefix, ...args], stdin, timeoutMs, envPatch)
    return parseOutput(program, args, output)
  }

  return {
    async send(target, cardJson, idempotencyKey) {
      const to = target.kind === 'chat' ? ['--chat-id', target.id] : ['--user-id', target.id]
      const args = [
        'im',
        '+messages-send',
        ...to,
        '--as',
        'bot',
        '--msg-type',
        'interactive',
        '--idempotency-key',
        idempotencyKey,
        '--content',
        cardJson,
      ]
      const output = await runJson(args)
      const messageId = stringField(output, 'message_id')
      if (messageId === null) throw new Error(`${program} 未返回 message_id`)
      return messageId
    },

    async patch(messageId, cardJson) {
      // 卡片 JSON 经 stdin 的 --data - 传入，不进命令行参数。
      await runJson(
        ['im', 'messages', 'patch', '--message-id', messageId, '--as', 'bot', '--data', '-'],
        JSON.stringify({ content: cardJson }),
      )
    },

    async owner() {
      const status = await runJson(['auth', 'status'], '')
      const openId = ownerOf(status)
      if (openId === null) throw new Error('lark-cli 未登录（先执行 lark-cli auth login）')
      return openId
    },

    watchClicks: (onEvent, onExit) => watch(onEvent, onExit),
  }

  /** 非 JSON 行是 CLI 诊断日志，不当事件；stop 后的退出不回报，避免宿主重拉已停监听。 */
  function watch(
    onEvent: (event: Record<string, unknown>) => void,
    onExit: (reason: string) => void,
  ): () => void {
    const resolved = sdk.process.resolve(command)
    if (resolved.path === null) {
      onExit(`找不到 ${command}：${resolved.error ?? '未在 PATH 中'}`)
      return () => undefined
    }

    let child: ChannelSpawned
    try {
      child = sdk.process.spawn(
        resolved.path,
        [...prefix, 'event', 'consume', 'card.action.trigger', '--as', 'bot'],
        { shell: needsShell(resolved.path), envPatch },
      )
    } catch (error) {
      onExit(errMsg(error))
      return () => undefined
    }

    const reader = createLineReader((line) => {
      const event = parseFrame(line)
      if (event === null) {
        log(`[lark-cli] ${tail(line, ERROR_TAIL)}`)
        return
      }
      onEvent(event)
    })
    child.stdout?.on('data', (chunk: unknown) => {
      reader.push(String(chunk))
    })
    child.stderr?.on('data', (chunk: unknown) => {
      const text = String(chunk).trim()
      if (text !== '') log(`[lark-cli] ${tail(text, ERROR_TAIL)}`)
    })
    let stopped = false
    child.onError((error) => {
      if (!stopped) onExit(errMsg(error))
    })
    child.onClose((code) => {
      reader.flush()
      if (!stopped) onExit(`监听进程退出（退出码 ${String(code)}）`)
    })

    return () => {
      stopped = true
      child.kill('SIGTERM')
    }
  }
}
