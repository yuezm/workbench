/** 依次 initialize → load/new → set_mode → set_model；会话与配置就位后才能 prompt，失败由调用方按阶段归一。 */
import type { PermissionMode } from '@workbench/protocol/entities'
import type { SdkReceiptTool } from '@workbench/capabilities/types'
import { receiptMcpServers } from '@workbench/plugins-kit/receipt-mcp-config'
import { isRecord, type AcpClient } from './acp'
import { ACP_PROTOCOL_VERSION } from './constants'

/** 权限模式到 ACP mode id 的映射（来自 session/new 的 availableModes）；服务端未声明目标 mode 时跳过 set_mode。 */
export const ACP_MODE_IDS: Record<PermissionMode, string> = {
  'read-only': 'default',
  'workspace-write': 'accept_edits',
  'danger-full-access': 'dont_ask',
}

export interface AcpAgentInfo {
  protocolVersion: number | null
  agentVersion: string | null
}

export interface AcpSessionState {
  sessionId: string | null
  models: { available: Array<{ modelId: string; name: string }>; current: string | null } | null
  modes: { available: string[]; current: string | null } | null
}

const textOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null

/** initialize 握手：protocolVersion 必须逐字匹配，由调用方校验。 */
export async function initializeAcp(
  acp: AcpClient,
  clientVersion: string,
  timeoutMs: number,
): Promise<AcpAgentInfo> {
  const result = await acp.request(
    'initialize',
    {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: {},
      clientInfo: { name: 'workbench', version: clientVersion },
    },
    timeoutMs,
  )
  const agentInfo = isRecord(result.agentInfo) ? result.agentInfo : null
  return {
    protocolVersion: typeof result.protocolVersion === 'number' ? result.protocolVersion : null,
    agentVersion: agentInfo === null ? null : textOrNull(agentInfo.version),
  }
}

export function readSessionState(result: Record<string, unknown>): AcpSessionState {
  const sessionId = textOrNull(result.sessionId)

  let models: AcpSessionState['models'] = null
  if (isRecord(result.models)) {
    const available: Array<{ modelId: string; name: string }> = []
    if (Array.isArray(result.models.availableModels)) {
      for (const entry of result.models.availableModels) {
        if (!isRecord(entry)) continue
        const modelId = textOrNull(entry.modelId)
        if (modelId === null) continue
        available.push({ modelId, name: textOrNull(entry.name) ?? '' })
      }
    }
    models = { available, current: textOrNull(result.models.currentModelId) }
  }

  let modes: AcpSessionState['modes'] = null
  if (isRecord(result.modes)) {
    const available: string[] = []
    if (Array.isArray(result.modes.availableModes)) {
      for (const entry of result.modes.availableModes) {
        if (!isRecord(entry)) continue
        const id = textOrNull(entry.id)
        if (id !== null) available.push(id)
      }
    }
    modes = { available, current: textOrNull(result.modes.currentModeId) }
  }

  return { sessionId, models, modes }
}

export async function openSession(
  acp: AcpClient,
  request: {
    cwd: string | undefined
    resumeSessionId: string | null
    receiptTool?: SdkReceiptTool | null
    turnEnv?: Record<string, string>
  },
  timeoutMs: number,
): Promise<AcpSessionState> {
  // 仅在可用时注入 MCP 回执工具 server；空数组表示无工具通道。
  const params: Record<string, unknown> = {
    mcpServers: receiptMcpServers(request.receiptTool, request.turnEnv),
  }
  if (request.cwd !== undefined) params.cwd = request.cwd
  if (request.resumeSessionId !== null) {
    params.sessionId = request.resumeSessionId
    return readSessionState(await acp.request('session/load', params, timeoutMs))
  }
  return readSessionState(await acp.request('session/new', params, timeoutMs))
}

/** 服务端未声明目标 mode 时跳过而非失败；模型为 null 用 hermes 默认；reasoningEffort 无 ACP 对应项，直接跳过。 */
export async function applySessionConfig(
  acp: AcpClient,
  state: AcpSessionState,
  options: {
    sessionId: string
    permissionMode: PermissionMode
    model: { provider: string; id: string } | null
    log: (line: string) => void
    timeoutMs: number
  },
): Promise<void> {
  const { sessionId } = options
  const modeId = ACP_MODE_IDS[options.permissionMode]
  if (state.modes === null) {
    options.log(`session/new 未声明 modes，跳过 session/set_mode（沿用服务端默认模式）`)
  } else if (!state.modes.available.includes(modeId)) {
    options.log(
      `服务端未声明模式「${modeId}」，跳过 session/set_mode（当前模式 ${state.modes.current ?? '未知'}）`,
    )
  } else if (state.modes.current === modeId) {
    options.log(`当前模式已是「${modeId}」，跳过 session/set_mode`)
  } else {
    await acp.request('session/set_mode', { sessionId, modeId }, options.timeoutMs)
  }

  if (options.model === null) return
  const modelId = `${options.model.provider}:${options.model.id}`
  if (state.models !== null && state.models.current === modelId) return
  await acp.request('session/set_model', { sessionId, modelId }, options.timeoutMs)
}
