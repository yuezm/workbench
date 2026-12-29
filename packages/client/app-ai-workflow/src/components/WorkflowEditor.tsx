import { useState, type ReactElement, type ReactNode } from 'react'
import { numberedAcceptance } from '@workbench/protocol/acceptance'
import {
  STAGE_EXIT_GUARDS,
  stageKindOf,
  type EntryMode,
  type OnChildrenSettled,
  type Runtime,
  type SpawnPolicy,
  type StageExitGuard,
  type StageExitInput,
  type StageHandoff,
  type StageHandoffGuard,
  type StageHandoffThreadPolicy,
  type StageInput,
  type StageScript,
  type WorkflowInput,
  type WorkflowStage,
  type WorkflowTier,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import { Field } from '@workbench/client-ui-kit/field'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Input } from '@workbench/client-ui-primitives/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@workbench/client-ui-primitives/select'
import { SortHandle } from '@workbench/client-ui-kit/sort-handle'
import { Switch } from '@workbench/client-ui-primitives/switch'
import { Textarea } from '@workbench/client-ui-primitives/textarea'
import { cn } from '@workbench/client-ui-kit/cn'
import { useRowDrag } from '@workbench/client-ui-kit/use-row-drag'
import { useKernelView } from '@workbench/client-shell/useKernelView'
import { STAGE_KIND_META } from '../model/stage-kinds'
import {
  addStep,
  applyScriptPatch,
  cleanScript,
  formatArgLines,
  formatEnvLines,
  defaultScript,
  parseArgLines,
  parseEnvLines,
  patchStep,
  removeStep,
  SCRIPT_MAX_STEPS,
  SCRIPT_TIMEOUT_CHOICES,
} from '../model/stage-script'
import {
  dropStageIndexes,
  emptyStage,
  firstUserStageIndex,
  insertUserStage,
  isTerminalStage,
  nextUserStageName,
  userStageRange,
  withBuiltinStages,
  type NormalizedStage,
} from '../model/stage-draft'
import { WorkflowIcon } from './icons'

type DraftWorkflow = { name: string; description?: string; stages: NormalizedStage[] }

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

interface WorkflowEditorProps {
  workflow: WorkflowWithStages | null
  /** 预填草稿（从 SOP 模板新建时用）；给了就以它为准，忽略 `workflow` 的推导 */
  initial?: WorkflowInput | null
  onSave: (input: WorkflowInput) => Promise<void>
  onCancel: () => void
}

function indexOfId(workflow: WorkflowWithStages, id: string | null): number {
  if (!id) return -1
  return workflow.stages.findIndex((s) => s.id === id)
}

/** 多行输入保留原文：半截内容解析成空会把用户刚敲的字擦掉 */
function ScriptLinesField({
  label,
  placeholder,
  rows,
  initial,
  parse,
  onCommit,
}: {
  label: string
  placeholder: string
  rows: number
  initial: string
  parse: (text: string) => unknown
  onCommit: (parsed: unknown) => void
}): ReactElement {
  const [text, setText] = useState(initial)
  return (
    <Textarea
      aria-label={label}
      rows={rows}
      value={text}
      placeholder={placeholder}
      onChange={(event) => {
        setText(event.target.value)
        onCommit(parse(event.target.value))
      }}
    />
  )
}

/** 闸门在 UI 单列进入方式，与协议阶段类别是两件事 */
type EntryKind = EntryMode | 'gate' | 'script-gate'

function entryKindOf(stage: StageInput): EntryKind {
  if (!stage.judge) return stage.entryMode
  // 闸门有两种判定者：智能体（回执 verdict）与脚本（退出码），类型下拉分开列
  return stage.entryMode === 'script' ? 'script-gate' : 'gate'
}

function hasFlowDetail(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'agent' || kind === 'gate' || kind === 'script' || kind === 'script-gate'
}

/** 交接与拆子任务只属于真干活的智能体阶段：闸门只判定过没过，不交接、不拆子任务。 */
/** 派单挂在「离开阶段」上：会跑单的阶段（交给智能体 / 闸门 / 执行脚本）才有自动触发条件。 */
function hasHandoffDetail(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'agent' || kind === 'gate' || kind === 'script' || kind === 'script-gate'
}

function hasRelayDetail(stage: StageInput): boolean {
  return entryKindOf(stage) === 'agent'
}

/** 仅智能体阶段展示并保留「要干什么」：脚本无提示词 */
function hasInstructions(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'agent' || kind === 'gate'
}

const SCRIPT_BLOCK_HINT =
  '不产生提示词、不续会话；每一步的退出码就是一条闸门证据（全 0 才算跑过）。' +
  '步骤共用同一条命令与同一份超时预算，只换参数。'

/** 验收只属于闸门：脚本闸门也可配，脚本与智能体共用验收口径 */
function hasAcceptance(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'gate' || kind === 'script-gate'
}

/** 脚本阶段自带超时且优先，隐藏阶段超时免得成为无效配置 */
function hasStageTimeout(stage: StageInput): boolean {
  return hasInstructions(stage)
}

/** 仅自定义且不派活的阶段可配「轮到你」提醒 */
function canNotifyOnPark(stage: StageInput): boolean {
  const builtin = stage.builtin ?? null
  return builtin === null && (stage.entryMode === 'user' || stage.entryMode === 'none')
}

const STAGE_TIER_CHOICES = [
  { value: 'quick', label: '所有任务（快档也进）' },
  { value: 'standard', label: 'standard 及以上（快档跳过）' },
  { value: 'full', label: '仅 full（只有人验收的单才进）' },
] as const

function canSetTier(stage: StageInput): boolean {
  return (stage.builtin ?? null) === null
}

const STAGE_TIMEOUT_CHOICES = [
  { value: 'default', label: '默认（60 分钟）' },
  { value: String(10 * 60_000), label: '10 分钟' },
  { value: String(30 * 60_000), label: '30 分钟' },
  { value: String(60 * 60_000), label: '60 分钟' },
  { value: String(90 * 60_000), label: '90 分钟' },
  { value: String(120 * 60_000), label: '2 小时' },
  { value: String(180 * 60_000), label: '3 小时' },
] as const

const HANDOFF_GUARD_LABELS: Record<StageHandoffGuard, string> = {
  done: '跑完时',
  errored: '出错时',
  passed: '通过时',
  failed: '未通过时',
  manual: '人工拖动时',
}

