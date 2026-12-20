import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Command } from '@workbench/protocol/commands'
import type { CommandDispatchResult } from '@workbench/protocol/ipc'
import type { ThreadRow } from '@workbench/protocol/thread'
import { ThreadDetailPage } from '@workbench/client-app-ai-workflow/components/ThreadDetailPage'
import { installFakeKernel } from '../../../../shell/fake-kernel'

const thread: ThreadRow = {
  id: 'th1',
  source: 'manual',
  externalRef: null,
  title: '隐式线程',
  status: 'open',
  taskIds: [],
  rootTaskIds: [],
  concurrency: 1,
  notesVersion: 0,
  notes: [],
  events: [],
  lastActivityAt: 't',
  createdAt: 't',
}

describe('ThreadDetailPage 写操作失败', () => {
  it('非 Error 拒绝按字符串展示在页顶（归档）', async () => {
    const kernel = installFakeKernel()
    kernel.setView('thread.byId', { threadId: 'th1' }, { thread, tasks: [], sessions: {} })
    kernel.onDispatch(<C extends Command>(): Promise<CommandDispatchResult<C>> =>
      Promise.reject('线程写不进去'),
    )
    const user = userEvent.setup()
    render(<ThreadDetailPage threadId="th1" onBack={vi.fn()} onOpenTask={vi.fn()} />)
    await screen.findByRole('heading', { name: '线程 · 隐式线程' })

    await user.click(screen.getByRole('button', { name: '归档' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('线程写不进去')
  })
})
