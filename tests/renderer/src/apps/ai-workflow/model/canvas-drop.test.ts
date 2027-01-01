import { describe, expect, it } from 'vitest'
import type { StageExitInput, StageInput } from '@workbench/protocol/entities'
import { withBuiltinStages } from '@workbench/client-app-ai-workflow/model/stage-draft'
import {
  CANVAS_SELF_EXIT_NOTICE,
  applyExitDrop,
  canvasDropFromHit,
  connectionPoint,
} from '@workbench/client-app-ai-workflow/model/canvas-drop'

function agent(name: string, exits: readonly StageExitInput[] = []): StageInput {
  return { name, entryMode: 'agent', exits }
}

function baseStages(): ReturnType<typeof withBuiltinStages> {
  return withBuiltinStages([
    agent('写代码', [{ on: 'errored', do: 'await' }]),
    agent('评审', [{ on: 'passed', do: 'close' }]),
  ])
}

describe('出口拖线草稿补丁', () => {
  it('拖到空白设为显式 await：不写默认出口、其他触发键原样保留', () => {
    const stages = baseStages()
    const result = applyExitDrop(stages, 1, 'done', { kind: 'blank' })
    expect(result.applied).toBe(true)
    expect(result.notice).toBeNull()
    expect(result.stages[1].exits).toEqual([
      { on: 'errored', do: 'await' },
      { on: 'done', do: 'await' },
    ])
    expect(result.stages[2].exits).toEqual([{ on: 'passed', do: 'close' }])
    // 原草稿不被就地改动
    expect(stages[1].exits).toEqual([{ on: 'errored', do: 'await' }])
  })

  it('拖到结束并归档终端设为 close', () => {
    const result = applyExitDrop(baseStages(), 1, 'errored', { kind: 'terminal' })
    expect(result.applied).toBe(true)
    expect(result.notice).toBeNull()
    expect(result.stages[1].exits).toEqual([{ on: 'errored', do: 'close' }])
  })

  it('拖到另一张阶段卡片设为 goto；覆盖已有 goto 时提示已覆盖并写新目标', () => {
    const stages = baseStages()
    const first = applyExitDrop(stages, 1, 'done', { kind: 'stage', targetIndex: 2 })
    expect(first.applied).toBe(true)
    expect(first.notice).toBeNull()
    expect(first.stages[1].exits).toContainEqual({ on: 'done', do: 'goto', stageIndex: 2 })

    const overridden = applyExitDrop(first.stages, 1, 'done', { kind: 'stage', targetIndex: 5 })
    expect(overridden.applied).toBe(true)
    expect(overridden.notice).toEqual({
      tone: 'warning',
      message: '已覆盖原目标「评审」',
    })
    expect(overridden.stages[1].exits).toContainEqual({ on: 'done', do: 'goto', stageIndex: 5 })
    // 同阶段其他触发键不被覆盖
    expect(overridden.stages[1].exits).toContainEqual({ on: 'errored', do: 'await' })
  })

  it('拖到已有 goto 的同一目标时不提示覆盖；未指定或越界旧目标按默认名提示', () => {
    const same = applyExitDrop(baseStages(), 1, 'done', { kind: 'stage', targetIndex: 2 })
    const again = applyExitDrop(same.stages, 1, 'done', { kind: 'stage', targetIndex: 2 })
    expect(again.applied).toBe(true)
    expect(again.notice).toBeNull()

    // 旧出口是 goto 但还没选目标：不算覆盖
    const unsetStages = withBuiltinStages([
      agent('写代码', [{ on: 'done', do: 'goto', stageIndex: null }]),
      agent('评审'),
    ])
    const fromUnset = applyExitDrop(unsetStages, 1, 'done', { kind: 'stage', targetIndex: 2 })
    expect(fromUnset.notice).toBeNull()
    expect(fromUnset.stages[1].exits).toEqual([{ on: 'done', do: 'goto', stageIndex: 2 }])

    // 旧出口悬空（指向已删阶段）：用下标兜底名提示
    const danglingStages = withBuiltinStages([
      agent('写代码', [{ on: 'done', do: 'goto', stageIndex: 99 }]),
      agent('评审'),
    ])
    const fromDangling = applyExitDrop(danglingStages, 1, 'done', { kind: 'stage', targetIndex: 2 })
    expect(fromDangling.notice).toEqual({ tone: 'warning', message: '已覆盖原目标「阶段100」' })
  })

  it('拖到本阶段卡片不生效并提示自指无效', () => {
    const stages = baseStages()
    const result = applyExitDrop(stages, 1, 'done', { kind: 'stage', targetIndex: 1 })
    expect(result.applied).toBe(false)
    expect(result.notice).toEqual({ tone: 'error', message: CANVAS_SELF_EXIT_NOTICE })
    expect(result.stages).toEqual(stages)
    expect(CANVAS_SELF_EXIT_NOTICE).toContain('自指无效')
  })

  it('取消拖线、非法来源、无该触发键手柄或目标越界：草稿不变', () => {
    const stages = baseStages()
    for (const result of [
      applyExitDrop(stages, 1, 'done', { kind: 'cancel' }),
      applyExitDrop(stages, 99, 'done', { kind: 'stage', targetIndex: 2 }),
      applyExitDrop(stages, 1, 'passed', { kind: 'stage', targetIndex: 2 }),
      applyExitDrop(stages, 1, 'done', { kind: 'stage', targetIndex: 99 }),
      // 内置阶段没有出口手柄
      applyExitDrop(stages, 0, 'done', { kind: 'blank' }),
    ]) {
      expect(result.applied).toBe(false)
      expect(result.notice).toBeNull()
      expect(result.stages).toEqual(stages)
    }
  })
})

