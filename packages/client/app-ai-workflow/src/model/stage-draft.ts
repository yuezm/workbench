/** 草稿阶段恒含四个内置阶段；插入排序必须同步重映射流转下标，否则会指向别处 */
import {
  BUILTIN_STAGE_KEYS,
  BUILTIN_STAGE_NAMES,
  STAGE_EXIT_GUARDS,
  duplicateStageNameMessage,
  type BuiltinStageKey,
  type Runtime,
  type StageExitGuard,
  type StageExitInput,
  type StageInput,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import { stripAcceptanceOrdinal } from '@workbench/protocol/acceptance'
import { entryKindOf } from './stage-form'
import { cleanScript } from './stage-script'

export type NormalizedStage = StageInput & { exits: readonly StageExitInput[] }

export interface WorkflowDraft {
  name: string
  description?: string
  stages: NormalizedStage[]
}

export function emptyStage(name: string): NormalizedStage {
  return {
    name,
    entryMode: 'none',
    builtin: null,
    exits: [],
    handoffs: [],
    subtaskStageId: null,
    onChildrenSettled: null,
    spawnPolicy: null,
    instructions: '',
    acceptance: [],
    runTimeoutMs: null,
    notifyOnPark: false,
    minTier: 'quick',
    judge: null,
    script: null,
  }
}

export function builtinStageDraft(key: BuiltinStageKey): NormalizedStage {
  return { ...emptyStage(BUILTIN_STAGE_NAMES[key]), builtin: key }
}

export function builtinKeyOfName(name: string | undefined): BuiltinStageKey | null {
  const trimmed = (name ?? '').trim()
  return BUILTIN_STAGE_KEYS.find((key) => BUILTIN_STAGE_NAMES[key] === trimmed) ?? null
}

export function isUserStage(stage: StageInput): boolean {
  return stage.builtin == null
}

export function isTerminalStage(stage: StageInput): boolean {
  return stage.builtin === 'done' || stage.builtin === 'cancelled'
}

/** 用户阶段区块 [1, 已阻塞下标)：依赖 withBuiltinStages 的固定排序 */
export function userStageRange(stages: readonly StageInput[]): { start: number; end: number } {
  const start = 1
  return { start, end: start + stages.filter(isUserStage).length }
}

/** 默认展开的阶段：第一个自己添加的阶段（模板 / 既有工作流一进来就落在有内容的阶段上）。 */
export function firstUserStageIndex(stages: readonly StageInput[]): number {
  return Math.max(0, stages.findIndex(isUserStage))
}

export function withBuiltinStages(stages: readonly StageInput[]): NormalizedStage[] {
  const claimed = new Map<BuiltinStageKey, { draft: StageInput; from: number }>()
  const users: Array<{ draft: StageInput; from: number }> = []
  stages.forEach((stage, from) => {
    const key = stage.builtin ?? builtinKeyOfName(stage.name)
    if (key !== null && !claimed.has(key)) {
      claimed.set(key, { draft: { ...stage, builtin: key }, from })
      return
    }
    users.push({ draft: stage, from })
  })

  const ordered: StageInput[] = []
  const moved: number[] = []
  const place = (entry: { draft: StageInput; from: number }): void => {
    moved[entry.from] = ordered.length
    ordered.push(entry.draft)
  }
  const take = (key: BuiltinStageKey): void => {
    const entry = claimed.get(key)
    if (entry === undefined) ordered.push(builtinStageDraft(key))
    else place(entry)
  }
  take('todo')
  for (const user of users) place(user)
  take('blocked')
  take('done')
  take('cancelled')

  const target = (index: number | null | undefined): number | null => {
    if (index == null) return null
    if (stages[index] === undefined) return index
    return moved[index]
  }
  return ordered.map((stage) => ({ ...stage, exits: remapExits(stage.exits, target) }))
}

/** 删阶段时清掉指向它的目标并前移后续下标，否则会静默指到别的阶段 */
export function dropStageIndexes(
  stages: readonly StageInput[],
  removed: readonly number[],
): NormalizedStage[] {
  const gone = new Set(removed)
  const target = (index: number | null | undefined): number | null => {
    if (index == null) return null
    if (gone.has(index)) return null
    let shift = 0
    for (const i of gone) if (i < index) shift += 1
    return index - shift
  }
  return stages
    .filter((_, i) => !gone.has(i))
    .map((stage) => ({ ...stage, exits: remapExits(stage.exits, target) }))
}

/** 保存前丢掉库中已不存在的阶段：内核会整份拒收，外部写入还不触发视图刷新，顺清 subtaskStageId */
export function dropVanishedStages(
  stages: readonly StageInput[],
  liveIds: ReadonlySet<string>,
): StageInput[] {
  const gone = stages.flatMap((stage, i) =>
    stage.id !== undefined && !liveIds.has(stage.id) ? [i] : [],
  )
  if (gone.length === 0) return [...stages]
  return dropStageIndexes(stages, gone).map((stage) =>
    stage.subtaskStageId != null && !liveIds.has(stage.subtaskStageId)
      ? { ...stage, subtaskStageId: null }
      : stage,
  )
}

export function insertStageIndex(stages: readonly StageInput[]): number {
  return userStageRange(stages).end
}

export function stageIdAfterWorkflowChange(
  stages: readonly { id: string }[] | undefined,
  stageId: string,
): string {
  return stages?.some((stage) => stage.id === stageId) === true ? stageId : ''
}

export function nextUserStageName(stages: readonly StageInput[]): string {
  return `阶段${stages.filter(isUserStage).length + 1}`
}

export interface StageInsert {
  stages: NormalizedStage[]
  index: number
}

/** 插入阶段会移动后续下标，必须同步重映射流转目标，否则静默差一位 */
export function insertUserStage(
  stages: readonly StageInput[],
  stage: NormalizedStage,
): StageInsert {
  const at = insertStageIndex(stages)
  const shift = (index: number | null | undefined): number | null => {
    if (index == null) return null
    return index >= at ? index + 1 : index
  }
  const next: NormalizedStage[] = stages.map((item) => ({
    ...item,
    exits: remapExits(item.exits, shift),
  }))
  next.splice(at, 0, stage)
  return { stages: next, index: at }
}

/** 出口表下标重映射：目标阶段被删返回 null 留给保存前悬空校验，不静默指到别处 */
export function remapExits(
  exits: readonly StageExitInput[] | undefined,
  remap: (index: number) => number | null,
): StageExitInput[] {
  return (exits ?? []).map((exit) =>
    exit.do === 'goto' && exit.stageIndex != null
      ? { ...exit, stageIndex: remap(exit.stageIndex) }
      : exit,
  )
}

export interface StageMove {
  stages: NormalizedStage[]
  selected: number
}

export type DraftErrorSection = 'who' | 'exit' | 'acceptance'

export interface DraftErrors {
  name?: string
  form?: string
  stageIndex?: number
  stageName?: string
  /** 表单错误对应的属性面板小节，保存失败后把焦点切过去 */
  formSection?: DraftErrorSection
}

function indexOfId(workflow: WorkflowWithStages, id: string | null): number {
  if (!id) return -1
  return workflow.stages.findIndex((s) => s.id === id)
}

/** 既有工作流还原为草稿：流转目标按 id 转回下标；保留 builtin 键供内核锁名锁位 */
export function toDraft(workflow: WorkflowWithStages | null): WorkflowDraft {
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
export function pruneStage(stage: NormalizedStage): NormalizedStage {
  const pruned = pruneByEntryKind(stage)
  if (!isTerminalStage(stage)) return pruned
  // 终态没有「离开」这回事：出口表与派单永远不触发，留着就是看不见的配置
  return { ...pruned, exits: [], handoffs: [] }
}

/** 草稿转保存输入：名称去空白，逐阶段运行保存前归一 */
export function draftToInput(draft: WorkflowDraft): WorkflowDraft & { description: string } {
  return {
    ...draft,
    name: draft.name.trim(),
    description: draft.description ?? '',
    stages: draft.stages.map((stage) => ({
      ...pruneStage(stage),
      name: stage.name.trim(),
      builtin: stage.builtin ?? null,
    })),
  }
}

/** 下标型流转目标是否越界：越界说明它指向的阶段已被删掉 */
function outOfRange(index: number | null | undefined, count: number): boolean {
  return index != null && (index < 0 || index >= count)
}

function exitTargetError(stages: readonly NormalizedStage[], index: number): string | null {
  const stage = stages[index]
  const label = stage.name.trim()
  for (const exit of stage.exits) {
    if (exit.do !== 'goto') continue
    if (exit.stageIndex == null) return `「${label}」的流转目标还没选，请选择目标阶段`
    if (outOfRange(exit.stageIndex, stages.length)) {
      return `「${label}」的流转目标已不在阶段列表里，请重新选择`
    }
    if (exit.stageIndex === index) return `「${label}」的流转目标不能指向自己`
  }
  return null
}

/** 脚本闸门每条约验收都须有步骤指向，否则永远拿不到证据只能停住等人，保存前指出 */
function scriptAcceptanceError(stage: NormalizedStage, label: string): string | null {
  // 与内核归一一致：丢空白行、剥行首列表序号；界面按同样口径列验收条目
  const items = (stage.acceptance ?? [])
    .map((item) => stripAcceptanceOrdinal(item.trim()).trim())
    .filter((item) => item !== '')
  const steps = stage.script?.steps ?? []
  const extra = steps.find(
    (step) => step.acceptance !== undefined && step.acceptance > items.length,
  )
  if (extra !== undefined) {
    return `「${label}」的脚本步骤指向了不存在的验收（第 ${extra.acceptance} 条）`
  }
  const mapped = new Set(
    steps.flatMap((step) => (step.acceptance === undefined ? [] : [step.acceptance])),
  )
  const missing = items.findIndex((_, index) => !mapped.has(index + 1))
  if (missing >= 0) return `「${label}」的第 ${missing + 1} 条验收没有脚本步骤指向它`
  return null
}

/** 前端只拦必填、失效引用与明显保存必被拒的语义；其余规则仍归内核 */
export function validateDraft(
  draft: WorkflowDraft,
  scriptRuntimes: readonly Runtime[],
): DraftErrors {
  const scriptRuntimeIds = scriptRuntimes.map((runtime) => runtime.id)
  const errors: DraftErrors = {}
  if (draft.name.trim() === '') errors.name = '工作流名称必填'
  const count = draft.stages.length

  const unnamed = draft.stages.findIndex((stage) => stage.name.trim() === '')
  if (unnamed >= 0) return { ...errors, stageIndex: unnamed, stageName: '阶段名称必填' }

  // 阶段名是选项去向的契约：重名时保存必被内核拒收，这里先就地指出
  const seenNames = new Set<string>()
  for (let i = 0; i < draft.stages.length; i += 1) {
    const label = draft.stages[i].name.trim()
    if (seenNames.has(label)) {
      return {
        ...errors,
        stageIndex: i,
        stageName: duplicateStageNameMessage(label),
      }
    }
    seenNames.add(label)
  }

  for (let i = 0; i < count; i += 1) {
    const targetError = exitTargetError(draft.stages, i)
    if (targetError !== null) {
      return { ...errors, stageIndex: i, form: targetError, formSection: 'exit' }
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
      formSection: 'who',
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
      formSection: 'who',
      form: `「${label}」的脚本运行时「${noCommandRuntimeName}」没有命令：命令只来自运行时，先到「设置 → Harness」页把它补上`,
    }
  }

  // 脚本闸门的验收要有步骤逐条兜住：验收与步骤是同一份草稿，保存前就地核对
  for (let i = 0; i < count; i += 1) {
    const stage = draft.stages[i]
    if (stage.entryMode !== 'script' || !stage.judge) continue
    const acceptanceError = scriptAcceptanceError(stage, stage.name.trim())
    if (acceptanceError !== null) {
      return { ...errors, stageIndex: i, form: acceptanceError, formSection: 'acceptance' }
    }
  }
  return errors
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

/** 在自建阶段末尾添加一个未配置的新阶段 */
export function addUserStage(stages: readonly StageInput[]): StageInsert {
  return insertUserStage(stages, emptyStage(nextUserStageName(stages)))
}

/** 删掉指定下标的阶段并清掉指向它的出口；选中项落到被删位置（越界回落末尾） */
export function removeStageAt(
  stages: readonly NormalizedStage[],
  selected: number,
  index: number,
): StageMove {
  if (index < 0 || index >= stages.length) return { stages: [...stages], selected }
  const next = dropStageIndexes(stages, [index])
  return { stages: next, selected: Math.max(0, Math.min(index, next.length - 1)) }
}

/** 出口去向下拉改值：default 清掉该触发键的显式配置；goto 建未指定目标；await / close 直接设 */
export function setExitValue(
  exits: readonly StageExitInput[],
  guard: StageExitGuard,
  value: string,
): StageExitInput[] {
  const others = exits.filter((exit) => exit.on !== guard)
  if (value === 'default') return others
  if (value === 'goto') return [...others, { on: guard, do: 'goto', stageIndex: null }]
  return [...others, { on: guard, do: value as 'await' | 'close' }]
}

/** 出口目标阶段下拉改下标：只改写匹配触发键的那一行 */
export function setExitTarget(
  exits: readonly StageExitInput[],
  guard: StageExitGuard,
  stageIndex: number,
): StageExitInput[] {
  return exits.map((exit) =>
    exit.on === guard ? { ...exit, do: 'goto' as const, stageIndex } : exit,
  )
}
