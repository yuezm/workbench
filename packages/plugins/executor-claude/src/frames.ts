/** 实测 usage 常为 0，优先 modelUsage；仅 system/init 是就绪信号；帧无版本与 request_id。 */
import type { RunEvent, RunUsage } from '@workbench/protocol/entities'

export interface ClaudeBlock {
  type?: string
  text?: string
  thinking?: string
  id?: string
  name?: string
  input?: unknown
  tool_use_id?: string
  content?: string | ClaudeBlock[]
  is_error?: boolean
}

/** result.usage 实测常为 0，仅作 modelUsage 缺失时的兜底。 */
export interface ClaudeUsage {
  input_tokens?: number
  output_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
}

export interface ClaudeModelUsage {
  inputTokens?: number
  outputTokens?: number
  cacheReadInputTokens?: number
  cacheCreationInputTokens?: number
}

export interface ClaudeFrame {
  type?: string
  subtype?: string
  session_id?: string
  claude_code_version?: string
  is_error?: boolean
  result?: string
  message?: { content?: ClaudeBlock[]; usage?: ClaudeUsage } | null
  usage?: ClaudeUsage | null
  modelUsage?: Record<string, ClaudeModelUsage> | null
  /** 有些版本或网关不报成本，此时缺省不写。 */
  total_cost_usd?: number | null
}

export interface ClaudeRunState {
  ready: boolean
  sessionId: string | null
  /** init 的 claude_code_version 只进诊断，不参与判定。 */
  cliVersion: string | null
  text: string
  usage: RunUsage
  /** tool_use id → 工具名：tool_result 帧只带 id，需要回填名字。 */
  toolNames: Record<string, string>
  result: {
    subtype: string | null
    isError: boolean
    output: string
    sessionId: string | null
  } | null
}

export const emptyUsage = (): RunUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})

const num = (value: number | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

export const jsonText = (value: unknown): string =>
  value === undefined ? '' : (JSON.stringify(value) ?? '')

/** 非文本内容块只留 [type] 标记，避免把图片等二进制塞进事件流。 */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block === 'string') {
      parts.push(block)
      continue
    }
    if (!block || typeof block !== 'object') continue
    const record = block as ClaudeBlock
    if (typeof record.text === 'string') {
      parts.push(record.text)
      continue
    }
    if (typeof record.type === 'string') parts.push(`[${record.type}]`)
  }
  return parts.join('\n')
}

function resultUsage(frame: ClaudeFrame): RunUsage {
  const modelUsage = frame.modelUsage
  const entries = modelUsage ? Object.values(modelUsage) : []
  let usage: RunUsage
  if (entries.length > 0) {
    usage = emptyUsage()
    for (const entry of entries) {
      usage.inputTokens += num(entry.inputTokens)
      usage.outputTokens += num(entry.outputTokens)
      usage.cacheReadTokens += num(entry.cacheReadInputTokens)
      usage.cacheWriteTokens += num(entry.cacheCreationInputTokens)
    }
  } else {
    usage = {
      inputTokens: num(frame.usage?.input_tokens),
      outputTokens: num(frame.usage?.output_tokens),
      cacheReadTokens: num(frame.usage?.cache_read_input_tokens),
      cacheWriteTokens: num(frame.usage?.cache_creation_input_tokens),
    }
  }
  // 成本仅在 CLI 上报时写键；缺失保持不写，不能折成 0。
  const cost = frame.total_cost_usd
  return typeof cost === 'number' && Number.isFinite(cost) ? { ...usage, costUsd: cost } : usage
}

const blocksOf = (frame: ClaudeFrame): ClaudeBlock[] =>
  Array.isArray(frame.message?.content) ? frame.message.content : []

function handleAssistantBlock(
  block: ClaudeBlock,
  state: ClaudeRunState,
  emit: (event: Omit<RunEvent, 'seq'>) => void,
): void {
  switch (block.type) {
    case 'text':
      if (typeof block.text !== 'string' || block.text === '') return
      state.text += block.text
      emit({ type: 'text', text: block.text })
      return
    case 'thinking':
      if (typeof block.thinking !== 'string' || block.thinking === '') return
      emit({ type: 'thinking', text: block.thinking })
      return
    case 'tool_use': {
      const callId = block.id ?? ''
      const name = block.name ?? ''
      state.toolNames[callId] = name
      emit({ type: 'tool_call', tool: name, callId, input: jsonText(block.input) })
      return
    }
    default:
      return
  }
}

function handleToolResult(
  block: ClaudeBlock,
  state: ClaudeRunState,
  emit: (event: Omit<RunEvent, 'seq'>) => void,
): void {
  if (block.type !== 'tool_result') return
  const callId = block.tool_use_id ?? ''
  emit({
    type: 'tool_result',
    tool: state.toolNames[callId] ?? '',
    callId,
    output: contentText(block.content),
    isError: block.is_error === true,
  })
}

export function handleFrame(
  frame: ClaudeFrame,
  state: ClaudeRunState,
  emit: (event: Omit<RunEvent, 'seq'>) => void,
): void {
  switch (frame.type) {
    case 'system':
      if (frame.subtype !== 'init') return
      state.ready = true
      if (frame.session_id) state.sessionId = frame.session_id
      if (frame.claude_code_version) state.cliVersion = frame.claude_code_version
      emit({ type: 'status', status: 'running' })
      return
    case 'assistant':
      for (const block of blocksOf(frame)) handleAssistantBlock(block, state, emit)
      return
    case 'user':
      for (const block of blocksOf(frame)) handleToolResult(block, state, emit)
      return
    case 'result':
      state.usage = resultUsage(frame)
      state.result = {
        subtype: frame.subtype ?? null,
        isError: frame.is_error === true,
        output: frame.result ?? '',
        sessionId: frame.session_id ?? null,
      }
      return
    default:
      return
  }
}
