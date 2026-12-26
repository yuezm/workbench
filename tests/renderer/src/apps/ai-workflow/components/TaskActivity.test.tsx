import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Run, RunEvent } from '@workbench/protocol/entities'
import type { TaskComment } from '@workbench/protocol/task-comment'
import type { ReviewReport } from '@workbench/protocol/review'
import {
  SUMMARY_MAX_CHARS,
  SUMMARY_MAX_LINES,
  TaskActivity,
  runOutcome,
  type StageRef,
} from '@workbench/client-app-ai-workflow/components/TaskActivity'
import { installFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'
import { formatLocalDateTime } from '@workbench/client-ui-kit/time'

function makeRun(over: Partial<Run> = {}): Run {
  return {
    id: 'run1',
    taskId: 't1',
    stageId: 's1',
    agentId: 'a1',
    runtimeId: 'r1',
    status: 'succeeded',
    prompt: 'p',
    output: '',
    error: null,
    errorCode: null,
    exitCode: 0,
    sessionId: null,
    usage: null,
    durationMs: null,
    access: 'edit',
    startedAt: '2026-11-03T00:00:00Z',
    endedAt: '2026-11-03T00:01:00Z',
    createdAt: '2026-11-03T00:00:00Z',
    cwd: 'D:/work/app',
    deliverables: null,
    ...over,
  }
}

function makeComment(over: Partial<TaskComment> = {}): TaskComment {
  return {
    id: 'c1',
    taskId: 't1',
    author: 'owner',
    text: '按钮改成粉色',
    createdAt: '2026-11-03T00:05:00Z',
    ...over,
  }
}

/** 当前工作流的阶段（阶段名从这里查） */
const stages = [
  { id: 's0', name: '待办' },
  { id: 's1', name: '执行' },
]

const text = (seq: number, value: string): RunEvent => ({ seq, type: 'text', text: value })

/** 正文缩略的前 6 行（多行正文测试用） */
const head6 = Array.from({ length: SUMMARY_MAX_LINES }, (_, i) => `第${i + 1}行正文`).join('\n')

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
})

