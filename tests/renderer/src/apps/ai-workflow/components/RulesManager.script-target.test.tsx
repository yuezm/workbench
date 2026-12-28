import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AutomationRule } from '@workbench/protocol/rules'
import { RulesManager } from '@workbench/client-app-ai-workflow/components/RulesManager'
import { defaultScript } from '@workbench/client-app-ai-workflow/model/stage-script'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

describe('RulesManager 脚本目标展示', () => {
  it('脚本目标回落显示运行时 id', async () => {
    const rules: AutomationRule[] = [
      {
        id: 'r-script',
        name: '定时脚本',
        when: { cron: '0 9 * * *' },
        to: { script: defaultScript('rt-cmd') },
        enabled: true,
      },
    ]
    kernel.setView('rules.all', undefined, { version: 1, rules })
    kernel.setView('workflows.all', undefined, [])
    kernel.setView('agents.all', undefined, [])
    kernel.setViewAnyParams('rules.next', [])
    render(<RulesManager />)

    expect(await screen.findByText('→ 脚本 · rt-cmd')).toBeInTheDocument()
  })
})
