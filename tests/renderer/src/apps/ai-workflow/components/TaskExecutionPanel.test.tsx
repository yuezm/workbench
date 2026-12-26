import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, Run, RunDeliverables, Runtime } from '@workbench/protocol/entities'
import { TaskExecutionPanel } from '@workbench/client-app-ai-workflow/components/TaskExecutionPanel'
import { installFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

const agent: Agent = {
  id: 'a1',
  name: '开发者',
  description: '',
  runtimeId: 'rt1',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  workdir: null,
  env: {},
  createdAt: '2026-12-21T00:00:00.000Z',
}

const runtime: Runtime = {
  id: 'rt1',
  name: '本地 DSH',
  executorKey: 'dsh',
  command: 'dsh',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: '2026-12-21T00:00:00.000Z',
  lastProbe: null,
}

const deliverables: RunDeliverables = {
  branch: 'feat/task-panel',
  base: 'main',
  worktree: 'D:/worktrees/task-panel',
  commits: ['a1b2c3d', 'd4e5f60', '0718293'],
  files: ['src/a.ts', 'src/b.ts'],
  gates: [],
}

function makeRun(over: Partial<Run> = {}): Run {
  return {
    id: 'run1',
    taskId: 't1',
    stageId: 's1',
    agentId: 'a1',
    runtimeId: 'rt1',
    status: 'running',
    prompt: 'p',
    output: '',
    error: null,
    errorCode: null,
    exitCode: null,
    sessionId: null,
    usage: null,
    durationMs: null,
    access: 'edit',
    startedAt: null,
    endedAt: null,
    createdAt: '2026-12-21T01:00:00.000Z',
    cwd: 'D:/Codes/app',
    deliverables: null,
    ...over,
  }
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

function installCatalog(): void {
  kernel.setView('agents.all', undefined, [agent])
  kernel.setView('runtimes.all', undefined, [runtime])
  kernel.setView('runtimes.default-workdir', undefined, 'C:/Users/me/.workbench')
}

describe('TaskExecutionPanel', () => {
  it('展示最近一轮的执行者、运行时、状态与执行定位（目录 / 分支 / 工作树 / 基线 / 交付）', async () => {
    installCatalog()
    render(<TaskExecutionPanel runs={[makeRun({ status: 'succeeded', deliverables })]} />)

    const info = screen.getByRole('region', { name: '最近一次执行' })
    expect(await within(info).findByText('开发者')).toBeInTheDocument()
    expect(within(info).getByText('本地 DSH')).toBeInTheDocument()
    expect(info).toHaveTextContent('成功')
    expect(within(info).getByText('执行目录')).toBeInTheDocument()
    expect(within(info).getByText('D:/Codes/app')).toBeInTheDocument()
    expect(within(info).getByText('分支')).toBeInTheDocument()
    expect(within(info).getByText('feat/task-panel')).toBeInTheDocument()
    expect(within(info).getByText('工作树')).toBeInTheDocument()
    expect(within(info).getByText('D:/worktrees/task-panel')).toBeInTheDocument()
    expect(within(info).getByText('基线')).toBeInTheDocument()
    expect(within(info).getByText('main')).toBeInTheDocument()
    expect(within(info).getByText('交付')).toBeInTheDocument()
    expect(within(info).getByText('3 个提交 · 2 个文件')).toBeInTheDocument()
  })

  it('目录取最近一轮；后续轮次未再声明交付时沿用最近一次声明的分支，重复的工作树不另列', async () => {
    installCatalog()
    const older = makeRun({
      id: 'run-old',
      createdAt: '2026-12-21T00:10:00.000Z',
      cwd: 'D:/Codes/app',
      deliverables: {
        ...deliverables,
        worktree: 'D:/worktrees/task-panel',
        commits: [],
        files: [],
      },
    })
    const latest = makeRun({
      id: 'run-new',
      status: 'queued',
      createdAt: '2026-12-21T00:30:00.000Z',
      cwd: 'D:/worktrees/task-panel',
      deliverables: null,
    })
    render(<TaskExecutionPanel runs={[latest, older]} />)

    const info = screen.getByRole('region', { name: '最近一次执行' })
    expect(info).toHaveTextContent('排队中')
    expect(within(info).getByText('D:/worktrees/task-panel')).toBeInTheDocument()
    expect(within(info).getByText('feat/task-panel')).toBeInTheDocument()
    expect(within(info).getByText('main')).toBeInTheDocument()
    // 工作树与执行目录相同：只出现一次，不另起「工作树」行
    expect(within(info).queryByText('工作树')).toBeNull()
    expect(within(info).queryByText('交付')).toBeNull()
    expect(await within(info).findByText('开发者')).toBeInTheDocument()
  })

  it('执行目录为空时回退宿主默认目录；没有交付声明时不显示分支等行；只有文件时交付行只报文件', async () => {
    installCatalog()
    const { rerender } = render(<TaskExecutionPanel runs={[makeRun({ cwd: '' })]} />)

    const info = screen.getByRole('region', { name: '最近一次执行' })
    expect(await within(info).findByText('C:/Users/me/.workbench')).toBeInTheDocument()
    expect(within(info).queryByText('分支')).toBeNull()
    expect(within(info).queryByText('工作树')).toBeNull()
    expect(within(info).queryByText('基线')).toBeNull()
    expect(within(info).queryByText('交付')).toBeNull()

    rerender(
      <TaskExecutionPanel
        runs={[
          makeRun({
            deliverables: {
              branch: null,
              base: null,
              worktree: null,
              commits: [],
              files: ['docs/readme.md'],
              gates: [],
            },
          }),
        ]}
      />,
    )
    expect(within(info).getByText('交付')).toBeInTheDocument()
    expect(within(info).getByText('1 个文件')).toBeInTheDocument()
    expect(within(info).queryByText('分支')).toBeNull()
    expect(within(info).queryByText('工作树')).toBeNull()
    expect(within(info).queryByText('基线')).toBeNull()
  })

  it('宿主默认目录也取不到时用文字说明；脚本阶段显示「脚本」且不列运行时', async () => {
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('runtimes.all', undefined, [runtime])
    const { rerender } = render(<TaskExecutionPanel runs={[makeRun({ cwd: '' })]} />)

    const info = screen.getByRole('region', { name: '最近一次执行' })
    expect(within(info).getByText('宿主默认目录')).toBeInTheDocument()
    expect(await within(info).findByText('开发者')).toBeInTheDocument()
    expect(within(info).getByText('本地 DSH')).toBeInTheDocument()

    rerender(<TaskExecutionPanel runs={[makeRun({ agentId: null, runtimeId: null })]} />)
    expect(within(info).getByText('脚本')).toBeInTheDocument()
    expect(within(info).queryByText('运行时')).toBeNull()
    expect(within(info).queryByText('执行者')).not.toBeNull()
  })

  it('智能体与运行时被删后回退显示 id，不让执行定位消失', () => {
    installCatalog()
    render(<TaskExecutionPanel runs={[makeRun({ agentId: 'a-gone', runtimeId: 'rt-gone' })]} />)

    const info = screen.getByRole('region', { name: '最近一次执行' })
    expect(within(info).getByText('a-gone')).toBeInTheDocument()
    expect(within(info).getByText('rt-gone')).toBeInTheDocument()
  })

  it('执行目录、分支与工作树可以一键复制', async () => {
    installCatalog()
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<TaskExecutionPanel runs={[makeRun({ deliverables })]} />)

    const info = screen.getByRole('region', { name: '最近一次执行' })
    await user.click(within(info).getByRole('button', { name: '复制执行目录' }))
    await user.click(within(info).getByRole('button', { name: '复制分支' }))
    await user.click(within(info).getByRole('button', { name: '复制工作树路径' }))
    expect(writeText.mock.calls).toEqual([
      ['D:/Codes/app'],
      ['feat/task-panel'],
      ['D:/worktrees/task-panel'],
    ])
  })

  it('没有运行记录时不渲染最近一次执行，也不订阅相关视图', () => {
    render(<TaskExecutionPanel runs={[]} />)

    expect(screen.queryByRole('region', { name: '最近一次执行' })).toBeNull()
    expect(kernel.store.peekState('agents.all', undefined)).toBeUndefined()
    expect(kernel.store.peekState('runtimes.all', undefined)).toBeUndefined()
    expect(kernel.store.peekState('runtimes.default-workdir', undefined)).toBeUndefined()
  })

  it('执行目录非空时不订阅宿主默认目录视图', async () => {
    installCatalog()
    render(<TaskExecutionPanel runs={[makeRun({ cwd: 'D:/Codes/app' })]} />)

    const info = screen.getByRole('region', { name: '最近一次执行' })
    await within(info).findByText('开发者')
    expect(kernel.store.peekState('runtimes.default-workdir', undefined)).toBeUndefined()
  })
})
