import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SystemDependency } from '@workbench/protocol/system-deps'
import { ConnectionDetail } from '@workbench/client-app-ai-workflow/components/ConnectionsSettings'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

function dep(over: Partial<SystemDependency> = {}): SystemDependency {
  return {
    id: 'gh',
    label: 'GitHub CLI',
    purpose: '为 git:mr 自动创建 GitHub PR 提供凭据',
    status: 'ok',
    version: '2.108.0',
    path: 'C:/Program Files/GitHub CLI/gh.exe',
    authSource: 'gh',
    hint: null,
    ...over,
  }
}

const NODE_DEP = dep({
  id: 'node',
  label: 'Node.js',
  purpose: '运行工作台服务与脚本',
  version: '22.13.0',
  path: 'C:/Program Files/nodejs/node.exe',
  authSource: null,
})

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

describe('ConnectionDetail · GitHub 子页', () => {
  it('就绪：显示状态、版本、路径、凭据来源与用途，只读无启停/授权/配置，且不查询写命令', async () => {
    kernel.setView('system.dependencies', undefined, [NODE_DEP, dep()])
    kernel.failView('plugins.all', undefined, '插件视图不可用')
    render(<ConnectionDetail pluginId="github" />)

    expect(await screen.findByRole('heading', { name: 'GitHub' })).toBeInTheDocument()
    expect(await screen.findByText('GitHub CLI')).toBeInTheDocument()
    expect(screen.getByText('可用')).toBeInTheDocument()
    expect(screen.getByText('v2.108.0')).toBeInTheDocument()
    expect(screen.getByText('C:/Program Files/GitHub CLI/gh.exe')).toBeInTheDocument()
    expect(screen.getByText('凭据来源：gh 登录')).toBeInTheDocument()
    expect(screen.getByText('为 git:mr 自动创建 GitHub PR 提供凭据')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新检查 GitHub 连接' })).toBeEnabled()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByText('插件视图不可用')).not.toBeInTheDocument()
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('未安装：显示未安装与安装修复指引，不展示版本与路径', async () => {
    kernel.setView('system.dependencies', undefined, [
      NODE_DEP,
      dep({
        status: 'missing',
        version: null,
        path: null,
        authSource: null,
        hint: '安装 GitHub CLI 并执行 gh auth login --hostname github.com --git-protocol ssh，或设置 GH_TOKEN。',
      }),
    ])
    render(<ConnectionDetail pluginId="github" />)

    expect(await screen.findByText('未安装')).toBeInTheDocument()
    expect(
      screen.getByText(
        '安装 GitHub CLI 并执行 gh auth login --hostname github.com --git-protocol ssh，或设置 GH_TOKEN。',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/^v\d/)).not.toBeInTheDocument()
    expect(screen.queryByText('凭据来源：')).not.toBeInTheDocument()
  })

  it('已安装未登录：显示未登录、版本、路径与登录修复指引', async () => {
    kernel.setView('system.dependencies', undefined, [
      NODE_DEP,
      dep({
        status: 'needs_login',
        authSource: null,
        hint: '执行 gh auth login --hostname github.com --git-protocol ssh，或设置 GH_TOKEN。',
      }),
    ])
    render(<ConnectionDetail pluginId="github" />)

    expect(await screen.findByText('未登录')).toBeInTheDocument()
    expect(screen.getByText('v2.108.0')).toBeInTheDocument()
    expect(screen.getByText('C:/Program Files/GitHub CLI/gh.exe')).toBeInTheDocument()
    expect(
      screen.getByText(
        '执行 gh auth login --hostname github.com --git-protocol ssh，或设置 GH_TOKEN。',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/凭据来源/)).not.toBeInTheDocument()
  })

  it.each(['GH_TOKEN', 'GITHUB_TOKEN'] as const)(
    '环境变量凭据 %s：显示可用与凭据来源；未装 gh 时路径为空仍可用',
    async (source) => {
      kernel.setView('system.dependencies', undefined, [
        NODE_DEP,
        dep({ authSource: source, version: null, path: null }),
      ])
      render(<ConnectionDetail pluginId="github" />)

      expect(await screen.findByText('可用')).toBeInTheDocument()
      expect(screen.getByText(`凭据来源：${source}`)).toBeInTheDocument()
      expect(screen.queryByText(/^v\d/)).not.toBeInTheDocument()
    },
  )

  it('重新检查：检查中禁用并显示加载态，返回后替换最新结果', async () => {
    kernel.setView('system.dependencies', undefined, [
      NODE_DEP,
      dep({ status: 'needs_login', authSource: null, hint: '先登录' }),
    ])
    render(<ConnectionDetail pluginId="github" />)
    expect(await screen.findByText('未登录')).toBeInTheDocument()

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
    await user.click(screen.getByRole('button', { name: '重新检查 GitHub 连接' }))

    expect(screen.getByRole('button', { name: '检查中…' })).toBeDisabled()

    await act(async () => {
      resolveNext([NODE_DEP, dep({ version: '2.109.0', path: '/usr/bin/gh' })])
    })

    expect(await screen.findByText('可用')).toBeInTheDocument()
    expect(screen.getByText('v2.109.0')).toBeInTheDocument()
    expect(screen.getByText('/usr/bin/gh')).toBeInTheDocument()
    expect(screen.queryByText('先登录')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新检查 GitHub 连接' })).toBeEnabled()
  })

  it('查询失败展示错误；可关闭，重新检查成功后清除错误', async () => {
    kernel.failView('system.dependencies', undefined, '依赖检测失败')
    render(<ConnectionDetail pluginId="github" />)

    expect(await screen.findByText('依赖检测失败')).toBeInTheDocument()
    expect(screen.getByText('暂无检查结果。')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '关闭错误提示' }))
    expect(screen.queryByText('依赖检测失败')).not.toBeInTheDocument()

    kernel.clearFailure('system.dependencies', undefined)
    kernel.setView('system.dependencies', undefined, [NODE_DEP, dep()])
    await user.click(screen.getByRole('button', { name: '重新检查 GitHub 连接' }))

    expect(await screen.findByText('可用')).toBeInTheDocument()
    expect(screen.queryByText('依赖检测失败')).not.toBeInTheDocument()
    expect(screen.queryByText('暂无检查结果。')).not.toBeInTheDocument()
  })

  it('结果里没有 gh 项时给出未获取到提示', async () => {
    kernel.setView('system.dependencies', undefined, [NODE_DEP])
    render(<ConnectionDetail pluginId="github" />)

    expect(await screen.findByText('未获取到 GitHub CLI 检测结果。')).toBeInTheDocument()
  })

  it('结果只取 gh 项：查询返回 node/git/gh 时不混入其他依赖', async () => {
    kernel.setView('system.dependencies', undefined, [
      NODE_DEP,
      dep({ id: 'git', label: 'Git', purpose: '推送分支、创建任务工作树', authSource: null }),
      dep(),
    ])
    render(<ConnectionDetail pluginId="github" />)

    expect(await screen.findByText('GitHub CLI')).toBeInTheDocument()
    expect(screen.queryByText('Node.js')).not.toBeInTheDocument()
    expect(screen.queryByText('Git')).not.toBeInTheDocument()
    expect(screen.queryByText('推送分支、创建任务工作树')).not.toBeInTheDocument()
  })
})
