import type {
  GateVerdict,
  JudgeConfig,
  StageExitGuard,
  StageExits,
  StagePrimary,
  Task,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import type { Iso } from '../../core/types'
import { firstEnterableStage, taskTier } from './tier'

/** 进入某阶段后需要执行的效果（由 runner / UI 实际落地）。 */
export type StageEffect =
  { type: 'createRun'; stageId: string; agentId: string } | { type: 'waitUser' } | { type: 'none' }

/** verdict 只对判定阶段有意义：run 成功表示执行器跑完，缺 verdict 表示没结论，任务原地等人。 */
export type StageEvent =
  | { type: 'RUN_SUCCEEDED'; runId: string; verdict?: GateVerdict }
  | { type: 'RUN_FAILED'; runId: string }

/** 流转结果；`gateExhausted` 供调用方打「闸门放行」留痕。 */
export interface MoveResult {
  task: Task
  effects: StageEffect[]
  /** 判定预算耗尽后按配置放行：本次是 fail 但走了通过分支 */
  gateExhausted?: boolean
  /** 出口 `close`：本单结束并顺手归档（只写 `archivedAt`） */
  archive?: boolean
  /** 缺省失败去向进入内置「已阻塞」时的触发键；命令层据此补系统评论与停机卡 */
  failureDefault?: 'errored' | 'failed'
}

/** 读取某阶段「进入时」应产生的效果。 */
export function entryEffects(stage: WorkflowStage): StageEffect[] {
  switch (stage.entryMode) {
    case 'agent':
      return stage.agentId ? [{ type: 'createRun', stageId: stage.id, agentId: stage.agentId }] : []
    case 'user':
      return [{ type: 'waitUser' }]
    default:
      return [{ type: 'none' }]
  }
}

function indexOfStage(workflow: WorkflowWithStages, stage: WorkflowStage): number {
  return workflow.stages.findIndex((s) => s.id === stage.id)
}

/** 默认只沿自行添加的进行中阶段向前，跳过内置已阻塞；之后落到已完成。 */
export function resolveNextStage(
  stage: WorkflowStage,
  workflow: WorkflowWithStages,
): WorkflowStage | null {
  // 显式配了「完成后进入」就按它；缺省才按顺序推
  const explicit = stage.exits.done
  if (explicit?.do === 'goto') {
    return workflow.stages.find((s) => s.id === explicit.stageId) ?? null
  }
  const idx = indexOfStage(workflow, stage)
  if (idx < 0) return null
  const rest = workflow.stages.slice(idx + 1)
  return rest.find((s) => s.builtin == null) ?? rest.find((s) => s.builtin === 'done') ?? null
}

function blockedStageOf(stages: readonly WorkflowStage[]): WorkflowStage | undefined {
  return stages.find((stage) => stage.builtin === 'blocked')
}

/** 自建阶段的失败缺省去向是内置「已阻塞」；内置阶段与缺该内置阶段的老数据保持原地等待。 */
function defaultFailureExit(stage: WorkflowStage, stages: readonly WorkflowStage[]): StagePrimary {
  if (stage.builtin != null) return { do: 'await' }
  const blocked = blockedStageOf(stages)
  return blocked === undefined ? { do: 'await' } : { do: 'goto', stageId: blocked.id }
}

export function completeExits(stages: readonly WorkflowStage[]): WorkflowStage[] {
  return stages.map((stage, index) => {
    if (stage.builtin === 'done' || stage.builtin === 'cancelled') {
      return { ...stage, exits: {} }
    }
    const rest = stages.slice(index + 1)
    const failure = defaultFailureExit(stage, stages)
    const next =
      rest.find((s) => s.builtin == null) ?? rest.find((s) => s.builtin === 'done') ?? null
    const fallback: StagePrimary =
      next === null ? { do: 'close' } : { do: 'goto', stageId: next.id }
    const exits: StageExits = { ...stage.exits }
    exits.done = exits.done ?? fallback
    exits.errored = exits.errored ?? failure
    if (stage.judge === null) {
      delete exits.passed
      delete exits.failed
    } else {
      exits.passed = exits.passed ?? fallback
      exits.failed = exits.failed ?? failure
    }
    return { ...stage, exits }
  })
}

/** 读某道闸门当前的连续未通过次数（缺省 0）。 */
export function gateFailsAt(task: Pick<Task, 'gateFailsByStage'>, stageId: string): number {
  return task.gateFailsByStage?.[stageId] ?? 0
}

/** 把某道闸门的计数设为 `count`（`<=0` 表示删掉该项，不留 0 残项）。 */
function withGateFails(task: Task, stageId: string, count: number): Task {
  const next: Record<string, number> = { ...(task.gateFailsByStage ?? {}) }
  if (count <= 0) delete next[stageId]
  else next[stageId] = count
  return { ...task, gateFailsByStage: next }
}

/** 清空某道闸门的计数（该闸门通过 / 预算耗尽放行时）。 */
function clearGateFails(task: Task, stageId: string): Task {
  return withGateFails(task, stageId, 0)
}

/** 清空全部闸门计数（人工拖拽落位 / 工单结束）。 */
function clearAllGateFails(task: Task): Task {
  return { ...task, gateFailsByStage: {} }
}

/** 进入阶段不重置按闸门分记的预算，使打回修复后各闸门计数保留；仅通过、耗尽或人工操作清除。 */
export function enterStage(
  task: Task,
  stage: WorkflowStage,
  _workflow: WorkflowWithStages,
): { task: Task; effects: StageEffect[] } {
  return {
    task: { ...task, currentStageId: stage.id },
    effects: entryEffects(stage),
  }
}

/** goto 目标缺失则零流转；目标被档位过滤时沿 position 后移找可进入阶段，避免快档任务走不完。 */
export function applyExit(
  task: Task,
  exit: StagePrimary,
  workflow: WorkflowWithStages,
): MoveResult {
  switch (exit.do) {
    case 'goto': {
      const target = firstEnterableStage(workflow, exit.stageId, taskTier(task))
      // 目标不存在（脏投影）或就是当前阶段（旧数据里可能存过自指 goto）：不猜去向，原地停住。
      // 保存时 `validateStageSet` 已拦自指，这里只兜历史数据。
      if (!target || target.id === task.currentStageId) return { task, effects: [] }
      return enterStage(task, target, workflow)
    }
    case 'await':
      return { task, effects: [] }
    case 'close':
      return { task: clearAllGateFails(task), effects: [], archive: true }
  }
}

/** 执行器崩了不消耗判定预算；闸门预算按阶段分别记，仅当前闸门 pass/fail 改动自身计数。 */
export function moveTask(task: Task, event: StageEvent, workflow: WorkflowWithStages): MoveResult {
  const current = workflow.stages.find((s) => s.id === task.currentStageId)
  if (!current) {
    return { task, effects: [] }
  }
  // 缺失的出口按顺序补（老行 / 刚加的阶段）：`completeExits` 是唯一一份缺省规则
  const currentExits = completeExits(workflow.stages).find((s) => s.id === current.id)?.exits ?? {}
  const blocked = blockedStageOf(workflow.stages)

  const follow = (nextTask: Task, guard: StageExitGuard): MoveResult => {
    const exit = currentExits[guard]
    if (exit === undefined) return { task: nextTask, effects: [] }
    const failureGuard = guard === 'errored' || guard === 'failed' ? guard : null
    const defaultFailure =
      failureGuard !== null &&
      current.builtin == null &&
      current.exits[failureGuard] === undefined &&
      blocked !== undefined
    if (!defaultFailure) return applyExit(nextTask, exit, workflow)
    return {
      ...applyExit(clearAllGateFails(nextTask), exit, workflow),
      failureDefault: failureGuard,
    }
  }

  switch (event.type) {
    case 'RUN_SUCCEEDED': {
      // 非闸门阶段完成：预算原样带着（按闸门的 map 在 enterStage 里保留），整链重跑靠这个
      if (current.judge === null) return follow(task, 'done')
      const verdict = event.verdict
      // 没给结论：既不白过也不烧预算，任务留在判定阶段等人（看板上可见）
      if (verdict === undefined) return { task, effects: [] }
      if (verdict === 'pass') return follow(clearGateFails(task, current.id), 'passed')

      const fails = gateFailsAt(task, current.id) + 1
      const maxFails = current.judge.maxFails
      if (maxFails !== null && fails >= maxFails) {
        // 预算耗尽：按配置放行并清零全部闸门计数，避免降级后下游/后续评审沿用旧计数再静默放行；
        // 调用方据 gateExhausted 打 `gate:degraded` 留痕。
        return { ...follow(clearAllGateFails(task), 'passed'), gateExhausted: true }
      }
      // 没有护栏（maxFails=null）时永远走 failed 那一侧
      return follow(withGateFails(task, current.id, fails), 'failed')
    }
    case 'RUN_FAILED':
      // 执行出错不消耗判定预算：崩了不等于业务上没过
      return follow(task, 'errored')
  }
}

/** 人工拖拽直接落目标阶段、不套出口表；落点视为重新开始并清零预算。 */
export function moveTaskToStage(
  task: Task,
  stageId: string,
  workflow: WorkflowWithStages,
): { task: Task; effects: StageEffect[] } {
  const target = workflow.stages.find((s) => s.id === stageId)
  if (!target || target.id === task.currentStageId) {
    return { task, effects: [] }
  }
  return enterStage(clearAllGateFails(task), target, workflow)
}

/** 归档只写时刻、可逆且无业务后果；是否完成由阶段语义表达。 */
export function archiveTask(task: Task, now: Iso): Task {
  return { ...task, archivedAt: now }
}

/** 老事实的判定者（gate → judge）：只保留护栏，去向在出口表。 */
export function legacyJudge(stage: {
  judge?: JudgeConfig | null
  gate?: { maxFails: number } | null
}): JudgeConfig | null {
  if (stage.judge !== undefined) return stage.judge ?? null
  return stage.gate === undefined || stage.gate === null ? null : { maxFails: stage.gate.maxFails }
}

export function legacyExits(stage: {
  exits?: StageExits
  gate?: { onPassStageId: string | null; onFailStageId: string | null } | null
  onCompleteStageId?: string | null
  onRejectStageId?: string | null
}): StageExits {
  // `retry` 已删除——老事实 / 旧库里的「原地重跑」归一成「停在这里等人」，
  // 由人决定改配去向还是手动再跑（不猜用户想改成哪个阶段）。
  if (stage.exits !== undefined) return withoutRetry(stage.exits ?? {})
  const exits: StageExits = {}
  const complete = stage.onCompleteStageId ?? null
  if (complete !== null) exits.done = { do: 'goto', stageId: complete }
  const reject = stage.onRejectStageId ?? null
  if (reject !== null) exits.errored = { do: 'goto', stageId: reject }
  const gate = stage.gate ?? null
  if (gate !== null) {
    if (gate.onPassStageId !== null) exits.passed = { do: 'goto', stageId: gate.onPassStageId }
    if (gate.onFailStageId !== null) exits.failed = { do: 'goto', stageId: gate.onFailStageId }
  }
  return exits
}

/** 老事实的 retry 出口保守归一为 await，避免重建后 UI 读成未知去向；不替用户猜目标。 */
function withoutRetry(exits: StageExits): StageExits {
  const result: StageExits = {}
  for (const [guard, exit] of Object.entries(exits) as Array<[StageExitGuard, unknown]>) {
    if (exit === null || exit === undefined) continue
    const action = (exit as { do?: string }).do
    result[guard] = action === 'retry' ? { do: 'await' } : (exit as StagePrimary)
  }
  return result
}
