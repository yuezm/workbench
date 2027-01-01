// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  edgeLabelPoint,
  loopLift,
  loopPath,
} from '@workbench/client-app-ai-workflow/model/canvas-geometry'

describe('回环弧线几何', () => {
  it('抬升量按水平跨度取四分之一，并夹在 72 到 120 之间', () => {
    expect(loopLift(300, 0)).toBe(75)
    expect(loopLift(0, 300)).toBe(75)
    expect(loopLift(100, 0)).toBe(72)
    expect(loopLift(600, 0)).toBe(120)
    expect(loopLift(1200, 0)).toBe(120)
  })

  it('弧线从来源出口向上绕到目标入口，控制点拐弯至少 48', () => {
    expect(loopPath(100, 10, 0, 10)).toBe('M 100,10 C 150,-62 -50,-62 0,10')
    expect(loopPath(300, 50, 0, 50)).toBe('M 300,50 C 450,-25 -150,-25 0,50')
  })
})

describe('连线标签定位', () => {
  it('回环标签贴弧顶上方 12，与弧线共用抬升量', () => {
    expect(edgeLabelPoint({ kind: 'loop' }, { x: 300, y: 0 }, { x: 0, y: 0 }, 0)).toEqual({
      x: 262,
      y: -54,
    })
    expect(edgeLabelPoint({ kind: 'loop' }, { x: 600, y: 0 }, { x: 0, y: 100 }, 0)).toEqual({
      x: 412,
      y: -54,
    })
  })

  it('普通连线标签在中点，按顺序在 -14 / 0 / +14 间错开', () => {
    const source = { x: 0, y: 0 }
    const target = { x: 300, y: 0 }
    expect(edgeLabelPoint({ kind: 'explicit' }, source, target, 0)).toEqual({ x: 262, y: 64 })
    expect(edgeLabelPoint({ kind: 'explicit' }, source, target, 1)).toEqual({ x: 262, y: 78 })
    expect(edgeLabelPoint({ kind: 'default-success' }, source, target, 2)).toEqual({
      x: 262,
      y: 92,
    })
    expect(edgeLabelPoint({ kind: 'default-failure' }, source, target, 3)).toEqual({
      x: 262,
      y: 64,
    })
  })
})
