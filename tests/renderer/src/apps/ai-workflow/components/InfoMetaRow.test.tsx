import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { FingerprintIcon } from 'lucide-react'
import { InfoMetaRow } from '@workbench/client-app-ai-workflow/components/InfoMetaRow'
import { ToastHost } from '@workbench/client-ui-kit/toast'

function renderRow(): void {
  render(
    <>
      <InfoMetaRow
        icon={<FingerprintIcon className="size-3" aria-hidden="true" />}
        label="任务 ID"
        value="task-123"
        mono
        copyLabel="复制任务 ID"
      />
      <ToastHost />
    </>,
  )
}

describe('InfoMetaRow：复制按钮反馈', () => {
  it('复制成功：图标短暂变对勾并弹「已复制…」轻提示，随后恢复', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderRow()

    const button = screen.getByRole('button', { name: '复制任务 ID' })
    await user.click(button)

    expect(writeText).toHaveBeenCalledWith('task-123')
    expect(screen.getByRole('status')).toHaveTextContent('已复制任务 ID')
    expect(button).toHaveClass('text-success')
    expect(button.querySelector('.lucide-check')).not.toBeNull()

    await waitFor(
      () => {
        expect(button).toHaveClass('text-faint-foreground')
        expect(button.querySelector('.lucide-copy')).not.toBeNull()
      },
      { timeout: 3000 },
    )
  })

  it('剪贴板写入失败：图标变警示并提示手动复制', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderRow()

    const button = screen.getByRole('button', { name: '复制任务 ID' })
    await user.click(button)

    await waitFor(() => expect(button).toHaveClass('text-destructive'))
    expect(screen.getByRole('status')).toHaveTextContent('复制失败，请手动复制')
    expect(button.querySelector('.lucide-circle-alert')).not.toBeNull()
  })

  it('剪贴板不可用：按失败反馈，不让点击静默无反应', async () => {
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    renderRow()

    const button = screen.getByRole('button', { name: '复制任务 ID' })
    await user.click(button)

    await waitFor(() => expect(button).toHaveClass('text-destructive'))
    expect(screen.getByRole('status')).toHaveTextContent('复制失败，请手动复制')
  })
})
