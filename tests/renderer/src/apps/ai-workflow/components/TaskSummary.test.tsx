import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Run } from '@workbench/protocol/entities'
import type { ReviewFinding, ReviewReport } from '@workbench/protocol/review'
import { TaskSummary } from '@workbench/client-app-ai-workflow/components/TaskSummary'
import type { StageRef } from '@workbench/client-app-ai-workflow/components/TaskActivity'

const at = '2026-11-10T00:00:00.000Z'

const baseRun: Run = {
  id: 'run1',
  taskId: 't1',
  stageId: 's-agent',
  agentId: 'a1',
  runtimeId: 'r1',
  status: 'succeeded',
  prompt: 'p',
  output: 'ok',
  error: null,
  errorCode: null,
  exitCode: 0,
  sessionId: null,
  usage: null,
  durationMs: null,
  access: 'edit',
  startedAt: 't',
  endedAt: 't',
  createdAt: 't',
  cwd: 'D:/work/app',
  deliverables: null,
}

const finding = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({
  id: 'r1:1#R1',
  key: 'R1',
  severity: 'blocker',
  location: 'src/a.ts:1',
  claim: '问题',
  evidence: '证据',
  requiredAction: '动作',
  status: 'open',
  note: null,
  addressedByRunId: null,
  updatedAt: at,
  ...over,
})

const report = (over: Partial<ReviewReport> = {}): ReviewReport => ({
  id: 'run1:1',
  taskId: 't1',
  stageId: 's-agent',
  runId: 'run1',
  threadId: null,
  rev: 1,
  verdict: 'pass',
  checks: [],
  findings: [],
  artifact: null,
  createdAt: at,
  updatedAt: at,
  ...over,
})

const stages: StageRef[] = [
  { id: 's-agent', name: '实现', entryMode: 'agent', judge: null },
  { id: 's-gate', name: '验收', entryMode: 'agent', judge: { maxFails: 3 } },
  { id: 's-script', name: '脚本验收', entryMode: 'script', judge: { maxFails: 2 }, acceptance: [] },
]

const renderSummary = (
  runs: Run[],
  reports: ReviewReport[] = [],
  flags: { executing?: boolean; waitingUser?: boolean } = {},
): HTMLElement => {
  render(
    <TaskSummary
      runs={runs}
      reports={reports}
      stages={stages}
      executing={flags.executing ?? false}
      waitingUser={flags.waitingUser ?? false}
    />,
  )
  return screen.getByRole('region', { name: '任务摘要' })
}

describe('TaskSummary：最近一轮与评审结论', () => {
  it('非闸门轮次：按执行状态给徽标，评审结论单独展示', () => {
    const summary = renderSummary([{ ...baseRun, status: 'failed' }], [report({ verdict: 'fail' })])
    expect(summary).toHaveTextContent('失败')
    expect(summary).toHaveTextContent('评审结论')
    expect(summary).toHaveTextContent('未通过')
  })

  it('闸门轮与同轮同判定的报告：合并成一个「评审通过」，不再重复评审结论', () => {
    const summary = renderSummary(
      [{ ...baseRun, stageId: 's-gate' }],
      [report({ stageId: 's-gate', verdict: 'pass' })],
    )
    expect(summary).toHaveTextContent('评审通过')
    expect(summary).not.toHaveTextContent('评审结论')
    expect(summary.textContent?.match(/通过/g)).toHaveLength(1)
  })

  it('闸门轮未通过且仍有待处理阻断项：保留评审结论区，只列待处理，不再重复未通过', () => {
    const summary = renderSummary(
      [{ ...baseRun, stageId: 's-gate' }],
      [
        report({
          stageId: 's-gate',
          verdict: 'fail',
          findings: [
            finding(),
            finding({ id: 'r1:1#R2', key: 'R2', severity: 'low' }),
            finding({ id: 'r1:1#R3', key: 'R3', status: 'addressed' }),
          ],
        }),
      ],
    )
    expect(summary).toHaveTextContent('评审未通过')
    expect(summary).toHaveTextContent('评审结论')
    expect(summary).toHaveTextContent('待处理 1')
    expect(summary.textContent?.match(/未通过/g)).toHaveLength(1)
  })

  it('闸门轮没有匹配报告：徽标给「评审未判定」，已有报告仍单独展示', () => {
    const summary = renderSummary(
      [{ ...baseRun, stageId: 's-gate' }],
      [report({ id: 'old:1', runId: 'old', stageId: 's-gate', verdict: 'pass' })],
    )
    expect(summary).toHaveTextContent('评审未判定')
    expect(summary).toHaveTextContent('评审结论')
    expect(summary).toHaveTextContent('通过')
  })

  it('脚本闸门轮通过且没有报告：只显示「评审通过」', () => {
    const summary = renderSummary([{ ...baseRun, stageId: 's-script' }])
    expect(summary).toHaveTextContent('评审通过')
    expect(summary).not.toHaveTextContent('评审结论')
  })

  it('脚本闸门轮通过但最新报告来自别的轮次：不当作重复，照常展示评审结论', () => {
    const summary = renderSummary(
      [{ ...baseRun, stageId: 's-script' }],
      [report({ id: 'old:1', runId: 'old', stageId: 's-script', verdict: 'pass' })],
    )
    expect(summary).toHaveTextContent('评审通过')
    expect(summary).toHaveTextContent('评审结论')
  })

  it('脚本闸门轮通过但最新报告判定不同：不当作重复，照常展示评审结论', () => {
    const summary = renderSummary(
      [{ ...baseRun, stageId: 's-script' }],
      [report({ id: 'run1:1', runId: 'run1', stageId: 's-script', verdict: 'fail' })],
    )
    expect(summary).toHaveTextContent('评审通过')
    expect(summary).toHaveTextContent('评审结论')
    expect(summary).toHaveTextContent('未通过')
  })

  it('还没有执行记录但有报告：只展示评审结论', () => {
    const summary = renderSummary([], [report({ verdict: 'fail' })])
    expect(summary).toHaveTextContent('还没有执行记录')
    expect(summary).toHaveTextContent('评审结论')
    expect(summary).toHaveTextContent('未通过')
  })

  it('还没有执行记录也没有报告：只给空态文案', () => {
    const summary = renderSummary([], [])
    expect(summary).toHaveTextContent('还没有执行记录')
    expect(summary).not.toHaveTextContent('评审结论')
  })
})
