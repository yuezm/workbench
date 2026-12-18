/** 草稿阶段恒含四个内置阶段；插入排序必须同步重映射流转下标，否则会指向别处 */
import {
  BUILTIN_STAGE_KEYS,
  type StageExitInput,
  BUILTIN_STAGE_NAMES,
  type BuiltinStageKey,
  type StageInput,
} from '@workbench/protocol/entities'

export type NormalizedStage = StageInput & { exits: readonly StageExitInput[] }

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