describe('TaskActivity', () => {
  it('既没有运行也没有反馈时提示，且不订阅事件流视图', () => {
    render(<TaskActivity runs={[]} comments={[]} stages={stages} />)
    expect(screen.getByText('还没有运行记录或反馈')).toBeInTheDocument()
    expect(kernel.store.peek('run.events', { runId: 'run1' })).toBeUndefined()
    expect(kernel.store.peekState('run.events', { runId: 'run1' })).toBeUndefined()
  })

  it('还在跑的 run（没有结束时刻）：不写耗时差额，也不崩', async () => {
    const run = makeRun({ id: 'running', output: '进行中', endedAt: null, durationMs: null })
    kernel.setView('run.events', { runId: run.id }, [])
    render(<TaskActivity runs={[run]} comments={[]} stages={stages} />)
    const list = screen.getByRole('list', { name: '上下文' })
    expect(await within(list).findByText('进行中')).toBeInTheDocument()
    // 没有墙钟也就没有「等待/重排」差额
    expect(list).not.toHaveTextContent('等待')
  })

  it('完成态 run 标题行按轮次/阶段名/状态排列，耗时用量下常驻显示本轮详情', async () => {
    const run = makeRun({
      output: '最终输出',
      durationMs: 1500,
      exitCode: 0,
      usage: { inputTokens: 12, outputTokens: 34, cacheReadTokens: 0, cacheWriteTokens: 0 },
    })
    kernel.setView('run.events', { runId: run.id }, [])
    render(<TaskActivity runs={[run]} comments={[]} stages={stages} />)

    const list = screen.getByRole('list', { name: '上下文' })
    expect(await within(list).findByText('最终输出')).toBeInTheDocument()
    expect(list).toHaveTextContent('成功')
    expect(list).toHaveTextContent('执行')
    expect(list).toHaveTextContent('第 1 轮')
    // 标题行阅读顺序：先轮次，再阶段名，最后状态
    const card = within(list).getByRole('listitem')
    expect(card.textContent).toMatch(/第 1 轮\s*执行\s*成功/)
    // 时间按本机时区渲染（口径见 client-ui-kit/time）：具体时刻随机器时区变，
    // 但不能再出现 ISO 原文——那正是「比真实时间早 8 小时」的根源
    expect(list).toHaveTextContent(formatLocalDateTime(run.startedAt ?? run.createdAt))
    expect(list).not.toHaveTextContent('2026-11-03T00:00:00Z')
    expect(list).toHaveTextContent('耗时 1.5 秒')
    expect(list).toHaveTextContent('输入 12 / 输出 34 tokens')
    // 权限、退出码、墙钟/等待差额常驻在卡片内，没有折叠入口
    expect(within(list).queryByRole('button', { name: '详情' })).toBeNull()
    expect(within(list).queryByRole('button', { name: '收起详情' })).toBeNull()
    expect(list).toHaveTextContent('权限')
    expect(list).toHaveTextContent('退出码')
    expect(list).toHaveTextContent('墙钟')
    const panel = within(list).getByLabelText('本轮详情')
    expect(panel).toBeVisible()
    // 本轮实际权限（闸门阶段被内核抬到 full，所以展示的是 run.access 而不是智能体配置）
    expect(panel).toHaveTextContent(/权限\s*可写/)
    expect(panel).toHaveTextContent(/执行\s*1\.5 秒/)
    expect(panel).toHaveTextContent(/墙钟\s*1 分 00 秒/)
    expect(panel).toHaveTextContent(/等待\/重排\s*58\.5 秒/)
    expect(panel).toHaveTextContent(/退出码\s*0/)
    expect(screen.queryByText(/事件流加载失败/)).not.toBeInTheDocument()
  })

  it('多阶段任务：每轮 run 卡片标出阶段名与轮次（按时间算序号，查不到阶段退化）', async () => {
    const first = makeRun({
      id: 'run-a',
      stageId: 's0',
      createdAt: '2026-11-03T00:00:00Z',
      output: '第一轮产出',
    })
    const second = makeRun({
      id: 'run-b',
      stageId: 's1',
      createdAt: '2026-11-03T00:10:00Z',
      output: '第二轮产出',
    })
    const stale = makeRun({
      id: 'run-c',
      stageId: 'gone',
      createdAt: '2026-11-03T00:20:00Z',
      output: '阶段被删的产出',
    })
    const orphan = makeRun({
      id: 'run-d',
      stageId: null,
      createdAt: '2026-11-03T00:30:00Z',
      output: '没有阶段的产出',
    })
    for (const run of [first, second, stale, orphan]) {
      kernel.setView('run.events', { runId: run.id }, [])
    }
    // 传入顺序刻意打乱：轮次按 createdAt 算，不看数组顺序
    render(<TaskActivity runs={[orphan, second, first, stale]} comments={[]} stages={stages} />)

    const list = screen.getByRole('list', { name: '上下文' })
    // 等最新一轮（第 4 轮）的事件流挂载完成
    expect(await within(list).findByText('没有阶段的产出')).toBeInTheDocument()
    const cards = within(list).getAllByRole('listitem')
    expect(cards).toHaveLength(4)
    expect(cards[0]).toHaveTextContent('待办')
    expect(cards[0]).toHaveTextContent('第 1 轮')
    expect(cards[1]).toHaveTextContent('执行')
    expect(cards[1]).toHaveTextContent('第 2 轮')
    expect(cards[2]).toHaveTextContent('未知阶段')
    expect(cards[2]).toHaveTextContent('第 3 轮')
    expect(cards[3]).toHaveTextContent('未知阶段')
    expect(cards[3]).toHaveTextContent('第 4 轮')
    // 阶段名只出现在对应那一轮卡片里
    expect(cards[0]).not.toHaveTextContent('执行')
    // 更早轮次默认折叠为一行摘要：正文不挂载，点「展开第 N 轮」后才出现
    expect(within(cards[0]).queryByText('第一轮产出')).toBeNull()
    fireEvent.click(within(cards[0]).getByRole('button', { name: '展开第 1 轮' }))
    expect(await within(cards[0]).findByText('第一轮产出')).toBeInTheDocument()
  })

  it('阶段表为空时每一轮都显示「未知阶段」', async () => {
    const run = makeRun({ output: '产出' })
    kernel.setView('run.events', { runId: run.id }, [])
    render(<TaskActivity runs={[run]} comments={[]} stages={[]} />)

    const list = screen.getByRole('list', { name: '上下文' })
    expect(await within(list).findByText('产出')).toBeInTheDocument()
    expect(list).toHaveTextContent('未知阶段')
  })

  it('失败 run 标题行只显示失败状态与毫秒耗时，原因用 alert、退出码常驻详情', async () => {
    const run = makeRun({
      status: 'failed',
      errorCode: 'exit_nonzero',
      error: '进程非零退出',
      exitCode: 3,
      durationMs: 350,
      usage: null,
    })
    kernel.setView('run.events', { runId: run.id }, [])
    render(<TaskActivity runs={[run]} comments={[]} stages={stages} />)

    const list = screen.getByRole('list', { name: '上下文' })
    expect(await within(list).findByText('失败')).toBeInTheDocument()
    // 标题行不再重复错误码与退出码（失败原因本身仍可含「非零退出」字样）
    expect(screen.queryByText('非零退出')).not.toBeInTheDocument()
    // 失败原因是要人读的，用可播报的 alert 而不是又一段灰字
    expect(within(list).getByRole('alert')).toHaveTextContent('进程非零退出')
    expect(list).toHaveTextContent('耗时 350 毫秒')
    const panel = within(list).getByLabelText('本轮详情')
    expect(panel).toBeVisible()
    expect(panel).toHaveTextContent(/权限/)
    expect(panel).toHaveTextContent(/退出码\s*3/)
    expect(list).not.toHaveTextContent('tokens')
    expect(list).not.toHaveTextContent('成功')
  })

  it('协议 result 帧失败也只显示「失败」状态，不在标题行展示内部错误码', async () => {
    const run = makeRun({
      id: 'run2',
      status: 'failed',
      errorCode: 'run_failed',
      error: '执行失败',
      exitCode: null,
    })
    kernel.setView('run.events', { runId: run.id }, [])
    render(<TaskActivity runs={[run]} comments={[]} stages={stages} />)
    const list = screen.getByRole('list', { name: '上下文' })
    expect(await within(list).findByText('失败')).toBeInTheDocument()
    expect(within(list).getByRole('alert')).toHaveTextContent('执行失败')
  })

  it('事件流：正文缩略展示，展开后看全文，过程折叠仍可用', async () => {
    const longInput = `{"path":"${'a'.repeat(200)}"}`
    kernel.setView('run.events', { runId: 'run1' }, [
      text(1, '正文内容'),
      { seq: 2, type: 'thinking', text: '思考内容' },
      { seq: 3, type: 'tool_call', tool: 'read', input: longInput },
      { seq: 4, type: 'tool_call' },
      { seq: 5, type: 'tool_result', tool: 'read', output: '读取结果' },
      { seq: 6, type: 'tool_result', tool: 'write', isError: true },
      { seq: 7, type: 'tool_result' },
      { seq: 8, type: 'status', status: 'running' },
    ])
    render(
      <TaskActivity
        runs={[makeRun({ output: '不应出现的 output' })]}
        comments={[]}
        stages={stages}
      />,
    )

    // 默认缩略：正文可见，过程行被「展开全部」挡住；展开入口是纯图标按钮
    expect(await screen.findByText('正文内容')).toBeVisible()
    expect(screen.queryByText('不应出现的 output')).not.toBeInTheDocument()
    expect(screen.queryByText(/过程 ·/)).not.toBeInTheDocument()
    const expand = screen.getByRole('button', { name: '展开全部（约 4 字）' })
    expect(expand).toHaveTextContent('')
    expect(expand).toHaveAttribute('data-variant', 'ghost')
    expect(expand).toHaveAttribute('data-size', 'icon-sm')
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    expect(expand.querySelector('svg')).toHaveClass('lucide-chevrons-down')
    // 位置：在缩略正文之后、水平居中，不吸顶也不压在正文上
    expect(expand).toHaveClass('self-center')
    expect(expand).not.toHaveClass('sticky')
    expect(expand.parentElement).toHaveClass('flex', 'flex-col')
    const summaryContent = document.getElementById(expand.getAttribute('aria-controls') ?? '')
    expect(summaryContent).not.toBeNull()
    expect(summaryContent).not.toHaveClass('pr-10')
    expect(
      summaryContent!.compareDocumentPosition(expand) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(expand)

    // 展开后：正文全文 + 过程行（默认仍收起）；收起入口同样在内容尾部居中
    const collapse = screen.getByRole('button', { name: '收起' })
    expect(collapse).toHaveTextContent('')
    expect(collapse).toHaveAttribute('data-variant', 'ghost')
    expect(collapse).toHaveAttribute('data-size', 'icon-sm')
    expect(collapse).toHaveAttribute('aria-expanded', 'true')
    expect(collapse.querySelector('svg')).toHaveClass('lucide-chevrons-up')
    expect(collapse).toHaveClass('self-center')
    expect(collapse).not.toHaveClass('sticky')
    expect(collapse.parentElement).toHaveClass('flex', 'flex-col')
    const expandedContent = document.getElementById(collapse.getAttribute('aria-controls') ?? '')
    expect(expandedContent).not.toBeNull()
    expect(expandedContent).not.toHaveClass('pr-10')
    expect(
      expandedContent!.compareDocumentPosition(collapse) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const summary = screen.getByText(/过程 · 6 条/)
    const fold = summary.closest('details')
    expect(fold).not.toBeNull()
    expect(fold).not.toHaveAttribute('open')
    expect(screen.getByText('思考内容')).not.toBeVisible()
    expect(screen.getByText('工具结果：read · 读取结果')).not.toBeVisible()

    // 展开后才看得到思考 / 调用 / 结果（含截断与错误态）
    fireEvent.click(summary)
    expect(fold).toHaveAttribute('open')
    expect(screen.getByText('思考内容')).toBeVisible()
    expect(screen.getByText('思考内容').className).toContain('italic')
    expect(screen.getByText(/工具调用：read · \{"path":"a+…$/)).toBeVisible()
    expect(screen.getByText('工具调用：未知工具')).toBeVisible()
    expect(screen.getByText('工具结果：read · 读取结果')).toBeVisible()
    expect(screen.getByText('工具结果：write').className).toContain('text-destructive')
    expect(screen.getByText('工具结果：未知工具')).toBeVisible()
    // status 事件既不是正文也不是过程
    expect(screen.queryByText('running')).not.toBeInTheDocument()
    expect(screen.getAllByText('正文内容')).toHaveLength(1)
  })

  it('长正文默认只给前 6 行缩略，点「展开全部」出全文，点「收起」回到缩略', async () => {
    const lines = Array.from({ length: 12 }, (_, i) => `第${i + 1}行正文`)
    const longText = lines.join('\n')
    kernel.setView('run.events', { runId: 'run1' }, [text(1, longText)])
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)

    // 缩略：只有前 6 行，全文与后续行都不在 DOM 里
    const summary = await screen.findByText(/第1行正文\s+第2行正文/)
    expect(summary).toBeVisible()
    expect(summary.textContent).toBe(head6)
    expect(screen.queryByText(longText)).not.toBeInTheDocument()
    expect(screen.queryByText(/第7行正文/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: `展开全部（约 ${longText.length} 字）` }))
    expect(screen.getByText(/第7行正文/).textContent).toBe(longText)
    // 全文只有一份（缩略被替掉，不是叠加）
    expect(screen.getAllByText(/第1行正文/)).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(screen.getByText(/第1行正文\s+第2行正文/).textContent).toBe(head6)
    expect(screen.queryByText(/第7行正文/)).not.toBeInTheDocument()
  })

  it('单行超长正文按字数截到 400，展开后是全文字', async () => {
    const longText = 'x'.repeat(SUMMARY_MAX_CHARS + 120)
    kernel.setView('run.events', { runId: 'run1' }, [text(1, longText)])
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)

    expect(await screen.findByText('x'.repeat(SUMMARY_MAX_CHARS))).toBeVisible()
    expect(screen.queryByText(longText)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: `展开全部（约 ${longText.length} 字）` }))
    expect(screen.getByText(longText)).toBeVisible()
  })

  it('最新一轮默认展开、更早轮次默认折叠；每轮事件流折叠状态互不影响', async () => {
    const longText = Array.from({ length: 12 }, (_, i) => `行${i + 1}`).join('\n')
    kernel.setView('run.events', { runId: 'run-a' }, [text(1, longText)])
    kernel.setView('run.events', { runId: 'run-b' }, [text(1, longText)])
    render(
      <TaskActivity
        runs={[
          makeRun({ id: 'run-a', createdAt: '2026-11-03T00:00:00Z' }),
          makeRun({ id: 'run-b', createdAt: '2026-11-03T00:10:00Z' }),
        ]}
        comments={[]}
        stages={stages}
      />,
    )

    const list = screen.getByRole('list', { name: '上下文' })
    const cards = await within(list).findAllByRole('listitem')
    // 最新一轮（run-b）默认展开，正文是缩略
    expect(within(cards[1]).getByText(/行1\s+行2\s+行3/)).toBeVisible()
    expect(within(cards[1]).getByRole('button', { name: /展开全部/ })).toBeInTheDocument()
    // 更早一轮（run-a）折叠成一行摘要：正文与事件流展开入口都不挂载
    expect(within(cards[0]).queryByText(/行1/)).toBeNull()
    expect(within(cards[0]).queryByRole('button', { name: /展开全部/ })).toBeNull()

    // 展开历史轮次后，两轮各自有独立的事件流折叠状态
    fireEvent.click(within(cards[0]).getByRole('button', { name: '展开第 1 轮' }))
    expect(await within(cards[0]).findByText(/行1\s+行2\s+行3/)).toBeVisible()
    expect(within(list).getAllByRole('button', { name: /展开全部/ })).toHaveLength(2)

    fireEvent.click(within(cards[0]).getByRole('button', { name: /展开全部/ }))
    expect(within(cards[0]).getByRole('button', { name: '收起' })).toBeInTheDocument()
    expect(within(cards[1]).getByRole('button', { name: /展开全部/ })).toBeInTheDocument()
    expect(within(cards[1]).queryByRole('button', { name: '收起' })).not.toBeInTheDocument()
  })

  it('多轮时可用轮次按钮折叠当前轮与展开历史轮；单轮不出现轮次折叠按钮', async () => {
    kernel.setView('run.events', { runId: 'run-a' }, [])
    kernel.setView('run.events', { runId: 'run-b' }, [])
    const failed = makeRun({
      id: 'run-a',
      createdAt: '2026-11-03T00:00:00Z',
      status: 'failed',
      errorCode: 'timeout',
      output: 'A 旧产出',
    })
    const latest = makeRun({
      id: 'run-b',
      createdAt: '2026-11-03T00:10:00Z',
      output: 'B 新产出',
    })
    const { unmount } = render(
      <TaskActivity runs={[failed, latest]} comments={[]} stages={stages} />,
    )

    const list = screen.getByRole('list', { name: '上下文' })
    const cards = within(list).getAllByRole('listitem')
    // 折叠的历史失败轮仍给出错误码标签
    expect(within(cards[0]).getByText('超时')).toBeInTheDocument()
    expect(within(cards[0]).queryByText('A 旧产出')).toBeNull()
    expect(within(cards[1]).getByText('B 新产出')).toBeInTheDocument()
    const collapseLatest = within(cards[1]).getByRole('button', { name: '收起第 2 轮' })
    expect(collapseLatest).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(collapseLatest)
    expect(within(cards[1]).queryByText('B 新产出')).toBeNull()
    expect(within(cards[1]).getByRole('button', { name: '展开第 2 轮' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    fireEvent.click(within(cards[1]).getByRole('button', { name: '展开第 2 轮' }))
    expect(within(cards[1]).getByText('B 新产出')).toBeInTheDocument()
    unmount()

    // 只有一轮：没有轮次折叠按钮（事件流仍默认展开）
    kernel.setView('run.events', { runId: 'run1' }, [])
    render(<TaskActivity runs={[makeRun({ output: '唯一一轮' })]} comments={[]} stages={stages} />)
    const single = screen.getByRole('list', { name: '上下文' })
    expect(within(single).getByText('唯一一轮')).toBeInTheDocument()
    expect(within(single).queryByRole('button', { name: /第 1 轮/ })).not.toBeInTheDocument()
  })

  it('只有正文事件且不超阈值：不渲染「过程」折叠行，也不给「展开全部」', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [text(1, '只有正文')])
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)

    expect(await screen.findByText('只有正文')).toBeVisible()
    expect(screen.queryByText(/过程 ·/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /展开全部/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '收起' })).not.toBeInTheDocument()
  })

  it('正文恰好 6 行且只多出尾部换行 / 空行：不渲染展开图标', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [text(1, `${head6}\n\n  \n`)])
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)

    expect(await screen.findByText(/第1行正文\s+第2行正文/)).toBeVisible()
    expect(screen.queryByRole('button', { name: /展开全部/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '收起' })).not.toBeInTheDocument()
  })

  it('单行正文 400 字后只有尾部空白：不渲染展开图标', async () => {
    const body = `${'x'.repeat(SUMMARY_MAX_CHARS)}\n  \n`
    kernel.setView('run.events', { runId: 'run1' }, [text(1, body)])
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)

    expect(await screen.findByText('x'.repeat(SUMMARY_MAX_CHARS))).toBeVisible()
    expect(screen.queryByRole('button', { name: /展开全部/ })).not.toBeInTheDocument()
  })

  it('只有过程事件：正文为空，仍给出可展开的「过程」行', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [
      { seq: 1, type: 'thinking', text: '只在思考' },
    ])
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)

    expect(await screen.findByText(/过程 · 1 条/)).toBeInTheDocument()
    expect(screen.getByText('只在思考')).not.toBeVisible()
    expect(screen.queryByRole('button', { name: /展开全部/ })).not.toBeInTheDocument()
  })

  it('同毫秒创建的 run 按 id 定轮次（排序稳定）', async () => {
    const later = makeRun({ id: 'run-b', createdAt: '2026-11-03T00:00:00Z', output: 'B 的产出' })
    const earlier = makeRun({ id: 'run-a', createdAt: '2026-11-03T00:00:00Z', output: 'A 的产出' })
    kernel.setView('run.events', { runId: 'run-a' }, [])
    kernel.setView('run.events', { runId: 'run-b' }, [])
    render(<TaskActivity runs={[later, earlier]} comments={[]} stages={stages} />)

    const list = screen.getByRole('list', { name: '上下文' })
    const cards = within(list).getAllByRole('listitem')
    expect(cards[0]).toHaveTextContent('第 1 轮')
    expect(cards[1]).toHaveTextContent('第 2 轮')
    // 最新一轮（run-b）默认展开，展示正文
    expect(await within(cards[1]).findByText('B 的产出')).toBeInTheDocument()
    // 更早的 run-a 折叠，展开后才挂载正文
    expect(within(cards[0]).queryByText('A 的产出')).toBeNull()
    fireEvent.click(within(cards[0]).getByRole('button', { name: '展开第 1 轮' }))
    expect(await within(cards[0]).findByText('A 的产出')).toBeInTheDocument()
  })

  it('只有 status 事件与空 text 事件：没有正文也没有过程，只留卡片头部', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [
      { seq: 1, type: 'status', status: 'running' },
      { seq: 2, type: 'text' },
    ])
    render(
      <TaskActivity
        runs={[makeRun({ output: '不兜底的 output' })]}
        comments={[]}
        stages={stages}
      />,
    )

    const list = await screen.findByRole('list', { name: '上下文' })
    expect(list).toHaveTextContent('执行')
    expect(screen.queryByText('不兜底的 output')).not.toBeInTheDocument()
    expect(screen.queryByText(/过程 ·/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /展开全部/ })).not.toBeInTheDocument()
  })

  it('未完成的事件请求在卸载后返回/失败都不写状态', async () => {
    const first = render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)
    first.unmount()
    await act(async () => {
      await Promise.resolve()
    })

    kernel.failView('run.events', { runId: 'run1' }, 'late')
    const second = render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)
    second.unmount()
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByText(/事件流加载失败/)).not.toBeInTheDocument()
  })

  it('缺字段的 run 用 createdAt 兜底；无事件且无输出时不渲染正文', async () => {
    const run = makeRun({
      startedAt: null,
      createdAt: '2026-01-01',
      exitCode: null,
      output: '',
    })
    kernel.setView('run.events', { runId: run.id }, [])
    render(<TaskActivity runs={[run]} comments={[]} stages={stages} />)

    const list = screen.getByRole('list', { name: '上下文' })
    expect(await within(list).findByText(formatLocalDateTime('2026-01-01'))).toBeInTheDocument()
    expect(list).not.toHaveTextContent('还没有运行记录或反馈')
    expect(list).not.toHaveTextContent('退出码')
    expect(list).not.toHaveTextContent('耗时')
  })

  it('事件流加载失败展示错误（非 Error 也字符串化）', async () => {
    kernel.failView('run.events', { runId: 'run1' }, 'events-down')
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('事件流加载失败：events-down')
  })

  it('运行中的事件随 run.* 事实失效重取，不轮询', async () => {
    vi.useFakeTimers()
    try {
      kernel.setView('run.events', { runId: 'run1' }, [text(1, '第一段')])
      render(<TaskActivity runs={[makeRun({ status: 'running' })]} comments={[]} stages={stages} />)
      await act(async () => {
        await Promise.resolve()
      })
      expect(screen.getByText('第一段')).toBeInTheDocument()

      kernel.setView('run.events', { runId: 'run1' }, [text(1, '第一段'), text(2, '第二段')])
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByText(/第一段\s+第二段/)).toBeInTheDocument()
      expect(kernel.store.peek('run.events', { runId: 'run1' })).toHaveLength(2)

      // 没有新事实：推进时间不产生新的查询/渲染（不轮询）
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000)
      })
      expect(screen.getByText(/第一段\s+第二段/)).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('run 结束后不再追加事件（终态按最新视图渲染）', async () => {
    vi.useFakeTimers()
    try {
      kernel.setView('run.events', { runId: 'run1' }, [text(1, '完成前')])
      const { rerender } = render(
        <TaskActivity runs={[makeRun({ status: 'running' })]} comments={[]} stages={stages} />,
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByText('完成前')).toBeInTheDocument()

      kernel.setView('run.events', { runId: 'run1' }, [text(1, '完成前'), text(2, '完成后')])
      rerender(
        <TaskActivity runs={[makeRun({ status: 'succeeded' })]} comments={[]} stages={stages} />,
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByText(/完成前\s+完成后/)).toBeInTheDocument()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      expect(screen.getByText(/完成前\s+完成后/)).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('提权记录：展示工具 / 结果 / 理由，未知结果原样显示', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [])
    kernel.setView('run.approvals', { runId: 'run1' }, [
      {
        id: 'a1',
        at: '2026-11-04T01:29:18.000Z',
        tool: 'pwsh',
        callId: 'c1',
        reason: '修 ACL',
        outcome: 'allowed-once',
      },
      {
        id: 'a2',
        at: '2026-11-04T01:30:00.000Z',
        tool: '',
        callId: null,
        reason: '',
        outcome: null,
      },
      {
        id: 'a3',
        at: '2026-11-04T01:31:00.000Z',
        tool: 'bash',
        callId: null,
        reason: '',
        outcome: 'weird',
      },
    ])
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)

    const list = await screen.findByRole('list', { name: '提权记录' })
    expect(within(list).getByText(/提权 · pwsh/)).toBeInTheDocument()
    expect(within(list).getByText('已自动放行')).toBeInTheDocument()
    expect(within(list).getByText('修 ACL')).toBeInTheDocument()
    expect(within(list).getByText(/提权 · 未知工具/)).toBeInTheDocument()
    expect(within(list).getByText('未落定')).toBeInTheDocument()
    expect(within(list).getByText(/提权 · bash/)).toBeInTheDocument()
    expect(within(list).getByText('weird')).toBeInTheDocument()
  })

  it('没有提权记录：不渲染提权列表', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [])
    kernel.setView('run.approvals', { runId: 'run1' }, [])
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)

    expect(await screen.findByRole('list', { name: '上下文' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: '提权记录' })).toBeNull()
  })

  it('反馈渲染作者与正文：owner 显示「我」，system 显示「系统」', () => {
    render(
      <TaskActivity
        runs={[]}
        comments={[makeComment(), makeComment({ id: 'c2', author: 'system', text: '我改好了' })]}
        stages={stages}
      />,
    )
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('我')
    expect(items[0]).toHaveTextContent('按钮改成粉色')
    expect(items[1]).toHaveTextContent('系统')
    expect(items[1]).toHaveTextContent('我改好了')
    // 反馈与运行卡片同一外框样式
    expect(items[0].firstElementChild).toHaveClass('rounded-xl', 'border', 'bg-card')
    expect(items[1].firstElementChild).toHaveClass('rounded-xl', 'border', 'bg-card')
  })

  it('系统反馈用成人话摘要，原始协议文本折叠在「查看系统原文」里', () => {
    const raw =
      '评审清单（报告 rev 1）还有未处置条目（阻断级）：run-1:1#R1。' +
      '在回执块 `addresses` 里逐条回应后才会进入下一阶段。' +
      '另有 6 条建议项（medium/low）只留痕，不拦推进。'
    render(
      <TaskActivity
        runs={[]}
        comments={[makeComment({ id: 'c-sys', author: 'system', text: raw })]}
        stages={stages}
      />,
    )
    const item = screen.getByRole('listitem')
    expect(item).toHaveTextContent('系统')
    expect(item).toHaveTextContent(
      '第 1 版评审还有 1 条阻断问题待处理，另有 6 条建议。处理完才能进入下一阶段。',
    )
    const summary = screen.getByText('查看系统原文')
    expect(summary.closest('details')).not.toHaveAttribute('open')
    expect(within(item).getByText(raw)).toBeInTheDocument()
  })

  it('人工评论即便长得像系统文案也原样展示，不做摘要', () => {
    const text = '阶段「实现」无法推进：本份评审下已跑满 2 轮补回执。'
    render(
      <TaskActivity
        runs={[]}
        comments={[makeComment({ id: 'c-owner', author: 'owner', text })]}
        stages={stages}
      />,
    )
    const item = screen.getByRole('listitem')
    expect(item).toHaveTextContent(text)
    expect(screen.queryByText('查看系统原文')).toBeNull()
  })

  it('同毫秒：反馈排在运行前（人工跳转留痕列在它触发的修复第 1 轮之前）', () => {
    // task.move 的留痕评论与它触发的第 1 轮 run 共用同一个 now；这串 id 恰好让旧实现
    // 按 id 兜底时把运行排到了反馈前面。
    const comment = makeComment({
      id: 'd06e2442-0f4e-4ad5-817b-702f6a45e67f',
      author: 'system',
      text: '人工跳转：「待办」→「修复」（自然去向：实现）。',
      createdAt: '2026-12-18T11:47:23.701Z',
    })
    const run = makeRun({
      id: '5f23b8f6-f2ff-4367-9989-9b39589c3fa8',
      createdAt: '2026-12-18T11:47:23.701Z',
      output: '第 1 轮产出',
    })
    kernel.setView('run.events', { runId: run.id }, [])
    render(<TaskActivity runs={[run]} comments={[comment]} stages={stages} />)

    const list = screen.getByRole('list', { name: '上下文' })
    const items = within(list).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('人工跳转：「待办」→「修复」（自然去向：实现）。')
    expect(items[1]).toHaveTextContent('第 1 轮')
  })

  it('运行与反馈按 createdAt 混排，空的日期字段不参与排序', () => {
    const early = makeRun({ id: 'r1', createdAt: '2026-11-03T00:00:00Z' })
    const late = makeRun({ id: 'r2', createdAt: '2026-11-03T00:20:00Z', status: 'failed' })
    render(
      <TaskActivity
        runs={[late, early]}
        comments={[makeComment({ id: 'c1', createdAt: '2026-11-03T00:10:00Z' })]}
        stages={stages}
      />,
    )
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('成功')
    expect(items[0]).toHaveTextContent('第 1 轮')
    expect(items[1]).toHaveTextContent('按钮改成粉色')
    expect(items[2]).toHaveTextContent('失败')
    expect(items[2]).toHaveTextContent('第 2 轮')
  })

  it('执行记录左侧不再放图标 / 头像列，本轮详情常驻显示', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [])
    render(<TaskActivity runs={[makeRun()]} comments={[makeComment()]} stages={stages} />)

    const list = screen.getByRole('list', { name: '上下文' })
    await within(list).findByText('第 1 轮')
    expect(within(list).queryByRole('button', { name: '详情' })).toBeNull()
    expect(within(list).getByLabelText('本轮详情')).toBeInTheDocument()
    expect(within(list).getAllByRole('listitem')[0].firstElementChild?.className).toContain(
      'rounded-xl',
    )
  })
})

