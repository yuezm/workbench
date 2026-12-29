import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemDependency } from '@workbench/protocol/system-deps'
import { SystemDependencyPanel } from '@workbench/client-app-ai-workflow/components/SystemDependencyPanel'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function makeDep(over: Partial<SystemDependency> = {}): SystemDependency {
  return {
    id: 'git',
    label: 'Git',
    purpose: '推送分支、创建任务工作树',
    status: 'ok',
    version: '2.51.0',
    path: 'C:/Program Files/Git/cmd/git.exe',
    authSource: null,
    hint: null,
    ...over,
  }
}

const NODE_DEP = makeDep({
  id: 'node',
  label: 'Node.js',
  purpose: '运行工作台服务与脚本',
  version: '22.13.0',
  path: 'C:/Program Files/nodejs/node.exe',
})

const GH_OK = makeDep({
  id: 'gh',
  label: 'GitHub CLI',
  purpose: '为 git:mr 自动创建 GitHub PR 提供凭据',
  version: '2.108.0',
  path: 'C:/Program Files/GitHub CLI/gh.exe',
  authSource: 'gh',
})

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

describe('SystemDependencyPanel', () => {
  it('只展示 Node.js 与 Git：名称、版本、路径、用途、状态、修复指引与就绪计数', async () => {
    kernel.setView('system.dependencies', undefined, [
      NODE_DEP,
      makeDep({
        status: 'missing',
        version: null,
        path: null,
        hint: '安装 Git 并重启工作台，确保 git 在 PATH 中。',
      }),
      GH_OK,
    ])

    render(<SystemDependencyPanel />)

    expect(await screen.findByText('Git')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '检测结果' })).toBeInTheDocument()
    expect(screen.getByLabelText('可用 1/2')).toHaveTextContent('1/2')
    expect(screen.getByText('Node.js')).toBeInTheDocument()
    expect(screen.getByText('v22.13.0')).toBeInTheDocument()
    expect(screen.getByText('C:/Program Files/nodejs/node.exe')).toBeInTheDocument()
    expect(screen.getByText('未安装')).toBeInTheDocument()
    expect(screen.getByText('安装 Git 并重启工作台，确保 git 在 PATH 中。')).toBeInTheDocument()
    expect(screen.getByText('推送分支、创建任务工作树')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新检查系统依赖' })).toBeEnabled()
    expect(screen.queryByText('GitHub CLI')).not.toBeInTheDocument()
    expect(screen.queryByText('v2.108.0')).not.toBeInTheDocument()
    expect(screen.queryByText('凭据来源：gh 登录')).not.toBeInTheDocument()
  })

  it('即使 gh 未登录也只展示 Node.js 与 Git，不显示 gh 状态与登录指引', async () => {
    kernel.setView('system.dependencies', undefined, [
      NODE_DEP,
      makeDep(),
      makeDep({
        ...GH_OK,
        status: 'needs_login',
        authSource: null,
        hint: '执行 gh auth login --hostname github.com --git-protocol ssh，或设置 GH_TOKEN。',
      }),
    ])

    render(<SystemDependencyPanel />)

    expect(await screen.findByLabelText('可用 2/2')).toHaveTextContent('2/2')
    expect(screen.getByText('Git')).toBeInTheDocument()
    expect(screen.getByText('Node.js')).toBeInTheDocument()
    expect(screen.queryByText('未登录')).not.toBeInTheDocument()
    expect(screen.queryByText('GitHub CLI')).not.toBeInTheDocument()
    expect(screen.queryByText(/gh auth login/)).not.toBeInTheDocument()
  })

  it('重新检查：检查中禁用并显示加载态，返回后替换最新结果', async () => {
    kernel.setView('system.dependencies', undefined, [NODE_DEP, makeDep(), GH_OK])
    render(<SystemDependencyPanel />)
    expect(await screen.findByText('Git')).toBeInTheDocument()

    let resolveNext!: (value: SystemDependency[]) => void
    const next = new Promise<SystemDependency[]>((resolve) => {
      resolveNext = resolve
    })
    const original = kernel.store.query.bind(kernel.store)
    vi.spyOn(kernel.store, 'query').mockImplementation(((view: string, params?: unknown) =>
      view === 'system.dependencies'
        ? next
        : original(view as never, params as never)) as typeof kernel.store.query)

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '重新检查系统依赖' }))

    expect(screen.getByRole('button', { name: '检查中…' })).toBeDisabled()

    await act(async () => {
      resolveNext([
        NODE_DEP,
        makeDep({ label: 'Git 新版本', version: '2.60.0' }),
        makeDep({ ...GH_OK, authSource: 'GH_TOKEN' }),
      ])
    })

    expect(await screen.findByText('Git 新版本')).toBeInTheDocument()
    expect(screen.getByText('v2.60.0')).toBeInTheDocument()
    expect(screen.queryByText('凭据来源：GH_TOKEN')).not.toBeInTheDocument()
    expect(screen.queryByText('GitHub CLI')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新检查系统依赖' })).toBeEnabled()
  })

  it('查询失败展示错误；可手动关闭，重新检查成功后清除错误', async () => {
    kernel.failView('system.dependencies', undefined, '依赖检测失败')
    render(<SystemDependencyPanel />)

    expect(await screen.findByText('依赖检测失败')).toBeInTheDocument()
    expect(screen.getByText('暂无检查结果。')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByText('依赖检测失败')).not.toBeInTheDocument()

    kernel.failView('system.dependencies', undefined, '依赖检测又失败')
    await user.click(screen.getByRole('button', { name: '重新检查系统依赖' }))
    expect(await screen.findByText('依赖检测又失败')).toBeInTheDocument()

    kernel.clearFailure('system.dependencies', undefined)
    kernel.setView('system.dependencies', undefined, [
      NODE_DEP,
      makeDep(),
      makeDep({ ...GH_OK, status: 'missing', authSource: null }),
    ])
    await user.click(screen.getByRole('button', { name: '重新检查系统依赖' }))

    expect(await screen.findByText('Node.js')).toBeInTheDocument()
    expect(screen.queryByText('GitHub CLI')).not.toBeInTheDocument()
    expect(screen.queryByText('依赖检测又失败')).not.toBeInTheDocument()
    expect(screen.queryByText('暂无检查结果。')).not.toBeInTheDocument()
  })

  it('非 Error 的失败值也显示为错误文案', async () => {
    vi.spyOn(kernel.store, 'query').mockRejectedValueOnce('纯文本失败')
    render(<SystemDependencyPanel />)

    expect(await screen.findByText('纯文本失败')).toBeInTheDocument()
    expect(screen.getByText('暂无检查结果。')).toBeInTheDocument()
  })
})
