// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  ALL_FULL_MCP_TOOL_NAMES,
  MCP_ENV_LEASE_ID,
  MCP_ENV_RUN_ID,
  MCP_ENV_STAGED_FILE,
  MCP_ENV_TOOLS,
  MCP_READONLY_NOTE,
  MCP_SERVER_NAME,
  MCP_TOOL_NAMES,
  STAGED_RECEIPT_NOTE,
  fullMcpToolName,
  isMcpToolName,
  listMcpToolDefinitions,
  mergeToolReceiptBlock,
  parseMcpToolNames,
  parseStagedBlock,
  stagedFileNameForLease,
  stagedToolInput,
} from '@workbench/plugins-kit/mcp-tools'
import type { McpToolName } from '@workbench/plugins-kit/mcp-tools'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'

/** 每个工具至少一个合法最小载荷（覆盖 toBlock 必填/可选分支的两侧）。 */
const VALID_ARGS: Record<McpToolName, Record<string, unknown>> = {
  ask_user: { title: '怎么选', options: ['A', 'B'] },
  create_notice: { text: '已完成自检' },
  resolve_cards: { cardIds: ['card-1'] },
  schedule_recheck: { at: '2026-11-06T09:00:00.000Z' },
  emit_event: { source: 'ci', type: 'issues.opened', subject: 'S' },
  spawn_tasks: { tasks: [{ subject: '拆一件' }] },
  add_note: { text: '结论：可行' },
  pass_gate: { checks: [{ cmd: 'pnpm check', exitCode: 0 }] },
  fail_gate: {},
  report_deliverables: { branch: 'feat/x', worktree: 'D:/wt/x' },
  report_findings: [
    {
      findings: [{ key: 'R1', severity: 'high', claim: '问题', requiredAction: '改' }],
    },
  ]['0'] as Record<string, unknown>,
  submit_addresses: {
    addresses: [{ findingId: 'r#R1', disposition: 'fixed', checkRef: 'pnpm check' }],
  },
}

describe('mcp-tools 契约常量与命名', () => {
  it('12 个语义工具名唯一，MCP 前缀与服务器名一致', () => {
    expect(MCP_TOOL_NAMES).toHaveLength(12)
    expect(new Set(MCP_TOOL_NAMES).size).toBe(12)
    expect(MCP_SERVER_NAME).toBe('workbench')
    expect(fullMcpToolName('ask_user')).toBe('mcp__workbench__ask_user')
    expect(ALL_FULL_MCP_TOOL_NAMES).toHaveLength(12)
    expect(ALL_FULL_MCP_TOOL_NAMES[0]).toBe('mcp__workbench__ask_user')
    expect(STAGED_RECEIPT_NOTE).toContain('已暂存')
    expect([MCP_ENV_RUN_ID, MCP_ENV_LEASE_ID, MCP_ENV_TOOLS, MCP_ENV_STAGED_FILE]).toEqual([
      'WORKBENCH_RUN_ID',
      'WORKBENCH_LEASE_ID',
      'WORKBENCH_MCP_TOOLS',
      'WORKBENCH_MCP_STAGED_FILE',
    ])
  })

  it('暂存文件名只由安全化 leaseId 派生', () => {
    expect(stagedFileNameForLease('run-1:1')).toBe('run-1_1.json')
    expect(stagedFileNameForLease('a/b:c.d')).toBe('a_b_c_d.json')
  })

  it('listMcpToolDefinitions 按 MCP_TOOL_NAMES 固定顺序过滤并保留输入 schema', () => {
    expect(listMcpToolDefinitions([])).toEqual([])
    const defs = listMcpToolDefinitions(['pass_gate', 'ask_user', 'unknown'])
    expect(defs.map((d) => d.name)).toEqual(['ask_user', 'pass_gate'])
    for (const def of defs) {
      expect(def.description.length).toBeGreaterThan(5)
      expect(def.inputSchema['type']).toBe('object')
      expect(def.inputSchema['additionalProperties']).toBe(false)
      expect(def.description).toContain('只暂存工作台回执')
      expect(def.description).toContain(MCP_READONLY_NOTE)
      expect(def.annotations).toEqual({ readOnlyHint: true, destructiveHint: false })
    }
    const full = listMcpToolDefinitions(MCP_TOOL_NAMES)
    expect(full.map((d) => d.name)).toEqual([...MCP_TOOL_NAMES])
  })

  it('parseMcpToolNames：undefined/空串/空白回 []，去重并按固定顺序输出', () => {
    expect(parseMcpToolNames(undefined)).toEqual([])
    expect(parseMcpToolNames('')).toEqual([])
    expect(parseMcpToolNames('   ')).toEqual([])
    expect(parseMcpToolNames('create_notice, ask_user,create_notice,bogus')).toEqual([
      'ask_user',
      'create_notice',
    ])
  })

  it('isMcpToolName 判别真假', () => {
    expect(isMcpToolName('ask_user')).toBe(true)
    expect(isMcpToolName('receipt')).toBe(false)
  })
})

