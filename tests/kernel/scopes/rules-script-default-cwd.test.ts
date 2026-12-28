// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { RunRow, Runtime, StageScript } from '@workbench/protocol/entities'
import type { AutomationRule } from '@workbench/protocol/rules'
import { decide } from '@workbench/kernel/decide'
import { emptyView, testEnv } from '../../support/kernel-view'

const NOW = '2026-11-24T09:00:00.000Z'

const runtime: Runtime = {
  id: 'rt-cmd',
  name: '通用命令',
  executorKey: 'command',
  command: 'echo',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: '2026-11-20T09:00:00.000Z',
  lastProbe: null,
}

const script: StageScript = {
  runtimeId: 'rt-cmd',
  steps: [{ label: '巡检', args: ['--check'] }],
  cwd: null,
  env: {},
  timeoutMs: 60_000,
  runAll: true,
}

const rule: AutomationRule = {
  id: 'rule-script',
  name: '脚本任务',
  when: { cron: '0 9 * * *' },
  to: { script },
  enabled: true,
}

describe('独立脚本目标缺省工作目录', () => {
  it('未指定脚本 cwd 与项目时工作目录为空串', () => {
    const view = emptyView({
      runtimes: new Map([['rt-cmd', runtime]]),
      ruleSetReplacedAt: '2026-11-20T09:00:00.000Z',
      rulesVersion: 0,
      rules: [rule],
    })
    const decision = decide(view, { type: 'clock.tick' }, NOW, testEnv({ timezone: 'UTC' }))
    const run = (
      decision.facts.find((fact) => fact.type === 'run.queued')?.payload as { run: RunRow }
    ).run
    expect(run.cwd).toBe('')
  })
})