function guardChoicesFor(stage: StageInput): Array<{ value: StageHandoffGuard; label: string }> {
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
function landingStageIdOf(target: WorkflowWithStages | undefined): string | null {
  return (
    target?.stages.find((item) => item.entryMode === 'agent' || item.entryMode === 'script')?.id ??
    null
  )
}

function defaultHandoff(stage: StageInput, workflows: readonly WorkflowWithStages[]): StageHandoff {
  const first = guardChoicesFor(stage)[0]
  const target = workflows[0]
  return {
    on: first.value,
    workflowId: target.id,
    stageId: landingStageIdOf(target),
  }
}

const EXIT_ROW_META: Record<StageExitGuard, { label: string; fallback: string }> = {
  done: { label: '完成时', fallback: '默认（下一阶段）' },
  errored: { label: '出错时', fallback: '默认（停在这里等人）' },
  passed: { label: '通过时', fallback: '默认（下一阶段）' },
  failed: { label: '未通过时', fallback: '默认（停在这里等人）' },
}

function exitRowsFor(stage: StageInput): StageExitGuard[] {
  return stage.judge ? ['passed', 'failed', 'errored'] : ['done', 'errored']
}

function exitOf(stage: NormalizedStage, guard: StageExitGuard): StageExitInput | undefined {
  return stage.exits.find((exit) => exit.on === guard)
}

/** 保存前归一不展示字段：内核会拒收这些不可见配置，instructions 留待切回智能体 */
function pruneByEntryKind(stage: NormalizedStage): NormalizedStage {
  const kind = entryKindOf(stage)
  const isScript = kind === 'script' || kind === 'script-gate'
  if (kind === 'agent' || kind === 'script') {
    return {
      ...stage,
      entryMode: isScript ? 'script' : 'agent',
      agentId: isScript ? null : stage.agentId,
      script: isScript ? cleanScript(stage.script) : null,
      judge: null,
      // 验收是闸门的判据清单：执行阶段不给自己判分
      acceptance: [],
      instructions: isScript ? '' : stage.instructions,
      runTimeoutMs: isScript ? null : (stage.runTimeoutMs ?? null),
      // 判定两侧的出口只有判定阶段才有，切回普通阶段要一并收掉，否则内核整份拒收
      exits: stage.exits.filter((exit) => exit.on === 'done' || exit.on === 'errored'),
    }
  }
  if (kind === 'gate' || kind === 'script-gate') {
    return {
      ...stage,
      entryMode: isScript ? 'script' : 'agent',
      agentId: isScript ? null : stage.agentId,
      script: isScript ? cleanScript(stage.script) : null,
      // 验收照常展示：脚本回执块里的 `checks[].acceptance` 与智能体闸门是同一份口径
      instructions: isScript ? '' : stage.instructions,
      acceptance: stage.acceptance,
      runTimeoutMs: isScript ? null : (stage.runTimeoutMs ?? null),
      // 判定阶段跑完不给结论就不算离开，done 这一支永远不触发
      exits: stage.exits.filter((exit) => exit.on !== 'done'),
      handoffs: (stage.handoffs ?? []).filter((handoff) => handoff.on !== 'done'),
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
    }
  }
  return {
    id: stage.id,
    name: stage.name,
    entryMode: stage.entryMode,
    builtin: stage.builtin ?? null,
    agentId: null,
    // 不派活 / 不判定的阶段没有 run：出口表与判定者都清空，只留人工拖动派单
    exits: [],
    handoffs: (stage.handoffs ?? []).filter((handoff) => handoff.on === 'manual'),
    subtaskStageId: null,
    onChildrenSettled: null,
    spawnPolicy: null,
    instructions: stage.instructions,
    acceptance: [],
    runTimeoutMs: null,
    notifyOnPark: stage.notifyOnPark ?? false,
    minTier: stage.minTier ?? 'quick',
    judge: null,
    script: null,
  }
}

/** 终态不展示交接且内核拒收，保存前清空出口与派单 */
function pruneStage(stage: NormalizedStage): NormalizedStage {
  const pruned = pruneByEntryKind(stage)
  if (!isTerminalStage(stage)) return pruned
  // 终态没有「离开」这回事：出口表与派单永远不触发，留着就是看不见的配置
  return { ...pruned, exits: [], handoffs: [] }
}

/** 下标型流转目标是否越界：越界说明它指向的阶段已被删掉 */
function outOfRange(index: number | null | undefined, count: number): boolean {
  return index != null && (index < 0 || index >= count)
}

/** 阶段上是否挂着已失效的出口目标（出口表里任一条 goto 指到已删阶段） */
function hasDanglingTarget(stage: NormalizedStage, count: number): boolean {
  return stage.exits.some((exit) => exit.do === 'goto' && outOfRange(exit.stageIndex, count))
}

/** 引用已失效时回落空串，让 Select 显示占位文案而不是一片空白 */
function picked(raw: string | null | undefined, values: readonly string[]): string {
  return raw != null && values.includes(raw) ? raw : ''
}

/** 前端只拦必填与失效引用；自指等语义规则仍归内核 */
interface DraftErrors {
  name?: string
  form?: string
  stageIndex?: number
  stageName?: string
}

function validateDraft(draft: DraftWorkflow, scriptRuntimes: readonly Runtime[]): DraftErrors {
  const scriptRuntimeIds = scriptRuntimes.map((runtime) => runtime.id)
  const errors: DraftErrors = {}
  if (draft.name.trim() === '') errors.name = '工作流名称必填'
  const count = draft.stages.length

  const unnamed = draft.stages.findIndex((stage) => stage.name.trim() === '')
  if (unnamed >= 0) return { ...errors, stageIndex: unnamed, stageName: '阶段名称必填' }

  const dangling = draft.stages.findIndex((stage) => hasDanglingTarget(stage, count))
  if (dangling >= 0) {
    const label = draft.stages[dangling].name.trim()
    return {
      ...errors,
      stageIndex: dangling,
      form: `「${label}」的流转目标已不在阶段列表里，请重新选择`,
    }
  }

  // 脚本运行时空引用要在保存前就地指出，免得协议层甩字段路径错误
  const badScript = draft.stages.findIndex((stage) => {
    if (stage.entryMode !== 'script') return false
    const id = stage.script?.runtimeId ?? ''
    return id === '' || !scriptRuntimeIds.includes(id)
  })
  if (badScript >= 0) {
    const label = draft.stages[badScript].name.trim()
    const id = draft.stages[badScript].script?.runtimeId ?? ''
    return {
      ...errors,
      stageIndex: badScript,
      form:
        id === ''
          ? `「${label}」选了执行脚本但还没选运行时：先到「设置 → Harness」页新建一条（执行器选「通用命令」，命令填 pnpm 这类），再回来选它`
          : `「${label}」的脚本运行时已停用或被删除，请重新选择`,
    }
  }

  // 运行时存在却没有命令（手改库或老数据）同样无法保存，保存前逐阶段指出
  let noCommand = -1
  let noCommandRuntimeName = ''
  draft.stages.forEach((stage, index) => {
    if (noCommand >= 0 || stage.entryMode !== 'script') return
    const runtime = scriptRuntimes.find((item) => item.id === stage.script?.runtimeId)
    if (runtime !== undefined && runtime.command.trim() === '') {
      noCommand = index
      noCommandRuntimeName = runtime.name
    }
  })
  if (noCommand >= 0) {
    const label = draft.stages[noCommand].name.trim()
    return {
      ...errors,
      stageIndex: noCommand,
      form: `「${label}」的脚本运行时「${noCommandRuntimeName}」没有命令：命令只来自运行时，先到「设置 → Harness」页把它补上`,
    }
  }
  return errors
}

/** 既有工作流还原为草稿：流转目标按 id 转回下标；保留 builtin 键供内核锁名锁位 */
function toDraft(workflow: WorkflowWithStages | null): WorkflowInput {
  if (!workflow) {
    return {
      name: '',
      description: '',
      stages: withBuiltinStages([]),
    }
  }
  const stages = workflow.stages.map((s) => {
    // 出口表按 id 还原下标；视图缺 exits（半迁移或老库）按未配置处理，避免脏行打挂弹窗
    const source = s.exits ?? {}
    const exits: StageExitInput[] = STAGE_EXIT_GUARDS.flatMap<StageExitInput>((guard) => {
      const exit = source[guard]
      if (exit === undefined) return []
      if (exit.do !== 'goto') return [{ on: guard, do: exit.do }]
      const index = indexOfId(workflow, exit.stageId)
      return [{ on: guard, do: 'goto' as const, stageIndex: index >= 0 ? index : null }]
    })
    return {
      id: s.id,
      name: s.name,
      entryMode: s.entryMode,
      builtin: s.builtin ?? null,
      agentId: s.agentId,
      // 必须带回脚本配置，否则编辑既有脚本阶段时脚本块消失并被内核拒收
      script: s.script ?? null,
      exits,
      handoffs: s.handoffs,
      subtaskStageId: s.subtaskStageId ?? null,
      onChildrenSettled: s.onChildrenSettled ?? null,
      spawnPolicy: s.spawnPolicy ?? null,
      instructions: s.instructions ?? '',
      acceptance: s.acceptance ?? [],
      runTimeoutMs: s.runTimeoutMs ?? null,
      notifyOnPark: s.notifyOnPark ?? false,
      minTier: s.minTier ?? 'quick',
      judge: s.judge === null ? null : { maxFails: s.judge.maxFails },
    }
  })
  return {
    name: workflow.name,
    description: workflow.description,
    stages: withBuiltinStages(stages),
  }
}

export interface StageMove {
  stages: NormalizedStage[]
  selected: number
}

/** 阶段重排同步重映射流转下标并跟随选中项，否则目标会指错阶段 */
export function moveStageToIndex(
  stages: readonly NormalizedStage[],
  selected: number,
  i: number,
  j: number,
): StageMove {
  if (i === j || i < 0 || j < 0 || i >= stages.length || j >= stages.length) {
    return { stages: [...stages], selected }
  }
  const shift = (idx: number): number => {
    if (idx === i) return j
    if (i < j) return idx > i && idx <= j ? idx - 1 : idx
    return idx >= j && idx < i ? idx + 1 : idx
  }
  const remap = (idx: number | null | undefined): number | null => (idx == null ? null : shift(idx))
  // 出口表的 goto 也是下标，重排必须同步重映射，否则流转会把任务送错阶段
  const next = stages.map((s) => ({
    ...s,
    exits: s.exits.map((exit) =>
      exit.do === 'goto' ? { ...exit, stageIndex: remap(exit.stageIndex) } : exit,
    ),
  }))
  const [moved] = next.splice(i, 1)
  next.splice(j, 0, moved)
  return { stages: next, selected: shift(selected) }
}

/** 阶段详情里的小节标题：把十多个控件分成「谁来做 / 出口 / 验收 / 派单 / 子任务」 */
function SectionTitle({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}): ReactElement {
  return <p className={cn('text-sm font-semibold text-foreground', className)}>{children}</p>
}

export function WorkflowEditor({
  workflow,
  initial,
  onSave,
  onCancel,
}: WorkflowEditorProps): ReactElement {
  const [draft, setDraft] = useState<DraftWorkflow>(() => {
    const seed = initial ?? toDraft(workflow)
    return { ...seed, stages: withBuiltinStages(seed.stages) }
  })
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<DraftErrors>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [selected, setSelected] = useState(() => firstUserStageIndex(draft.stages))
  const agents = useKernelView('agents.all') ?? []
  // 阶段脚本的连接候选：只列已启用的命令执行器（内核不校验 executorKey，界面替人挡一层）
  const runtimes = useKernelView('runtimes.all') ?? []
  const commandRuntimes = runtimes.filter(
    (runtime) => runtime.enabled && runtime.executorKey === 'command',
  )
  const workflows = useKernelView('workflows.all') ?? []
  const handoffWorkflows = workflows.filter((item) => item.id !== workflow?.id)
  const stagesOfWorkflow = (workflowId: string): WorkflowStage[] =>
    workflows.find((item) => item.id === workflowId)?.stages ?? []

  const patchStage = (i: number, patch: Partial<StageInput>): void =>
    setDraft((d) => ({ ...d, stages: d.stages.map((s, k) => (k === i ? { ...s, ...patch } : s)) }))

  const patchScript = (i: number, patch: Partial<StageScript>): void =>
    patchStage(i, { script: applyScriptPatch(draft.stages[i]?.script, patch) })

  const toScript = (i: number, gated: boolean): void => {
    const stage = draft.stages[i]
    patchStage(i, {
      entryMode: 'script',
      agentId: null,
      judge: gated ? { maxFails: 3 } : null,
      script: stage?.script ?? defaultScript(commandRuntimes[0]?.id ?? ''),
    })
  }

  const patchHandoffs = (i: number, next: readonly StageHandoff[]): void =>
    patchStage(i, { handoffs: [...next] })

  const setExit = (i: number, guard: StageExitGuard, value: string): void => {
    const others = draft.stages[i].exits.filter((exit) => exit.on !== guard)
    if (value === 'default') {
      patchStage(i, { exits: others })
      return
    }
    if (value === 'goto') {
      patchStage(i, { exits: [...others, { on: guard, do: 'goto', stageIndex: null }] })
      return
    }
    patchStage(i, { exits: [...others, { on: guard, do: value as 'await' | 'close' }] })
  }

  /** 出口表的目标阶段（下标）：下拉里只有具体阶段，没有空值项，「清空」走 setExit 的 default 选项 */
  const setExitTarget = (i: number, guard: StageExitGuard, value: string): void => {
    const exits = draft.stages[i].exits.map((exit) =>
      exit.on === guard ? { ...exit, do: 'goto' as const, stageIndex: Number(value) } : exit,
    )
    patchStage(i, { exits })
  }

  const addStage = (): void => {
    const inserted = insertUserStage(draft.stages, emptyStage(nextUserStageName(draft.stages)))
    setDraft((d) => ({ ...d, stages: inserted.stages }))
    setSelected(inserted.index)
  }

  const removeStage = (i: number): void =>
    setDraft((d) => ({ ...d, stages: dropStageIndexes(d.stages, [i]) }))

  const removeSelected = (): void => {
    const i = Math.min(selected, draft.stages.length - 1)
    removeStage(i)
    setSelected(Math.max(0, Math.min(i, draft.stages.length - 2)))
  }

  const applyStageMove = (i: number, j: number): void => {
    const next = moveStageToIndex(draft.stages, selected, i, j)
    setDraft((d) => ({ ...d, stages: next.stages }))
    setSelected(next.selected)
  }

  /** 落点只是行下标：解析交给纯函数，新建阶段无 id 用位置键兜底 */
  const stageKeys = draft.stages.map((s, i) => s.id ?? `new-${i}`)
  const drag = useRowDrag((fromKey, toKey) => {
    applyStageMove(stageKeys.indexOf(fromKey), stageKeys.indexOf(toKey))
  })

  const moveStage = (i: number, dir: -1 | 1): void => {
    applyStageMove(i, i + dir)
  }

  /** 保存为整份阶段定义：保留既有 id 和 builtin 键，由内核识别内置阶段 */
  const save = async (ev: React.FormEvent): Promise<void> => {
    ev.preventDefault()
    setSubmitError(null)
    const input: DraftWorkflow = {
      ...draft,
      name: draft.name.trim(),
      stages: draft.stages.map((stage) => ({
        ...pruneStage(stage),
        name: stage.name.trim(),
        builtin: stage.builtin ?? null,
      })),
    }
    const next = validateDraft(input, commandRuntimes)
    setErrors(next)
    if (Object.keys(next).length > 0) {
      // 出错的阶段要顺手展开，不然提示藏在看不见的右侧面板里
      if (next.stageIndex !== undefined) setSelected(next.stageIndex)
      return
    }

    setSaving(true)
    try {
      await onSave(input)
    } catch (e) {
      setSubmitError(`保存失败：${errMsg(e)}`)
    } finally {
      setSaving(false)
    }
  }

  const clearError = (key: keyof DraftErrors): void =>
    setErrors((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })

  const targetOptions = draft.stages.map((s, i) => ({ i, name: s.name || `阶段${i + 1}` }))
  const index = Math.min(selected, draft.stages.length - 1)
  const stage = draft.stages[index]
  const script = stage.script
  const handoffs = stage.handoffs ?? []
  const kind = stageKindOf(stage)
  const kindMeta = STAGE_KIND_META[kind]
  const builtin = stage.builtin != null
  const range = userStageRange(draft.stages)
  const targetValues = targetOptions.map((t) => String(t.i))
  const agentIds = agents.map((a) => a.id)
  const commandRuntimeIds = commandRuntimes.map((runtime) => runtime.id)
  /** 命令来自所选运行时；界面只读展示实际会执行什么 */
  const scriptRuntimeCommand = ((): string => {
    const id = stage.script?.runtimeId ?? ''
    return (commandRuntimes.find((runtime) => runtime.id === id)?.command ?? '').trim()
  })()
  const handoffWorkflowIds = handoffWorkflows.map((w) => w.id)
  /** 复制脚本配置后递增刷新代号，强制本地保留原文的输入框重新挂载 */
  const [scriptRevision, setScriptRevision] = useState(0)
  const copySources = draft.stages
    .map((item, at) => ({ item, at }))
    .filter(
      (entry): entry is { item: NormalizedStage & { script: StageScript }; at: number } =>
        entry.at !== index &&
        entry.item.entryMode === 'script' &&
        (entry.item.script?.steps.length ?? 0) > 0,
    )
    .map(({ item, at }) => ({
      index: at,
      name: item.name.trim() === '' ? `阶段${at + 1}` : item.name.trim(),
      script: item.script,
    }))
  const copyScriptFrom = (source: StageScript): void => {
    patchScript(index, {
      ...(commandRuntimeIds.includes(source.runtimeId) ? { runtimeId: source.runtimeId } : {}),
      steps: source.steps.map((step) => ({
        label: step.label,
        args: [...step.args],
        ...(step.acceptance === undefined ? {} : { acceptance: step.acceptance }),
      })),
      cwd: source.cwd,
      env: { ...source.env },
      timeoutMs: source.timeoutMs,
      runAll: source.runAll ?? true,
    })
    setScriptRevision((n) => n + 1)
  }
  const guardChoices = guardChoicesFor(stage)
  const subtaskStageIds = draft.stages.flatMap((s) => (s.id === undefined ? [] : [s.id]))
  const n = index + 1
  const entryKind = entryKindOf(stage)
  const stageErrors = errors.stageIndex === index ? errors : null
  const acceptanceItems = numberedAcceptance(
    (stage.acceptance ?? []).map((item) => item.trim()).filter((item) => item !== ''),
  )

  return (
    <form className="flex min-h-0 flex-1 flex-col gap-5" onSubmit={save}>
      {/* 字段区自己滚动：标题、校验错误与底部保存/取消始终留在视口里 */}
      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-1">
        <div className="flex items-center gap-2">
          <WorkflowIcon className="size-3.5 translate-y-px text-brand" />
          <div className="flex flex-col">
            <h3 className="text-base font-semibold text-foreground">工作流定义</h3>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <Field label="名称" className="w-56" required error={errors.name}>
            <Input
              aria-label="工作流名称"
              value={draft.name}
              onChange={(e) => {
                clearError('name')
                setDraft((d) => ({ ...d, name: e.target.value }))
              }}
            />
          </Field>
          <Field label="描述" className="min-w-0 flex-1">
            <Input
              aria-label="工作流描述"
              value={draft.description ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
            />
          </Field>
        </div>

        <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-xs font-medium text-faint-foreground">阶段</span>
            <ul className="flex flex-col gap-1" aria-label="阶段列表">
              {draft.stages.map((s, i) => {
                const isActive = i === index
                /** 内置阶段不给排序入口：位置由系统按类别排定，拖动也接不了落点 */
                const movable = s.builtin == null
                const key = stageKeys[i]
                return (
                  <li
                    key={key}
                    {...(movable ? drag.rowProps(key) : {})}
                    className={cn(
                      'group flex items-center gap-1 rounded-lg transition-colors duration-150',
                      drag.draggingId === key ? 'opacity-40' : undefined,
                      // 落点只换底色不加边框：拖动过程中行高不能变，否则整份列表会跳
                      drag.overId === key && 'bg-primary/[0.08]',
                    )}
                  >
                    <button
                      type="button"
                      aria-label={`阶段${i + 1}`}
                      aria-current={isActive ? 'true' : undefined}
                      className={cn(
                        'flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors duration-150 outline-none',
                        'focus-visible:ring-2 focus-visible:ring-ring/60',
                        isActive
                          ? 'bg-primary/15 text-foreground'
                          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                      onClick={() => setSelected(i)}
                    >
                      <span
                        className={cn(
                          'grid size-5 shrink-0 place-items-center rounded-md text-xs font-medium',
                          isActive ? 'bg-primary/25 text-brand' : 'bg-accent text-faint-foreground',
                        )}
                      >
                        {i + 1}
                      </span>
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          STAGE_KIND_META[stageKindOf(s)].dot,
                        )}
                        aria-hidden="true"
                      />
                      <span className="truncate">{s.name || `阶段${i + 1}`}</span>
                    </button>

                    {/* 抓手支持鼠标拖行与聚焦后按 ↑ / ↓；内置阶段无抓手 */}
                    {movable && (
                      <SortHandle
                        label={`拖动排序：阶段${i + 1}`}
                        onMoveUp={i > range.start ? () => moveStage(i, -1) : undefined}
                        onMoveDown={i < range.end - 1 ? () => moveStage(i, 1) : undefined}
                        className={cn(
                          'transition-opacity duration-150',
                          'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
                          isActive && 'opacity-100',
                        )}
                      />
                    )}
                  </li>
                )
              })}
            </ul>
            <Button type="button" variant="secondary" size="sm" onClick={addStage}>
              添加阶段
            </Button>
          </div>

          <div className="rounded-xl border border-border bg-card p-3">
            <div className="flex items-end gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-primary/15 text-xs font-medium text-brand">
                {n}
              </span>
              <Field
                label="名称"
                className="min-w-0 flex-1"
                required
                error={stageErrors?.stageName}
              >
                <Input
                  aria-label={`阶段${n}名称`}
                  value={stage.name}
                  // 内置阶段的名称由系统锁定：只读（不是 disabled——值仍要能读、能聚焦、能被读屏取到）
                  readOnly={builtin}
                  aria-readonly={builtin ? true : undefined}
                  onChange={(e) => {
                    clearError('stageName')
                    patchStage(index, { name: e.target.value })
                  }}
                />
              </Field>
              {/* 自建阶段一律是「进行中」，在编辑器里这个徽标只会让人误以为阶段正在运行 */}
              {kind !== 'active' && (
                <span
                  className={cn(
                    'mb-1.5 rounded-sm px-1.5 py-0.5 text-xs',
                    kindMeta.chip,
                    kindMeta.text,
                  )}
                >
                  {kindMeta.label}
                </span>
              )}
              {builtin && (
                <span className="mb-1.5 rounded-sm bg-accent px-1.5 py-0.5 text-xs text-muted-foreground">
                  内置
                </span>
              )}
              {!builtin && (
                <Button
                  type="button"
                  variant="quiet-destructive"
                  size="sm"
                  onClick={removeSelected}
                >
                  删除
                </Button>
              )}
            </div>

            <div className="mt-3 border-t border-border pt-3">
              <SectionTitle>谁来做</SectionTitle>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <Field label="类型" className="w-44">
                  <Select
                    value={entryKindOf(stage)}
                    onValueChange={(v) => {
                      // 切到判定：自动交给智能体并给出默认护栏；切走则清掉判定者
                      if (v === 'gate') {
                        patchStage(index, {
                          entryMode: 'agent',
                          judge: { maxFails: 3 },
                          script: null,
                        })
                        return
                      }
                      if (v === 'script' || v === 'script-gate') {
                        toScript(index, v === 'script-gate')
                        return
                      }
                      patchStage(index, { entryMode: v as EntryMode, judge: null, script: null })
                    }}
                  >
                    <SelectTrigger aria-label={`阶段${n}类型`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">不交接</SelectItem>
                      <SelectItem value="agent">智能体</SelectItem>
                      <SelectItem value="script">执行脚本</SelectItem>
                      <SelectItem value="gate">智能体闸门</SelectItem>
                      <SelectItem value="script-gate">脚本闸门</SelectItem>
                      <SelectItem value="user">交给用户</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                {stage.entryMode === 'agent' && (
                  <Field label="智能体" className="min-w-0 flex-1">
                    <Select
                      value={picked(stage.agentId, agentIds)}
                      onValueChange={(v) => patchStage(index, { agentId: v || null })}
                    >
                      <SelectTrigger aria-label={`阶段${n}智能体`} className="w-full">
                        <SelectValue placeholder="选择" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">选择</SelectItem>
                        {agents.map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            {a.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
                {stage.entryMode === 'script' && script && (
                  <div className="mt-3 flex w-full flex-col gap-2 rounded-md border border-border p-3">
                    {/* 没有命令运行时 = 这个阶段类型暂时配不上：说清怎么补，别只留一个空下拉 */}
                    {commandRuntimes.length === 0 && (
                      <p className="text-xs text-warning">
                        还没有「通用命令」运行时：到「设置 →
                        Harness」页新建一条（执行器选「通用命令」），再回来选。
                      </p>
                    )}
                    {/* 命令不在阶段上：选了运行时就用这条运行时的命令，界面只把它读出来给人看 */}
                    <div className="flex flex-wrap items-start gap-2">
                      <Field label="运行时" className="w-44">
                        <Select
                          value={picked(script.runtimeId, commandRuntimeIds)}
                          onValueChange={(v) => patchScript(index, { runtimeId: v })}
                        >
                          <SelectTrigger aria-label={`阶段${n}脚本运行时`} className="w-full">
                            <SelectValue placeholder="选择" />
                          </SelectTrigger>
                          <SelectContent>
                            {commandRuntimes.map((runtime) => (
                              <SelectItem key={runtime.id} value={runtime.id}>
                                {runtime.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>
                    {/* 命令只读展示：整行铺开而不是塞进 176px 的列里，长路径也读得全 */}
                    <p className="text-xs text-faint-foreground">
                      {!commandRuntimeIds.includes(script.runtimeId)
                        ? '先选一条命令运行时。'
                        : scriptRuntimeCommand === ''
                          ? '所选运行时没有命令，到「设置 → Harness」页补上。'
                          : `命令：${scriptRuntimeCommand}（用运行时上的那条）`}
                    </p>
                    {copySources.length > 0 && (
                      <Field label="复制自" className="w-44">
                        <Select
                          value=""
                          onValueChange={(v) => copyScriptFrom(copySources[Number(v)].script)}
                        >
                          <SelectTrigger aria-label={`阶段${n}复制脚本配置`} className="w-full">
                            <SelectValue placeholder="从其它阶段复制" />
                          </SelectTrigger>
                          <SelectContent>
                            {copySources.map((source, position) => (
                              <SelectItem key={source.index} value={String(position)}>
                                {source.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    )}
                    <div className="flex flex-col gap-2 border-t border-border pt-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs text-muted-foreground">
                          步骤（按顺序执行，退出码即证据）
                        </p>
                        <Button
                          type="button"
                          variant="quiet"
                          size="sm"
                          aria-label={`阶段${n}添加步骤`}
                          disabled={script.steps.length >= SCRIPT_MAX_STEPS}
                          onClick={() => patchScript(index, { steps: addStep(script.steps) })}
                        >
                          添加步骤
                        </Button>
                      </div>
                      {script.steps.map((step, at) => (
                        <div
                          key={`step-${stage.id ?? index}-${at}-${scriptRevision}`}
                          className="flex flex-col gap-2 rounded-md border border-border p-2"
                        >
                          <div className="flex flex-wrap items-end gap-2">
                            <Field label={`步骤 ${at + 1}`} className="min-w-0 flex-1">
                              <Input
                                aria-label={`阶段${n}步骤${at + 1}标签`}
                                value={step.label}
                                placeholder="这一步证明什么（留空 = 用命令 + 参数）"
                                onChange={(event) =>
                                  patchScript(index, {
                                    steps: patchStep(script.steps, at, {
                                      label: event.target.value,
                                    }),
                                  })
                                }
                              />
                            </Field>
                            {/* 验收序号只在脚本闸门上有消费者：把这条证据钉到某条验收上 */}
                            {entryKind === 'script-gate' && (
                              <Field label="对应验收" className="w-40">
                                <Select
                                  value={step.acceptance == null ? 'none' : String(step.acceptance)}
                                  onValueChange={(v) =>
                                    patchScript(index, {
                                      steps: patchStep(script.steps, at, {
                                        acceptance: v === 'none' ? undefined : Number(v),
                                      }),
                                    })
                                  }
                                >
                                  <SelectTrigger
                                    aria-label={`阶段${n}步骤${at + 1}验收`}
                                    className="w-full"
                                  >
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">不与验收挂钩</SelectItem>
                                    {acceptanceItems.map((_, order) => (
                                      <SelectItem key={order} value={String(order + 1)}>
                                        {`第 ${order + 1} 条`}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </Field>
                            )}
                            <Button
                              type="button"
                              variant="quiet"
                              size="sm"
                              aria-label={`阶段${n}删除步骤${at + 1}`}
                              disabled={script.steps.length <= 1}
                              onClick={() =>
                                patchScript(index, { steps: removeStep(script.steps, at) })
                              }
                            >
                              删除
                            </Button>
                          </div>
                          <ScriptLinesField
                            key={`args-${stage.id ?? index}-${at}-${scriptRevision}`}
                            label={`阶段${n}步骤${at + 1}参数`}
                            rows={2}
                            placeholder={'check\n--reporter=dot'}
                            initial={formatArgLines(step.args)}
                            parse={(text) => parseArgLines(text)}
                            onCommit={(parsed) =>
                              patchScript(index, {
                                steps: patchStep(script.steps, at, {
                                  args: parsed as readonly string[],
                                }),
                              })
                            }
                          />
                        </div>
                      ))}
                      <Field label="跑法" className="w-52">
                        <Select
                          value={script.runAll === false ? 'stop' : 'all'}
                          onValueChange={(v) => patchScript(index, { runAll: v === 'all' })}
                        >
                          <SelectTrigger aria-label={`阶段${n}脚本跑法`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">全部跑完再判（证据全）</SelectItem>
                            <SelectItem value="stop">首个失败即停（省时间）</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <Field label="工作目录" className="min-w-0 flex-1">
                        <Input
                          aria-label={`阶段${n}脚本工作目录`}
                          value={script.cwd ?? ''}
                          placeholder="留空 = 工作区文件夹"
                          onChange={(event) =>
                            patchScript(index, { cwd: event.target.value.trim() || null })
                          }
                        />
                      </Field>
                      <Field label="超时" className="w-36">
                        <Select
                          value={String(script.timeoutMs ?? SCRIPT_TIMEOUT_CHOICES[1].value)}
                          onValueChange={(v) => patchScript(index, { timeoutMs: Number(v) })}
                        >
                          <SelectTrigger aria-label={`阶段${n}脚本超时`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {SCRIPT_TIMEOUT_CHOICES.map((choice) => (
                              <SelectItem key={choice.value} value={choice.value}>
                                {choice.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>
                    <Field label="环境变量（一行一个 KEY=VALUE）">
                      <ScriptLinesField
                        key={`env-${stage.id ?? index}-${scriptRevision}`}
                        label={`阶段${n}脚本环境变量`}
                        rows={2}
                        placeholder="CI=1"
                        initial={formatEnvLines(script.env)}
                        parse={(text) => parseEnvLines(text)}
                        onCommit={(parsed) =>
                          patchScript(index, { env: parsed as Record<string, string> })
                        }
                      />
                    </Field>
                    <p className="text-xs text-faint-foreground">{SCRIPT_BLOCK_HINT}</p>
                  </div>
                )}
              </div>
            </div>

            {/* 最低档位与是否派活无关，须放在 hasFlowDetail 外让人肉阶段也能配 */}
            {canSetTier(stage) && (
              <Field label="最低档位" className="mt-3 w-56">
                <Select
                  value={stage.minTier ?? 'quick'}
                  onValueChange={(v) => patchStage(index, { minTier: v as WorkflowTier })}
                >
                  <SelectTrigger aria-label={`阶段${n}最低档位`} className="w-full">
                    <SelectValue placeholder="所有任务" />
                  </SelectTrigger>
                  <SelectContent>
                    {STAGE_TIER_CHOICES.map((choice) => (
                      <SelectItem key={choice.value} value={choice.value}>
                        {choice.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}

            {!hasFlowDetail(stage) ? (
              <p className="mt-3 text-xs text-faint-foreground">
                {stage.entryMode === 'user'
                  ? '交给用户：进到本阶段就停下等人处理。'
                  : '不交接：不派活，由你在看板上拖到下一阶段。'}
              </p>
            ) : (
              <>
                <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
                  <SectionTitle>出口</SectionTitle>
                  {exitRowsFor(stage).map((guard) => {
                    const exit = exitOf(stage, guard)
                    const value = exit === undefined ? 'default' : exit.do
                    return (
                      <div key={guard} className="flex flex-wrap items-end gap-2">
                        {/* 宽度按最长缺省文案（「默认（停在这里等人）」）留够，别把去向截断 */}
                        <Field label={EXIT_ROW_META[guard].label} className="w-52">
                          <Select value={value} onValueChange={(v) => setExit(index, guard, v)}>
                            <SelectTrigger
                              aria-label={`阶段${n}${EXIT_ROW_META[guard].label}去向`}
                              className="w-full"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="default">
                                {EXIT_ROW_META[guard].fallback}
                              </SelectItem>
                              <SelectItem value="goto">进入指定阶段</SelectItem>
                              <SelectItem value="await">停在这里等人</SelectItem>
                              <SelectItem value="close">结束并归档</SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                        {exit?.do === 'goto' && (
                          <Field label="目标阶段" className="min-w-0 flex-1">
                            <Select
                              value={picked(
                                exit.stageIndex == null ? null : String(exit.stageIndex),
                                targetValues,
                              )}
                              onValueChange={(v) => setExitTarget(index, guard, v)}
                            >
                              <SelectTrigger
                                aria-label={`阶段${n}${EXIT_ROW_META[guard].label}目标阶段`}
                                className="w-full"
                              >
                                <SelectValue placeholder="选择阶段" />
                              </SelectTrigger>
                              <SelectContent>
                                {targetOptions.map((t) => (
                                  <SelectItem key={t.i} value={String(t.i)}>
                                    {t.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        )}
                      </div>
                    )
                  })}
                </div>

                {stage.judge && (
                  <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-border pt-3">
                    <Field label="放行护栏" className="w-32">
                      <Select
                        value={stage.judge.maxFails == null ? 'none' : String(stage.judge.maxFails)}
                        onValueChange={(v) =>
                          patchStage(index, {
                            judge: { maxFails: v === 'none' ? null : Number(v) },
                          })
                        }
                      >
                        <SelectTrigger aria-label={`阶段${n}放行护栏`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">不设护栏</SelectItem>
                          {[1, 2, 3, 4, 5].map((times) => (
                            <SelectItem key={times} value={String(times)}>
                              {times} 次
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <p className="pb-2 text-xs text-faint-foreground">
                      连续未通过这么多次后放行并留痕；不设护栏 = 一直按未通过走
                    </p>
                  </div>
                )}

                <p className="mt-1 text-xs text-faint-foreground">
                  {!stage.judge
                    ? '「出错」= 崩溃、超时或失联；「结束并归档」= 工单走完。'
                    : entryKind === 'script-gate'
                      ? '按退出码判定（0 通过，非 0 未通过）；拿不到退出码就停下等人。'
                      : '跑完给「通过 / 未通过」判定；没证据就停下等人。'}
                </p>
              </>
            )}

            {hasFlowDetail(stage) && (
              <>
                {/* 阶段要干什么：这段文字会作为提示词的固定指令段交给智能体 */}
                {hasInstructions(stage) && (
                  <Field label="要干什么" className="mt-3">
                    <Textarea
                      aria-label={`阶段${n}要干什么`}
                      className="min-h-24 resize-y"
                      placeholder={
                        '一句话写目标，别写操作清单。例如：\n### 目标\n让 <功能> 在主干上可运行，默认关闭\n\n### 产出\n- 代码：短分支 → PR\n\n### 边界\n- 不动 <模块>；参考做法（可跳过）：小步提交'
                      }
                      value={stage.instructions ?? ''}
                      onChange={(e) => patchStage(index, { instructions: e.target.value })}
                    />
                  </Field>
                )}

                {hasAcceptance(stage) && (
                  <>
                    <SectionTitle className="mt-3 border-t border-border pt-3">验收</SectionTitle>
                    <p className="mt-1 text-xs text-faint-foreground">
                      {entryKind === 'script-gate'
                        ? '每条验收都要有步骤指向（步骤行的「对应验收」），漏一条保存被拒'
                        : '判定时逐条给证据（checks 带 acceptance 序号），漏一条算没结论'}
                    </p>
                    <Field label="验收（一条一行）" className="mt-2">
                      <Textarea
                        aria-label={`阶段${n}验收`}
                        className="min-h-20 resize-y"
                        placeholder={
                          '一条一句、可核对。例如：\n`pnpm check:all` 退出码 0\n新增测试覆盖每条 Given/When/Then\n不改数据库 schema'
                        }
                        value={(stage.acceptance ?? []).join('\n')}
                        onChange={(e) =>
                          patchStage(index, {
                            acceptance: e.target.value.split('\n'),
                          })
                        }
                      />
                    </Field>
                    {acceptanceItems.length === 0 ? (
                      <p className="mt-1 text-xs text-faint-foreground">
                        {entryKind === 'script-gate'
                          ? '没有验收条目：只按退出码判。'
                          : '没有验收条目：只要求一条全 0 的 checks。'}
                      </p>
                    ) : (
                      // 与提示词同口径的 1 基序号：判定者的 checks 用这个号指回条目
                      <ol
                        aria-label={`阶段${n}验收序号`}
                        className="mt-1 flex flex-col gap-0.5 text-xs text-faint-foreground"
                      >
                        {acceptanceItems.map((item, order) => (
                          <li key={`${order}-${item}`} className="tabular-nums">
                            {item}
                          </li>
                        ))}
                      </ol>
                    )}
                  </>
                )}

                {hasStageTimeout(stage) && (
                  <Field label="单轮超时" className="mt-3 w-40">
                    <Select
                      value={stage.runTimeoutMs == null ? 'default' : String(stage.runTimeoutMs)}
                      onValueChange={(v) =>
                        patchStage(index, { runTimeoutMs: v === 'default' ? null : Number(v) })
                      }
                    >
                      <SelectTrigger aria-label={`阶段${n}单轮超时`} className="w-full">
                        <SelectValue placeholder="默认（60 分钟）" />
                      </SelectTrigger>
                      <SelectContent>
                        {STAGE_TIMEOUT_CHOICES.map((choice) => (
                          <SelectItem key={choice.value} value={choice.value}>
                            {choice.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}

                {canNotifyOnPark(stage) && (
                  <div className="mt-3 flex items-center gap-3">
                    <Switch
                      aria-label={`阶段${n}进入时提醒我`}
                      checked={stage.notifyOnPark === true}
                      onCheckedChange={(checked) => patchStage(index, { notifyOnPark: checked })}
                    />
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm">进入这个阶段时提醒我</span>
                      <span className="text-xs text-faint-foreground">
                        任务被移进这里时发一条通知（飞书 /
                        桌面），点「我去处理」即停。默认关：人肉排队的提醒发多了，真告警会沉。
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}

            {hasHandoffDetail(stage) && (
              <>
                {isTerminalStage(stage) ? (
                  // 终态不许派单：内核会拒，界面上也不给这块，省得配了却存不下去
                  <p className="mt-3 border-t border-border pt-3 text-xs text-faint-foreground">
                    已完成 / 已取消是终态，不派单。
                  </p>
                ) : (
                  <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-col gap-1">
                        <SectionTitle>派单</SectionTitle>
                        <p className="text-xs text-faint-foreground">
                          在别的流程建一张新单，本单照常流转。
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="quiet"
                        size="sm"
                        disabled={handoffWorkflows.length === 0}
                        aria-label={`阶段${n}新增派单`}
                        onClick={() =>
                          patchHandoffs(index, [
                            ...handoffs,
                            defaultHandoff(stage, handoffWorkflows),
                          ])
                        }
                      >
                        + 派单
                      </Button>
                    </div>
                    {handoffs.length === 0 && (
                      <p className="text-xs text-faint-foreground">不派单。</p>
                    )}
                    {handoffs.map((handoff, hi) => (
                      <div
                        key={`${handoff.on}-${hi}`}
                        className="flex flex-col gap-2 rounded-md border border-border p-2"
                      >
                        {/* 两行放：五个字段挤一行时，两个可伸缩字段各剩几十像素，工作流 / 阶段名字全被截断 */}
                        <div className="flex flex-wrap items-end gap-2">
                          <Field label="触发" className="w-32 shrink-0">
                            <Select
                              value={picked(
                                handoff.on,
                                guardChoices.map((choice) => choice.value),
                              )}
                              onValueChange={(v) =>
                                patchHandoffs(
                                  index,
                                  handoffs.map((item, k) =>
                                    k === hi ? { ...item, on: v as StageHandoffGuard } : item,
                                  ),
                                )
                              }
                            >
                              <SelectTrigger
                                aria-label={`阶段${n}派单${hi + 1}触发`}
                                className="w-full"
                              >
                                <SelectValue placeholder="触发" />
                              </SelectTrigger>
                              <SelectContent>
                                {guardChoices.map((choice) => (
                                  <SelectItem key={choice.value} value={choice.value}>
                                    {choice.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                          <Field label="目标工作流" className="min-w-0 grow basis-52">
                            <Select
                              value={picked(handoff.workflowId, handoffWorkflowIds)}
                              onValueChange={(v) =>
                                patchHandoffs(
                                  index,
                                  handoffs.map((item, k) =>
                                    k === hi
                                      ? {
                                          ...item,
                                          workflowId: v,
                                          // 换目标流程时一并落到新流程第一个会派活的阶段（与新建一致）
                                          stageId: landingStageIdOf(
                                            workflows.find((row) => row.id === v),
                                          ),
                                        }
                                      : item,
                                  ),
                                )
                              }
                            >
                              <SelectTrigger
                                aria-label={`阶段${n}派单${hi + 1}目标工作流`}
                                className="w-full"
                              >
                                <SelectValue placeholder="选择工作流" />
                              </SelectTrigger>
                              <SelectContent>
                                {handoffWorkflows.map((item) => (
                                  <SelectItem key={item.id} value={item.id}>
                                    {item.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        </div>
                        <div className="flex flex-wrap items-end gap-2">
                          <Field label="目标阶段" className="min-w-0 grow basis-44">
                            <Select
                              value={picked(
                                handoff.stageId,
                                stagesOfWorkflow(handoff.workflowId).map((s) => s.id),
                              )}
                              onValueChange={(v) =>
                                patchHandoffs(
                                  index,
                                  handoffs.map((item, k) =>
                                    k === hi ? { ...item, stageId: v === '' ? null : v } : item,
                                  ),
                                )
                              }
                            >
                              <SelectTrigger
                                aria-label={`阶段${n}派单${hi + 1}目标阶段`}
                                className="w-full"
                              >
                                <SelectValue placeholder="首阶段" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="">首阶段</SelectItem>
                                {stagesOfWorkflow(handoff.workflowId).map((item) => (
                                  <SelectItem key={item.id} value={item.id}>
                                    {item.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                          <Field label="话题" className="w-36 shrink-0">
                            <Select
                              value={handoff.thread ?? 'inherit'}
                              onValueChange={(v) =>
                                patchHandoffs(
                                  index,
                                  handoffs.map((item, k) =>
                                    k === hi
                                      ? { ...item, thread: v as StageHandoffThreadPolicy }
                                      : item,
                                  ),
                                )
                              }
                            >
                              <SelectTrigger
                                aria-label={`阶段${n}派单${hi + 1}话题`}
                                className="w-full"
                              >
                                <SelectValue placeholder="沿用来源话题" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="inherit">沿用来源话题</SelectItem>
                                <SelectItem value="new">新开话题</SelectItem>
                              </SelectContent>
                            </Select>
                          </Field>
                          <Button
                            type="button"
                            variant="quiet"
                            size="sm"
                            aria-label={`阶段${n}删除派单${hi + 1}`}
                            onClick={() =>
                              patchHandoffs(
                                index,
                                handoffs.filter((_, k) => k !== hi),
                              )
                            }
                          >
                            删除
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {hasRelayDetail(stage) && (
              <div className="mt-3 border-t border-border pt-3">
                <SectionTitle>子任务</SectionTitle>
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <Field label="子任务落点阶段" className="min-w-0 flex-1">
                    <Select
                      value={picked(stage.subtaskStageId, subtaskStageIds)}
                      onValueChange={(v) =>
                        patchStage(index, { subtaskStageId: v === '' ? null : v })
                      }
                    >
                      <SelectTrigger aria-label={`阶段${n}子任务落点阶段`} className="w-full">
                        <SelectValue placeholder="跟随当前阶段" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">跟随当前阶段</SelectItem>
                        {/* 候选跟着草稿走：改过的阶段名立刻反映，不用等保存后再打开 */}
                        {draft.stages.map((item, i) =>
                          item.id === undefined ? null : (
                            <SelectItem key={item.id} value={item.id}>
                              {item.name || `阶段${i + 1}`}
                            </SelectItem>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="子任务完成后" className="min-w-0 flex-1">
                    <Select
                      value={stage.onChildrenSettled ?? ''}
                      onValueChange={(v) =>
                        patchStage(index, {
                          onChildrenSettled: v === '' ? null : (v as OnChildrenSettled),
                        })
                      }
                    >
                      <SelectTrigger aria-label={`阶段${n}子任务完成后`} className="w-full">
                        <SelectValue placeholder="按阶段推断" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">按阶段推断</SelectItem>
                        <SelectItem value="wake">唤醒父 Agent</SelectItem>
                        <SelectItem value="notify">仅通知</SelectItem>
                        <SelectItem value="complete">完成父任务</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="允许拆子任务" className="min-w-0 flex-1">
                    <Select
                      value={stage.spawnPolicy ?? ''}
                      onValueChange={(v) =>
                        patchStage(index, { spawnPolicy: v === '' ? null : (v as SpawnPolicy) })
                      }
                    >
                      <SelectTrigger aria-label={`阶段${n}允许拆子任务`} className="w-full">
                        <SelectValue placeholder="允许" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">允许</SelectItem>
                        <SelectItem value="off">禁止</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 悬空目标属于某个阶段：错误条跟着它所在的面板走，而不是只剩页脚一句 */}
      {stageErrors?.form !== undefined && <FormError message={stageErrors.form} />}
      {errors.form !== undefined && stageErrors?.form === undefined && (
        <FormError message={errors.form} />
      )}
      <FormError message={submitError} />

      <div className="flex shrink-0 items-center gap-2 border-t border-border pt-4">
        <Button type="submit" variant="default" size="sm" disabled={saving} className="ml-auto">
          {saving ? '保存中…' : '保存'}
        </Button>
        <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
          取消
        </Button>
      </div>
    </form>
  )
}
