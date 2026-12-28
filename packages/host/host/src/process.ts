import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { EnvPatch } from '@workbench/capabilities/types'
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

/** npm 全局命令的 `.cmd` 垫片里，真正被执行的脚本（模板固定为 `"%_prog%" "%dp0%\…\x.js" %*`）。 */
const SHIM_SCRIPT_PATTERN = /"([^"\r\n]+\.(?:cjs|mjs|js))"/gu

/** 新版原生 CLI 垫片（如 claude.cmd）直接调 `.exe`：`"%dp0%\...\tool.exe" %*`，后面不跟额外脚本参数。 */
const SHIM_EXE_LINE_PATTERN = /"([^"\r\n]+\.exe)"\s*([^\r\n]*)/gu

function expandShimPath(raw: string, shimDir: string): string {
  // `%~dp0` 自带结尾反斜杠，`%dp0%` 不带：两者都归一成垫片所在目录
  return raw.replace(/%~dp0/giu, `${shimDir}\\`).replace(/%dp0%/giu, shimDir).replace(/\//g, '\\')
}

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
  const shimDir = dirname(shimPath)
  // 先找 JS 脚本（`node.exe script.cjs` 型垫片必须带脚本一起折），找不到再找纯 `.exe` 垫片
  const found = [...text.matchAll(SHIM_SCRIPT_PATTERN)]
    .map(([, raw]) => expandShimPath(raw, shimDir))
    .at(-1)
  if (found !== undefined) {
    return /^[A-Za-z]:\\/u.test(found) ? { command: shimNode(shimDir), args: [found] } : null
  }
  const exeMatch = [...text.matchAll(SHIM_EXE_LINE_PATTERN)].find(([, , rest]) => {
    const tail = rest.trim()
    return tail === '' || tail === '%*'
  })
  const exe = exeMatch?.[1]
  if (exe === undefined) return null
  const expandedExe = expandShimPath(exe, shimDir)
  if (!/^[A-Za-z]:\\/u.test(expandedExe)) return null
  return { command: expandedExe, args: [] }
}

/** 优先用垫片同目录 node.exe：与 CLI 安装时版本一致，不能直接用 process.execPath。 */
function shimNode(dir: string): string {
  const local = join(dir, 'node.exe')
  return existsSync(local) ? local : 'node'
}

/** stdio 全走管道；POSIX 独立进程组，便于整树终止。 */
export const defaultSpawn: SpawnFn = (command, args, options) => {
  const base =
    options.envMode === 'inherit'
      ? buildChildEnv(process.env, options.env ?? {})
      : (options.env ?? process.env)
  // envPatch 用于剔除其它 agent 的身份变量，避免同一 CLI 串用凭据。
  const env = options.envPatch === undefined ? base : applyEnvPatchOn(base, options.envPatch)
  // shell:true 仅用于 .cmd/.bat；能折回 node 就绕开 cmd，免得引号与元字符损坏。
  const shim = options.shell === true ? resolveShimScript(command) : null
  const child = spawn(shim?.command ?? command, shim === null ? args : [...shim.args, ...args], {
    cwd: options.cwd,
    env,
    shell: shim === null ? (options.shell ?? false) : false,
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
