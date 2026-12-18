/** stdout 逐行切帧、stderr 截尾；进程退出时立即拒绝等待中的请求，避免挂到超时。 */
import type { Sdk, Spawned } from '@workbench/capabilities/types'
import { createLineReader } from '@workbench/plugins-kit/jsonl'
import { tail } from '@workbench/plugins-kit/text'
import { OUTPUT_TAIL_LIMIT } from './constants'
import { createAcpClient, feedLine, type AcpClient } from './acp'
import { errMsg } from './process'

export interface AcpLink {
  acp: AcpClient
  stderr(): string
  closed(): boolean
  exitCode(): number | null
  error(): Error | null
  /** 进程退出或 spawn 出错时 resolve，永不 reject。 */
  readonly exited: Promise<void>
  kill(signal: NodeJS.Signals): void
}

export interface AcpLinkHandlers {
  onRequest?: (method: string, params: Record<string, unknown>) => Record<string, unknown> | null
  onNotify?: (method: string, params: Record<string, unknown>) => void
}

export function connect(sdk: Sdk, child: Spawned, handlers: AcpLinkHandlers = {}): AcpLink {
  let stderrText = ''
  let closed = false
  let code: number | null = null
  let spawnError: Error | null = null
  // 在下面同步赋值；! 只让 TS 认可，不引入运行时占位函数。
  let finishExit!: () => void
  const exited = new Promise<void>((resolve) => {
    finishExit = resolve
  })

  const acp = createAcpClient({
    write: (frame) => {
      try {
        child.stdin?.write(JSON.stringify(frame) + '\n')
        return true
      } catch {
        return false
      }
    },
    onRequest: handlers.onRequest,
    onNotify: handlers.onNotify,
  })

  const lines = createLineReader((line) => {
    feedLine(acp, line)
  })

  child.stdout?.on('data', (chunk: Buffer | string) => {
    lines.push(chunk.toString())
  })
  child.stderr?.on('data', (chunk: Buffer | string) => {
    stderrText = tail(stderrText + chunk.toString(), OUTPUT_TAIL_LIMIT)
  })
  child.onError((error) => {
    spawnError = error
    acp.dispose(`子进程出错：${errMsg(error)}`)
    finishExit()
  })
  child.onClose((exitCode) => {
    closed = true
    code = exitCode
    lines.flush()
    acp.dispose('子进程已退出')
    finishExit()
  })

  return {
    acp,
    stderr: () => stderrText,
    closed: () => closed,
    exitCode: () => code,
    error: () => spawnError,
    exited,
    kill: (signal) => {
      if (child.pid !== undefined) sdk.process.killTree(child.pid, signal)
      else child.kill(signal)
    },
  }
}

async function waitOrTimeout(task: Promise<void>, timeoutMs: number): Promise<boolean> {
  // 句柄在 Promise 执行器里同步赋值；! 仅用于 TS，finally 可无条件清理。
  let timer!: ReturnType<typeof setTimeout>
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs)
  })
  try {
    return await Promise.race([task.then(() => true), expired])
  } finally {
    clearTimeout(timer)
  }
}

/** 结束一次性进程：SIGTERM 后宽限再 SIGKILL；不等 close，也不留常驻进程。 */
export async function stopLink(link: AcpLink, graceKillMs: number): Promise<void> {
  if (link.closed()) return
  link.kill('SIGTERM')
  const exited = await waitOrTimeout(link.exited, graceKillMs)
  if (!exited) link.kill('SIGKILL')
}
