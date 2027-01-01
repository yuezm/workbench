import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CANVAS_POSITIONS_STORAGE_PREFIX,
  canvasPositionsStorageKey,
  layoutWithCanvasPositions,
  parseCanvasPositions,
  readCanvasPositions,
  saveCanvasPosition,
  stageDragTarget,
} from '@workbench/client-app-ai-workflow/model/canvas-positions'
import {
  CANVAS_TERMINAL_ID,
  layoutCanvas,
  type CanvasLayout,
  type CanvasPosition,
} from '@workbench/client-app-ai-workflow/model/canvas'
import type { StageInput } from '@workbench/protocol/entities'
import { withBuiltinStages } from '@workbench/client-app-ai-workflow/model/stage-draft'

const stages: StageInput[] = withBuiltinStages([
  { id: 'u1', name: '写代码', entryMode: 'agent', exits: [] },
  { id: 'u2', name: '评审', entryMode: 'agent', exits: [] },
])

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('画布坐标存储解析', () => {
  it('缺失、损坏与非对象 JSON 都回退为空表', () => {
    expect(parseCanvasPositions(null)).toEqual({})
    expect(parseCanvasPositions('{broken')).toEqual({})
    expect(parseCanvasPositions('[]')).toEqual({})
    expect(parseCanvasPositions('"x"')).toEqual({})
    expect(parseCanvasPositions('null')).toEqual({})
    expect(parseCanvasPositions('12')).toEqual({})
  })

  it('只保留有限的数值坐标，坏条目逐项跳过', () => {
    const raw = JSON.stringify({
      '': { x: 1, y: 2 },
      badNull: null,
      badString: 'x',
      badX: { x: '1', y: 2 },
      badY: { x: 1, y: NaN },
      badInfinite: { x: Infinity, y: 2 },
      ok: { x: 12, y: -8, extra: true },
      okToo: { x: 0, y: 0 },
    })
    expect(parseCanvasPositions(raw)).toEqual({
      ok: { x: 12, y: -8 },
      okToo: { x: 0, y: 0 },
    })
  })

  it('读取按工作流 id 取键；草稿没有工作流 id 或读取失败时为空表', () => {
    expect(canvasPositionsStorageKey('w1')).toBe(`${CANVAS_POSITIONS_STORAGE_PREFIX}w1`)
    window.localStorage.setItem(
      canvasPositionsStorageKey('w1'),
      JSON.stringify({ u1: { x: 40, y: 80 } }),
    )
    expect(readCanvasPositions('w1')).toEqual({ u1: { x: 40, y: 80 } })
    expect(readCanvasPositions('w2')).toEqual({})
    expect(readCanvasPositions(null)).toEqual({})
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled')
    })
    expect(readCanvasPositions('w1')).toEqual({})
  })

  it('保存坐标按工作流合并且覆盖同一阶段；写入失败不抛错', () => {
    window.localStorage.setItem(
      canvasPositionsStorageKey('w1'),
      JSON.stringify({ u1: { x: 10, y: 20 }, gone: { x: 1, y: 2 } }),
    )
    saveCanvasPosition('w1', 'u2', { x: 30, y: 40 })
    expect(readCanvasPositions('w1')).toEqual({
      u1: { x: 10, y: 20 },
      gone: { x: 1, y: 2 },
      u2: { x: 30, y: 40 },
    })
    saveCanvasPosition('w1', 'u1', { x: 99, y: 88 })
    expect(readCanvasPositions('w1').u1).toEqual({ x: 99, y: 88 })

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    expect(() => saveCanvasPosition('w1', 'u2', { x: 1, y: 1 })).not.toThrow()
  })
})

describe('画布坐标叠加与拖动落点', () => {
  it('仅自建阶段用已存坐标覆盖自动布局，内置阶段与终端保持自动位置', () => {
    const layout = layoutCanvas(stages)
    const positions: Record<string, CanvasPosition> = {
      u1: { x: 777, y: 222 },
      'builtin:done': { x: 5, y: 6 },
    }
    const resolved = layoutWithCanvasPositions(stages, layout, positions)
    const byKey = new Map(resolved.slots.map((slot) => [slot.key, slot.position]))
    expect(byKey.get('u1')).toEqual({ x: 777, y: 222 })
    expect(byKey.get('u2')).toEqual({ x: 600, y: 0 })
    expect(byKey.get('builtin:done')).toEqual({ x: 900, y: 0 })
    expect(resolved.terminal).toEqual(layout.terminal)
  })

  it('拖动落点给自建阶段返回阶段 id；内置、终端与未知节点不落盘；无 id 的新阶段只记键', () => {
    const draftStages: StageInput[] = withBuiltinStages([{ name: '新阶段', entryMode: 'none' }])
    const layout: CanvasLayout = layoutCanvas(draftStages)
    const newStageSlot = layout.slots.find((slot) => slot.stageName === '新阶段')!
    expect(stageDragTarget(draftStages, layout, newStageSlot.key, { x: 15, y: 25 })).toEqual({
      key: newStageSlot.key,
      stageId: null,
      position: { x: 15, y: 25 },
    })

    expect(stageDragTarget(stages, layoutCanvas(stages), 'u2', { x: 1, y: 1 })).toEqual({
      key: 'u2',
      stageId: 'u2',
      position: { x: 1, y: 1 },
    })
    expect(stageDragTarget(stages, layoutCanvas(stages), 'builtin:done', { x: 1, y: 1 })).toEqual({
      key: 'builtin:done',
      stageId: null,
      position: { x: 1, y: 1 },
    })
    expect(
      stageDragTarget(stages, layoutCanvas(stages), CANVAS_TERMINAL_ID, { x: 2, y: 2 }),
    ).toEqual({
      key: CANVAS_TERMINAL_ID,
      stageId: null,
      position: { x: 2, y: 2 },
    })
    expect(stageDragTarget(stages, layoutCanvas(stages), 'ghost', { x: 3, y: 3 })).toEqual({
      key: 'ghost',
      stageId: null,
      position: { x: 3, y: 3 },
    })
    // 阶段 id 为空串与未生成同等对待：只在本次会话摆位
    const emptyIdStages: StageInput[] = withBuiltinStages([
      { id: '', name: '空 id', entryMode: 'none' },
    ])
    const emptyLayout = layoutCanvas(emptyIdStages)
    const emptySlot = emptyLayout.slots.find((slot) => slot.stageName === '空 id')!
    expect(stageDragTarget(emptyIdStages, emptyLayout, emptySlot.key, { x: 4, y: 5 })).toEqual({
      key: emptySlot.key,
      stageId: null,
      position: { x: 4, y: 5 },
    })
  })
})
