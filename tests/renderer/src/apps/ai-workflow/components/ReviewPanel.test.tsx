import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReviewFinding, ReviewReport } from '@workbench/protocol/review'
import { ReviewPanel } from '@workbench/client-app-ai-workflow/components/ReviewPanel'

afterEach(cleanup)

const at = '2026-11-10T00:00:00.000Z'

const finding = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
  id: 'run-1:1#R1',
  key: 'R1',
  severity: 'blocker',
  location: 'src/a.ts:64',
  claim: 'BOM 文件被判非法 JSON',
  evidence: 'python verify.py',
  requiredAction: '改成 utf-8-sig 后复跑',
  status: 'open',
  note: null,
  addressedByRunId: null,
  updatedAt: at,
  ...over,
})

const report = (over: Partial<ReviewReport> = {}): ReviewReport => ({
  id: 'run-1:1',
  taskId: 't-1',
  stageId: 'st-review',
  runId: 'run-1',
  threadId: null,
  rev: 1,
  verdict: 'fail',
  checks: [{ cmd: 'pnpm check', exitCode: 1 }],
  findings: [finding()],
  artifact: null,
  createdAt: at,
  updatedAt: at,
  ...over,
})

describe('ReviewPanel（任务详情里的评审结论）', () => {
  it('没有报告：给空态文案，不渲染清单', () => {
    render(<ReviewPanel reports={[]} onExport={async () => ''} />)
    expect(screen.getByText('暂无评审结论。')).toBeTruthy()
    expect(screen.queryByLabelText('待改清单')).toBeNull()
  })

  it('默认折叠：标题行给 rev / 判定 / 待处理与展开图标，证据与清单不渲染', () => {
    render(<ReviewPanel reports={[report()]} onExport={async () => ''} />)
    const panel = screen.getByLabelText('评审结论')
    expect(within(panel).getByText('第 1 版')).toBeTruthy()
    expect(within(panel).getByText('未通过')).toBeTruthy()
    expect(within(panel).getByText('待处理 1')).toBeTruthy()
    const expand = within(panel).getByRole('button', { name: '展开评审结论' })
    expect(expand).toHaveAttribute('data-variant', 'ghost')
    expect(expand).toHaveAttribute('data-size', 'icon-sm')
    expect(expand).toHaveTextContent('')
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    expect(expand).not.toHaveAttribute('aria-controls')
    expect(expand.querySelector('svg')).toHaveClass('lucide-chevrons-down')
    expect(within(panel).queryByText('pnpm check')).toBeNull()
    expect(within(panel).queryByText('BOM 文件被判非法 JSON')).toBeNull()
    expect(within(panel).getByRole('button', { name: '写入工作区文档' })).toBeTruthy()
    expect(
      within(panel).getByText(/第 1 版评审结论（未通过）写入所属工作区的 docs\/reviews\//),
    ).toBeTruthy()
  })

  it('展开后显示最新一版：判定证据 / 清单（位置、状态、验收），收起后回到标题行', async () => {
    render(<ReviewPanel reports={[report()]} onExport={async () => ''} />)
    const panel = screen.getByLabelText('评审结论')
    await userEvent.click(within(panel).getByRole('button', { name: '展开评审结论' }))

    const collapse = within(panel).getByRole('button', { name: '收起评审结论' })
    expect(collapse).toHaveAttribute('aria-expanded', 'true')
    expect(collapse.querySelector('svg')).toHaveClass('lucide-chevrons-up')
    const contentId = collapse.getAttribute('aria-controls')
    expect(contentId).toBeTruthy()
    expect(document.getElementById(contentId ?? '')).not.toBeNull()
    expect(within(panel).getByText('pnpm check')).toBeTruthy()
    const list = within(panel).getByLabelText('待改清单')
    expect(within(list).getByText('R1')).toBeTruthy()
    expect(within(list).getByText('阻断')).toBeTruthy()
    expect(within(list).getByText('src/a.ts:64')).toBeTruthy()
    expect(within(list).getByText('BOM 文件被判非法 JSON')).toBeTruthy()
    expect(within(list).getByText('验收：改成 utf-8-sig 后复跑')).toBeTruthy()
    expect(within(list).getByText('待处理')).toBeTruthy()

    await userEvent.click(collapse)
    expect(within(panel).queryByText('pnpm check')).toBeNull()
    expect(within(panel).queryByText('BOM 文件被判非法 JSON')).toBeNull()
    expect(within(panel).getByRole('button', { name: '展开评审结论' })).toBeTruthy()
  })

  it('待改条目的长位置被截断时可悬停查看完整值', async () => {
    const location =
      'e2e/tests/protocol-faults.spec.ts:809-830; docs/specs/2026-11-20-状态位告警与故障注入.md'
    render(
      <ReviewPanel
        reports={[report({ findings: [finding({ location })] })]}
        onExport={async () => ''}
      />,
    )
    const panel = screen.getByLabelText('评审结论')
    await userEvent.click(within(panel).getByRole('button', { name: '展开评审结论' }))
    const code = within(panel).getByText(location)
    expect(code.tagName).toBe('CODE')
    await userEvent.hover(code)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(location)
  })

  it('报告出现新版本时回到默认折叠', async () => {
    const { rerender } = render(
      <ReviewPanel
        reports={[report({ id: 'run-0:1', rev: 1, checks: [], findings: [] })]}
        onExport={async () => ''}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '展开评审结论' }))
    expect(screen.getByText('没有待改条目。')).toBeInTheDocument()

    rerender(
      <ReviewPanel
        reports={[
          report({ id: 'run-0:1', rev: 1, checks: [], findings: [] }),
          report({ id: 'run-1:2', rev: 2, checks: [], findings: [] }),
        ]}
        onExport={async () => ''}
      />,
    )
    expect(screen.getByRole('button', { name: '展开评审结论' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.queryByText('没有待改条目。')).not.toBeInTheDocument()
  })

  it('报告清空后再出现时回到默认折叠', async () => {
    const { rerender } = render(<ReviewPanel reports={[report()]} onExport={async () => ''} />)
    await userEvent.click(screen.getByRole('button', { name: '展开评审结论' }))
    expect(screen.getByLabelText('待改清单')).toBeInTheDocument()

    rerender(<ReviewPanel reports={[]} onExport={async () => ''} />)
    rerender(<ReviewPanel reports={[report()]} onExport={async () => ''} />)
    expect(screen.getByRole('button', { name: '展开评审结论' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.queryByLabelText('待改清单')).not.toBeInTheDocument()
  })

  it('多版本：只展开最新一版，其余给历史计数', () => {
    render(
      <ReviewPanel
        reports={[report({ id: 'run-0:1', rev: 1 }), report({ id: 'run-1:2', rev: 2 })]}
        onExport={async () => ''}
      />,
    )
    expect(screen.getByText('第 2 版')).toBeTruthy()
    expect(screen.getByText('仅显示最新版（历史 1 版）')).toBeTruthy()
  })

  it('已处置条目的状态文案与「不改 / 延后」的说明', async () => {
    render(
      <ReviewPanel
        reports={[
          report({
            verdict: 'pass',
            checks: [],
            findings: [
              finding({
                status: 'rejected',
                note: '这是设计取舍',
                severity: 'low',
                location: null,
              }),
              finding({ id: 'run-1:1#R2', key: 'R2', status: 'deferred', note: '下轮' }),
            ],
          }),
        ]}
        onExport={async () => ''}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: '展开评审结论' }))
    const list = screen.getByLabelText('待改清单')
    expect(within(list).getByText('不改')).toBeTruthy()
    expect(within(list).getByText('说明：这是设计取舍')).toBeTruthy()
    expect(within(list).getByText('延后')).toBeTruthy()
    expect(screen.getByText('通过')).toBeTruthy()
    expect(screen.queryByText('（未给出复核命令）')).toBeNull()
  })

  it('无判定 / 无条目 / 无证据：展开后给对应占位文案', async () => {
    render(
      <ReviewPanel
        reports={[report({ verdict: null, checks: [], findings: [] })]}
        onExport={async () => ''}
      />,
    )
    expect(screen.getByText('无判定')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: '展开评审结论' }))
    expect(screen.getByText('没有待改条目。')).toBeTruthy()
  })

  it('写入工作区文档：点了才调用注入的 onExport（带最新报告 id），成功回显路径', async () => {
    const onExport = vi.fn(async (reportId: string) => `/repo/docs/reviews/${reportId}.md`)
    render(<ReviewPanel reports={[report()]} onExport={onExport} />)
    await userEvent.click(screen.getByRole('button', { name: '写入工作区文档' }))
    expect(onExport).toHaveBeenCalledWith('run-1:1')
    await waitFor(() => expect(screen.getByText(/已写入/)).toBeTruthy())
    expect(screen.getByText(/run-1:1\.md/)).toBeTruthy()
  })

  it('导出失败：就地展示后端文案，不显示路径', async () => {
    const onExport = vi.fn(async () => {
      throw new Error('任务未归属工作区，无法落到 docs/reviews')
    })
    render(<ReviewPanel reports={[report()]} onExport={onExport} />)
    await userEvent.click(screen.getByRole('button', { name: '写入工作区文档' }))
    await waitFor(() =>
      expect(screen.getByText('任务未归属工作区，无法落到 docs/reviews')).toBeTruthy(),
    )
    expect(screen.queryByText(/已写入/)).toBeNull()
  })

  it('导出进行中：按钮置忙且不可重复点', async () => {
    let release: (value: string) => void = () => {}
    const onExport = (): Promise<string> =>
      new Promise((resolve) => {
        release = resolve
      })
    render(<ReviewPanel reports={[report()]} onExport={onExport} />)
    await userEvent.click(screen.getByRole('button', { name: '写入工作区文档' }))
    const busy = screen.getByRole('button', { name: '正在写入…' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    release('/x.md')
    await waitFor(() => expect(screen.getByRole('button', { name: '写入工作区文档' })).toBeTruthy())
  })

  it('导出失败为非 Error（宿主抛字符串）：按字符串展示原因', async () => {
    const onExport = vi.fn(() => Promise.reject('docs 目录不可写'))
    render(<ReviewPanel reports={[report()]} onExport={onExport} />)
    await userEvent.click(screen.getByRole('button', { name: '写入工作区文档' }))
    await waitFor(() => expect(screen.getByText('docs 目录不可写')).toBeTruthy())
    expect(screen.queryByText(/已写入/)).toBeNull()
  })

  it('判定证据的退出码分色：0 是成功色，非 0 是警告色', async () => {
    render(
      <ReviewPanel
        reports={[
          report({
            checks: [
              { cmd: 'pnpm check', exitCode: 0 },
              { cmd: 'pnpm e2e', exitCode: 1 },
            ],
          }),
        ]}
        onExport={async () => ''}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: '展开评审结论' }))
    const evidence = screen.getByLabelText('判定证据')
    expect(within(evidence).getByText('0')).toHaveClass('text-success')
    expect(within(evidence).getByText('1')).toHaveClass('text-warning')
  })

  it('标题行标出报告所属阶段，非阻断项单列为「建议」', () => {
    render(
      <ReviewPanel
        reports={[
          report({
            stageId: 'st-verify',
            verdict: 'pass',
            findings: [
              finding({ severity: 'blocker' }),
              finding({ id: 'run-1:1#R2', key: 'R2', severity: 'low', claim: '可选优化' }),
            ],
          }),
        ]}
        stages={[
          {
            id: 'st-verify',
            workflowId: 'w-1',
            name: '跑验收',
            position: 1,
            entryMode: 'agent',
            agentId: null,
            exits: {},
            judge: null,
            handoffs: [],
          },
        ]}
        onExport={async () => ''}
      />,
    )
    const panel = screen.getByLabelText('评审结论')
    expect(within(panel).getByText('跑验收')).toBeTruthy()
    expect(within(panel).getByText('待处理 1')).toBeTruthy()
    expect(within(panel).getByText('建议 1')).toBeTruthy()
  })

  it('只有 medium/low 的建议项时不显示「待处理」', () => {
    render(
      <ReviewPanel
        reports={[report({ findings: [finding({ severity: 'low' })] })]}
        onExport={async () => ''}
      />,
    )
    const panel = screen.getByLabelText('评审结论')
    expect(within(panel).queryByText(/待处理 \d/)).toBeNull()
    expect(within(panel).getByText('建议 1')).toBeTruthy()
  })
})
