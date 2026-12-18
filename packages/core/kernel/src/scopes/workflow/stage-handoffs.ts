/** 触发条件分执行、业务、人工三轴；判定阶段无 done，跑完却没结论不构成去向。 */
import type {
  GateVerdict,
  RunStatus,
  StageHandoff,
  StageHandoffGuard,
  StageHandoffThreadPolicy,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { Id, View } from '../../core/types'

/** 一次「离开阶段」的信号：run 终态，或人工动作。 */
export interface HandoffSignal {
  kind: 'run' | 'manual'
  /** kind='run' 时的终态 */
  status?: RunStatus
  verdict?: GateVerdict
  /** 闸门预算耗尽后按通过放行*/
  gateExhausted?: boolean
  toPosition?: number | null
}

/** 派单目标：目标工作流 + 落地阶段 + 话题策略。 */
export interface HandoffTarget {
  workflowId: Id
  stageId: Id
  thread: StageHandoffThreadPolicy
}

/** 工作流下的阶段，按 position 升序（与投影唯一约束一致）。 */
export function stagesOfWorkflow(view: View, workflowId: Id): WorkflowStage[] {
  const stages: WorkflowStage[] = []
  for (const stage of view.stages.values()) {
    if (stage.workflowId === workflowId) stages.push(stage)
  }
  return stages.sort((left, right) => left.position - right.position)
}

/** 取消不派单（任务仍在进行可能再拖走）；判定阶段无结论停在闸门等人也不算离开。 */
export function handoffGuardOf(
  stage: Pick<WorkflowStage, 'judge'>,
  signal: HandoffSignal,
): StageHandoffGuard | null {
  if (signal.kind === 'manual') return 'manual'
  if (signal.status === 'cancelled') return null
  if (signal.status !== 'succeeded') return 'errored'
  const gated = stage.judge !== null && stage.judge !== undefined
  if (!gated) return 'done'
  if (signal.gateExhausted === true) return 'passed'
  if (signal.verdict === 'pass') return 'passed'
  if (signal.verdict === 'fail') return 'failed'
  return null
}

export function handoffTargetsOf(
  view: View,
  sourceWorkflowId: Id,
  stage: Pick<WorkflowStage, 'handoffs'>,
  guard: StageHandoffGuard | null,
  options?: { forward?: boolean },
): HandoffTarget[] {
  const forward = options?.forward ?? true
  const out: HandoffTarget[] = []
  for (const handoff of stage.handoffs) {
    if (handoff.on !== guard) continue
    // 只对人工拖动拦「往回拖」：自动流转的向前与否由去向决定，不由位置猜
    if (guard === 'manual' && !forward && handoff.forwardOnly !== false) continue
    if (handoff.workflowId === sourceWorkflowId) continue
    const workflow = view.workflows.get(handoff.workflowId)
    if (workflow === undefined) continue
    const stages = stagesOfWorkflow(view, workflow.id)
    if (handoff.stageId === null) {
      const first = stages[0]
      if (first !== undefined) {
        out.push({
          workflowId: workflow.id,
          stageId: first.id,
          thread: handoffThreadOf(handoff),
        })
      }
      continue
    }
    const target = stages.find((candidate) => candidate.id === handoff.stageId)
    if (target !== undefined) {
      out.push({ workflowId: workflow.id, stageId: target.id, thread: handoffThreadOf(handoff) })
    }
  }
  return out
}

/** 话题缺省 inherit，避免一条需求被切成多话题；归一仅在此收口，供事实、深比较与投影共用。 */
export function handoffThreadOf(handoff: Pick<StageHandoff, 'thread'>): StageHandoffThreadPolicy {
  return handoff.thread ?? 'inherit'
}

export function normalizeHandoffs(handoffs: readonly StageHandoff[]): StageHandoff[] {
  return handoffs.map((handoff) => ({ ...handoff, thread: handoffThreadOf(handoff) }))
}

export function legacyHandoffs(stage: {
  judge?: { maxFails: number | null } | null
  gate?: { maxFails: number } | null
  handoffWorkflowId?: string | null
  handoffStageId?: string | null
}): StageHandoff[] {
  const workflowId = stage.handoffWorkflowId ?? null
  if (workflowId === null) return []
  const stageId = stage.handoffStageId ?? null
  const auto: StageHandoffGuard =
    stage.judge !== undefined
      ? stage.judge === null
        ? 'done'
        : 'passed'
      : stage.gate != null
        ? 'passed'
        : 'done'
  return [
    { on: auto, workflowId, stageId },
    { on: 'manual', workflowId, stageId, forwardOnly: true },
  ]
}

/** 派单数组的深比较（保存前判断是否要落 `stage.updated`）。 */
export function sameHandoffs(
  a: readonly StageHandoff[] | null | undefined,
  b: readonly StageHandoff[] | null | undefined,
): boolean {
  const left = a ?? []
  const right = b ?? []
  if (left.length !== right.length) return false
  return left.every((item, index) => {
    const other = right[index]
    return (
      other !== undefined &&
      item.on === other.on &&
      item.workflowId === other.workflowId &&
      item.stageId === other.stageId &&
      (item.forwardOnly ?? true) === (other.forwardOnly ?? true) &&
      handoffThreadOf(item) === handoffThreadOf(other)
    )
  })
}