describe('TaskActivity 判定证据（M49）', () => {
  it('有 checks 的运行把每一步摆出来：标签 / 退出码 / 对应验收', () => {
    const run = makeRun({
      status: 'failed',
      exitCode: 2,
      checks: [
        { cmd: '类型', exitCode: 0, acceptance: 1 },
        { cmd: '单测', exitCode: 2, acceptance: 2 },
      ],
    })
    render(<TaskActivity runs={[run]} comments={[]} stages={stages} />)

    const list = screen.getByRole('list', { name: '判定证据' })
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('类型')
    expect(items[0]).toHaveTextContent('退出码 0')
    expect(items[0]).toHaveTextContent('第 1 条验收')
    expect(items[1]).toHaveTextContent('单测')
    expect(items[1]).toHaveTextContent('退出码 2')
    expect(items[1]).toHaveTextContent('第 2 条验收')
  })

  it('没有证据的运行不渲染这块（普通执行阶段不占版面）', () => {
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)
    expect(screen.queryByRole('list', { name: '判定证据' })).toBeNull()
  })
})

describe('runOutcome 与闸门卡片', () => {
  const judge = { maxFails: null } as const
  const gateStage = (over: Partial<StageRef> = {}): StageRef => ({
    id: 'g',
    name: '跑检查',
    entryMode: 'script',
    judge,
    ...over,
  })
  const report = (over: Partial<ReviewReport> = {}): ReviewReport => ({
    id: `${over.runId ?? 'run1'}:1`,
    taskId: 't1',
    stageId: 'g',
    runId: 'run1',
    threadId: null,
    rev: 1,
    verdict: 'pass',
    checks: [],
    findings: [],
    artifact: null,
    createdAt: '2026-11-03T00:00:00Z',
    updatedAt: '2026-11-03T00:00:00Z',
    ...over,
  })

  it('非闸门或未完成按执行状态显示', () => {
    expect(runOutcome(makeRun({ status: 'failed' }), undefined)).toEqual({
      label: '失败',
      tone: 'danger',
      gate: false,
      verdict: null,
    })
    expect(runOutcome(makeRun({ status: 'running' }), gateStage())).toEqual({
      label: '运行中',
      tone: 'info',
      gate: false,
      verdict: null,
    })
    expect(
      runOutcome(makeRun({ status: 'succeeded' }), {
        id: 'g',
        name: '执行',
        entryMode: 'agent',
        judge: null,
      }),
    ).toEqual({ label: '成功', tone: 'success', gate: false, verdict: null })
    expect(runOutcome(makeRun({ status: 'cancelled' }), { id: 'g', name: '执行' })).toEqual({
      label: '已取消',
      tone: 'neutral',
      gate: false,
      verdict: null,
    })
  })

  it('脚本闸门按退出码、检查与验收覆盖判定通过 / 未通过 / 未判定', () => {
    expect(runOutcome(makeRun({ exitCode: null }), gateStage())).toEqual({
      label: '未判定',
      tone: 'neutral',
      gate: true,
      verdict: null,
    })
    expect(runOutcome(makeRun({ exitCode: 1 }), gateStage())).toEqual({
      label: '未通过',
      tone: 'danger',
      gate: true,
      verdict: 'fail',
    })
    expect(
      runOutcome(makeRun({ exitCode: 0, checks: [{ cmd: '单测', exitCode: 1 }] }), gateStage()),
    ).toEqual({ label: '未通过', tone: 'danger', gate: true, verdict: 'fail' })
    expect(runOutcome(makeRun({ exitCode: 0, checks: [] }), gateStage())).toEqual({
      label: '通过',
      tone: 'success',
      gate: true,
      verdict: 'pass',
    })
    expect(
      runOutcome(
        makeRun({ exitCode: 0, checks: [{ cmd: '单测', exitCode: 0, acceptance: 1 }] }),
        gateStage({ acceptance: ['第一项', '第二项'] }),
      ),
    ).toEqual({ label: '未判定', tone: 'neutral', gate: true, verdict: null })
    expect(
      runOutcome(
        makeRun({
          exitCode: 0,
          checks: [
            { cmd: '单测', exitCode: 0, acceptance: 1 },
            { cmd: '构建', exitCode: 0, acceptance: 2 },
          ],
        }),
        gateStage({ acceptance: ['第一项', '第二项'] }),
      ),
    ).toEqual({ label: '通过', tone: 'success', gate: true, verdict: 'pass' })
  })

  it('智能体闸门按对应 run 的评审 verdict 判定', () => {
    const stage = gateStage({ entryMode: 'agent' })
    expect(runOutcome(makeRun(), stage, [])).toEqual({
      label: '未判定',
      tone: 'neutral',
      gate: true,
      verdict: null,
    })
    expect(runOutcome(makeRun(), stage, [report({ verdict: null })])).toEqual({
      label: '未判定',
      tone: 'neutral',
      gate: true,
      verdict: null,
    })
    expect(runOutcome(makeRun(), stage, [report({ verdict: 'pass' })])).toEqual({
      label: '通过',
      tone: 'success',
      gate: true,
      verdict: 'pass',
    })
    expect(runOutcome(makeRun(), stage, [report({ verdict: 'fail' })])).toEqual({
      label: '未通过',
      tone: 'danger',
      gate: true,
      verdict: 'fail',
    })
    // 别的 run 的报告不算到本轮
    expect(runOutcome(makeRun(), stage, [report({ runId: 'other', verdict: 'pass' })])).toEqual({
      label: '未判定',
      tone: 'neutral',
      gate: true,
      verdict: null,
    })
  })

  it('闸门未通过卡片显示「未通过」与退回目标阶段，不显示「成功」', async () => {
    const checkStage = gateStage({ id: 's-check', name: '跑检查' })
    const writeStage: StageRef = {
      id: 's-write',
      name: '写代码',
      entryMode: 'agent',
      judge: null,
    }
    const failed = makeRun({
      id: 'run-check',
      stageId: 's-check',
      createdAt: '2026-11-03T00:00:00Z',
      exitCode: 1,
      checks: [{ cmd: '快速自测', exitCode: 1 }],
      output: '测试失败',
    })
    const fixed = makeRun({
      id: 'run-fix',
      stageId: 's-write',
      createdAt: '2026-11-03T00:10:00Z',
      output: '修好了',
    })
    kernel.setView('run.events', { runId: failed.id }, [])
    kernel.setView('run.events', { runId: fixed.id }, [])
    kernel.setView('run.approvals', { runId: failed.id }, [])
    kernel.setView('run.approvals', { runId: fixed.id }, [])
    render(
      <TaskActivity
        runs={[fixed, failed]}
        comments={[]}
        stages={[writeStage, checkStage]}
        reports={[]}
      />,
    )

    const list = screen.getByRole('list', { name: '上下文' })
    expect(await within(list).findByText('修好了')).toBeInTheDocument()
    const cards = within(list).getAllByRole('listitem')
    expect(cards[0]).toHaveTextContent('跑检查')
    expect(cards[0]).toHaveTextContent('未通过')
    expect(cards[0]).toHaveTextContent('已退回 写代码')
    expect(cards[0]).not.toHaveTextContent('成功')
    expect(cards[1]).toHaveTextContent('成功')
    expect(cards[1]).not.toHaveTextContent('已退回')
  })

  it('闸门通过卡片显示「通过」；下一轮仍在同阶段时不标退回', async () => {
    const checkStage = gateStage({ id: 's-check', name: '跑检查' })
    const failed = makeRun({
      id: 'run-a',
      stageId: 's-check',
      createdAt: '2026-11-03T00:00:00Z',
      exitCode: 1,
      output: '失败',
    })
    const passed = makeRun({
      id: 'run-b',
      stageId: 's-check',
      createdAt: '2026-11-03T00:10:00Z',
      exitCode: 0,
      checks: [{ cmd: '快速自测', exitCode: 0 }],
      output: '本轮产出通过',
    })
    kernel.setView('run.events', { runId: failed.id }, [])
    kernel.setView('run.events', { runId: passed.id }, [])
    kernel.setView('run.approvals', { runId: failed.id }, [])
    kernel.setView('run.approvals', { runId: passed.id }, [])
    render(
      <TaskActivity runs={[failed, passed]} comments={[]} stages={[checkStage]} reports={[]} />,
    )

    const list = screen.getByRole('list', { name: '上下文' })
    expect(await within(list).findByText('本轮产出通过')).toBeInTheDocument()
    const cards = within(list).getAllByRole('listitem')
    expect(cards[0]).toHaveTextContent('未通过')
    expect(cards[0]).not.toHaveTextContent('已退回')
    expect(cards[1]).toHaveTextContent('通过')
  })

  it('最新一轮是失败的闸门时，按任务当前阶段标出退回目标', () => {
    const checkStage = gateStage({ id: 's-check', name: '跑检查' })
    const writeStage: StageRef = { id: 's-write', name: '写代码', entryMode: 'agent', judge: null }
    const run = makeRun({ id: 'run-gate', stageId: 's-check', exitCode: 1, output: '失败' })
    kernel.setView('run.events', { runId: run.id }, [])
    kernel.setView('run.approvals', { runId: run.id }, [])
    const view = render(
      <TaskActivity
        runs={[run]}
        comments={[]}
        stages={[writeStage, checkStage]}
        reports={[]}
        currentStageId={null}
      />,
    )
    const list = screen.getByRole('list', { name: '上下文' })
    expect(within(list).getByRole('listitem')).not.toHaveTextContent('已退回')
    expect(within(list).getByRole('listitem')).toHaveTextContent('未通过')

    view.rerender(
      <TaskActivity
        runs={[run]}
        comments={[]}
        stages={[writeStage, checkStage]}
        reports={[]}
        currentStageId="s-check"
      />,
    )
    expect(within(list).getByRole('listitem')).not.toHaveTextContent('已退回')

    view.rerender(
      <TaskActivity
        runs={[run]}
        comments={[]}
        stages={[writeStage, checkStage]}
        reports={[]}
        currentStageId="s-write"
      />,
    )
    const card = within(list).getByRole('listitem')
    expect(card).toHaveTextContent('未通过')
    expect(card).toHaveTextContent('已退回 写代码')
  })

  it('智能体闸门通过评审报告接入卡片结论', async () => {
    const reviewStage: StageRef = {
      id: 's-review',
      name: '审代码',
      entryMode: 'agent',
      judge: { maxFails: 2 },
    }
    const reviewRun = makeRun({ id: 'run-review', stageId: 's-review', output: '评审完成' })
    kernel.setView('run.events', { runId: reviewRun.id }, [])
    kernel.setView('run.approvals', { runId: reviewRun.id }, [])
    render(
      <TaskActivity
        runs={[reviewRun]}
        comments={[]}
        stages={[reviewStage]}
        reports={[report({ runId: reviewRun.id, stageId: 's-review', verdict: 'fail' })]}
      />,
    )
    const list = screen.getByRole('list', { name: '上下文' })
    expect(await within(list).findByText('未通过')).toBeInTheDocument()
    expect(within(list).getByRole('listitem')).not.toHaveTextContent('成功')
  })
})

