import type {
  BuiltinStageKey,
  JudgeConfig,
  StageExits,
  StageInput,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { Input } from '@workbench/protocol/inputs'
import type { Decision, Environment, FactDraft, Id, Iso, View } from '../../core/types'
import { validateStageHandoffs } from '../handoff'
import {
  builtinStageInput,
  orderStagesByBuiltin,
  resolveBuiltinStages,
} from '../workflow/builtin-stages'
import { validateStageSet } from '../workflow/stage-validation'
import { sameHandoffs } from '../workflow/stage-handoffs'
import { normalizeAcceptance, sameAcceptance } from '../workflow/acceptance'
import { done, hasActiveRun, ownerDraft, reject, runsOfTask, stagesOf, tasksOf } from './common'

export function stageRow(
  workflowId: Id,
  id: Id,
  ids: Id[],
  stage: StageInput,
  position: number,
  builtin: BuiltinStageKey | null,
): WorkflowStage {
  return {
    id,
    workflowId,
    name: stage.name.trim(),
    position,
    entryMode: stage.entryMode,
    builtin,
    agentId: stage.entryMode === 'script' ? null : (stage.agentId ?? null),
    script: stage.entryMode === 'script' ? (stage.script ?? null) : null,
    exits: exitsOf(ids, stage),
    handoffs: [...(stage.handoffs ?? [])],
    subtaskStageId: stage.subtaskStageId ?? null,
    onChildrenSettled: stage.onChildrenSettled ?? null,
    spawnPolicy: stage.spawnPolicy ?? null,
    instructions: stage.instructions?.trim() ?? '',
    acceptance: normalizeAcceptance(stage.acceptance),
    runTimeoutMs: stage.runTimeoutMs ?? null,
    notifyOnPark: (stage.builtin ?? null) === null && (stage.notifyOnPark ?? false),
    minTier: (stage.builtin ?? null) === null ? (stage.minTier ?? 'quick') : 'quick',
    judge: stage.judge ? { maxFails: stage.judge.maxFails ?? null } : null,
  }
}

function exitsOf(ids: Id[], stage: StageInput): StageExits {
  const exits: StageExits = {}
  for (const exit of stage.exits ?? []) {
    if (exit.do === 'goto') {
      const stageId = indexTarget(ids, exit.stageIndex)
      if (stageId !== null) exits[exit.on] = { do: 'goto', stageId }
      continue
    }
    exits[exit.on] = { do: exit.do }
  }
  return exits
}

export function indexTarget(ids: Id[], index: number | null | undefined): Id | null {
  if (index === null || index === undefined) return null
  return ids[index] ?? null
}

export function sameInstructions(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  return (a ?? '') === (b ?? '')
}

export function sameJudge(
  a: JudgeConfig | null | undefined,
  b: JudgeConfig | null | undefined,
): boolean {
  const left = a ?? null
  const right = b ?? null
  if (left === null || right === null) return left === right
  return left.maxFails === right.maxFails
}

export function sameExits(a: StageExits | undefined, b: StageExits | undefined): boolean {
  const left = a ?? {}
  const right = b ?? {}
  const guards = new Set([...Object.keys(left), ...Object.keys(right)])

  for (const guard of guards) {
    const one = left[guard as keyof StageExits]
    const other = right[guard as keyof StageExits]
    if (one === undefined || other === undefined) {
      if (one !== other) return false
      continue
    }
    if (one.do !== other.do) return false
    if (one.do === 'goto' && other.do === 'goto' && one.stageId !== other.stageId) return false
  }
  return true
}

function sameStage(a: WorkflowStage, b: WorkflowStage): boolean {
  return (
    a.id === b.id &&
    a.workflowId === b.workflowId &&
    a.name === b.name &&
    a.position === b.position &&
    a.entryMode === b.entryMode &&
    (a.builtin ?? null) === (b.builtin ?? null) &&
    a.agentId === b.agentId &&
    sameScript(a.script, b.script) &&
    sameExits(a.exits, b.exits) &&
    sameHandoffs(a.handoffs, b.handoffs) &&
    (a.subtaskStageId ?? null) === (b.subtaskStageId ?? null) &&
    (a.onChildrenSettled ?? null) === (b.onChildrenSettled ?? null) &&
    (a.spawnPolicy ?? null) === (b.spawnPolicy ?? null) &&
    sameInstructions(a.instructions, b.instructions) &&
    sameAcceptance(a.acceptance, b.acceptance) &&
    (a.runTimeoutMs ?? null) === (b.runTimeoutMs ?? null) &&
    (a.notifyOnPark ?? false) === (b.notifyOnPark ?? false) &&
    (a.minTier ?? 'quick') === (b.minTier ?? 'quick') &&
    sameJudge(a.judge, b.judge)
  )
}

function missingAgentId(view: View, stages: StageInput[]): Id | null {
  for (const stage of stages) {
    if (stage.agentId && !view.agents.has(stage.agentId)) return stage.agentId
  }
  return null
}

function missingScriptRuntime(view: View, stages: StageInput[]): Id | null {
  for (const stage of stages) {
    const script = stage.entryMode === 'script' ? stage.script : null
    if (script && !view.runtimes.has(script.runtimeId)) return script.runtimeId
  }
  return null
}

/** 逐字段比较脚本配置；命令属于运行时，不参与比较。 */
function sameScript(a: WorkflowStage['script'], b: WorkflowStage['script']): boolean {
  const one = a ?? null
  const other = b ?? null
  if (one === null || other === null) return one === other
  return (
    one.runtimeId === other.runtimeId &&
    one.cwd === other.cwd &&
    (one.timeoutMs ?? null) === (other.timeoutMs ?? null) &&
    (one.runAll ?? true) === (other.runAll ?? true) &&
    sameSteps(one.steps ?? [], other.steps ?? []) &&
    sameEnv(one.env, other.env)
  )
}

/** 步骤比较：条数、标签、验收序号与逐项参数全等（步骤顺序有意义）。 */
function sameSteps(
  a: NonNullable<WorkflowStage['script']>['steps'],
  b: NonNullable<WorkflowStage['script']>['steps'],
): boolean {
  if (a.length !== b.length) return false
  return a.every((step, index) => {
    const other = b[index]
    return (
      step.label === other.label &&
      (step.acceptance ?? null) === (other.acceptance ?? null) &&
      step.args.length === other.args.length &&
      step.args.every((arg, at) => arg === other.args[at])
    )
  })
}

function sameEnv(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => a[key] === b[key])
}

