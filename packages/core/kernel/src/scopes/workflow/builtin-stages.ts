/** 四个内置阶段不可删除且顺序固定；已完成/已取消为终态，不允许再配跨工作流交接。 */
import {
  BUILTIN_STAGE_KEYS,
  BUILTIN_STAGE_NAMES,
  type BuiltinStageKey,
  type StageInput,
  type WorkflowStage,
} from '@workbench/protocol/entities'

export interface BuiltinResolution {
  keys: Array<BuiltinStageKey | null>
  missing: BuiltinStageKey[]
  error: string | null
}

/** 内置阶段的最小输入：进入时停下，等人手动操作。 */
export function builtinStageInput(key: BuiltinStageKey): StageInput {
  return {
    name: BUILTIN_STAGE_NAMES[key],
    entryMode: 'none',
    builtin: key,
    agentId: null,
    exits: [],
    judge: null,
    handoffs: [],
    subtaskStageId: null,
    onChildrenSettled: null,
    spawnPolicy: null,
    instructions: '',
    acceptance: [],
    minTier: 'quick',
  }
}

/** 名称 → 内置键（不是内置名返回 null）。 */
function builtinKeyOfName(name: string): BuiltinStageKey | null {
  const trimmed = name.trim()
  for (const key of BUILTIN_STAGE_KEYS) {
    if (BUILTIN_STAGE_NAMES[key] === trimmed) return key
  }
  return null
}

const fail = (message: string): BuiltinResolution => ({ keys: [], missing: [], error: message })

/** 认领顺序为既有行 id→显式 builtin 键→内置名称，使内置阶段改名或换 id 重建都会被拒。 */
export function resolveBuiltinStages(
  inputs: readonly StageInput[],
  existing: readonly WorkflowStage[] | null,
): BuiltinResolution {
  const byId = new Map<string, WorkflowStage>()
  const byBuiltin = new Map<BuiltinStageKey, WorkflowStage>()
  for (const stage of existing ?? []) {
    byId.set(stage.id, stage)
    if (stage.builtin) byBuiltin.set(stage.builtin, stage)
  }

  const keys: Array<BuiltinStageKey | null> = []
  const owner = new Map<BuiltinStageKey, number>()

  for (let index = 0; index < inputs.length; index += 1) {
    const input = inputs[index]
    const id = input.id?.trim() ?? ''
    const previous = id === '' ? undefined : byId.get(id)
    let key: BuiltinStageKey | null = input.builtin ?? null

    if (previous?.builtin != null) {
      const locked = previous.builtin
      if (key !== null && key !== locked) {
        return fail(`阶段「${previous.name}」是内置阶段，类别不可修改`)
      }
      if (key === null) {
        // 没带标记：名称必须仍是内置名，否则视为改名
        if (builtinKeyOfName(input.name) !== locked) {
          return fail(`内置阶段「${previous.name}」不可改名`)
        }
        key = locked
      }
    } else if (key === null) {
      key = builtinKeyOfName(input.name)
    }

    if (key !== null) {
      const expected = BUILTIN_STAGE_NAMES[key]
      if (input.name.trim() !== expected) {
        return fail(`内置阶段名称固定为「${expected}」`)
      }
      // 已有内置行只能由它自己（按 id）认领：换个 id 重建 = 删除内置阶段；
      // 自己添加的阶段改名撞上内置阶段名则属于重名冲突，提示改名
      const claimed = byBuiltin.get(key)
      if (claimed !== undefined && claimed.id !== id) {
        return fail(
          previous !== undefined && previous.builtin == null
            ? `阶段「${expected}」的名称与内置阶段冲突，请改名`
            : `内置阶段「${expected}」不可删除后重建`,
        )
      }
      const taken = owner.get(key)
      if (taken !== undefined) return fail(`内置阶段「${expected}」重复`)
      owner.set(key, index)
    }
    keys.push(key)
  }

  const missing = BUILTIN_STAGE_KEYS.filter((key) => !owner.has(key))
  return { keys, missing, error: null }
}

/** 内置阶段位置由系统固定，用户阶段的相对顺序保持提交顺序。 */
export function orderStagesByBuiltin<T extends { builtin: BuiltinStageKey | null }>(
  entries: readonly T[],
): T[] {
  const pick = (key: BuiltinStageKey): T | undefined => entries.find((item) => item.builtin === key)
  const users = entries.filter((item) => item.builtin === null)
  const head = pick('todo')
  const tail = (['blocked', 'done', 'cancelled'] as const)
    .map(pick)
    .filter((item): item is T => item !== undefined)
  return [...(head === undefined ? [] : [head]), ...users, ...tail]
}