describe('TaskActivity 智能体正文 Markdown 渲染', () => {
  const body = [
    '## 结论',
    '',
    '**通过**，可以合并',
    '',
    '- 第一步',
    '- 第二步',
    '',
    '### 明细',
    '',
    '| 项 | 结果 |',
    '| --- | --- |',
    '| 门禁 | 全绿 |',
  ].join('\n')

  it('智能体轮次：缩略摘要与展开全文都按 Markdown 渲染', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [text(1, body)])
    render(<TaskActivity runs={[makeRun({ agentId: 'a1' })]} comments={[]} stages={stages} />)

    expect(await screen.findByRole('heading', { level: 2, name: '结论' })).toBeVisible()
    expect(screen.getByText('通过').tagName).toBe('STRONG')
    expect(document.querySelectorAll('ul > li')).toHaveLength(2)
    expect(screen.queryByRole('table')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /展开全部/ }))
    expect(screen.getByRole('heading', { level: 3, name: '明细' })).toBeVisible()
    expect(screen.getByRole('table')).toBeVisible()
    expect(screen.getByRole('cell', { name: '全绿' })).toBeVisible()
  })

  it('脚本轮次正文保持纯文本，不解析 Markdown 结构', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [text(1, '## 不是标题\n\n- 不是列表')])
    render(<TaskActivity runs={[makeRun({ agentId: null })]} comments={[]} stages={stages} />)

    expect(await screen.findByText(/## 不是标题/)).toBeVisible()
    expect(screen.queryByRole('heading', { name: '不是标题' })).toBeNull()
    expect(document.querySelector('ul')).toBeNull()
  })

  it('无事件回落 output：智能体轮次按 Markdown，脚本轮次仍是 pre 原文', async () => {
    kernel.setView('run.events', { runId: 'run-a' }, [])
    kernel.setView('run.events', { runId: 'run-b' }, [])
    render(
      <TaskActivity
        runs={[
          makeRun({ id: 'run-a', agentId: 'a1', output: '## 验收通过' }),
          makeRun({
            id: 'run-b',
            agentId: null,
            output: '## 脚本原文',
            createdAt: '2026-11-03T00:10:00Z',
          }),
        ]}
        comments={[]}
        stages={stages}
      />,
    )

    const scriptOutput = screen.getByText(/## 脚本原文/).closest('pre')
    expect(scriptOutput).not.toBeNull()
    expect(scriptOutput).toHaveClass(
      'mt-2',
      'max-h-40',
      'overflow-auto',
      'rounded-lg',
      'bg-muted',
      'p-2.5',
    )
    // 智能体轮（第 1 轮）早于脚本轮，默认折叠；展开后按 Markdown 渲染
    expect(screen.queryByRole('heading', { level: 2, name: '验收通过' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开第 1 轮' }))
    const agentHeading = await screen.findByRole('heading', { level: 2, name: '验收通过' })
    expect(agentHeading).toBeVisible()
    expect(agentHeading.parentElement?.parentElement).toHaveClass(
      'mt-2',
      'max-h-40',
      'overflow-auto',
      'rounded-lg',
      'bg-muted',
      'p-2.5',
    )
  })

  it('同一轮夹着没有正文的 text 事件：展开后按空文本处理，不崩也不露 undefined', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [
      { seq: 1, type: 'text', text: '正文' },
      { seq: 2, type: 'text' },
      { seq: 3, type: 'thinking', text: '思考' },
    ])
    render(<TaskActivity runs={[makeRun({ agentId: 'a1' })]} comments={[]} stages={stages} />)

    fireEvent.click(await screen.findByRole('button', { name: /展开全部/ }))
    expect(screen.getByText('正文')).toBeVisible()
    expect(screen.queryByText(/undefined/)).toBeNull()
  })
})

