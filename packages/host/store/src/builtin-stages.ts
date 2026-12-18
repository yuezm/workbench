/** 启动时幂等补齐四个内置阶段；旧模板按名字认领，位置按规范顺序调整。 */
import type { DatabaseSync } from 'node:sqlite'
import {
  BUILTIN_STAGE_KEYS,
  BUILTIN_STAGE_NAMES,
  type BuiltinStageKey,
  type WorkflowStage,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import type { FactDraft, Id, Iso, KernelPort } from '@workbench/kernel/core/types'
import { withTx } from './schema'
import { appendFacts } from './facts'
import { createProjectionWriter } from './projection-apply'
import { currentProjectionFormat, writeProjectionMeta } from './projection'
import { queryView } from './views'

export const BUILTIN_BACKFILL_ACTOR = { kind: 'host', via: 'reconcile' } as const

export interface BuiltinBackfillResult {
  created: number
  updated: number
}

function builtinKeyOfName(name: string): BuiltinStageKey | null {
  const trimmed = name.trim()
  for (const key of BUILTIN_STAGE_KEYS) {
    if (BUILTIN_STAGE_NAMES[key] === trimmed) return key
  }
  return null
}

/** 默认值与内核 builtinStageInput 一致：进入时停下等人。 */
function builtinStageRow(
  workflowId: Id,
  key: BuiltinStageKey,
  id: Id,
  position: number,
): WorkflowStage {
  return {
    id,
    workflowId,
    name: BUILTIN_STAGE_NAMES[key],
    position,
    entryMode: 'none',
    builtin: key,
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
    subtaskStageId: null,
    onChildrenSettled: null,
    spawnPolicy: null,
    instructions: '',
    acceptance: [],
  }
}

type PlannedStage =
  | { kind: 'existing'; key: BuiltinStageKey | null; stage: WorkflowStage }
  | { kind: 'create'; key: BuiltinStageKey }

export function planBuiltinStages(
  workflowId: Id,
  stages: readonly WorkflowStage[],
  newId: () => Id,
): {
  rows: WorkflowStage[]
  changed: Array<{ before: WorkflowStage | null; after: WorkflowStage }>
} {
  const claimed = new Map<BuiltinStageKey, WorkflowStage>()
  const users: WorkflowStage[] = []
  for (const stage of stages) {
    const key = stage.builtin ?? builtinKeyOfName(stage.name)
    if (key !== null && !claimed.has(key)) {
      claimed.set(key, stage)
      continue
    }
    users.push(stage)
  }
  const ordered: PlannedStage[] = []
  const todo = claimed.get('todo')
  ordered.push(
    todo === undefined
      ? { kind: 'create', key: 'todo' }
      : { kind: 'existing', key: 'todo', stage: todo },
  )
  for (const stage of users) ordered.push({ kind: 'existing', key: null, stage })
  for (const key of ['blocked', 'done', 'cancelled'] as const) {
    const stage = claimed.get(key)
    ordered.push(stage === undefined ? { kind: 'create', key } : { kind: 'existing', key, stage })
  }
  const changed: Array<{ before: WorkflowStage | null; after: WorkflowStage }> = []
  const rows = ordered.map((entry, position) => {
    if (entry.kind === 'create') {
      const after = builtinStageRow(workflowId, entry.key, newId(), position)
      changed.push({ before: null, after })
      return after
    }
    const before = entry.stage
    const after = { ...before, builtin: entry.key, position }
    if ((before.builtin ?? null) !== entry.key || before.position !== position) {
      changed.push({ before, after })
    }
    return after
  })
  return { rows, changed }
}

/** 必须在 ensureProjection 之后调用：读投影，写事实与投影变更。 */
export function backfillBuiltinStages(
  db: DatabaseSync,
  kernel: KernelPort,
  newId: () => Id,
  now: () => Iso,
): BuiltinBackfillResult {
  const workflows = queryView(db, 'workflows.all') as WorkflowWithStages[]
  const drafts: FactDraft[] = []
  let created = 0
  let updated = 0
  for (const workflow of workflows) {
    const plan = planBuiltinStages(workflow.id, workflow.stages, newId)
    for (const entry of plan.changed) {
      if (entry.before === null) {
        created += 1
        drafts.push({
          type: 'stage.created',
          actor: BUILTIN_BACKFILL_ACTOR,
          at: now(),
          payload: { stage: entry.after },
        })
        continue
      }
      updated += 1
      drafts.push({
        type: 'stage.updated',
        actor: BUILTIN_BACKFILL_ACTOR,
        at: now(),
        payload: { stage: entry.after },
      })
    }
  }
  if (drafts.length === 0) return { created: 0, updated: 0 }

  const writer = createProjectionWriter(db)
  withTx(db, () => {
    // 阶段行有自引用外键（on_complete_stage_id / on_reject_stage_id）：先写行、提交时再校验
    db.exec('PRAGMA defer_foreign_keys = ON')
    const facts = appendFacts(db, drafts)
    const writes = []
    for (const fact of facts) {
      for (const change of kernel.project(fact)) writes.push({ change, at: fact.at })
    }
    writer.applyAll(writes)
    writeProjectionMeta(db, currentProjectionFormat(), facts[facts.length - 1].seq)
  })
  return { created, updated }
}
