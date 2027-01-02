/** 阶段画布的只读模型：自动布局、出口连线与草稿推导，不写回工作流定义。 */
import {
  STAGE_EXIT_GUARDS,
  type StageExitGuard,
  type StageExitInput,
  type StageInput,
  type WorkflowStage,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import { SOP_TEMPLATES, draftFromTemplate } from './sop-templates'
import { ENTRY_KIND_LABEL, entryKindOf, exitGuardsOf, exitOf, type EntryKind } from './stage-form'
import { isUserStage, resolveCloseExits, withBuiltinStages, type CanvasDraft } from './stage-draft'

export type { CanvasDraft } from './stage-draft'

/** 类别徽标底色 + 文字色：沿用阶段类别强调色，不铺卡片背景。 */
export const CANVAS_ENTRY_CHIP: Record<EntryKind, string> = {
  none: 'bg-muted text-muted-foreground',
  agent: 'bg-brand/15 text-brand',
  script: 'bg-info/15 text-info',
  gate: 'bg-warning/15 text-warning',
  'script-gate': 'bg-warning/15 text-warning',
  user: 'bg-success/15 text-success',
}

export const CANVAS_GUARD_LABEL: Record<StageExitGuard, string> = {
  done: '完成',
  errored: '出错',
  passed: '通过',
  failed: '未通过',
}

export const CANVAS_LAYOUT = {
  nodeWidth: 224,
  nodeHeight: 112,
  rowGap: 48,
  columnGap: 96,
} as const

/** 有出口手柄的触发键：内置阶段没有出口手柄。 */
export function canvasGuardsOf(stage: StageInput): StageExitGuard[] {
  return stage.builtin != null ? [] : exitGuardsOf(stage)
}

export function canvasStageKey(stage: StageInput, index: number): string {
  if (stage.id !== undefined && stage.id !== '') return stage.id
  if (stage.builtin != null) return `builtin:${stage.builtin}`
  return `stage:${index}`
}

export function canvasStageName(stage: Pick<StageInput, 'name'>, index: number): string {
  const name = stage.name.trim()
  return name === '' ? `阶段${index + 1}` : name
}

/** 卡片与列表项共用的可访问名：阶段名 + 类别（内置另标）。 */
export function canvasStageAccessibleName(stage: StageInput, index: number): string {
  const builtin = stage.builtin != null ? '，内置' : ''
  return `阶段 ${canvasStageName(stage, index)}，${ENTRY_KIND_LABEL[entryKindOf(stage)]}${builtin}`
}

function workflowStageToInput(workflow: WorkflowWithStages, stage: WorkflowStage): StageInput {
  const source = stage.exits ?? {}
  const exits: StageExitInput[] = STAGE_EXIT_GUARDS.flatMap<StageExitInput>((guard) => {
    const exit = source[guard]
    if (exit === undefined) return []
    if (exit.do !== 'goto') return [{ on: guard, do: exit.do }]
    const index = workflow.stages.findIndex((item) => item.id === exit.stageId)
    return [{ on: guard, do: 'goto', stageIndex: index >= 0 ? index : null }]
  })
  return {
    id: stage.id,
    name: stage.name,
    entryMode: stage.entryMode,
    builtin: stage.builtin ?? null,
    agentId: stage.agentId,
    script: stage.script ?? null,
    exits,
    handoffs: stage.handoffs,
    subtaskStageId: stage.subtaskStageId ?? null,
    onChildrenSettled: stage.onChildrenSettled ?? null,
    spawnPolicy: stage.spawnPolicy ?? null,
    instructions: stage.instructions ?? '',
    acceptance: stage.acceptance ?? [],
    runTimeoutMs: stage.runTimeoutMs ?? null,
    notifyOnPark: stage.notifyOnPark ?? false,
    minTier: stage.minTier ?? 'quick',
    judge: stage.judge === null ? null : { maxFails: stage.judge.maxFails },
  }
}

/** 已有工作流按定义还原、新建按模板预填（未知模板按空白），不落库。 */
export function canvasDraftFor(
  workflow: WorkflowWithStages | null,
  templateId?: string | null,
): CanvasDraft {
  if (workflow !== null) {
    return {
      name: workflow.name,
      description: workflow.description,
      stages: withBuiltinStages(
        workflow.stages.map((stage) => workflowStageToInput(workflow, stage)),
      ),
    }
  }
  const template = SOP_TEMPLATES.find((item) => item.id === templateId)
  if (template !== undefined) {
    const seed = draftFromTemplate(template)
    return {
      name: seed.name,
      description: seed.description,
      stages: withBuiltinStages(seed.stages),
    }
  }
  return { name: '', description: '', stages: withBuiltinStages([]) }
}

export interface CanvasPosition {
  x: number
  y: number
}

/** 画布分列：主流程（主列与底部终点）与右侧旁路列（已阻塞）。 */
export type CanvasColumn = 'main' | 'exception'

export interface CanvasSlot {
  key: string
  index: number
  stageName: string
  column: CanvasColumn
  position: CanvasPosition
}

export interface CanvasLayout {
  slots: CanvasSlot[]
}

function findBuiltin(stages: readonly StageInput[], key: 'blocked' | 'done'): number {
  return stages.findIndex((stage) => stage.builtin === key)
}

function nextUserStageIndex(stages: readonly StageInput[], from: number): number | null {
  for (let index = from + 1; index < stages.length; index += 1) {
    if (isUserStage(stages[index])) return index
  }
  return null
}

/** 异常旁路阶段：已阻塞独立放在主流程右侧，不占正常流程的纵向位置。 */
export function isExceptionStage(stage: StageInput): boolean {
  return stage.builtin === 'blocked'
}

/** 终态终点：已完成与已取消同处最下面一行，并排整体居中。 */
function isEndStage(stage: StageInput): boolean {
  return stage.builtin === 'done' || stage.builtin === 'cancelled'
}

/**
 * 主列 + 底部终点 + 右侧旁路布局：主流程自上而下排待办与自建阶段，底部一行并排已完成、已取消
 * 且整组居中对齐主列中心线；已阻塞独立放在主流程右侧，并在整条主流程（含底部终点）高度上垂直居中。
 * slots 保持草稿阶段顺序，仅 position/column 按分区计算，DOM 顺序与阶段定义一致。
 */
export function layoutCanvas(stages: readonly StageInput[]): CanvasLayout {
  const rowStep = CANVAS_LAYOUT.nodeHeight + CANVAS_LAYOUT.rowGap
  const positions = new Map<number, CanvasPosition>()
  const endIndexes: number[] = []
  let mainRows = 0
  stages.forEach((stage, index) => {
    if (isExceptionStage(stage)) return
    if (isEndStage(stage)) {
      endIndexes.push(index)
      return
    }
    positions.set(index, { x: 0, y: mainRows * rowStep })
    mainRows += 1
  })
  const endRow = mainRows
  const endGroupWidth =
    endIndexes.length === 0
      ? 0
      : endIndexes.length * CANVAS_LAYOUT.nodeWidth + (endIndexes.length - 1) * CANVAS_LAYOUT.rowGap
  const endStartX = CANVAS_LAYOUT.nodeWidth / 2 - endGroupWidth / 2
  endIndexes.forEach((index, order) => {
    positions.set(index, {
      x: endStartX + order * (CANVAS_LAYOUT.nodeWidth + CANVAS_LAYOUT.rowGap),
      y: endRow * rowStep,
    })
  })
  const mainPositions = [...positions.values()]
  const mainRight = mainPositions.reduce(
    (max, position) => Math.max(max, position.x + CANVAS_LAYOUT.nodeWidth),
    0,
  )
  const mainBottom = mainPositions.reduce(
    (max, position) => Math.max(max, position.y + CANVAS_LAYOUT.nodeHeight),
    0,
  )
  const exceptionX = mainRight + CANVAS_LAYOUT.columnGap
  const exceptionY = Math.max(0, (mainBottom - CANVAS_LAYOUT.nodeHeight) / 2)
  return {
    slots: stages.map((stage, index) => ({
      key: canvasStageKey(stage, index),
      index,
      stageName: canvasStageName(stage, index),
      column: isExceptionStage(stage) ? 'exception' : 'main',
      position: isExceptionStage(stage) ? { x: exceptionX, y: exceptionY } : positions.get(index)!,
    })),
  }
}

/** 异常旁路整体右移：右侧失败连线通道多于初始列间距时，把已阻塞让开避免压住卡片。 */
export function shiftCanvasExceptionColumn(layout: CanvasLayout, offsetX: number): CanvasLayout {
  if (offsetX <= 0) return layout
  return {
    ...layout,
    slots: layout.slots.map((slot) =>
      slot.column === 'exception'
        ? { ...slot, position: { x: slot.position.x + offsetX, y: slot.position.y } }
        : slot,
    ),
  }
}

export type CanvasEdgeKind = 'explicit' | 'loop' | 'default-success' | 'default-failure'

export interface CanvasEdge {
  id: string
  sourceKey: string
  sourceIndex: number
  sourceName: string
  guard: StageExitGuard
  targetKey: string
  targetIndex: number | null
  targetName: string
  kind: CanvasEdgeKind
  /** 只有配了 maxFails 的回环连线带「N 次后放行」标签，其余连线不叠文字。 */
  label: string | null
  /** 失败类触发键（出错 / 未通过）画虚线，正向触发键（完成 / 通过）画实线。 */
  dashed: boolean
  explicit: boolean
}

export interface CanvasGraph {
  edges: CanvasEdge[]
  /** 显式 await 的等待标签：按来源节点 id 与触发键记。 */
  waits: Record<string, Partial<Record<StageExitGuard, string>>>
}

export const CANVAS_WAIT_LABEL = '停在这里等人'

/** 只读出口连线：显式配置与未配置触发键的默认出口都从草稿现算，不写回。 */
export function buildCanvasGraph(inputStages: readonly StageInput[]): CanvasGraph {
  const stages = resolveCloseExits(inputStages)
  const edges: CanvasEdge[] = []
  const waits: Record<string, Partial<Record<StageExitGuard, string>>> = {}
  const blockedIndex = findBuiltin(stages, 'blocked')
  const doneIndex = findBuiltin(stages, 'done')

  stages.forEach((stage, sourceIndex) => {
    const guards = canvasGuardsOf(stage)
    if (guards.length === 0) return
    const sourceKey = canvasStageKey(stage, sourceIndex)
    const sourceName = canvasStageName(stage, sourceIndex)
    const pushEdge = (
      guard: StageExitGuard,
      target: { key: string; index: number | null; name: string },
      kind: CanvasEdgeKind,
      label: string | null,
      explicit: boolean,
    ): void => {
      edges.push({
        id: `${sourceKey}:${guard}`,
        sourceKey,
        sourceIndex,
        sourceName,
        guard,
        targetKey: target.key,
        targetIndex: target.index,
        targetName: target.name,
        kind,
        label,
        dashed: guard === 'errored' || guard === 'failed',
        explicit,
      })
    }
    const stageTarget = (index: number) => ({
      key: canvasStageKey(stages[index], index),
      index,
      name: canvasStageName(stages[index], index),
    })
    for (const guard of guards) {
      const exit = exitOf(stage, guard)
      if (exit !== undefined) {
        if (exit.do === 'await') {
          waits[sourceKey] = { ...waits[sourceKey], [guard]: CANVAS_WAIT_LABEL }
          continue
        }
        const targetIndex = exit.stageIndex
        if (
          targetIndex == null ||
          targetIndex < 0 ||
          targetIndex >= stages.length ||
          targetIndex === sourceIndex
        ) {
          continue
        }
        const loop = targetIndex < sourceIndex
        const target = stageTarget(targetIndex)
        const maxFails = stage.judge?.maxFails ?? null
        const label = loop && maxFails != null ? `${maxFails} 次后放行` : null
        pushEdge(guard, target, loop ? 'loop' : 'explicit', label, true)
        continue
      }

      if (guard === 'done' || guard === 'passed') {
        const nextUser = nextUserStageIndex(stages, sourceIndex)
        if (nextUser !== null) {
          pushEdge(guard, stageTarget(nextUser), 'default-success', null, false)
        } else if (doneIndex >= 0) {
          pushEdge(guard, stageTarget(doneIndex), 'default-success', null, false)
        }
        continue
      }

      if (blockedIndex >= 0) {
        pushEdge(guard, stageTarget(blockedIndex), 'default-failure', null, false)
      }
    }
  })

  return { edges, waits }
}
