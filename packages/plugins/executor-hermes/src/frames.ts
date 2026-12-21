/** ACP session/update 映射；词表以 acp/schema.py 为准，未知取值忽略以兼容协议升级。 */
import type { PermissionMode, RunEvent, RunUsage } from '@workbench/protocol/entities'
import type { ReceiptBlock, ReceiptDrop } from '@workbench/plugins-kit/receipt-fields'
import { parseReceiptToolInputWithIssues } from '@workbench/plugins-kit/receipt-tool'
import type { NormalizedRunStatus } from '@workbench/plugins-kit/status'
import { isRecord } from './acp'

export interface HermesRunState {
  /** 本轮会话 id；只处理 sessionId 与它一致的通知。 */
  sessionId: string | null
  text: string
  usage: RunUsage
  /** 同一 toolCallId 的多次 update 只发一次终态 tool_result。 */
  toolResults: Set<string>
  /** 工具通道回执与文本并存时以结构化为准。 */
  receipt: ReceiptBlock | null
  /** 工具通道逐键过滤时被拒的键；随回执带进 receiptIssues，不能静默吞掉。 */
  receiptDrops: ReceiptDrop[]
  result: { stopReason: string } | null
  resumeRejected: boolean
}

export interface AcpPromptUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

/** max_tokens/max_turn_requests 为成功截断，refusal 与未知值按失败，cancelled 按取消。 */
export function mapStopReason(stopReason: string): NormalizedRunStatus {
  switch (stopReason.trim()) {
    case 'end_turn':
    case 'max_tokens':
    case 'max_turn_requests':
      return 'succeeded'
    case 'cancelled':
      return 'cancelled'
    default:
      return 'failed'
  }
}

/** 截断说明只放回执 error 备注，不改成功终态。 */
export const STOP_REASON_NOTES: Record<string, string> = {
  max_tokens: '输出达到 token 上限被截断（stopReason=max_tokens）',
  max_turn_requests: '达到单轮请求上限（stopReason=max_turn_requests）',
}

const tokenCount = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

export function readPromptUsage(value: unknown): AcpPromptUsage {
  const usage = isRecord(value) ? value : {}
  return {
    inputTokens: tokenCount(usage.inputTokens),
    outputTokens: tokenCount(usage.outputTokens),
    cacheReadTokens: tokenCount(usage.cachedReadTokens),
    cacheWriteTokens: tokenCount(usage.cachedWriteTokens),
  }
}

/** usage_update 的 used 已记入 inputTokens；这里取较大值而非相加，避免重复计数。 */
export function applyPromptUsage(state: HermesRunState, value: unknown): void {
  const usage = readPromptUsage(value)
  state.usage.outputTokens += usage.outputTokens
  state.usage.cacheReadTokens += usage.cacheReadTokens
  state.usage.cacheWriteTokens += usage.cacheWriteTokens
  state.usage.inputTokens = Math.max(state.usage.inputTokens, usage.inputTokens)
}

/** UsageUpdate 只有上下文占比与花费，没有拆分；只把 used 作为 input 下界，其余缺失不猜。 */
export function applyUsageUpdate(state: HermesRunState, update: Record<string, unknown>): void {
  const used = tokenCount(update.used)
  if (used > state.usage.inputTokens) state.usage.inputTokens = used
}

const contentText = (value: unknown): string => {
  if (!isRecord(value) || value.type !== 'text') return ''
  return typeof value.text === 'string' ? value.text : ''
}

const toolNameOf = (update: Record<string, unknown>): string => {
  const title = typeof update.title === 'string' ? update.title.trim() : ''
  if (title) return title
  return typeof update.kind === 'string' ? update.kind : ''
}

export function jsonText(value: unknown): string {
  if (value === undefined || value === null) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

export function handleSessionUpdate(
  params: Record<string, unknown>,
  state: HermesRunState,
  emit: (event: Omit<RunEvent, 'seq'>) => void,
): void {
  const sessionId = typeof params.sessionId === 'string' ? params.sessionId : ''
  if (sessionId !== state.sessionId) return
  const update = isRecord(params.update) ? params.update : {}
  const kind = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : ''

  switch (kind) {
    case 'agent_message_chunk': {
      const text = contentText(update.content)
      if (!text) return
      state.text += text
      emit({ type: 'text', text })
      return
    }
    case 'agent_thought_chunk': {
      const text = contentText(update.content)
      // 思考只作过程展示，不计入最终 output。
      if (text) emit({ type: 'thinking', text })
      return
    }
    case 'tool_call': {
      const name = toolNameOf(update)
      const input = jsonText(update.rawInput)
      // 识别到回执工具就保留结构化回执与 dropped；整块非法且无可读键时仍视为未提供。
      const parsed = parseReceiptToolInputWithIssues(name, input)
      if (parsed.block !== null) state.receipt = parsed.block
      if (parsed.block !== null || parsed.dropped.length > 0) state.receiptDrops = parsed.dropped
      emit({
        type: 'tool_call',
        tool: name,
        callId: typeof update.toolCallId === 'string' ? update.toolCallId : '',
        input,
      })
      return
    }
    case 'tool_call_update': {
      const status = typeof update.status === 'string' ? update.status : ''
      // 只有 completed/failed 才发卡片，pending/in_progress 只是中间态。
      if (status !== 'completed' && status !== 'failed') return
      const callId = typeof update.toolCallId === 'string' ? update.toolCallId : ''
      const name = toolNameOf(update)
      // 同一调用多次 update 按调用键去重；缺 id 时退回工具名键。
      const key = callId || `tool:${name}`
      if (state.toolResults.has(key)) return
      state.toolResults.add(key)
      emit({
        type: 'tool_result',
        tool: name,
        callId,
        output: jsonText(update.rawOutput),
        isError: status === 'failed',
      })
      return
    }
    case 'usage_update':
      applyUsageUpdate(state, update)
      return
    default:
      return
  }
}

export interface PermissionDecision {
  result: Record<string, unknown>
  allowed: boolean
  tool: string
  callId: string
  options: string[]
}

/** 只选第一个 allow 开头的选项；无 allow 或 read-only 一律拒绝，回帧形状按 acp/schema.py。 */
export function decidePermission(
  params: Record<string, unknown>,
  permissionMode: PermissionMode,
): PermissionDecision {
  const toolCall = isRecord(params.toolCall) ? params.toolCall : {}
  const rawOptions = Array.isArray(params.options) ? params.options : []
  const names: string[] = []
  let allowOptionId: string | null = null

  for (const entry of rawOptions) {
    if (!isRecord(entry)) continue
    const name = typeof entry.name === 'string' ? entry.name.trim() : ''
    if (name) names.push(name)
    const kind = typeof entry.kind === 'string' ? entry.kind : ''
    const optionId = typeof entry.optionId === 'string' ? entry.optionId : ''
    if (allowOptionId === null && optionId !== '' && kind.startsWith('allow')) {
      allowOptionId = optionId
    }
  }

  const allowed = permissionMode !== 'read-only' && allowOptionId !== null
  return {
    result: allowed
      ? { outcome: { outcome: 'selected', optionId: allowOptionId } }
      : { outcome: { outcome: 'cancelled' } },
    allowed,
    tool: toolNameOf(toolCall),
    callId: typeof toolCall.toolCallId === 'string' ? toolCall.toolCallId : '',
    options: names,
  }
}
