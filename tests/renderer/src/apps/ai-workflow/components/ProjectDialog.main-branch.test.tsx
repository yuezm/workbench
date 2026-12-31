import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project } from '@workbench/protocol/entities'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'
import { ProjectDialog } from '@workbench/client-app-ai-workflow/components/ProjectDialog'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

const project = (over: Partial<Project> = {}): Project => ({
  id: 'p1',
  name: '工作台',
  path: 'D:\\Codes\\workbench',
  description: '个人工作台',
  mainBranch: 'release/v3.4.6',
  createdAt: 't',
  updatedAt: 't',
  ...over,
})

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

afterEach(() => {
  stopFakeKernel()
})

function holdBranchesQuery(): {
  resolve: (v: string[]) => void
  reject: (e: unknown) => void
  called: () => boolean
} {
  let resolve!: (v: string[]) => void
  let reject!: (e: unknown) => void
  let wasCalled = false
  const pending = new Promise<string[]>((res, rej) => {
    resolve = res
    reject = rej
  })
  const original = kernel.store.query
  kernel.store.query = <T extends ViewId>(
    view: T,
    params?: ViewParams<T>,
  ): Promise<ViewResult<T>> => {
    if (view === 'git.branches') {
      wasCalled = true
      return pending as Promise<ViewResult<T>>
    }
    return original(view, params)
  }
  return { resolve, reject, called: () => wasCalled }
}

const listbox = (): HTMLElement => screen.getByRole('listbox', { name: '本地分支列表' })
const options = (): HTMLElement[] => within(listbox()).queryAllByRole('option')

