/** ACP 模型 id 为 provider:model，这里只把第一个冒号换成斜杠；目录读取失败抛可读错误交 IPC。 */
import type { RuntimeModelOption } from '@workbench/protocol/entities'
import type { ExecutorContext } from '@workbench/capabilities/types'
import { withStderr } from '@workbench/plugins-kit/text'
import { ACP_PROTOCOL_VERSION, KILL_GRACE_MS, MODELS_TIMEOUT_MS } from './constants'
import { hermesManifest } from './manifest'
import { errMsg, startProcess, type HermesOptions } from './process'
import { initializeAcp, openSession } from './session'
import { connect, stopLink } from './wire'

export function toRuntimeModelId(modelId: string): string {
  const index = modelId.indexOf(':')
  if (index <= 0 || index === modelId.length - 1) return modelId
  return `${modelId.slice(0, index)}/${modelId.slice(index + 1)}`
}

/** ACP ModelInfo 没有 provider 字段，取 modelId 第一个冒号前的部分；无前缀为空串。 */
export function providerOfModel(modelId: string): string {
  const index = modelId.indexOf(':')
  return index > 0 ? modelId.slice(0, index).trim() : ''
}

/** 临时会话只为读取 models，读完立即杀进程；失败抛错，ACP 无 thinking level 故相关字段为空。 */
export async function listHermesModels(
  ctx: ExecutorContext,
  options: HermesOptions = {},
): Promise<RuntimeModelOption[]> {
  const { sdk, runtime } = ctx
  const modelsTimeout = options.timeouts?.models ?? MODELS_TIMEOUT_MS
  const graceKill = options.grace?.kill ?? KILL_GRACE_MS
  const cwd = sdk.paths.cwd

  const launched = startProcess(sdk, runtime.command, ['acp'], undefined, {})
  if ('error' in launched) {
    throw new Error(launched.error)
  }

  const link = connect(sdk, launched.process)
  try {
    const info = await initializeAcp(link.acp, hermesManifest.version, modelsTimeout)
    if (info.protocolVersion !== ACP_PROTOCOL_VERSION) {
      throw new Error(
        `不兼容的协议版本：${info.protocolVersion === null ? '缺失' : String(info.protocolVersion)}（需要 ${ACP_PROTOCOL_VERSION}）`,
      )
    }
    const opened = await openSession(link.acp, { cwd, resumeSessionId: null }, modelsTimeout)
    const available = opened.models?.available ?? []
    if (available.length === 0) {
      throw new Error('模型目录为空（session/new 没有返回 models.availableModels）')
    }
    const current = opened.models?.current ?? null
    return available.map((entry) => ({
      id: toRuntimeModelId(entry.modelId),
      label: entry.name || entry.modelId,
      provider: providerOfModel(entry.modelId),
      default: current === entry.modelId,
      thinkingLevels: [],
      defaultThinkingLevel: null,
    }))
  } catch (error) {
    // 保留原始错误为 cause：上层提示可读，原始错误留给日志。
    throw new Error(withStderr(errMsg(error), link.stderr(), 'hermes stderr'), { cause: error })
  } finally {
    await stopLink(link, graceKill)
  }
}
