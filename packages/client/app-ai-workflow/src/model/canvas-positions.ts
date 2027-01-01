/** 画布卡片坐标是渲染层偏好：按工作流与阶段存 localStorage，不进工作流实体或事实日志 */
import type { StageInput } from '@workbench/protocol/entities'
import type { CanvasLayout, CanvasPosition } from './canvas'

export const CANVAS_POSITIONS_STORAGE_PREFIX = 'workbench.canvas-positions:'

export type CanvasPositions = Record<string, CanvasPosition>

export function canvasPositionsStorageKey(workflowId: string): string {
  return `${CANVAS_POSITIONS_STORAGE_PREFIX}${workflowId}`
}

export function parseCanvasPositions(raw: string | null): CanvasPositions {
  if (raw === null) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
  const positions: CanvasPositions = {}
  for (const [stageId, value] of Object.entries(parsed)) {
    if (stageId === '' || typeof value !== 'object' || value === null) continue
    const { x, y } = value as { x?: unknown; y?: unknown }
    if (
      typeof x !== 'number' ||
      !Number.isFinite(x) ||
      typeof y !== 'number' ||
      !Number.isFinite(y)
    ) {
      continue
    }
    positions[stageId] = { x, y }
  }
  return positions
}

export function readCanvasPositions(workflowId: string | null): CanvasPositions {
  if (workflowId === null) return {}
  try {
    return parseCanvasPositions(window.localStorage.getItem(canvasPositionsStorageKey(workflowId)))
  } catch {
    /* localStorage 不可用：按自动布局排布 */
    return {}
  }
}

export function saveCanvasPosition(
  workflowId: string,
  stageId: string,
  position: CanvasPosition,
): void {
  const positions = readCanvasPositions(workflowId)
  positions[stageId] = { x: position.x, y: position.y }
  try {
    window.localStorage.setItem(canvasPositionsStorageKey(workflowId), JSON.stringify(positions))
  } catch {
    /* localStorage 不可用：坐标只在本次会话里生效 */
  }
}

/** 渲染层叠放：仅自建阶段可用已存坐标覆盖自动布局，内置阶段与未拖过的阶段保持自动布局 */
export function layoutWithCanvasPositions(
  stages: readonly StageInput[],
  layout: CanvasLayout,
  positions: Readonly<CanvasPositions>,
): CanvasLayout {
  return {
    ...layout,
    slots: layout.slots.map((slot) => {
      if (stages[slot.index].builtin != null) return slot
      const saved = positions[slot.key]
      return saved === undefined ? slot : { ...slot, position: saved }
    }),
  }
}

export interface StageDragTarget {
  key: string
  /** 只有已有工作流的自建阶段才有稳定阶段 id；其余只在本次会话生效 */
  stageId: string | null
  position: CanvasPosition
}

/** 拖动落点只让自建阶段落盘：内置阶段、终端与未知节点只更新本次会话键、不写 localStorage */
export function stageDragTarget(
  stages: readonly StageInput[],
  layout: CanvasLayout,
  nodeId: string,
  position: CanvasPosition,
): StageDragTarget {
  const copy = { x: position.x, y: position.y }
  const slot = layout.slots.find((item) => item.key === nodeId)
  if (slot === undefined || stages[slot.index].builtin != null) {
    return { key: nodeId, stageId: null, position: copy }
  }
  const stage = stages[slot.index]
  const stageId = stage.id !== undefined && stage.id !== '' ? stage.id : null
  return { key: slot.key, stageId, position: copy }
}