describe('拖线落点归类与指针坐标', () => {
  function tree(): {
    canvas: HTMLElement
    card: HTMLElement
    cardChild: HTMLElement
    terminal: HTMLElement
    terminalChild: HTMLElement
    pane: HTMLElement
    outside: HTMLElement
  } {
    document.body.innerHTML = `
      <section aria-label="阶段画布">
        <div class="react-flow__pane"></div>
        <div data-stage-card data-stage-index="2"><span class="child">卡片内容</span></div>
        <div data-terminal-node><span class="terminal-child">结束并归档</span></div>
      </section>
      <header role="toolbar"><button>保存</button></header>
    `
    const canvas = document.querySelector<HTMLElement>('section')!
    return {
      canvas,
      card: document.querySelector<HTMLElement>('[data-stage-card]')!,
      cardChild: document.querySelector<HTMLElement>('.child')!,
      terminal: document.querySelector<HTMLElement>('[data-terminal-node]')!,
      terminalChild: document.querySelector<HTMLElement>('.terminal-child')!,
      pane: document.querySelector<HTMLElement>('.react-flow__pane')!,
      outside: document.querySelector<HTMLElement>('header')!,
    }
  }

  it('按命中元素归类：阶段卡片、终端、画布空白与其他位置', () => {
    const { canvas, card, cardChild, terminal, terminalChild, pane, outside } = tree()
    expect(canvasDropFromHit(null, canvas)).toEqual({ kind: 'cancel' })
    expect(canvasDropFromHit(card, canvas)).toEqual({ kind: 'stage', targetIndex: 2 })
    expect(canvasDropFromHit(cardChild, canvas)).toEqual({ kind: 'stage', targetIndex: 2 })
    expect(canvasDropFromHit(terminal, canvas)).toEqual({ kind: 'terminal' })
    expect(canvasDropFromHit(terminalChild, canvas)).toEqual({ kind: 'terminal' })
    expect(canvasDropFromHit(pane, canvas)).toEqual({ kind: 'blank' })
    expect(canvasDropFromHit(outside, canvas)).toEqual({ kind: 'cancel' })
    // 画布容器缺失时，命中画布内空白也按取消处理
    expect(canvasDropFromHit(pane, null)).toEqual({ kind: 'cancel' })
  })

  it('指针坐标从鼠标事件或触摸事件读取', () => {
    expect(connectionPoint(new MouseEvent('mouseup', { clientX: 12, clientY: 34 }))).toEqual({
      x: 12,
      y: 34,
    })
    const touch = new Event('touchend') as TouchEvent
    Object.defineProperty(touch, 'changedTouches', {
      value: [{ clientX: 56, clientY: 78 }],
    })
    expect(connectionPoint(touch)).toEqual({ x: 56, y: 78 })
  })
})