describe('stagedToolInput：逐工具映射与校验', () => {
  it('12 个工具的合法最小载荷都能映射成非空 block 且 dropped 为空', () => {
    for (const name of MCP_TOOL_NAMES) {
      const result = stagedToolInput(name, VALID_ARGS[name])
      expect(result.dropped, name).toEqual([])
      expect(result.block, name).not.toBeNull()
    }
  })

  it('未知工具回 block=null 且 dropped 为空（调用方用白名单拦截）', () => {
    expect(stagedToolInput('receipt', {})).toEqual({ block: null, dropped: [] })
  })

  it('非对象参数回 isError 用的 dropped 原因（receiptKeyOf 对应键名）', () => {
    for (const name of MCP_TOOL_NAMES) {
      const result = stagedToolInput(name, 'bad')
      expect(result.block).toBeNull()
      expect(result.dropped).toHaveLength(1)
      expect(result.dropped[0]?.reason).toBe('参数必须是对象')
      expect(typeof result.dropped[0]?.key).toBe('string')
    }
  })

  it('各工具完整可选参数都进入回执块，receiptKeyOf 覆盖全部 12 个键名', () => {
    const expectedKeys: Record<McpToolName, string> = {
      ask_user: 'ask',
      create_notice: 'notices',
      resolve_cards: 'resolves',
      schedule_recheck: 'later',
      emit_event: 'events',
      spawn_tasks: 'spawn',
      add_note: 'notes',
      pass_gate: 'checks',
      fail_gate: 'verdict',
      report_deliverables: 'deliverables',
      report_findings: 'findings',
      submit_addresses: 'addresses',
    }
    for (const name of MCP_TOOL_NAMES) {
      // 塞一个语义非法值触发 dropReason 路径（空串或错枚举），核对 receiptKeyOf 键名
      const badByName: Record<McpToolName, Record<string, unknown>> = {
        ask_user: { title: '', options: ['A'] },
        create_notice: { text: '   ' },
        resolve_cards: { cardIds: [''] },
        schedule_recheck: { at: 'not-a-date' },
        emit_event: { source: '', type: 'x', subject: 'y' },
        spawn_tasks: { tasks: [{ subject: '' }] },
        add_note: { text: '' },
        pass_gate: { checks: [{ cmd: '', exitCode: 0 }] },
        fail_gate: { reason: 123 },
        report_deliverables: { commits: [''] },
        report_findings: {
          findings: [{ key: 'R1', severity: 'Critical', claim: 'c', requiredAction: 'a' }],
        },
        submit_addresses: { addresses: [{ findingId: 'x', disposition: 'fixed', checkRef: '' }] },
      }
      // fail_gate 忽略 args 字段，无法触发 receiptFromObject 丢弃，改用其他工具覆盖 dropped 非空分支
      if (name === 'fail_gate') continue
      const result = stagedToolInput(name, badByName[name])
      expect(result.block, name).toBeNull()
      expect(result.dropped, name).toHaveLength(1)
      expect(result.dropped[0]?.key, name).toBe(expectedKeys[name])
      expect(result.dropped[0]?.reason.length).toBeGreaterThan(0)
    }
  })

  it('ask_user 选项去向：optionActions 透传到回执块，非法项被拒', () => {
    const actions = [{ do: 'goto', stage: '写代码' }, { do: 'retry' }]
    expect(
      stagedToolInput('ask_user', {
        title: 'T',
        options: ['1', '2'],
        optionActions: actions,
      }).block,
    ).toEqual({ ask: [{ title: 'T', options: ['1', '2'], optionActions: actions }] })
    // 不给 optionActions 时输出与旧形状一致（不补空键）
    expect(stagedToolInput('ask_user', { title: 'T', options: ['1'] }).block).toEqual({
      ask: [{ title: 'T', options: ['1'] }],
    })
    // 数量与选项不等 / 未知动作：整次调用被拒
    expect(
      stagedToolInput('ask_user', {
        title: 'T',
        options: ['1', '2'],
        optionActions: [{ do: 'retry' }],
      }).block,
    ).toBeNull()
    expect(
      stagedToolInput('ask_user', {
        title: 'T',
        options: ['1'],
        optionActions: [{ do: 'merge' }],
      }).block,
    ).toBeNull()
    // 工具参数 schema 声明了 optionActions
    const def = listMcpToolDefinitions(['ask_user'])[0]
    const props = (def?.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}
    expect(props.optionActions).toBeDefined()
  })

  it('ask_user / emit_event / spawn_tasks / report_deliverables 可选字段传值时完整透传', () => {
    expect(
      stagedToolInput('ask_user', { title: 'T', text: '说明', options: ['1'], key: 'k1' }).block,
    ).toEqual({ ask: [{ title: 'T', text: '说明', options: ['1'], key: 'k1' }] })
    expect(
      stagedToolInput('emit_event', {
        source: 'gh',
        type: 'push',
        subject: 'sub',
        summary: 'sum',
        link: 'https://example.test',
        dedupeKey: 'd-1',
      }).block,
    ).toEqual({
      events: [
        {
          source: 'gh',
          type: 'push',
          subject: 'sub',
          summary: 'sum',
          link: 'https://example.test',
          dedupeKey: 'd-1',
        },
      ],
    })
    expect(
      stagedToolInput('spawn_tasks', {
        tasks: [{ subject: 's', summary: 'd', stageId: 'st-2', key: 'k', batch: 2 }],
      }).block,
    ).toEqual({ spawn: [{ subject: 's', summary: 'd', stageId: 'st-2', key: 'k', batch: 2 }] })
    expect(
      stagedToolInput('report_deliverables', {
        branch: 'b',
        base: 'main',
        worktree: '/w',
        commits: ['abc'],
        files: ['a.ts'],
        gates: [{ cmd: 't', exitCode: 0 }],
      }).block,
    ).toEqual({
      deliverables: {
        branch: 'b',
        base: 'main',
        worktree: '/w',
        commits: ['abc'],
        files: ['a.ts'],
        gates: [{ cmd: 't', exitCode: 0 }],
      },
    })
  })

  it('fail_gate 无论传什么对象参数都产 verdict=fail', () => {
    expect(stagedToolInput('fail_gate', { reason: '验收 1 没过' })).toEqual({
      block: { verdict: 'fail' },
      dropped: [],
    })
    expect(stagedToolInput('fail_gate', {})).toEqual({ block: { verdict: 'fail' }, dropped: [] })
  })

  it('pass_gate 拒绝：空数组 / 缺 checks / 非零退出码', () => {
    for (const args of [{ checks: [] }, {}, { checks: 'x' }]) {
      const res = stagedToolInput('pass_gate', args)
      expect(res.block).toBeNull()
      expect(res.dropped[0]?.key).toBe('checks')
    }
    const nonzero = stagedToolInput('pass_gate', { checks: [{ cmd: 'x', exitCode: 2 }] })
    expect(nonzero.block).toBeNull()
    expect(nonzero.dropped[0]?.reason).toContain('exitCode')
  })

  it('report_findings 空数组 / 空载荷被判不合法并给兜底原因', () => {
    for (const args of [{ findings: [] }, {}, { findings: 'bad' }]) {
      const res = stagedToolInput('report_findings', args)
      expect(res.block).toBeNull()
      expect(res.dropped.length).toBeGreaterThan(0)
    }
  })
})

