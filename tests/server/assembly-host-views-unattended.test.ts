// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { RunRow } from '@workbench/protocol/entities'
import {
  chatFallbackPromptOf,
  type StoreReader,
} from '@workbench/bundle-base/host-views'

const reader = (rows: Record<string, unknown>): StoreReader => ({
  query: ((view: string) => rows[view]) as StoreReader['query'],
})

const messages = [
  { role: 'user', content: '第一问' },
  { role: 'assistant', content: '第一答' },
]

const runRow = (patch: Partial<RunRow> = {}): RunRow =>
  ({
    id: 'run-1',
    purpose: 'chat',
    conversationId: 'conv-1',
    agentId: 'a1',
    ruleId: null,
    ...patch,
  }) as RunRow

const store = (): StoreReader =>
  reader({
    'agents.all': [{ id: 'a1', name: '小助手', systemPrompt: '你是助手' }],
    'messages.byConversation': messages,
  })

describe('chatFallbackPromptOf：定时聊天 run 续接仍保留无人值守边界', () => {
  it('定时聊天 run（ruleId 非空）的 fallback 提示词带无人值守边界', () => {
    const prompt = chatFallbackPromptOf(store(), runRow({ ruleId: 'rule-1' }))
    expect(prompt).toContain('本轮对话')
    expect(prompt).toContain('用户：第一问')
    expect(prompt).toContain('### 无人值守边界')
    expect(prompt).toContain('不要向人提问')
  })

  it('普通聊天 run（ruleId 为 null）的 fallback 提示词不带无人值守边界', () => {
    const prompt = chatFallbackPromptOf(store(), runRow({ ruleId: null }))
    expect(prompt).toContain('本轮对话')
    expect(prompt).not.toContain('无人值守')
  })
})