describe('TaskActivity 超长连续内容换行', () => {
  const longFilename = `${'a'.repeat(160)}.ts`

  it('思考过程里的超长文件名可任意断行，保留换行与斜体样式', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [
      { seq: 1, type: 'thinking', text: `检查文件 ${longFilename} 的内容` },
    ])
    render(<TaskActivity runs={[makeRun()]} comments={[]} stages={stages} />)

    fireEvent.click(await screen.findByText(/过程 · 1 条/))
    const thinking = screen.getByText(`检查文件 ${longFilename} 的内容`)
    expect(thinking).toHaveClass('wrap-anywhere')
    expect(thinking).toHaveClass('whitespace-pre-wrap')
    expect(thinking).toHaveClass('italic')
  })

  it('工具调用 / 工具结果与纯文本正文里的超长路径同样可断行', async () => {
    kernel.setView('run.events', { runId: 'run1' }, [
      { seq: 1, type: 'text', text: `读取 ${longFilename}` },
      { seq: 2, type: 'tool_call', tool: 'read', input: longFilename },
      { seq: 3, type: 'tool_result', tool: 'read', output: longFilename },
    ])
    render(<TaskActivity runs={[makeRun({ agentId: null })]} comments={[]} stages={stages} />)

    expect(await screen.findByText(`读取 ${longFilename}`)).toHaveClass('wrap-anywhere')
    fireEvent.click(screen.getByRole('button', { name: /展开全部/ }))
    fireEvent.click(screen.getByText(/过程 · 2 条/))
    expect(screen.getByText(/^工具调用：read · a{100,}…$/)).toHaveClass('wrap-anywhere')
    expect(screen.getByText(/^工具结果：read · a{100,}…$/)).toHaveClass('wrap-anywhere')
  })
})
