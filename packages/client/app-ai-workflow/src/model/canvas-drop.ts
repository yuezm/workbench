/** 出口拖线：落点意图、草稿出口补丁与就地提示（不写回默认出口，不改坐标与阶段顺序）。 */
import type { StageExitGuard, StageExitInput } from '@workbench/protocol/entities'
import { canvasGuardsOf, canvasStageName } from './canvas'
import type { NormalizedStage } from './stage-draft'

export type CanvasExitDrop =
  | { kind: 'stage'; targetIndex: number }
  | { kind: 'terminal' }
  | { kind: 'blank' }
  | { kind: 'cancel' }

export interface CanvasDragNotice {
  message: string
  tone: 'warning' | 'error'
}

export interface CanvasExitDropResult {
  stages: NormalizedStage[]
  notice: CanvasDragNotice | null
  applied: boolean
}

export const CANVAS_SELF_EXIT_NOTICE = '自指无效：不能把出口指向本阶段'

function withExit(
  stages: readonly NormalizedStage[],
  sourceIndex: number,
  guard: StageExitGuard,
  exit: StageExitInput,
): NormalizedStage[] {
  return stages.map((stage, index) =>
    index === sourceIndex
      ? { ...stage, exits: [...stage.exits.filter((item) => item.on !== guard), exit] }
      : stage,
  )
}

function stageNameAt(stages: readonly NormalizedStage[], index: number): string {
  const stage = stages[index]
  return stage === undefined ? `阶段${index + 1}` : canvasStageName(stage, index)
}

/** 拖线落点到草稿出口的纯补丁：只改目标触发键那一行，其余出口与阶段原样保留。 */
export function applyExitDrop(
  stages: readonly NormalizedStage[],
  sourceIndex: number,
  guard: StageExitGuard,
  drop: CanvasExitDrop,
): CanvasExitDropResult {
  const unchanged: CanvasExitDropResult = { stages: [...stages], notice: null, applied: false }
  if (drop.kind === 'cancel') return unchanged
  const source = stages[sourceIndex]
  if (source === undefined || !canvasGuardsOf(source).includes(guard)) return unchanged
  if (drop.kind === 'blank') {
    return {
      stages: withExit(stages, sourceIndex, guard, { on: guard, do: 'await' }),
      notice: null,
      applied: true,
    }
  }
  if (drop.kind === 'terminal') {
    return {
      stages: withExit(stages, sourceIndex, guard, { on: guard, do: 'close' }),
      notice: null,
      applied: true,
    }
  }
  if (drop.targetIndex === sourceIndex) {
    return {
      stages: unchanged.stages,
      notice: { tone: 'error', message: CANVAS_SELF_EXIT_NOTICE },
      applied: false,
    }
  }
  if (stages[drop.targetIndex] === undefined) return unchanged
  const previous = source.exits.find((exit) => exit.on === guard)
  const overridden =
    previous !== undefined &&
    previous.do === 'goto' &&
    previous.stageIndex != null &&
    previous.stageIndex !== drop.targetIndex
  const notice: CanvasDragNotice | null = overridden
    ? {
        tone: 'warning',
        message: `已覆盖原目标「${stageNameAt(stages, previous.stageIndex as number)}」`,
      }
    : null
  return {
    stages: withExit(stages, sourceIndex, guard, {
      on: guard,
      do: 'goto',
      stageIndex: drop.targetIndex,
    }),
    notice,
    applied: true,
  }
}

/** 按指针下的元素归类落点：阶段卡片/终端优先，其次画布内空白，其余取消。 */
export function canvasDropFromHit(hit: Element | null, canvas: HTMLElement | null): CanvasExitDrop {
  if (hit === null) return { kind: 'cancel' }
  const card = hit.closest<HTMLElement>('[data-stage-card]')
  if (card !== null) {
    return { kind: 'stage', targetIndex: Number(card.dataset.stageIndex) }
  }
  if (hit.closest('[data-terminal-node]') !== null) return { kind: 'terminal' }
  if (canvas !== null && canvas.contains(hit)) return { kind: 'blank' }
  return { kind: 'cancel' }
}

export function connectionPoint(event: MouseEvent | TouchEvent): { x: number; y: number } {
  if ('changedTouches' in event) {
    const touch = event.changedTouches[0]
    return { x: touch.clientX, y: touch.clientY }
  }
  return { x: event.clientX, y: event.clientY }
}
