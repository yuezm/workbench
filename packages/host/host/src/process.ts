import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { win32 } from 'node:path'
import type { EnvPatch } from '@workbench/capabilities/types'
import { hasCmdMetaChars, resolveShimTargetText } from '@workbench/plugins-kit/cmd-shim'
import { applyEnvPatchOn, buildChildEnv } from './shell-env'

export interface SpawnedProcess {
  pid: number | undefined
  stdin: NodeJS.WritableStream | null
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  onError(cb: (error: Error) => void): void
  onClose(cb: (code: number | null, signal: string | null) => void): void
  kill(signal: NodeJS.Signals): void
}

export interface SpawnOptions {
  cwd?: string
  /** 省略 env 继承宿主；给 env 时默认整体替换，envMode:'inherit' 才与宿主合并。 */
  env?: NodeJS.ProcessEnv
  envMode?: 'replace' | 'inherit'
  envPatch?: EnvPatch
  shell?: boolean
}

/** 固定 POSIX 键名匹配；Windows 的 Path/PATH 归一只由 shell-env 的 applyEnvPatchOn 处理。 */
export function applyEnvPatch(base: NodeJS.ProcessEnv, patch: EnvPatch): NodeJS.ProcessEnv {
  return applyEnvPatchOn(base, patch, 'linux')
}

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => SpawnedProcess

/** 折成直接 spawn 目标可执行文件可绕开 cmd 吞引号与展开元字符；解析失败则退回 shell。 */
export function resolveShimScript(shimPath: string): { command: string; args: string[] } | null {
  if (process.platform !== 'win32') return null
  if (!/\.(cmd|bat)$/iu.test(shimPath)) return null
  let text: string
  try {
    text = readFileSync(shimPath, 'utf8')
  } catch {
    // 不是文件 / 没有权限：交给 shell 去试
    return null
  }
  // 仅在 win32 分支解析垫片，固定用 win32 语义避免非 Windows 宿主测试时把 `\` 当普通字符
  const shimDir = win32.dirname(shimPath)
  return resolveShimTargetText(shimPath, text, existsSync(win32.join(shimDir, 'node.exe')))
}

const CMD_EXE_RE = /(?:^|[\\/])cmd\.exe$/iu
const SCRIPT_SUFFIX_RE = /\.(cmd|bat)$/iu
const PS1_SUFFIX_RE = /\.ps1$/iu

/**
 * 解析 spawn 目标：优先把 `.cmd`/`.bat` 垫片（或 `cmd.exe /c x.cmd`）折叠为不经 cmd 的直连进程；
 * `.ps1` 走 PowerShell -File；其余保持原命令。
 */
function planCommand(
  command: string,
  args: string[],
  useShell: boolean,
): { command: string; args: string[]; shell: boolean } {
  const asScript = (script: string, scriptArgs: string[]) => {
    const shim = resolveShimScript(script)
    if (shim !== null) {
      return { command: shim.command, args: [...shim.args, ...scriptArgs], shell: false }
    }
    // 真批处理脚本绕不过 cmd.exe：含 cmd 元字符的参数会被二次解析（吞引号、拆 &、展开 %），拒绝执行
    if (process.platform === 'win32' && scriptArgs.some((arg) => hasCmdMetaChars(arg))) {
      throw new Error(
        'Windows 批处理参数含 cmd 元字符（" & | % ^ < > 或换行），cmd.exe 会二次解析破坏参数；请改用直连可执行程序或去掉这些字符',
      )
    }
    return { command: 'cmd.exe', args: ['/c', script, ...scriptArgs], shell: false }
  }

  if (process.platform === 'win32' && CMD_EXE_RE.test(command) && args.length >= 2) {
    const flag = args[0]?.toLowerCase()
    const script = args[1]
    if ((flag === '/c' || flag === '/k') && script !== undefined && SCRIPT_SUFFIX_RE.test(script)) {
      // 调用方（如 command 执行器）可能已包一层 cmd.exe /c；这里统一尝试折叠
      return asScript(script, args.slice(2))
    }
  }

  if (process.platform === 'win32' && SCRIPT_SUFFIX_RE.test(command)) {
    return asScript(command, args)
  }

  if (process.platform === 'win32' && PS1_SUFFIX_RE.test(command)) {
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', command, ...args],
      shell: false,
    }
  }

  return { command, args, shell: useShell }
}

/** stdio 全走管道；POSIX 独立进程组，便于整树终止。 */
export const defaultSpawn: SpawnFn = (command, args, options) => {
  const base =
    options.envMode === 'inherit'
      ? buildChildEnv(process.env, options.env ?? {})
      : (options.env ?? process.env)
  // envPatch 用于剔除其它 agent 的身份变量，避免同一 CLI 串用凭据。
  const env = options.envPatch === undefined ? base : applyEnvPatchOn(base, options.envPatch)
  const planned = planCommand(command, args, options.shell ?? false)
  const child = spawn(planned.command, planned.args, {
    cwd: options.cwd,
    env,
    shell: planned.shell,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  return {
    pid: child.pid,
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    onError: (cb) => {
      child.on('error', cb)
    },
    onClose: (cb) => {
      child.on('close', (code, signal) => cb(code, signal))
    },
    kill: (signal) => {
      child.kill(signal)
    },
  }
}

export function killProcessTree(pid: number, signal: NodeJS.Signals = 'SIGKILL'): boolean {
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      return true
    }
    try {
      process.kill(-pid, signal)
      return true
    } catch {
      process.kill(pid, signal)
      return true
    }
  } catch {
    // 进程已消失：没有可终止的目标
    return false
  }
}

/** 对账只持有登记的 pid、没有子进程句柄，直接按 pid 清树。 */
export function killPidTree(pid: number): boolean {
  return killProcessTree(pid, 'SIGKILL')
}

export function createLineReader(onLine: (line: string) => void): {
  push(chunk: string): void
  flush(): void
} {
  let buffer = ''
  const drain = (): void => {
    let index = buffer.indexOf('\n')
    while (index >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '')
      buffer = buffer.slice(index + 1)
      if (line.trim().length > 0) onLine(line)
      index = buffer.indexOf('\n')
    }
  }
  return {
    push(chunk: string): void {
      buffer += chunk
      drain()
    },
    flush(): void {
      const rest = buffer.replace(/\r$/, '').trim()
      buffer = ''
      if (rest.length > 0) onLine(rest)
    },
  }
}

export function tail(text: string, limit: number): string {
  return text.length > limit ? '…' + text.slice(-limit) : text
}
