import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Command } from '@workbench/protocol/commands'
import type {
  DetectedRuntime,
  Runtime,
  RuntimeExecutorChoice,
  RuntimeProbe,
  RuntimeStatus,
} from '@workbench/protocol/entities'
import type { DispatchResult } from '@workbench/protocol/ipc'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'
import { RuntimeManager } from '@workbench/client-app-ai-workflow/components/RuntimeManager'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

/** 执行器清单：与弹窗共用（顺序即注册表顺序，dsh 首项） */
const EXECUTORS: RuntimeExecutorChoice[] = [
  { key: 'dsh', label: 'DeepSeek Harness', command: 'dsh', profile: 'multica' },
  { key: 'command', label: '通用命令', command: 'my-cli', profile: '' },
]

function makeProbe(over: Partial<RuntimeProbe> = {}): RuntimeProbe {
  return {
    state: 'ready',
    path: 'C:/tools/dsh.exe',
    cliVersion: '1.2.3',
    protocolVersion: 1,
    pluginVersion: null,
    error: null,
    output: 'probe ok',
    elapsedMs: 12,
    checkedAt: 't',
    ...over,
  }
}

/** 运行时 = 一条连接：执行配置（模型 / 并发 / 权限 / 目录 / 环境变量）在智能体上 */
function makeRuntime(over: Partial<Runtime> = {}): Runtime {
  return {
    id: 'r1',
    name: 'ds',
    executorKey: 'dsh',
    argsTemplate: '',
    command: 'dsh',
    profile: 'multica',
    enabled: true,
    createdAt: 't',
    lastProbe: makeProbe(),
    ...over,
  }
}

function makeStatus(
  runtimeId: string,
  over: Partial<RuntimeStatus['workload']> = {},
): RuntimeStatus {
  return { runtimeId, workload: { running: 0, queued: 0, ...over } }
}

function makeDetected(over: Partial<DetectedRuntime> = {}): DetectedRuntime {
  return {
    command: 'dsh',
    label: 'DeepSeek Harness',
    path: 'C:/tools/dsh.exe',
    executorKey: 'dsh',
    supported: true,
    ...over,
  }
}

/** 手动控制 resolve 的 promise，用于验证加载中 / 测试中的中间态 */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

interface SetupOptions {
  runtimes?: Runtime[]
  statuses?: RuntimeStatus[]
  detected?: DetectedRuntime[]
  executors?: RuntimeExecutorChoice[]
}

/** 预置视图：清单/负载走 useKernelViewState，探测与执行器清单是宿主视图 */
function setup(options: SetupOptions = {}): void {
  kernel.setView('runtimes.all', undefined, options.runtimes ?? [makeRuntime()])
  kernel.setView('runtimes.statuses', undefined, options.statuses ?? [makeStatus('r1')])
  kernel.setView('runtimes.executors', undefined, options.executors ?? EXECUTORS)
  kernel.setView('runtimes.detected', undefined, options.detected ?? [])
}

/** dispatch 注入：绕过 onDispatch 的泛型签名，测试里按命令 type 分支 */
function handleDispatch(
  handler: (command: Command) => Promise<DispatchResult<unknown>> | DispatchResult<unknown>,
): void {
  kernel.onDispatch(handler as unknown as Parameters<FakeKernel['onDispatch']>[0])
}

/** 记录窗口对 store.query 的调用（宿主视图走它） */
function recordQueries(): Array<{ view: ViewId; params?: unknown }> {
  const calls: Array<{ view: ViewId; params?: unknown }> = []
  const original = kernel.store.query
  kernel.store.query = <T extends ViewId>(
    view: T,
    params?: ViewParams<T>,
  ): Promise<ViewResult<T>> => {
    calls.push({ view, params })
    return original(view, params)
  }
  return calls
}

