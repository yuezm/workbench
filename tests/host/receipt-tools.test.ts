// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { receiptToolNamesForRun } from '@workbench/host/receipt-tools'
import type { ReceiptToolsContext } from '@workbench/host/receipt-tools'
import { RECEIPT_REPAIR_PROMPT_REF } from '@workbench/kernel/scopes/task-effects'

const run = (over: Partial<ReceiptToolsContext['run']> = {}): ReceiptToolsContext['run'] => ({
  purpose: 'stage',
  agentId: 'ag-1',
  script: null,
  threadId: null,
  promptRef: null,
  access: 'edit',
  ruleId: null,
  ...over,
})

const ctx = (over: Partial<ReceiptToolsContext> = {}): ReceiptToolsContext => ({
  run: run(),
  stage: null,
  reviewing: false,
  ...over,
})

describe('receiptToolNamesForRun 按轮裁剪', () => {
  it('脚本执行器（agentId=null 或 script 非空）不开放任何工具', () => {
    expect(receiptToolNamesForRun(ctx({ run: run({ agentId: null }) }))).toEqual([])
    expect(
      receiptToolNamesForRun(ctx({ run: run({ script: { command: 'echo hi' } as never }) })),
    ).toEqual([])
  })

  it('普通阶段：基础三件 + 非只读三件 + report_deliverables；线程加 add_note；chat 不加 report_deliverables/add_note', () => {
    expect(receiptToolNamesForRun(ctx())).toEqual([
      'ask_user',
      'create_notice',
      'resolve_cards',
      'schedule_recheck',
      'emit_event',
      'spawn_tasks',
      'report_deliverables',
    ])
    expect(receiptToolNamesForRun(ctx({ run: run({ access: 'read', threadId: 'th-1' }) }))).toEqual(
      ['ask_user', 'create_notice', 'resolve_cards', 'add_note', 'report_deliverables'],
    )

    const chat = receiptToolNamesForRun(ctx({ run: run({ purpose: 'chat', threadId: 'th-1' }) }))
    expect(chat).not.toContain('report_deliverables')
    expect(chat).not.toContain('add_note')

    expect(
      receiptToolNamesForRun(
        ctx({ run: run({ access: 'read', threadId: 'th-1', purpose: 'assess' }) }),
      ),
    ).toContain('add_note')
  })

  it('闸门阶段加 pass_gate / fail_gate / report_findings；非 stage 的 judge 阶段不算闸门', () => {
    const gate = receiptToolNamesForRun(
      ctx({ run: run({ access: 'read' }), stage: { judge: { maxFails: 1 } } }),
    )
    for (const t of ['pass_gate', 'fail_gate', 'report_findings']) expect(gate).toContain(t)
    expect(gate).not.toContain('schedule_recheck')
    expect(gate).not.toContain('submit_addresses')

    const chatWithJudge = receiptToolNamesForRun(
      ctx({ run: run({ purpose: 'chat' }), stage: { judge: { maxFails: null } } }),
    )
    expect(chatWithJudge).not.toContain('pass_gate')

    // judge 为 null 的普通阶段不加闸门工具
    expect(receiptToolNamesForRun(ctx({ stage: { judge: null } }))).not.toContain('pass_gate')
  })

  it('reviewing 仅在非闸门 stage 加 submit_addresses', () => {
    expect(receiptToolNamesForRun(ctx({ reviewing: true }))).toContain('submit_addresses')
    expect(
      receiptToolNamesForRun(ctx({ reviewing: true, stage: { judge: { maxFails: 1 } } })),
    ).not.toContain('submit_addresses')
    expect(
      receiptToolNamesForRun(ctx({ reviewing: true, run: run({ purpose: 'chat' }) })),
    ).not.toContain('submit_addresses')
  })

  it('补回执轮：闸门只给 pass_gate/fail_gate/report_findings/ask_user；reviewing 只给 submit_addresses/ask_user；其余回常规', () => {
    expect(
      receiptToolNamesForRun(
        ctx({
          run: run({ promptRef: RECEIPT_REPAIR_PROMPT_REF }),
          stage: { judge: { maxFails: 1 } },
        }),
      ),
    ).toEqual(['pass_gate', 'fail_gate', 'report_findings', 'ask_user'])

    expect(
      receiptToolNamesForRun(
        ctx({ run: run({ promptRef: RECEIPT_REPAIR_PROMPT_REF }), reviewing: true }),
      ),
    ).toEqual(['submit_addresses', 'ask_user'])

    const fallback = receiptToolNamesForRun(
      ctx({ run: run({ promptRef: RECEIPT_REPAIR_PROMPT_REF }), reviewing: false }),
    )
    expect(fallback).toContain('create_notice')
    expect(fallback).toContain('report_deliverables')
  })

  it('定时任务触发的聊天 run 无人值守：只读不给工具，非只读只给 emit_event', () => {
    const edit = receiptToolNamesForRun(
      ctx({
        run: run({ purpose: 'chat', ruleId: 'rule-1', threadId: 'th-1' }),
        stage: { judge: { maxFails: 1 } },
        reviewing: true,
      }),
    )
    expect(edit).toEqual(['emit_event'])
    for (const banned of [
      'ask_user',
      'create_notice',
      'resolve_cards',
      'schedule_recheck',
      'spawn_tasks',
      'add_note',
    ]) {
      expect(edit).not.toContain(banned)
    }

    expect(
      receiptToolNamesForRun(
        ctx({
          run: run({ purpose: 'chat', ruleId: 'rule-1', access: 'read' }),
        }),
      ),
    ).toEqual([])

    // 补回执标记即使出现在定时聊天 run 上也不放开 ask_user
    expect(
      receiptToolNamesForRun(
        ctx({
          run: run({
            purpose: 'chat',
            ruleId: 'rule-1',
            promptRef: RECEIPT_REPAIR_PROMPT_REF,
          }),
          reviewing: true,
        }),
      ),
    ).toEqual(['emit_event'])

    // 普通聊天 run（没有 ruleId）仍按原口径开放基础工具
    const manualChat = receiptToolNamesForRun(ctx({ run: run({ purpose: 'chat', ruleId: null }) }))
    expect(manualChat).toContain('ask_user')
    expect(manualChat).toContain('spawn_tasks')
  })
})
