/** 四个执行器共用的进程骨架；插件间禁止互引故收在这里，副作用只经 sdk，所有失败归一进返回值。 */
import type { Sdk, Spawned } from '@workbench/capabilities/types'
import { envUnsetOf } from './executor-env'
import { extractSemver, tail } from './text'

export interface CollectOptions {
  timeoutMs: number
  tailLimit: number
  /** 从继承环境剔除的键名；省略时剔除平台凭据键。 */
  envUnset?: readonly string[]
}

export interface Collected {
  stdout: string
  stderr: string
  code: number | null
  timedOut: boolean
  spawnError: Error | null
}

export type Started = { process: Spawned } | { error: string }

export const errMsg = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Windows 下 .cmd/.bat 须经 shell；插件只看 resolve 路径形态，不读 process.platform。 */
export const needsShell = (file: string): boolean => /\.(cmd|bat)$/i.test(file)

/** cwd 为 undefined 时不要传空串以免 ENOENT；env 是叠加在继承环境上的增量，整体替换会丢 PATH/PATHEXT。 */
export function startProcess(
  sdk: Sdk,
  command: string,
  args: string[],
  cwd: string | undefined,
  env: NodeJS.ProcessEnv,
  envUnset?: readonly string[],
): Started {
  const resolved = sdk.process.resolve(command)
  if (!resolved.path) return { error: resolved.error ?? `找不到可执行文件：${command}` }

  try {
    // 宿主签名保证有句柄；仍判空，避免宿主实现异常时在下一行解引用崩溃。
    const process_ = sdk.process.spawn(resolved.path, args, {
      cwd,
      env,
      envMode: 'inherit',
      envPatch: { unset: envUnsetOf(envUnset) },
      shell: needsShell(resolved.path),
    }) as Spawned | undefined
    if (process_ === undefined) return { error: '启动失败' }
    return { process: process_ }
  } catch (e) {
    return { error: errMsg(e) }
  }
}

/** 环境传 {} 表示无自有增量；探针同样需要宿主补全 PATH/PATHEXT 才能解析 CLI。 */
export async function collect(
  sdk: Sdk,
  command: string,
  args: string[],
  options: CollectOptions,
): Promise<Collected> {
  const resolved = sdk.process.resolve(command)
  if (!resolved.path) {
    return {
      stdout: '',
      stderr: '',
      code: null,
      timedOut: false,
      spawnError: new Error(resolved.error ?? `找不到可执行文件：${command}`),
    }
  }

  let child: Spawned
  try {
    child = sdk.process.spawn(resolved.path, args, {
      env: {},
      envMode: 'inherit',
      envPatch: { unset: envUnsetOf(options.envUnset) },
      shell: needsShell(resolved.path),
    })
  } catch (e) {
    return { stdout: '', stderr: '', code: null, timedOut: false, spawnError: new Error(errMsg(e)) }
  }

  const stdoutChunks: string[] = []
  const stderrChunks: string[] = []
  let code: number | null = null
  let timedOut = false
  let spawnError: Error | null = null

  return await new Promise<Collected>((resolve) => {
    let settled = false
    // finish 引用 timer、timer 回调引用 finish，函数调用时才解析闭包。
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid !== undefined) sdk.process.killTree(child.pid)
      else child.kill('SIGKILL')
      finish()
    }, options.timeoutMs)
    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({
        stdout: stdoutChunks.join(''),
        stderr: tail(stderrChunks.join(''), options.tailLimit),
        code,
        timedOut,
        spawnError,
      })
    }

    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdoutChunks.push(chunk.toString())
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderrChunks.push(chunk.toString())
    })
    child.onClose((closeCode) => {
      code = closeCode
      finish()
    })
    child.onError((error) => {
      spawnError = error
      finish()
    })
  })
}

export async function readCliVersion(
  sdk: Sdk,
  command: string,
  args: string[],
  options: CollectOptions,
): Promise<string | null> {
  const collected = await collect(sdk, command, args, options)
  if (collected.spawnError || collected.timedOut) return null
  // 输出里的括号日期也形似 semver，只取第一段版本。
  return extractSemver(collected.stdout)
}