interface StageEntry {
  builtin: BuiltinStageKey | null
  row: (position: number) => WorkflowStage
}

/** 更新时缺失内置阶段优先还原既有行（保留 id/配置），新建才用默认值。 */
function stageEntries(
  inputs: readonly StageInput[],
  ids: Id[],
  keys: Array<BuiltinStageKey | null>,
  missing: readonly BuiltinStageKey[],
  existing: readonly WorkflowStage[] | null,
  workflowId: Id,
  nextId: () => Id,
): StageEntry[] {
  const byBuiltin = new Map<BuiltinStageKey, WorkflowStage>()
  for (const stage of existing ?? []) {
    if (stage.builtin) byBuiltin.set(stage.builtin, stage)
  }
  const submitted: StageEntry[] = inputs.map((input, index) => ({
    builtin: keys[index],
    row: (position) => stageRow(workflowId, ids[index], ids, input, position, keys[index] ?? null),
  }))
  const restored: StageEntry[] = missing.map((key) => {
    const previous = byBuiltin.get(key)
    if (previous !== undefined) {
      return { builtin: key, row: (position) => ({ ...previous, position }) }
    }
    const id = nextId()
    const input = builtinStageInput(key)
    return {
      builtin: key,
      row: (position) => stageRow(workflowId, id, [], input, position, key),
    }
  })
  return orderStagesByBuiltin([...submitted, ...restored])
}

export function createWorkflow(
  view: View,
  input: Extract<Input, { type: 'workflow.create' }>,
  now: Iso,
  env: Environment,
): Decision {
  const form = input.input
  const name = form.name?.trim()
  if (!name) return reject('invalid_input', '工作流名称必填')
  const invalid = validateStageSet(form.stages, form.defaultTier ?? 'quick')
  if (invalid) return reject('invalid_input', invalid)
  const resolved = resolveBuiltinStages(form.stages, null)
  if (resolved.error) return reject('invalid_input', resolved.error)
  const missingAgent = missingAgentId(view, form.stages)
  if (missingAgent) return reject('not_found', '智能体不存在: ' + missingAgent)
  const missingRuntime = missingScriptRuntime(view, form.stages)
  if (missingRuntime) return reject('not_found', '运行时不存在: ' + missingRuntime)
  const workflowId = env.nextId('workflow')
  const handoffError = validateStageHandoffs(view, workflowId, form.stages, resolved.keys)
  if (handoffError) return reject('invalid_input', handoffError)
  const ids = form.stages.map(() => env.nextId('stage'))
  const entries = stageEntries(
    form.stages,
    ids,
    resolved.keys,
    resolved.missing,
    null,
    workflowId,
    () => env.nextId('stage'),
  )
  const workflow: Workflow = {
    id: workflowId,
    name,
    description: form.description ?? '',
    defaultTier: form.defaultTier ?? 'quick',
    createdAt: now,
  }
  const facts: FactDraft[] = [ownerDraft('workflow.created', { workflow }, now)]
  // 出口表只存显式配置，缺省去向统一由决策时的 completeExits 解析。
  const rows = entries.map((entry, position) => entry.row(position))
  for (const row of rows) facts.push(ownerDraft('stage.created', { stage: row }, now))
  return done(facts)
}

