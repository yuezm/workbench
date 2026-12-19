import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { WorkflowStage } from '@workbench/protocol/entities'
import { StageRail } from '@workbench/client-app-ai-workflow/components/StageRail'

function stage(
  id: string,
  name: string,
  position: number,
  entryMode: WorkflowStage['entryMode'],
  builtin?: WorkflowStage['builtin'],
): WorkflowStage {
  return {
    id,
    workflowId: 'w1',
    name,
    position,
    entryMode,
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
    builtin: builtin ?? null,
  }
}

function workflowStages(): WorkflowStage[] {
  return [
    stage('s0', '待办', 0, 'none', 'todo'),
    stage('s1', '设计', 1, 'agent'),
    stage('s2', '验收', 2, 'user'),
    stage('s3', '已阻塞', 3, 'none', 'blocked'),
    stage('s4', '已完成', 4, 'none', 'done'),
    stage('s5', '已取消', 5, 'none', 'cancelled'),
  ]
}

describe('StageRail', () => {
  it('走过的打勾、当前高亮、其余空心；已阻塞 / 已取消不在当前时不出现', () => {
    render(<StageRail stages={workflowStages()} currentStageId="s2" />)

    const rail = screen.getByRole('list', { name: '流程进度' })
    expect(within(rail).getAllByRole('listitem')).toHaveLength(4)
    expect(within(rail).getByText('待办')).toBeInTheDocument()
    expect(within(rail).getByText('设计')).toBeInTheDocument()
    expect(within(rail).getByText('验收')).toBeInTheDocument()
    expect(within(rail).getByText('已完成')).toBeInTheDocument()
    expect(within(rail).queryByText('已阻塞')).toBeNull()
    expect(within(rail).queryByText('已取消')).toBeNull()
    expect(within(rail).getByText('验收').closest('li')).toHaveAttribute('aria-current', 'step')
  })

  it('当前停在「已阻塞」：该阶段在轨道里高亮', () => {
    render(<StageRail stages={workflowStages()} currentStageId="s3" />)

    expect(screen.getByText('已阻塞').closest('li')).toHaveAttribute('aria-current', 'step')
    expect(screen.queryByText('已取消')).toBeNull()
  })

  it('当前停在「已取消」：该阶段在轨道里高亮', () => {
    render(<StageRail stages={workflowStages()} currentStageId="s5" />)

    expect(screen.getByText('已取消').closest('li')).toHaveAttribute('aria-current', 'step')
    expect(screen.queryByText('已阻塞')).toBeNull()
  })

  it('当前阶段不在阶段表里：不标 current 也不崩', () => {
    render(<StageRail stages={workflowStages()} currentStageId="s-missing" />)

    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(screen.getByText('待办').closest('li')).not.toHaveAttribute('aria-current')
  })
})
