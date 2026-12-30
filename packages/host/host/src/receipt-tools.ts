/** 本轮开放哪些 MCP 工具的纯函数口径：供调度器写入 turn.env，不改数据库字段。 */
import type { RunRow, WorkflowStage } from '@workbench/protocol/entities'
import type { McpToolName } from '@workbench/plugins-kit/mcp-tools'
import { RECEIPT_REPAIR_PROMPT_REF } from '@workbench/kernel/scopes/task-effects'

export interface ReceiptToolsContext {
  run: Pick<
    RunRow,
    'purpose' | 'agentId' | 'script' | 'threadId' | 'promptRef' | 'access' | 'ruleId'
  >
  /** 本轮所属阶段（非阶段 run 或阶段已删为 null）。 */
  stage: Pick<WorkflowStage, 'judge'> | null
  /** 当前任务是否有需要在本阶段处置的评审报告（由 host-views 用内核 review 口径算好传入）。 */
  reviewing: boolean
}

/** 按本轮出口筛选语义工具；补回执轮只暴露补交所需的那几个。 */
export function receiptToolNamesForRun(ctx: ReceiptToolsContext): McpToolName[] {
  const { run, stage, reviewing } = ctx
  if (run.agentId === null || run.script != null) return []
  // 定时任务触发的聊天 run 无人值守且无任务/界面落点：不开放会卡在等待、派活或建卡的工具。
  if (run.purpose === 'chat' && run.ruleId !== null) {
    return run.access === 'read' ? [] : ['emit_event']
  }
  const isGate = run.purpose === 'stage' && stage?.judge != null

  if (run.promptRef === RECEIPT_REPAIR_PROMPT_REF) {
    if (isGate) return ['pass_gate', 'fail_gate', 'report_findings', 'ask_user']
    if (reviewing) return ['submit_addresses', 'ask_user']
  }

  const base = new Set<McpToolName>(['ask_user', 'create_notice', 'resolve_cards'])
  if (run.access !== 'read') {
    base.add('schedule_recheck')
    base.add('emit_event')
    base.add('spawn_tasks')
  }
  if (run.threadId !== null && run.purpose !== 'chat') base.add('add_note')
  if (run.purpose === 'stage') base.add('report_deliverables')
  if (isGate) {
    base.add('pass_gate')
    base.add('fail_gate')
    base.add('report_findings')
  }
  if (reviewing && run.purpose === 'stage' && !isGate) base.add('submit_addresses')
  return [...base]
}
