/** 只解析可执行文件与参数模板，不 spawn 猜 --version 以免误判；空命令直接视为不可用。 */
import type { RuntimeProbe } from '@workbench/protocol/entities'
import type { ExecutorContext } from '@workbench/capabilities/types'
import { parseArgsTemplate } from '@workbench/plugins-kit/argv'
import { errMsg } from '@workbench/plugins-kit/executor-kit'
import { commandManifest } from './manifest'

export async function probeCommandRuntime(ctx: ExecutorContext): Promise<RuntimeProbe> {
  const { sdk, runtime } = ctx
  const started = sdk.now()
  const settle = (probe: Omit<RuntimeProbe, 'elapsedMs' | 'checkedAt'>): RuntimeProbe => ({
    ...probe,
    elapsedMs: sdk.now() - started,
    checkedAt: new Date(started).toISOString(),
  })

  const command = runtime.command.trim()
  if (command === '') {
    return settle({
      state: 'unavailable',
      path: null,
      cliVersion: null,
      protocolVersion: null,
      pluginVersion: null,
      error: '命令必填：填命令名或绝对路径（如 pnpm）',
      output: '',
    })
  }

  const resolved = sdk.process.resolve(command)
  if (resolved.path === null) {
    return settle({
      state: 'unavailable',
      path: null,
      cliVersion: null,
      protocolVersion: null,
      pluginVersion: null,
      error: resolved.error ?? `找不到可执行文件：${command}`,
      output: '',
    })
  }

  // 模板非法会让每轮在展开前失败，按连接不可用处理。
  try {
    parseArgsTemplate(runtime.argsTemplate)
  } catch (error) {
    return settle({
      state: 'unavailable',
      path: resolved.path,
      cliVersion: null,
      protocolVersion: null,
      pluginVersion: commandManifest.version,
      error: `参数模板非法：${errMsg(error)}`,
      output: '',
    })
  }

  return settle({
    state: 'ready',
    path: resolved.path,
    cliVersion: null,
    protocolVersion: null,
    pluginVersion: commandManifest.version,
    error: null,
    output: '',
  })
}