export function updateWorkflow(
  view: View,
  input: Extract<Input, { type: 'workflow.update' }>,
  now: Iso,
  env: Environment,
): Decision {
  const form = input.input
  const name = form.name?.trim()
  if (!name) return reject('invalid_input', '工作流名称必填')
  const invalid = validateStageSet(form.stages, form.defaultTier ?? 'quick')
  if (invalid) return reject('invalid_input', invalid)
  const current = view.workflows.get(input.id)
  if (!current) return reject('not_found', '工作流不存在: ' + input.id)
  if (hasActiveRun(view, current.id)) {
    return reject('conflict', '工作流有执行中的任务，无法修改阶段: ' + current.id)
  }
  const existing = stagesOf(view, current.id)
  const resolved = resolveBuiltinStages(form.stages, existing)
  if (resolved.error) return reject('invalid_input', resolved.error)
  const missingAgent = missingAgentId(view, form.stages)
  if (missingAgent) return reject('not_found', '智能体不存在: ' + missingAgent)
  const missingRuntime = missingScriptRuntime(view, form.stages)
  if (missingRuntime) return reject('not_found', '运行时不存在: ' + missingRuntime)
  const handoffError = validateStageHandoffs(view, current.id, form.stages, resolved.keys)
  if (handoffError) return reject('invalid_input', handoffError)

  // 阶段 id 差量：回传的 id 保留，缺省 id 拿新 id，未出现在提交集合里的旧阶段 tombstone。
  const existingById = new Map(existing.map((stage) => [stage.id, stage]))
  const refs: Array<Id | null> = []
  const claimed = new Set<Id>()
  for (const stage of form.stages) {
    const ref = stage.id?.trim() || null
    if (ref !== null) {
      if (claimed.has(ref)) return reject('conflict', '阶段 id 重复: ' + ref)
      // 带上阶段名：只给一个 uuid 时用户无从判断该改哪里（典型成因是编辑期间别处删过阶段）
      if (!existingById.has(ref)) {
        return reject(
          'conflict',
          `阶段「${stage.name.trim()}」已不存在（${ref}），工作流可能已在别处被修改`,
        )
      }
      claimed.add(ref)
    }
    refs.push(ref)
  }
  const ids = refs.map((ref) => ref ?? env.nextId('stage'))
  const entries = stageEntries(
    form.stages,
    ids,
    resolved.keys,
    resolved.missing,
    existing,
    current.id,
    () => env.nextId('stage'),
  )
  const rows = entries.map((entry, position) => entry.row(position))
  const nextIds = new Set(rows.map((row) => row.id))
  const removed = existing.filter((stage) => !nextIds.has(stage.id))

  const workflow: Workflow = {
    id: current.id,
    name,
    description: form.description ?? current.description,
    defaultTier: form.defaultTier ?? current.defaultTier ?? 'quick',
    createdAt: current.createdAt,
  }
  const facts: FactDraft[] = [ownerDraft('workflow.updated', { workflow }, now)]
  // 先删旧阶段腾出 position：`workflow_stages` 有 UNIQUE(workflow_id, position)
  for (const stage of removed) facts.push(ownerDraft('stage.deleted', { stage }, now))
  for (const row of rows) {
    const previous = existingById.get(row.id)
    if (previous && !sameStage(previous, row)) {
      facts.push(ownerDraft('stage.updated', { stage: row }, now))
    }
  }
  for (const row of rows) {
    if (!existingById.has(row.id)) facts.push(ownerDraft('stage.created', { stage: row }, now))
  }
  const removedById = new Map(removed.map((stage) => [stage.id, stage]))
  for (const task of tasksOf(view, current.id)) {
    const stageId = task.currentStageId
    if (stageId === null) continue
    const previous = removedById.get(stageId)
    if (!previous) continue
    // 校验保证 input.stages 至少一个阶段，rows 非空：下标一定落在合法位置
    const target = rows[Math.min(previous.position, rows.length - 1)]
    facts.push(
      ownerDraft(
        'task.moved',
        {
          task: { ...task, currentStageId: target.id },
          from: stageId,
          to: target.id,
        },
        now,
      ),
    )
  }
  return done(facts)
}

export function removeWorkflow(
  view: View,
  input: Extract<Input, { type: 'workflow.remove' }>,
  now: Iso,
): Decision {
  const current = view.workflows.get(input.id)
  if (!current) return done([])
  const facts: FactDraft[] = [ownerDraft('workflow.removed', { workflow: current }, now)]
  // 不依赖 SQL 级联：重建时会临时关外键，级联删除必须由事实显式表达
  for (const stage of stagesOf(view, current.id)) {
    facts.push(ownerDraft('stage.deleted', { stage }, now))
  }
  for (const task of tasksOf(view, current.id)) {
    // 重建时外键级联不可用，run 删除须显式产事实；先删 run 再删任务。
    for (const run of runsOfTask(view, task.id)) {
      facts.push(ownerDraft('run.removed', { runId: run.id }, now))
    }
    facts.push(ownerDraft('task.removed', { task }, now))
  }
  return done(facts)
}