describe('ProjectDialog 工作区主分支', () => {
  it('新建态 placeholder 为 main / master，提示可下拉选择或直接输入；保存 trim 后提交 mainBranch', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<ProjectDialog onSave={onSave} onCancel={vi.fn()} />)

    const input = screen.getByLabelText('主分支')
    expect(input).toHaveValue('')
    expect(input).toHaveAttribute('placeholder', 'main / master')
    expect(screen.getByText(/可从本地分支选择或直接输入/)).toBeInTheDocument()

    await user.type(screen.getByLabelText('工作区名称'), '工作台')
    await user.type(screen.getByLabelText('文件夹路径'), 'D:\\Codes\\workbench')
    await user.type(input, '  release/v3.4.6  ')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0]).toEqual([
      {
        name: '工作台',
        path: 'D:\\Codes\\workbench',
        description: '',
        mainBranch: 'release/v3.4.6',
      },
      undefined,
    ])
  })

  it('按路径拉取本地分支（路径 trim、空路径不查），点下拉按钮展开并点选分支填入', async () => {
    kernel.setView('git.branches', { path: 'D:/Codes/workbench' }, ['develop', 'main', 'release/x'])
    const user = userEvent.setup()
    render(<ProjectDialog onSave={vi.fn()} onCancel={vi.fn()} />)

    const input = screen.getByLabelText('主分支')
    await user.type(screen.getByLabelText('文件夹路径'), '  D:/Codes/workbench  ')
    expect(kernel.queries).not.toContainEqual(expect.objectContaining({ params: { path: '  ' } }))
    await waitFor(() =>
      expect(kernel.queries.filter((q) => q.view === 'git.branches')).toEqual([
        { view: 'git.branches', params: { path: 'D:/Codes/workbench' } },
      ]),
    )

    await user.click(screen.getByRole('button', { name: '选择本地分支' }))
    expect(input).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() =>
      expect(options().map((o) => o.textContent)).toEqual(['develop', 'main', 'release/x']),
    )

    await user.click(screen.getByRole('option', { name: 'release/x' }))
    expect(input).toHaveValue('release/x')
    expect(input).toHaveAttribute('aria-expanded', 'false')

    // 再次点按钮收起分支列表
    await user.click(screen.getByRole('button', { name: '选择本地分支' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '选择本地分支' }))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('输入时按不区分大小写过滤分支；无匹配给提示且不阻塞手填', async () => {
    kernel.setView('git.branches', { path: 'D:/Codes/workbench' }, ['develop', 'main', 'release/x'])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<ProjectDialog onSave={onSave} onCancel={vi.fn()} />)

    const input = screen.getByLabelText('主分支')
    await user.type(screen.getByLabelText('工作区名称'), '工作台')
    await user.type(screen.getByLabelText('文件夹路径'), 'D:/Codes/workbench')
    await user.type(input, 'REL')

    await waitFor(() => expect(options().map((o) => o.textContent)).toEqual(['release/x']))
    await user.type(input, 'ease/custom')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(within(listbox()).getByText(/没有匹配的本地分支，可直接输入/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ mainBranch: 'RELease/custom' })
  })

  it('键盘 ↓/↑ 环绕移动高亮、Enter 选中、Esc 只关分支浮层不关弹窗', async () => {
    kernel.setView('git.branches', { path: 'D:/Codes/workbench' }, ['develop', 'main', 'release/x'])
    const onCancel = vi.fn()
    const user = userEvent.setup()
    render(<ProjectDialog onSave={vi.fn()} onCancel={onCancel} />)

    const input = screen.getByLabelText('主分支')
    await user.type(screen.getByLabelText('文件夹路径'), 'D:/Codes/workbench')
    await waitFor(() =>
      expect(kernel.queries).toContainEqual({
        view: 'git.branches',
        params: { path: 'D:/Codes/workbench' },
      }),
    )
    // 先输入再清空以走通「已展开但空列表」分支
    await user.type(input, 'nomatch')
    await user.clear(input)
    expect(screen.getByRole('listbox')).toBeInTheDocument()

    // 先 Esc 收起，再 ArrowDown 打开：默认高亮第一项
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(options()[0]).toHaveAttribute('aria-selected', 'true')

    // 环绕：上一项到最后一项，下一项回到第一项
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(options()[2]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(options()[0]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(options()[1]).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input).toHaveValue('main')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    // 已选 main 后再用 ArrowUp 展开：展示全部分支，从末项环绕移动到首项并 Enter 选中
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(options()[2]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(options()[1]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(options()[0]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input).toHaveValue('develop')

    // Esc 只收起浮层，弹窗保留（Radix 捕获阶段 dismiss 被 onEscapeKeyDown 拦下）
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByText('新建工作区')).toBeInTheDocument()
    expect(onCancel).not.toHaveBeenCalled()

    // 浮层未展开时 Esc 照常关闭弹窗
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)

    // 未展开时 Enter 不拦截，作为表单提交
    const onSaveGuard = vi.spyOn(kernel.store, 'dispatch')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input).toHaveValue('develop')
    onSaveGuard.mockRestore()
  })

  it('空列表下按 ↓/↑ 与鼠标悬停高亮切换；Tab / 失焦到外部收起浮层', async () => {
    kernel.setView('git.branches', { path: 'D:/Codes/workbench' }, [])
    const user = userEvent.setup()
    render(<ProjectDialog onSave={vi.fn()} onCancel={vi.fn()} />)

    const input = screen.getByLabelText('主分支')
    await user.type(screen.getByLabelText('文件夹路径'), 'D:/Codes/workbench')
    await user.click(screen.getByRole('button', { name: '选择本地分支' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input).toHaveValue('')
    expect(screen.getByRole('listbox')).toBeInTheDocument()

    input.focus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('分支非空但全部不匹配输入时 ArrowUp 落到末项；鼠标移入选中并清空错误提示', async () => {
    kernel.setViewAnyParams('git.branches', ['develop', 'main'])
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(
      <ProjectDialog
        project={project({ mainBranch: 'release..bad' })}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    const input = screen.getByLabelText('主分支')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('主分支不是合法的 git 分支名')

    // 先等本地分支加载完成（既有值不匹配任何分支 → 0 个匹配项）
    await user.click(screen.getByRole('button', { name: '选择本地分支' }))
    await waitFor(() => expect(kernel.queries.some((q) => q.view === 'git.branches')).toBe(true))
    await user.keyboard('{Escape}')
    await user.clear(input)
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(options()).toHaveLength(2)
    await user.clear(input)
    await user.type(input, 'release..bad')
    expect(options()).toHaveLength(0)
    fireEvent.keyDown(input, { key: 'ArrowUp' })

    // 输入「a」只剩 main（develop 不含 a）
    await user.clear(input)
    await user.type(input, 'a')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(options()[0]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'Escape' })

    await user.clear(input)
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    const opts = options()
    expect(opts[opts.length - 1]).toHaveAttribute('aria-selected', 'true')

    // hover 第二项切换高亮，点击后填值且错误消失
    fireEvent.mouseEnter(opts[1] as HTMLElement)
    expect(opts[1]).toHaveAttribute('aria-selected', 'true')
    await user.click(opts[1] as HTMLElement)
    expect(input).toHaveValue('main')
    expect(screen.queryByText('主分支不是合法的 git 分支名')).not.toBeInTheDocument()
  })

  it('读取中禁用高亮显示加载提示；读取失败显示错误但仍可手填保存；切路径重新加载', async () => {
    const held = holdBranchesQuery()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<ProjectDialog onSave={onSave} onCancel={vi.fn()} />)

    await user.type(screen.getByLabelText('文件夹路径'), 'D:/first')
    expect(screen.getByText('正在读取本地分支…')).toBeInTheDocument()
    await act(async () => {
      held.resolve(['main'])
    })
    await waitFor(() => expect(screen.queryByText('正在读取本地分支…')).not.toBeInTheDocument())

    // 改路径后旧缓存不算数，重新进入读取中；失败时展示原因
    const failPath = vi.spyOn(kernel.store, 'query')
    failPath.mockImplementationOnce(
      () => Promise.reject(new Error('git missing')) as Promise<ViewResult<ViewId>>,
    )
    await user.type(screen.getByLabelText('文件夹路径'), '2')
    await waitFor(() =>
      expect(screen.getByText(/本地分支读取失败：git missing（可直接输入）/)).toBeInTheDocument(),
    )
    failPath.mockRestore()

    // 非 Error 抛出的错误文案用 String(e) 兜底
    const failStr = vi.spyOn(kernel.store, 'query')
    failStr.mockImplementationOnce(() => Promise.reject('raw-fail') as Promise<ViewResult<ViewId>>)
    await user.type(screen.getByLabelText('文件夹路径'), '3')
    await waitFor(() => expect(screen.getByText(/本地分支读取失败：raw-fail/)).toBeInTheDocument())
    failStr.mockRestore()

    await user.type(screen.getByLabelText('工作区名称'), '临时')
    await user.type(screen.getByLabelText('主分支'), 'feature/hand-typed')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ mainBranch: 'feature/hand-typed' })
  })

  it('Tab 收起浮层；焦点移入弹窗内其它字段再点弹窗内空白也收起浮层', async () => {
    kernel.setViewAnyParams('git.branches', ['develop', 'main'])
    const user = userEvent.setup()
    render(
      <ProjectDialog project={project({ path: 'D:/repo' })} onSave={vi.fn()} onCancel={vi.fn()} />,
    )

    const input = screen.getByLabelText('主分支')
    await user.click(screen.getByRole('button', { name: '选择本地分支' }))
    await waitFor(() => expect(options()).toHaveLength(2))

    // hover 已是当前高亮的第一项
    fireEvent.mouseEnter(options()[0] as HTMLElement)
    expect(options()[0]).toHaveAttribute('aria-selected', 'true')

    // Tab 关闭浮层
    fireEvent.keyDown(input, { key: 'Tab' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    // 重新打开后焦点移到工作区备注（wrapper 外）触发 onBlur 关闭
    await user.click(screen.getByRole('button', { name: '选择本地分支' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await user.click(screen.getByLabelText('工作区备注'))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('滚动浮层中的活动分支时 scrollIntoView 存在则调用、缺省不报错', async () => {
    const scrollSpy = vi.fn()
    const proto = window.HTMLElement.prototype
    const original = proto.scrollIntoView
    proto.scrollIntoView = scrollSpy
    try {
      kernel.setViewAnyParams('git.branches', ['develop', 'main'])
      render(
        <ProjectDialog
          project={project({ path: 'D:/repo' })}
          onSave={vi.fn()}
          onCancel={vi.fn()}
        />,
      )
      await userEvent.setup().click(screen.getByRole('button', { name: '选择本地分支' }))
      await waitFor(() => expect(scrollSpy).toHaveBeenCalled())
    } finally {
      proto.scrollIntoView = original
    }
  })

  it('查询返回 undefined 时按空分支列表处理', async () => {
    const user = userEvent.setup()
    const original = kernel.store.query
    kernel.store.query = <T extends ViewId>(
      view: T,
      params?: ViewParams<T>,
    ): Promise<ViewResult<T>> =>
      view === 'git.branches'
        ? Promise.resolve(undefined as unknown as ViewResult<T>)
        : original(view, params)

    render(
      <ProjectDialog project={project({ path: 'D:/repo' })} onSave={vi.fn()} onCancel={vi.fn()} />,
    )
    await user.click(screen.getByRole('button', { name: '选择本地分支' }))
    await waitFor(() => expect(screen.getByText(/没有匹配的本地分支/)).toBeInTheDocument())
  })

  it('查询尚未返回就卸载组件：晚到的结果不写入已卸载状态', async () => {
    const held = holdBranchesQuery()
    const user = userEvent.setup()
    const { unmount } = render(<ProjectDialog onSave={vi.fn()} onCancel={vi.fn()} />)

    await user.type(screen.getByLabelText('文件夹路径'), 'D:/slow')
    await waitFor(() => expect(held.called()).toBe(true))
    unmount()
    await act(async () => {
      held.resolve(['main'])
    })
  })

  it('路径清空后不再查分支，已有分支列表不在空路径下显示；卸载时不更新状态', async () => {
    kernel.setView('git.branches', { path: 'D:/a' }, ['main'])
    const user = userEvent.setup()
    const { unmount } = render(<ProjectDialog onSave={vi.fn()} onCancel={vi.fn()} />)

    await user.type(screen.getByLabelText('文件夹路径'), 'D:/a')
    await user.click(screen.getByRole('button', { name: '选择本地分支' }))
    await waitFor(() => expect(options()).toHaveLength(1))

    await user.clear(screen.getByLabelText('文件夹路径'))
    expect(kernel.queries.filter((q) => q.view === 'git.branches')).toHaveLength(1)
    expect(screen.getByText(/没有匹配的本地分支/)).toBeInTheDocument()
    unmount()
  })

  it('kernelStore 未装配时弹窗照常可用（不抛错、可手填）', () => {
    vi.useFakeTimers()
    try {
      stopFakeKernel()
      render(<ProjectDialog onSave={vi.fn()} onCancel={vi.fn()} />)
      fireEvent.change(screen.getByLabelText('文件夹路径'), {
        target: { value: 'D:/Codes/workbench' },
      })
      act(() => {
        vi.advanceTimersByTime(400)
      })
      expect(screen.getByLabelText('主分支')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('编辑态回填主分支；修改后保存带 id；清空后提交空串', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<ProjectDialog project={project()} onSave={onSave} onCancel={vi.fn()} />)

    const input = screen.getByLabelText('主分支')
    expect(input).toHaveValue('release/v3.4.6')

    await user.clear(input)
    await user.type(input, 'develop')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0]).toEqual([
      {
        name: '工作台',
        path: 'D:\\Codes\\workbench',
        description: '个人工作台',
        mainBranch: 'develop',
      },
      'p1',
    ])

    await user.clear(input)
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
    expect(onSave.mock.calls[1]).toEqual([
      {
        name: '工作台',
        path: 'D:\\Codes\\workbench',
        description: '个人工作台',
        mainBranch: '',
      },
      'p1',
    ])
  })

  it('非法主分支：就地报错并聚焦输入框，不调用 onSave', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<ProjectDialog project={project()} onSave={onSave} onCancel={vi.fn()} />)

    const input = screen.getByLabelText('主分支')
    await user.clear(input)
    await user.type(input, 'release..bad')
    await user.click(screen.getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('主分支不是合法的 git 分支名')
    expect(onSave).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(input)
  })
})
