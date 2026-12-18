// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { detectClaude } from '@workbench/executor-claude/detect'
import { fakeSdk } from '../../support/fake-sdk'

vi.mock('@workbench/plugins-kit/cli-catalog', () => ({
  CLI_CANDIDATES: [{ command: 'dsh', label: 'DeepSeek Harness' }],
}))

describe('claude 插件 detect：候选清单缺席时按约定回退', () => {
  it('清单里没有 claude：仍按命令名约定报出命中，展示名用内置回退', () => {
    const sdk = fakeSdk({
      scanDirs: () => ['C:/bin'],
      findInDirs: (command) => (command === 'claude' ? 'C:/bin/claude.cmd' : null),
    })

    expect(detectClaude({ sdk })).toEqual([
      {
        command: 'claude',
        label: 'Claude Code',
        path: 'C:/bin/claude.cmd',
        executorKey: '',
        supported: false,
      },
    ])
  })

  it('清单缺席且本机没有该命令：仍然返回空数组', () => {
    expect(detectClaude({ sdk: fakeSdk() })).toEqual([])
  })
})