describe('RuntimeManager', () => {
  it('清单展示名称/执行器/健康/CLI 版本/启动头/路径/在跑数', async () => {
    setup({
      statuses: [makeStatus('r1', { running: 1 })],
    })

    render(<RuntimeManager executorKey="dsh" />)

    expect(await screen.findByText('ds')).toBeInTheDocument()
    expect(await screen.findByText('DeepSeek Harness')).toBeInTheDocument()
    expect(screen.getByText('可用 · 12 毫秒')).toBeInTheDocument()
    expect(screen.getByText('CLI v1.2.3')).toBeInTheDocument()
    expect(screen.getByText('dsh --profile multica')).toBeInTheDocument()
    expect(screen.getByText('C:/tools/dsh.exe')).toBeInTheDocument()
    // 负载只说在跑几个：并发上限属于智能体，连接行不再显示 running/maxConcurrent
    expect(screen.getByText('运行中 1')).toBeInTheDocument()
    expect(screen.queryByText(/负载/)).not.toBeInTheDocument()
    expect(screen.queryByText(/排队/)).not.toBeInTheDocument()
  })

  it('启动头只显示命令本身：profile 为空（claude / hermes 等）时不拼 --profile', async () => {
    setup({
      runtimes: [
        makeRuntime({
          id: 'r1',
          name: 'claude',
          executorKey: 'claude',
          command: 'claude',
          profile: '',
        }),
      ],
      statuses: [makeStatus('r1')],
    })

    render(<RuntimeManager executorKey="claude" />)

    expect((await screen.findAllByText('claude')).length).toBeGreaterThan(0)
    // 启动头只显示命令本身：没有 profile 就不该出现 --profile
    expect(screen.queryByText(/--profile/)).not.toBeInTheDocument()
  })

  it('执行器角标显示清单 label；清单映射不到时回退原始 key', async () => {
    setup({
      runtimes: [makeRuntime({ id: 'r1', name: 'ds', executorKey: 'dsh' })],
      statuses: [makeStatus('r1')],
      executors: [],
    })

    render(<RuntimeManager executorKey="dsh" />)

    expect(await screen.findByText('dsh')).toBeInTheDocument()
  })

  it('未检测 / 不可用 / 停用 / 排队都按契约展示', async () => {
    setup({
      runtimes: [
        makeRuntime({ id: 'r1', name: 'fresh', lastProbe: null, enabled: false }),
        makeRuntime({
          id: 'r2',
          name: 'broken',
          lastProbe: makeProbe({ state: 'unavailable', elapsedMs: 8, error: '登录态失效' }),
        }),
      ],
      statuses: [makeStatus('r1'), makeStatus('r2', { queued: 2, running: 0 })],
    })

    render(<RuntimeManager executorKey="dsh" />)

    expect(await screen.findByText('fresh')).toBeInTheDocument()
    expect(screen.getByText('未检测')).toBeInTheDocument()
    expect(screen.getByText('未找到可执行文件')).toBeInTheDocument()
    expect(screen.getByText('已停用')).toBeInTheDocument()
    expect(screen.getByText('不可用 · 8 毫秒')).toBeInTheDocument()
    // 0 在跑时不写「运行中 0」：连接行只报真正在跑的数
    expect(screen.queryByText(/运行中/)).toBeNull()
    expect(screen.getByText('排队 2')).toBeInTheDocument()
  })

  it('statuses 缺该运行时：按 0 在跑处理，不显示运行中，也不猜并发上限', async () => {
    setup({ runtimes: [makeRuntime()], statuses: [] })

    render(<RuntimeManager executorKey="dsh" />)
    expect(await screen.findByText('ds')).toBeInTheDocument()
    expect(screen.queryByText(/运行中/)).toBeNull()
    expect(screen.queryByText(/负载/)).not.toBeInTheDocument()
  })

  it('清单读取失败展示错误', async () => {
    setup()
    kernel.failView('runtimes.all', undefined, 'boom')

    render(<RuntimeManager executorKey="dsh" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('boom')
  })

  it('只展示当前执行器的运行时与检测结果：已添加项标已添加且不重复添加', async () => {
    setup({
      runtimes: [
        makeRuntime({ id: 'r1', executorKey: 'dsh', command: 'dsh' }),
        makeRuntime({ id: 'r2', name: 'claude', executorKey: 'claude', command: 'claude' }),
      ],
      statuses: [makeStatus('r1'), makeStatus('r2')],
      detected: [
        makeDetected({ command: 'dsh', label: 'DeepSeek Harness', executorKey: 'dsh' }),
        makeDetected({
          command: 'codex',
          label: 'Codex CLI',
          path: 'C:/codex.exe',
          executorKey: 'dsh',
          supported: true,
        }),
        makeDetected({
          command: 'claude',
          label: 'Claude Code',
          path: 'C:/claude.exe',
          executorKey: 'claude',
          supported: true,
        }),
      ],
    })

    render(<RuntimeManager executorKey="dsh" />)

    const added = await screen.findByText('已添加')
    expect(added).toBeInTheDocument()
    expect(added.tagName).toBe('SPAN')
    expect(added.className).toContain('text-xs')
    expect(added.className).not.toContain('h-8')
    expect(screen.queryByRole('button', { name: '已添加' })).toBeNull()
    expect(screen.getAllByRole('button', { name: '添加' })).toHaveLength(1)
    expect(screen.getByText('Codex CLI')).toBeInTheDocument()
    // 其它执行器的运行时与 CLI 不属于当前子页
    expect(screen.queryByText('Claude Code')).toBeNull()
    expect(screen.queryByText('claude')).toBeNull()
    expect(screen.queryByText(/暂不能添加/)).toBeNull()
  })

  it('当前执行器没有检测结果时提示未检测到 CLI，不展示其它执行器的 CLI', async () => {
    setup({
      runtimes: [],
      detected: [
        makeDetected({
          command: 'claude',
          label: 'Claude Code',
          executorKey: 'claude',
          supported: true,
        }),
        makeDetected({
          command: 'codex',
          label: 'Codex CLI',
          executorKey: '',
          supported: false,
        }),
      ],
    })

    render(<RuntimeManager executorKey="dsh" />)

    expect(await screen.findByText('未检测到 CLI')).toBeInTheDocument()
    expect(screen.queryByText('Claude Code')).toBeNull()
    expect(screen.queryByText('Codex CLI')).toBeNull()
    expect(screen.queryByRole('button', { name: '添加' })).toBeNull()
  })

  it('运行时的执行器角标与名称相同时不重复显示', async () => {
    setup({
      runtimes: [
        makeRuntime({ id: 'r1', name: 'DeepSeek Harness', executorKey: 'dsh' }),
        makeRuntime({ id: 'r2', name: 'dsh-alt', executorKey: 'dsh' }),
      ],
      statuses: [makeStatus('r1'), makeStatus('r2')],
    })

    render(<RuntimeManager executorKey="dsh" />)

    expect(await screen.findByText('DeepSeek Harness')).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByText('DeepSeek Harness')).toHaveLength(2))
    expect(screen.getByText('dsh-alt')).toBeInTheDocument()
  })

  it('检测清单与执行器清单返回 undefined 时都按空清单处理', async () => {
    setup()
    const executors = deferred<unknown>()
    const original = kernel.store.query
    kernel.store.query = <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): Promise<ViewResult<T>> => {
      if (view === 'runtimes.detected') return Promise.resolve(undefined as never)
      if (view === 'runtimes.executors') return executors.promise as Promise<ViewResult<T>>
      return original(view, params)
    }

    render(<RuntimeManager executorKey="dsh" />)
    expect(await screen.findByText('未检测到 CLI')).toBeInTheDocument()
    await act(async () => {
      executors.resolve(undefined)
    })
    expect(screen.getByText('未检测到 CLI')).toBeInTheDocument()
  })

  it('扫描中显示进行态，未检测到 CLI 时给出提示', async () => {
    setup()
    const slow = deferred<unknown>()
    const original = kernel.store.query
    kernel.store.query = <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): Promise<ViewResult<T>> => {
      if (view === 'runtimes.detected') return slow.promise as Promise<ViewResult<T>>
      return original(view, params)
    }

    render(<RuntimeManager executorKey="dsh" />)

    expect(await screen.findByText('正在扫描…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '扫描中…' })).toBeDisabled()

    await act(async () => {
      slow.resolve([])
    })
    expect(await screen.findByText(/未检测到 CLI/)).toBeInTheDocument()
  })

  it('重新扫描拉取到结果；扫描失败展示错误', async () => {
    setup({ detected: [] })
    const queries = recordQueries()
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText(/未检测到 CLI/)

    kernel.setView('runtimes.detected', undefined, [
      makeDetected({ command: 'codex', label: 'Codex CLI', path: 'C:/codex.exe' }),
    ])
    await user.click(screen.getByRole('button', { name: '重新扫描' }))
    expect(await screen.findByText('Codex CLI')).toBeInTheDocument()
    expect(queries.filter((entry) => entry.view === 'runtimes.detected')).toHaveLength(2)
  })

  it('检测失败与重新扫描失败都展示错误', async () => {
    setup({ detected: [] })
    kernel.failView('runtimes.detected', undefined, 'detect-boom')
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)

    expect(await screen.findByRole('alert')).toHaveTextContent('detect-boom')
    kernel.failView('runtimes.detected', undefined, 'rescan-boom')
    await user.click(screen.getByRole('button', { name: '重新扫描' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('rescan-boom')
  })

  it('执行器清单读取失败：页面级错误兼容非 Error 异常（字符串）', async () => {
    setup({ detected: [] })
    const original = kernel.store.query
    kernel.store.query = <T extends ViewId>(view: T, params?: ViewParams<T>) => {
      if (view === 'runtimes.executors') return Promise.reject('executors-down')
      return original(view, params)
    }
    render(<RuntimeManager executorKey="dsh" />)

    expect(await screen.findByRole('alert')).toHaveTextContent('executors-down')
  })

  it('新建运行时固定当前执行器并按其 manifest 默认值预填', async () => {
    setup({
      runtimes: [makeRuntime({ executorKey: 'command', command: 'my-cli', profile: '' })],
      executors: EXECUTORS,
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="command" />)

    await screen.findByText('ds')
    await user.click(screen.getByRole('button', { name: '新建运行时' }))
    const executor = screen.getByRole('combobox', { name: '运行时执行器' })
    expect(executor).toBeDisabled()
    await waitFor(() => expect(executor).toHaveTextContent('通用命令'))
    expect(screen.getByLabelText('运行时命令')).toHaveValue('my-cli')
    expect(screen.getByLabelText('运行时 profile')).toHaveValue('')

    await user.type(screen.getByLabelText('运行时名称'), '命令连接')
    await user.click(screen.getByRole('button', { name: '添加' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'runtime.create',
      input: {
        name: '命令连接',
        executorKey: 'command',
        command: 'my-cli',
        profile: '',
      },
    })
  })

  it('检测结果「添加」预填新建表单（名称不冲突）', async () => {
    setup({
      runtimes: [makeRuntime({ name: 'ds' })],
      detected: [makeDetected({ command: 'codex', label: 'Codex CLI', path: 'C:/codex.exe' })],
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)

    await user.click(await screen.findByRole('button', { name: '添加' }))

    expect(screen.getByLabelText('运行时名称')).toHaveValue('Codex CLI')
    expect(screen.getByLabelText('运行时命令')).toHaveValue('codex')
    // profile 由弹窗从执行器清单首项的 manifest 默认值预填（不再写死在 newRuntimeInput）
    await waitFor(() => expect(screen.getByLabelText('运行时 profile')).toHaveValue('multica'))
    expect(screen.getByRole('combobox', { name: '运行时执行器' })).toHaveTextContent(
      'DeepSeek Harness',
    )
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('运行时名称')).not.toBeInTheDocument()
  })

  it('检测结果「添加」带入 executorKey（支持项），提交时携带', async () => {
    setup({
      runtimes: [],
      detected: [makeDetected({ command: 'dsh', label: 'DeepSeek Harness', executorKey: 'dsh' })],
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)

    await user.click(await screen.findByRole('button', { name: '添加' }))
    expect(await screen.findByRole('combobox', { name: '运行时执行器' })).toHaveTextContent(
      'DeepSeek Harness',
    )
    await waitFor(() => expect(screen.getByLabelText('运行时命令')).toHaveValue('dsh'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '添加' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'runtime.create',
      input: {
        executorKey: 'dsh',
        command: 'dsh',
        profile: 'multica',
        argsTemplate: '',
      },
    })
  })

  it('检测结果名称与既有运行时冲突时带命令后缀', async () => {
    setup({
      runtimes: [makeRuntime({ name: 'Codex CLI', command: 'old' })],
      detected: [makeDetected({ command: 'codex', label: 'Codex CLI', supported: true })],
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)

    await user.click(await screen.findByRole('button', { name: '添加' }))
    expect(screen.getByLabelText('运行时名称')).toHaveValue('Codex CLI (codex)')
  })

  it('新建运行时：默认值提交、成功后关闭并刷新', async () => {
    setup({ runtimes: [makeRuntime()] })
    handleDispatch((command) => {
      if (command.type === 'runtime.create') {
        kernel.setView('runtimes.all', undefined, [
          makeRuntime(),
          makeRuntime({ id: 'r2', name: command.input.name }),
        ])
        return { facts: [], value: makeRuntime({ id: 'r2', name: command.input.name }) }
      }
      return { facts: [], value: null }
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '新建运行时' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('新建运行时')
    // 执行器与 command/profile 由弹窗从 executors 清单首项预填
    await waitFor(() => expect(screen.getByLabelText('运行时命令')).toHaveValue('dsh'))
    await user.type(screen.getByLabelText('运行时名称'), '新的')
    await user.click(screen.getByRole('button', { name: '添加' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    // 运行时只提交连接字段：执行配置（模型/并发/权限/目录/环境变量）不在这个表单里
    expect(kernel.dispatched[0]).toEqual({
      type: 'runtime.create',
      commandId: expect.any(String),
      input: {
        name: '新的',
        executorKey: 'dsh',
        command: 'dsh',
        profile: 'multica',
        argsTemplate: '',
        enabled: true,
      },
    })
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '添加' })).not.toBeInTheDocument(),
    )
    // 视图随事实失效重取：新运行时出现在清单里
    expect(await screen.findByText('新的')).toBeInTheDocument()
  })

  it('新建失败在弹窗内展示错误并保持打开', async () => {
    setup({ runtimes: [makeRuntime()] })
    handleDispatch((command) =>
      command.type === 'runtime.create'
        ? Promise.reject(new Error('create-fail'))
        : { facts: [], value: null },
    )
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '新建运行时' }))
    await user.type(screen.getByLabelText('运行时名称'), 'x')
    await user.click(screen.getByRole('button', { name: '添加' }))

    expect(await screen.findByText('create-fail')).toBeInTheDocument()
    expect(screen.getByLabelText('运行时名称')).toBeInTheDocument()
  })

  it('编辑运行时：预填连接字段、不读模型目录、提交 update 后关闭并刷新', async () => {
    setup({ runtimes: [makeRuntime({ name: 'ds', enabled: true })] })
    const queries = recordQueries()
    handleDispatch((command) => {
      if (command.type !== 'runtime.update') return { facts: [], value: null }
      const updated = makeRuntime({ ...command.patch, name: command.patch.name ?? 'ds' })
      kernel.setView('runtimes.all', undefined, [updated])
      return { facts: [], value: updated }
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '编辑运行时 ds' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('编辑运行时')
    expect(screen.getByLabelText('运行时名称')).toHaveValue('ds')
    expect(screen.getByLabelText('运行时命令')).toHaveValue('dsh')
    // 执行配置迁到智能体：连接弹窗不查模型目录，也没有这些控件
    expect(queries.some((call) => call.view === 'runtimes.models')).toBe(false)
    expect(screen.queryByLabelText('运行时工作目录')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('运行时并发上限')).not.toBeInTheDocument()

    await user.clear(screen.getByLabelText('运行时名称'))
    await user.type(screen.getByLabelText('运行时名称'), 'ds2')
    await user.click(screen.getByRole('checkbox', { name: '启用运行时' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toEqual({
      type: 'runtime.update',
      commandId: expect.any(String),
      id: 'r1',
      patch: {
        name: 'ds2',
        executorKey: 'dsh',
        command: 'dsh',
        profile: 'multica',
        argsTemplate: '',
        enabled: false,
      },
    })
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '保存' })).not.toBeInTheDocument(),
    )
    // 视图随 runtime.updated 失效重取：清单显示新名称
    expect(await screen.findByText('ds2')).toBeInTheDocument()
  })

  it('编辑失败也在弹窗内展示错误', async () => {
    setup()
    handleDispatch((command) =>
      command.type === 'runtime.update'
        ? Promise.reject(new Error('update-fail'))
        : { facts: [], value: null },
    )
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '编辑运行时 ds' }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('update-fail')).toBeInTheDocument()
    expect(screen.getByLabelText('运行时名称')).toBeInTheDocument()
  })

  it('测试成功：测试中禁用并展示新耗时，其他行状态独立', async () => {
    setup({
      runtimes: [
        makeRuntime({ id: 'r1', name: 'ds', lastProbe: null }),
        makeRuntime({ id: 'r2', name: 'claude', command: 'claude', lastProbe: null }),
      ],
      statuses: [makeStatus('r1'), makeStatus('r2')],
    })
    const slow = deferred<RuntimeProbe>()
    handleDispatch((command) => {
      if (command.type !== 'runtime.probe') return { facts: [], value: null }
      return slow.promise.then((probe) => {
        kernel.setView('runtimes.all', undefined, [
          makeRuntime({ id: 'r1', name: 'ds', lastProbe: probe }),
          makeRuntime({ id: 'r2', name: 'claude', command: 'claude', lastProbe: null }),
        ])
        return { facts: [], value: probe }
      })
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '测试运行时 ds' }))
    expect(kernel.dispatched[0]).toMatchObject({ type: 'runtime.probe', id: 'r1' })
    expect(screen.getByRole('button', { name: '测试运行时 ds' })).toBeDisabled()
    expect(screen.getByText('测试中…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '测试运行时 claude' })).toBeEnabled()

    await act(async () => {
      slow.resolve(makeProbe({ elapsedMs: 42 }))
    })
    expect(await screen.findByText('可用 · 42 毫秒')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '测试运行时 ds' })).toBeEnabled()
    expect(screen.getByText('未检测')).toBeInTheDocument()
  })

  it('测试失败（不可用）可点开详情查看原因与输出', async () => {
    setup({ runtimes: [makeRuntime({ lastProbe: null })], statuses: [makeStatus('r1')] })
    const probe = makeProbe({
      state: 'unavailable',
      elapsedMs: 8,
      error: '登录态失效',
      output: 'stderr 尾部',
      cliVersion: null,
      path: null,
    })
    handleDispatch((command) => {
      if (command.type !== 'runtime.probe') return { facts: [], value: null }
      kernel.setView('runtimes.all', undefined, [makeRuntime({ lastProbe: probe })])
      return { facts: [], value: probe }
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '测试运行时 ds' }))
    const badge = await screen.findByText('不可用 · 8 毫秒')
    expect(badge.tagName).toBe('SPAN')
    expect(screen.queryByRole('button', { name: '不可用 · 8 毫秒' })).toBeNull()
    const details = await screen.findByRole('button', { name: '探测详情：ds' })
    expect(details).toHaveAttribute('aria-expanded', 'false')
    expect(details).not.toHaveAttribute('aria-controls')
    expect(screen.queryByText('登录态失效')).not.toBeInTheDocument()

    await user.click(details)
    expect(details).toHaveAttribute('aria-expanded', 'true')
    expect(details).toHaveAttribute('aria-controls', 'runtime-probe-r1')
    expect(screen.getByText('登录态失效')).toBeInTheDocument()
    expect(screen.getByText('stderr 尾部')).toBeInTheDocument()
    expect(screen.getByText('未找到可执行文件')).toBeInTheDocument()

    await user.click(details)
    expect(screen.queryByText('登录态失效')).not.toBeInTheDocument()
  })

  it('探测失败缺原因时详情用兜底文案', async () => {
    setup({ runtimes: [makeRuntime({ lastProbe: null })], statuses: [makeStatus('r1')] })
    const probe = makeProbe({ state: 'unavailable', error: null, output: '' })
    handleDispatch((command) => {
      if (command.type !== 'runtime.probe') return { facts: [], value: null }
      kernel.setView('runtimes.all', undefined, [makeRuntime({ lastProbe: probe })])
      return { facts: [], value: probe }
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '测试运行时 ds' }))
    await user.click(await screen.findByRole('button', { name: '探测详情：ds' }))
    expect(screen.getByText('未知错误')).toBeInTheDocument()
  })

  it('探测调用抛错展示页面级错误', async () => {
    setup()
    handleDispatch((command) =>
      command.type === 'runtime.probe'
        ? Promise.reject(new Error('probe-boom'))
        : { facts: [], value: null },
    )
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '测试运行时 ds' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('probe-boom')
    expect(screen.getByRole('button', { name: '测试运行时 ds' })).toBeEnabled()
  })

  it('删除运行时：成功刷新并清掉展开的探测详情', async () => {
    let store: Runtime[] = [
      makeRuntime({
        lastProbe: makeProbe({ state: 'unavailable', error: '坏了', output: 'tail' }),
      }),
    ]
    setup({ runtimes: store, statuses: [makeStatus('r1')] })
    handleDispatch((command) => {
      if (command.type !== 'runtime.remove') return { facts: [], value: null }
      store = []
      kernel.setView('runtimes.all', undefined, store)
      return { facts: [], value: null }
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '探测详情：ds' }))
    expect(screen.getByText('坏了')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '删除运行时 ds' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除运行时' })).getByRole('button', {
        name: '删除',
      }),
    )
    await waitFor(() => expect(screen.queryByText('ds')).not.toBeInTheDocument())
    expect(screen.queryByText('坏了')).not.toBeInTheDocument()
  })

  it('删除其它运行时不收起已展开的详情', async () => {
    let store: Runtime[] = [
      makeRuntime({
        id: 'r1',
        name: 'ds',
        lastProbe: makeProbe({ state: 'unavailable', error: '坏了', output: '' }),
      }),
      makeRuntime({ id: 'r2', name: 'claude', command: 'claude' }),
    ]
    setup({ runtimes: store, statuses: [makeStatus('r1'), makeStatus('r2')] })
    handleDispatch((command) => {
      if (command.type !== 'runtime.remove') return { facts: [], value: null }
      store = store.filter((r) => r.id !== command.id)
      kernel.setView('runtimes.all', undefined, store)
      return { facts: [], value: null }
    })
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '探测详情：ds' }))
    expect(screen.getByText('坏了')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '删除运行时 claude' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除运行时' })).getByRole('button', {
        name: '删除',
      }),
    )
    await waitFor(() => expect(screen.queryByText('claude')).not.toBeInTheDocument())
    expect(screen.getByText('坏了')).toBeInTheDocument()
  })

  it('删除失败展示页面级错误', async () => {
    setup()
    handleDispatch((command) =>
      command.type === 'runtime.remove'
        ? Promise.reject(new Error('remove-fail'))
        : { facts: [], value: null },
    )
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '删除运行时 ds' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除运行时' })).getByRole('button', {
        name: '删除',
      }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('remove-fail')
    expect(screen.getByText('ds')).toBeInTheDocument()
    // 写命令的失败可手动关掉
    await user.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByText('remove-fail')).not.toBeInTheDocument()
  })

  it('删除运行时：先弹确认，取消不发命令', async () => {
    setup()
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '删除运行时 ds' }))
    const confirm = screen.getByRole('dialog', { name: '删除运行时' })
    expect(confirm).toHaveTextContent('运行时「ds」删除后不可撤销。')
    expect(kernel.dispatched).toHaveLength(0)

    await user.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('删除进行中：该行删除按钮禁用并说明原因', async () => {
    setup()
    handleDispatch(() => new Promise(() => {}))
    const user = userEvent.setup()
    render(<RuntimeManager executorKey="dsh" />)
    await screen.findByText('ds')

    await user.click(screen.getByRole('button', { name: '删除运行时 ds' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除运行时' })).getByRole('button', {
        name: '删除',
      }),
    )

    expect(await screen.findByText('删除中…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '删除运行时 ds' })).toBeDisabled()
  })

  it('加载未完成即卸载不报错', async () => {
    setup()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const slow = deferred<unknown>()
    const original = kernel.store.query
    kernel.store.query = <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): Promise<ViewResult<T>> => {
      if (view === 'runtimes.executors') return slow.promise as Promise<ViewResult<T>>
      return original(view, params)
    }
    const { unmount } = render(<RuntimeManager executorKey="dsh" />)
    unmount()
    await act(async () => {
      slow.resolve(EXECUTORS)
    })
    // 卸载后迟到的执行器清单被丢弃：不写状态，也不告警
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('执行器清单在卸载后才返回：迟到的成功被丢弃，不写状态', async () => {
    setup()
    let queried = false
    let resolveLate!: (value: RuntimeExecutorChoice[]) => void
    const original = kernel.store.query
    kernel.store.query = <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): Promise<ViewResult<T>> => {
      if (view === 'runtimes.executors') {
        queried = true
        return new Promise<RuntimeExecutorChoice[]>((resolve) => {
          resolveLate = resolve
        }) as Promise<ViewResult<T>>
      }
      return original(view, params)
    }
    const { container, unmount } = render(<RuntimeManager executorKey="dsh" />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    unmount()
    await act(async () => {
      resolveLate(EXECUTORS)
      await Promise.resolve()
    })
    expect(queried).toBe(true)
    expect(container).toBeEmptyDOMElement()
  })

  it('执行器清单在卸载后才失败：迟到的失败被丢弃，不报错', async () => {
    setup()
    let queried = false
    let rejectLate!: (error: unknown) => void
    const original = kernel.store.query
    kernel.store.query = <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): Promise<ViewResult<T>> => {
      if (view === 'runtimes.executors') {
        queried = true
        return new Promise<RuntimeExecutorChoice[]>((_resolve, reject) => {
          rejectLate = reject
        }) as Promise<ViewResult<T>>
      }
      return original(view, params)
    }
    const { container, unmount } = render(<RuntimeManager executorKey="dsh" />)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    unmount()
    await act(async () => {
      rejectLate(new Error('late-executors'))
      await Promise.resolve()
    })
    expect(queried).toBe(true)
    expect(container).toBeEmptyDOMElement()
  })
})
