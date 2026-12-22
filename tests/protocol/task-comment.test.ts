import { describe, expect, it } from 'vitest'
import { TASK_COMMENT_AUTHORS } from '@workbench/protocol/task-comment'

describe('protocol/task-comment', () => {
  it('作者值域只有人与系统：旧事实的 agent 是历史兼容值，由内核归一为 system', () => {
    expect([...TASK_COMMENT_AUTHORS]).toEqual(['owner', 'system'])
  })
})
