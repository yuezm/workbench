import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DetectedRuntime, Runtime } from '@workbench/protocol/entities'
import type { PluginView } from '@workbench/protocol/plugins'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'
import { HarnessOverview } from '@workbench/client-app-ai-workflow/components/HarnessOverview'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function makePlugin(over: Partial<PluginView> = {}): PluginView {
  return {
    id: 'claude',
    kind: 'executor',
    category: 'harness',
    name: 'Claude Code',
    version: '1.0.0',
    description: '用 Claude Code CLI 执行任务',
    builtin: true,
    enabled: true,
    declared: ['spawn'],
    granted: ['spawn'],
    configFields: [],
    config: {},
    secretKeys: [],
    status: 'ready',
    error: null,
    ...over,
  }
}

function makeRuntime(over: Partial<Runtime> = {}): Runtime {
  return {
    id: 'r1',
    name: 'claude',
    executorKey: 'claude',
    command: 'claude',
    profile: '',
    argsTemplate: '',
    enabled: true,
    createdAt: 't',
    lastProbe: null,
    ...over,
  }
}

function makeDetected(over: Partial<DetectedRuntime> = {}): DetectedRuntime {
  return {
    command: 'claude',
    label: 'Claude Code',
    path: 'C:/tools/claude.exe',
    executorKey: 'claude',
    supported: true,
    ...over,
  }
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

function setup(
  options: {
    plugins?: PluginView[]
    runtimes?: Runtime[]
    detected?: DetectedRuntime[]
  } = {},
): void {
  kernel.setView('plugins.all', undefined, options.plugins ?? [makePlugin()])
  kernel.setView('runtimes.all', undefined, options.runtimes ?? [])
  kernel.setView('runtimes.detected', undefined, options.detected ?? [])
}

describe('HarnessOverview', () => {
  it('以卡片列出执行器插件：名称/状态/版本/描述/运行时数量，点击进入子页', async () => {
    const onOpenExecutor = vi.fn()
    const user = userEvent.setup()
    setup({
      plugins: [
        makePlugin(),
        makePlugin({
          id: 'dsh',
          name: 'DeepSeek Harness',
          version: '2.1.0',
          description: '用 DSH CLI 执行任务',
          status: 'disabled',
        }),
        makePlugin({
          id: 'feishu',
          kind: 'channel',
          category: 'connections',
          name: '飞书',
          description: '连接飞书',
        }),
        makePlugin({
          id: 'harness-app',
          kind: 'app',
          category: 'harness',
          name: '应用外壳',
          description: '不应出现',
        }),
      ],
      runtimes: [
        makeRuntime({ id: 'r1', executorKey: 'claude' }),
        makeRuntime({ id: 'r2', name: 'dsh', executorKey: 'dsh', command: 'dsh' }),
      ],
    })
    render(<HarnessOverview onOpenExecutor={onOpenExecutor} />)

    expect(await screen.findByText('Claude Code')).toBeInTheDocument()
    expect(screen.getByText('DeepSeek Harness')).toBeInTheDocument()
    expect(screen.queryByText('飞书')).not.toBeInTheDocument()
    expect(screen.queryByText('应用外壳')).not.toBeInTheDocument()
    expect(screen.getByText('可用')).toBeInTheDocument()
    expect(screen.getByText('已停用')).toBeInTheDocument()
    expect(screen.getByText('v1.0.0')).toBeInTheDocument()
    expect(screen.getByText('v2.1.0')).toBeInTheDocument()
    expect(screen.getByText('用 Claude Code CLI 执行任务')).toBeInTheDocument()
    expect(screen.getAllByText('1 个运行时')).toHaveLength(2)

    await user.click(screen.getByText('Claude Code'))
    expect(onOpenExecutor).toHaveBeenCalledWith('claude')
  })

  it('非执行器声明 harness 不算已注册执行器；executor 显式其它分类仍作为执行器', async () => {
    setup({
      plugins: [
        makePlugin({ id: 'fake-exec', kind: 'channel', category: 'harness', name: '伪执行器通道' }),
        makePlugin({
          id: 'cross-exec',
          kind: 'executor',
          category: 'connections',
          name: '跨分类执行器',
        }),
      ],
      runtimes: [
        makeRuntime({ id: 'r1', name: '伪执行器运行时', executorKey: 'fake-exec' }),
        makeRuntime({ id: 'r2', name: '跨分类运行时', executorKey: 'cross-exec' }),
      ],
      detected: [
        makeDetected({ command: 'fake', label: 'Fake CLI', executorKey: 'fake-exec' }),
        makeDetected({ command: 'cross', label: 'Cross CLI', executorKey: 'cross-exec' }),
      ],
    })
    render(<HarnessOverview onOpenExecutor={vi.fn()} />)

    expect(await screen.findByText('跨分类执行器')).toBeInTheDocument()
    expect(screen.queryByText('伪执行器通道')).not.toBeInTheDocument()
    const warning = await screen.findByRole('region', { name: '未注册执行器的运行时' })
    expect(within(warning).getByText('伪执行器运行时')).toBeInTheDocument()
    expect(within(warning).queryByText('跨分类运行时')).not.toBeInTheDocument()
    const unmatchedCli = await screen.findByRole('region', {
      name: '本机已安装但无对应执行器插件的 CLI',
    })
    expect(within(unmatchedCli).getByText('Fake CLI')).toBeInTheDocument()
    expect(within(unmatchedCli).queryByText('Cross CLI')).not.toBeInTheDocument()
  })

  it('单列本机已安装但无对应执行器插件的 CLI 提示', async () => {
    setup({
      plugins: [makePlugin()],
      detected: [
        makeDetected(),
        makeDetected({
          command: 'codex',
          label: 'Codex CLI',
          path: 'C:/tools/codex.exe',
          executorKey: '',
          supported: false,
        }),
      ],
    })
    render(<HarnessOverview onOpenExecutor={vi.fn()} />)

    expect(await screen.findByText('本机已安装但无对应执行器插件的 CLI')).toBeInTheDocument()
    expect(screen.getByText('Codex CLI')).toBeInTheDocument()
    expect(screen.getByText('C:/tools/codex.exe')).toBeInTheDocument()
    expect(screen.queryByText('Claude Code')).toBeInTheDocument()
  })

  it('无此类 CLI 时不显示提示区', async () => {
    setup({ detected: [makeDetected()] })
    render(<HarnessOverview onOpenExecutor={vi.fn()} />)

    expect(await screen.findByText('Claude Code')).toBeInTheDocument()
    expect(screen.queryByText('本机已安装但无对应执行器插件的 CLI')).not.toBeInTheDocument()
  })

  it('列出 executorKey 未匹配已注册执行器的历史运行时告警', async () => {
    setup({
      plugins: [makePlugin()],
      runtimes: [
        makeRuntime({ id: 'r1', name: '正常', executorKey: 'claude' }),
        makeRuntime({ id: 'r2', name: '旧连接', executorKey: 'ghost' }),
      ],
    })
    render(<HarnessOverview onOpenExecutor={vi.fn()} />)

    const warning = await screen.findByRole('region', { name: '未注册执行器的运行时' })
    expect(within(warning).getByText('旧连接')).toBeInTheDocument()
    expect(within(warning).getByText('ghost')).toBeInTheDocument()
    expect(within(warning).queryByText('正常')).not.toBeInTheDocument()
  })

  it('没有告警时整个告警区不出现', async () => {
    setup({ runtimes: [makeRuntime()] })
    render(<HarnessOverview onOpenExecutor={vi.fn()} />)

    expect(await screen.findByText('Claude Code')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '未注册执行器的运行时' })).not.toBeInTheDocument()
  })

  it('插件清单读取失败与检测失败都展示错误，空清单给空态', async () => {
    setup({ plugins: [], detected: [] })
    const first = render(<HarnessOverview onOpenExecutor={vi.fn()} />)
    expect(await screen.findByText('未发现执行器插件')).toBeInTheDocument()
    first.unmount()

    kernel.setView('plugins.all', undefined, [makePlugin()])
    kernel.failView('plugins.all', undefined, 'plugins-down')
    kernel.failView('runtimes.detected', undefined, 'detect-down')
    render(<HarnessOverview onOpenExecutor={vi.fn()} />)
    expect(await screen.findByText('plugins-down')).toBeInTheDocument()
    expect(await screen.findByText('detect-down')).toBeInTheDocument()
  })

  it('历史运行时的 executorKey 为空时显示占位，检测结果为空值按空清单处理', async () => {
    setup({
      runtimes: [makeRuntime({ id: 'r2', name: '空键旧连接', executorKey: '' })],
    })
    const original = kernel.store.query
    kernel.store.query = <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): Promise<ViewResult<T>> => {
      if (view === 'runtimes.detected') return Promise.resolve(undefined as never)
      return original(view, params)
    }
    render(<HarnessOverview onOpenExecutor={vi.fn()} />)

    expect(await screen.findByText('空键旧连接')).toBeInTheDocument()
    expect(screen.getByText('（空）')).toBeInTheDocument()
    expect(
      screen.queryByRole('region', { name: '本机已安装但无对应执行器插件的 CLI' }),
    ).not.toBeInTheDocument()
  })

  it('检测失败兼容非 Error 异常', async () => {
    setup({ detected: [] })
    const original = kernel.store.query
    kernel.store.query = <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): Promise<ViewResult<T>> => {
      if (view === 'runtimes.detected') return Promise.reject('detect-string')
      return original(view, params)
    }
    render(<HarnessOverview onOpenExecutor={vi.fn()} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('detect-string')
  })

  it('检测结果在卸载后迟到（成功或失败）都不写状态', async () => {
    setup({ detected: [] })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const original = kernel.store.query
    let pending: {
      promise: Promise<unknown>
      resolve: (v: unknown) => void
      reject: (e: unknown) => void
    }
    const makePending = (): void => {
      let resolve!: (v: unknown) => void
      let reject!: (e: unknown) => void
      const promise = new Promise<unknown>((res, rej) => {
        resolve = res
        reject = rej
      })
      pending = { promise, resolve, reject }
    }
    kernel.store.query = <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): Promise<ViewResult<T>> => {
      if (view === 'runtimes.detected') return pending.promise as Promise<ViewResult<T>>
      return original(view, params)
    }

    makePending()
    const first = render(<HarnessOverview onOpenExecutor={vi.fn()} />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    first.unmount()
    await act(async () => {
      pending.resolve([])
    })

    makePending()
    const second = render(<HarnessOverview onOpenExecutor={vi.fn()} />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    second.unmount()
    await act(async () => {
      pending.reject(new Error('late-fail'))
    })

    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('插件加载中显示读取提示', async () => {
    setup({ plugins: [], detected: [] })
    render(<HarnessOverview onOpenExecutor={vi.fn()} />)
    expect(screen.getByText('正在读取插件清单…')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('未发现执行器插件')).toBeInTheDocument())
  })
})