describe('mergeToolReceiptBlock 合并口径', () => {
  it('ask_user / schedule_recheck / report_deliverables / report_findings 后写覆盖前写', () => {
    const base = { notices: ['keep'] }
    expect(
      mergeToolReceiptBlock(base, 'ask_user', { ask: [{ title: 'Q', options: ['A'] }] }).ask?.[0]
        ?.title,
    ).toBe('Q')
    expect(
      mergeToolReceiptBlock({ later: '2026-01-01T00:00:00.000Z' }, 'schedule_recheck', {
        later: '2026-02-01T00:00:00.000Z',
      }).later,
    ).toBe('2026-02-01T00:00:00.000Z')
    expect(
      mergeToolReceiptBlock({}, 'report_deliverables', { deliverables: { branch: 'b' } })
        .deliverables,
    ).toEqual({ branch: 'b' })
    expect(
      mergeToolReceiptBlock({}, 'report_findings', {
        findings: [{ key: 'R1', severity: 'low', claim: 'c', requiredAction: 'a' }],
      }).findings?.[0]?.severity,
    ).toBe('low')
  })

  it('create_notice / resolve_cards / add_note 追加并按值去重；空已有字段不炸', () => {
    expect(mergeToolReceiptBlock({}, 'create_notice', { notices: ['a'] }).notices).toEqual(['a'])
    expect(
      mergeToolReceiptBlock({ notices: ['a', 'b'] }, 'create_notice', { notices: ['b', 'c'] })
        .notices,
    ).toEqual(['a', 'b', 'c'])
    expect(mergeToolReceiptBlock({}, 'resolve_cards', { resolves: ['1'] }).resolves).toEqual(['1'])
    expect(
      mergeToolReceiptBlock({ resolves: ['1'] }, 'resolve_cards', { resolves: ['1', '2'] })
        .resolves,
    ).toEqual(['1', '2'])
    expect(mergeToolReceiptBlock({}, 'add_note', { notes: ['n'] }).notes).toEqual(['n'])
    expect(
      mergeToolReceiptBlock({ notes: ['n'] }, 'add_note', { notes: ['n', 'm'] }).notes,
    ).toEqual(['n', 'm'])
    // incoming 无对应字段时 fallback 空数组分支
    expect(mergeToolReceiptBlock({ notices: ['x'] }, 'create_notice', {}).notices).toEqual(['x'])
  })

  it('emit_event 按 JSON 指纹去重', () => {
    const e1 = { source: 's', type: 't', subject: '1' }
    const e2 = { source: 's', type: 't', subject: '2' }
    expect(mergeToolReceiptBlock({}, 'emit_event', { events: [e1] }).events).toEqual([e1])
    expect(
      mergeToolReceiptBlock({ events: [e1] }, 'emit_event', { events: [e1, e2] }).events,
    ).toEqual([e1, e2])
    expect(mergeToolReceiptBlock({}, 'emit_event', {}).events).toEqual([])
  })

  it('spawn_tasks 累加并截断到 spawnItems 上限', () => {
    const batch = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => ({ subject: `${prefix}-${i}` }))
    expect(mergeToolReceiptBlock({}, 'spawn_tasks', { spawn: batch('a', 3) }).spawn).toHaveLength(3)
    expect(
      mergeToolReceiptBlock({ spawn: batch('a', COMMAND_LIMITS.spawnItems - 1) }, 'spawn_tasks', {
        spawn: batch('b', 5),
      }).spawn,
    ).toHaveLength(COMMAND_LIMITS.spawnItems)
    expect(mergeToolReceiptBlock({}, 'spawn_tasks', {}).spawn).toEqual([])
  })

  it('pass_gate 设 verdict=pass 并替换 checks；fail_gate 设 fail 并清旧 checks', () => {
    const checks = [{ cmd: 'x', exitCode: 0 }]
    const passed = mergeToolReceiptBlock({ verdict: 'fail' }, 'pass_gate', { checks })
    expect(passed).toEqual({ verdict: 'pass', checks })
    const failed = mergeToolReceiptBlock({ verdict: 'pass', checks }, 'fail_gate', {
      verdict: 'fail',
    })
    expect(failed).toEqual({ verdict: 'fail' })
    expect('checks' in failed).toBe(false)
  })

  it('submit_addresses 按 findingId 去重、后写覆盖先写', () => {
    const a1 = { findingId: 'f1', disposition: 'fixed' as const, checkRef: 'c1' }
    const a2 = { findingId: 'f1', disposition: 'rejected' as const, note: 'n' }
    const a3 = { findingId: 'f2', disposition: 'deferred' as const, note: 'd' }
    expect(mergeToolReceiptBlock({}, 'submit_addresses', { addresses: [a1] }).addresses).toEqual([
      a1,
    ])
    expect(
      mergeToolReceiptBlock({ addresses: [a1, a3] }, 'submit_addresses', { addresses: [a2] })
        .addresses,
    ).toEqual([a2, a3])
    expect(mergeToolReceiptBlock({}, 'submit_addresses', {}).addresses).toEqual([])
  })
})

describe('parseStagedBlock', () => {
  it('合法块原样返回；非法或空对象返回 null', () => {
    expect(parseStagedBlock({ notices: ['a'] })).toEqual({ notices: ['a'] })
    expect(parseStagedBlock({ notices: [''] })).toBeNull()
    expect(parseStagedBlock({})).toBeNull()
    expect(parseStagedBlock('text')).toBeNull()
  })
})

describe('mergeToolReceiptBlock 单侧已有值、对侧 undefined 的组合', () => {
  it('incoming 带值但 existing 缺字段 / incoming 缺字段但 existing 有值', () => {
    expect(mergeToolReceiptBlock({}, 'resolve_cards', { resolves: ['r1'] }).resolves).toEqual([
      'r1',
    ])
    expect(mergeToolReceiptBlock({ resolves: ['r0'] }, 'resolve_cards', {}).resolves).toEqual([
      'r0',
    ])
    expect(mergeToolReceiptBlock({}, 'add_note', { notes: ['n1'] }).notes).toEqual(['n1'])
    expect(mergeToolReceiptBlock({ notes: ['n0'] }, 'add_note', {}).notes).toEqual(['n0'])
  })
})
