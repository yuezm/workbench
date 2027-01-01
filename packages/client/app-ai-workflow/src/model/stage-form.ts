/** 阶段表单的显示条件与选项：与阶段属性面板、草稿保存前归一共享同一份口径 */
import type {
  EntryMode,
  StageExitGuard,
  StageExitInput,
  StageHandoff,
  StageHandoffGuard,
  StageInput,
  WorkflowWithStages,
} from '@workbench/protocol/entities'

/** 闸门在 UI 单列进入方式，与协议阶段类别是两件事 */
export type EntryKind = EntryMode | 'gate' | 'script-gate'

/** 类型下拉的展示顺序；文案与画布类别徽标共用 ENTRY_KIND_LABEL */
export const ENTRY_KINDS: readonly EntryKind[] = [
  'none',
  'agent',
  'script',
  'gate',
  'script-gate',
  'user',
]

export const ENTRY_KIND_LABEL: Record<EntryKind, string> = {
  none: '不交接',
  agent: '智能体',
  script: '执行脚本',
  gate: '智能体闸门',
  'script-gate': '脚本闸门',
  user: '交给用户',
}

export function entryKindOf(stage: StageInput): EntryKind {
  if (!stage.judge) return stage.entryMode
  // 闸门有两种判定者：智能体（回执 verdict）与脚本（退出码），类型下拉分开列
  return stage.entryMode === 'script' ? 'script-gate' : 'gate'
}

function hasExecutionDetail(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'agent' || kind === 'gate' || kind === 'script' || kind === 'script-gate'
}

/** 出口、验收与单轮超时只属于会跑单或判定的阶段；不交接与交给用户没有流转细则。 */
export function hasFlowDetail(stage: StageInput): boolean {
  return hasExecutionDetail(stage)
}

/** 派单挂在「离开阶段」上：会跑单或判定的阶段才有自动触发条件。 */
export function hasHandoffDetail(stage: StageInput): boolean {
  return hasExecutionDetail(stage)
}

export function hasRelayDetail(stage: StageInput): boolean {
  return entryKindOf(stage) === 'agent'
}

/** 仅智能体阶段展示并保留「要干什么」：脚本无提示词 */
export function hasInstructions(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'agent' || kind === 'gate'
}

export const SCRIPT_BLOCK_HINT =
  '不产生提示词、不续会话；每一步的退出码就是一条闸门证据（全 0 才算跑过）。' +
  '步骤共用同一条命令与同一份超时预算，只换参数。'

/** 验收只属于闸门：脚本闸门也可配，脚本与智能体共用验收口径 */
export function hasAcceptance(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'gate' || kind === 'script-gate'
}

/** 脚本阶段自带超时且优先，隐藏阶段超时免得成为无效配置 */
export function hasStageTimeout(stage: StageInput): boolean {
  return hasInstructions(stage)
}

/** 仅自定义且不派活的阶段可配「轮到你」提醒 */
export function canNotifyOnPark(stage: StageInput): boolean {
  const builtin = stage.builtin ?? null
  return builtin === null && (stage.entryMode === 'user' || stage.entryMode === 'none')
}

export const STAGE_TIER_CHOICES = [
  { value: 'quick', label: '所有任务（快档也进）' },
  { value: 'standard', label: 'standard 及以上（快档跳过）' },
  { value: 'full', label: '仅 full（只有人验收的单才进）' },
] as const

export function canSetTier(stage: StageInput): boolean {
  return (stage.builtin ?? null) === null
}

export const STAGE_TIMEOUT_CHOICES = [
  { value: 'default', label: '默认（60 分钟）' },
  { value: String(10 * 60_000), label: '10 分钟' },
  { value: String(30 * 60_000), label: '30 分钟' },
  { value: String(60 * 60_000), label: '60 分钟' },
  { value: String(90 * 60_000), label: '90 分钟' },
  { value: String(120 * 60_000), label: '2 小时' },
  { value: String(180 * 60_000), label: '3 小时' },
] as const

export const HANDOFF_GUARD_LABELS: Record<StageHandoffGuard, string> = {
  done: '跑完时',
  errored: '出错时',
  passed: '通过时',
  failed: '未通过时',
  manual: '人工拖动时',
}

export function guardChoicesFor(
  stage: StageInput,
): Array<{ value: StageHandoffGuard; label: string }> {
  const kind = entryKindOf(stage)
  const guards: StageHandoffGuard[] =
    kind === 'gate' || kind === 'script-gate'
      ? ['passed', 'failed', 'errored', 'manual']
      : kind === 'agent' || kind === 'script'
        ? ['done', 'errored', 'manual']
        : ['manual']
  return guards.map((value) => ({ value, label: HANDOFF_GUARD_LABELS[value] }))
}

/** 目标流程首个会派活的阶段；没有则由调用方回落首阶段 */
export function landingStageIdOf(target: WorkflowWithStages | undefined): string | null {
  return (
    target?.stages.find((item) => item.entryMode === 'agent' || item.entryMode === 'script')?.id ??
    null
  )
}

export function defaultHandoff(
  stage: StageInput,
  workflows: readonly WorkflowWithStages[],
): StageHandoff {
  const first = guardChoicesFor(stage)[0]
  const target = workflows[0]
  return {
    on: first.value,
    workflowId: target.id,
    stageId: landingStageIdOf(target),
  }
}

export const EXIT_ROW_META: Record<StageExitGuard, { label: string; fallback: string }> = {
  done: { label: '完成时', fallback: '默认（下一阶段）' },
  errored: { label: '出错时', fallback: '默认（进入已阻塞）' },
  passed: { label: '通过时', fallback: '默认（下一阶段）' },
  failed: { label: '未通过时', fallback: '默认（进入已阻塞）' },
}

/** 阶段可产生的出口触发键；不交接与交给用户没有出口。画布手柄与属性面板共用这一份口径。 */
export function exitGuardsOf(stage: StageInput): StageExitGuard[] {
  const kind = entryKindOf(stage)
  if (kind === 'gate' || kind === 'script-gate') return ['passed', 'failed', 'errored']
  if (kind === 'agent' || kind === 'script') return ['done', 'errored']
  return []
}

export function exitOf(
  stage: { exits?: readonly StageExitInput[] },
  guard: StageExitGuard,
): StageExitInput | undefined {
  return (stage.exits ?? []).find((exit) => exit.on === guard)
}

/** 引用已失效时回落空串，让 Select 显示占位文案而不是一片空白 */
export function picked(raw: string | null | undefined, values: readonly string[]): string {
  return raw != null && values.includes(raw) ? raw : ''
}
