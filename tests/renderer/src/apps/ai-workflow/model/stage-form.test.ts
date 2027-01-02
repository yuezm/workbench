// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { StageInput } from '@workbench/protocol/entities'
import {
  ENTRY_KINDS,
  ENTRY_KIND_LABEL,
  entryKindOf,
  exitGuardsOf,
  exitOf,
  hasFlowDetail,
  hasHandoffDetail,
} from '@workbench/client-app-ai-workflow/model/stage-form'

const stage = (over: Partial<StageInput>): StageInput => ({
  name: '阶段',
  entryMode: 'agent',
  ...over,
})

describe('入口类别与文案', () => {
  it('类型下拉顺序与界面文案是唯一口径', () => {
    expect(ENTRY_KINDS).toEqual(['none', 'agent', 'script', 'gate', 'script-gate', 'user'])
    expect(ENTRY_KIND_LABEL).toEqual({
      none: '不交接',
      agent: '智能体',
      script: '执行脚本',
      gate: '智能体闸门',
      'script-gate': '脚本闸门',
      user: '交给用户',
    })
  })

  it('有判定者时按判定者区分智能体闸门与脚本闸门', () => {
    expect(entryKindOf(stage({ entryMode: 'none' }))).toBe('none')
    expect(entryKindOf(stage({ entryMode: 'agent' }))).toBe('agent')
    expect(entryKindOf(stage({ entryMode: 'script' }))).toBe('script')
    expect(entryKindOf(stage({ entryMode: 'user' }))).toBe('user')
    expect(entryKindOf(stage({ entryMode: 'agent', judge: { maxFails: 1 } }))).toBe('gate')
    expect(entryKindOf(stage({ entryMode: 'script', judge: { maxFails: 1 } }))).toBe('script-gate')
  })
})

describe('出口触发键', () => {
  it('会跑单与判定的阶段才有出口，闸门比执行阶段多未通过', () => {
    expect(exitGuardsOf(stage({ entryMode: 'agent' }))).toEqual(['done', 'errored'])
    expect(exitGuardsOf(stage({ entryMode: 'script' }))).toEqual(['done', 'errored'])
    expect(exitGuardsOf(stage({ entryMode: 'agent', judge: { maxFails: 2 } }))).toEqual([
      'passed',
      'failed',
      'errored',
    ])
    expect(exitGuardsOf(stage({ entryMode: 'script', judge: { maxFails: 2 } }))).toEqual([
      'passed',
      'failed',
      'errored',
    ])
    expect(exitGuardsOf(stage({ entryMode: 'none' }))).toEqual([])
    expect(exitGuardsOf(stage({ entryMode: 'user' }))).toEqual([])
    // 内置阶段同样按进入方式给出口；是否显示手柄由画布另判
    expect(exitGuardsOf(stage({ entryMode: 'agent', builtin: 'todo' }))).toEqual([
      'done',
      'errored',
    ])
  })

  it('按触发键取出口，缺 exits 表按空表处理', () => {
    const exits = [
      { on: 'done', do: 'goto', stageIndex: 1 },
      { on: 'errored', do: 'await' },
    ] as const
    expect(exitOf(stage({ exits: [...exits] }), 'done')).toEqual({
      on: 'done',
      do: 'goto',
      stageIndex: 1,
    })
    expect(exitOf(stage({ exits: [...exits] }), 'errored')).toEqual({ on: 'errored', do: 'await' })
    expect(exitOf(stage({ exits: [...exits] }), 'failed')).toBeUndefined()
    expect(exitOf(stage({}), 'done')).toBeUndefined()
  })
})

describe('流转与派单小节的显示条件', () => {
  it('只按入口类别判断：不交接与交给用户没有出口与派单', () => {
    for (const entryMode of ['none', 'user'] as const) {
      expect(hasFlowDetail(stage({ entryMode }))).toBe(false)
      expect(hasHandoffDetail(stage({ entryMode }))).toBe(false)
    }
    for (const entryMode of ['agent', 'script'] as const) {
      expect(hasFlowDetail(stage({ entryMode }))).toBe(true)
      expect(hasHandoffDetail(stage({ entryMode }))).toBe(true)
    }
    expect(hasFlowDetail(stage({ entryMode: 'agent', judge: { maxFails: 1 } }))).toBe(true)
    expect(hasHandoffDetail(stage({ entryMode: 'script', judge: { maxFails: 1 } }))).toBe(true)
    // 内置阶段即使带 agent 类型也按类别判断，不因内置隐藏
    expect(hasFlowDetail(stage({ entryMode: 'agent', builtin: 'todo' }))).toBe(true)
    expect(hasHandoffDetail(stage({ entryMode: 'agent', builtin: 'done' }))).toBe(true)
  })
})
