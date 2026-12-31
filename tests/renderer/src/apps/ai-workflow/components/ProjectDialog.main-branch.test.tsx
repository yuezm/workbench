import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Project } from '@workbench/protocol/entities'
import { ProjectDialog } from '@workbench/client-app-ai-workflow/components/ProjectDialog'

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

describe('ProjectDialog 工作区主分支', () => {
  it('新建态主分支输入框有示例占位与留空说明；保存 trim 后提交 mainBranch', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<ProjectDialog onSave={onSave} onCancel={vi.fn()} />)

    const input = screen.getByLabelText('主分支')
    expect(input).toHaveValue('')
    expect(input).toHaveAttribute('placeholder', 'main / release/v3.4.6')
    expect(screen.getByText(/留空表示未设置/)).toBeInTheDocument()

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
