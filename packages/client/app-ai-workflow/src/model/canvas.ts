/** 阶段画布的只读模型：入口类别、自动布局、出口连线与草稿推导（不改流转语义）。 */
import {
  STAGE_EXIT_GUARDS,
  type StageExitGuard,
  type StageExitInput,
  type StageInput,
  type WorkflowStage,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import { SOP_TEMPLATES, draftFromTemplate } from './sop-templates'
import { withBuiltinStages, type NormalizedStage } from './stage-draft'

export type CanvasEntryKind = 'none' | 'agent' | 'script' | 'gate' | 'script-gate' | 'user'

export const CANVAS_ENTRY_LABEL: Record<CanvasEntryKind, string> = {
  none: '不交接',
  agent: '智能体',
  script: '执行脚本',
  gate: '智能体闸门',
  'script-gate': '脚本闸门',
  user: '交给用户',
}

/** 类别徽标底色 + 文字色，沿用阶段类别强调色（底色 /10–/15，不铺卡片背景）。 */
export const CANVAS_ENTRY_CHIP: Record<CanvasEntryKind, string> = {
  none: 'bg-muted text-muted-foreground',
  agent: 'bg-brand/15 text-brand',
  script: 'bg-info/15 text-info',
  gate: 'bg-warning/15 text-warning',
  'script-gate': 'bg-warning/15 text-warning',
  user: 'bg-success/15 text-success',
}

export const CANVAS_GUARD_LABEL: Record<StageExitGuard, string> = {
  done: '完成',
  errored: '出错',
  passed: '通过',
  failed: '未通过',
}

export const CANVAS_TERMINAL_ID = 'terminal:close'
export const CANVAS_TERMINAL_LABEL = '结束并归档'

export const CANVAS_LAYOUT = {
  nodeWidth: 224,
  nodeHeight: 156,
  columnGap: 300,
  bypassRowY: 232,
  terminalGap: 300,
} as const

export interface CanvasDraft {
  name: string
  description: string
  stages: NormalizedStage[]
}

export function canvasEntryKind(stage: StageInput): CanvasEntryKind {
  if (stage.judge) return stage.entryMode === 'script' ? 'script-gate' : 'gate'
  return stage.entryMode
}

/** 有出口手柄的触发键：内置阶段、不交接与交给用户都没有手柄。 */
export function canvasGuardsOf(stage: StageInput): StageExitGuard[] {
  if (stage.builtin != null) return []
  const kind = canvasEntryKind(stage)
  if (kind === 'gate' || kind === 'script-gate') return ['passed', 'failed', 'errored']
  if (kind === 'agent' || kind === 'script') return ['done', 'errored']
  return []
}

export function canvasStageKey(stage: StageInput, index: number): string {
  if (stage.id !== undefined && stage.id !== '') return stage.id
  if (stage.builtin != null) return `builtin:${stage.builtin}`
  return `stage:${index}`
}

export function canvasStageName(stage: Pick<StageInput, 'name'>, index: number): string {
  const name = stage.name.trim()
  return name === '' ? `阶段${index + 1}` : name
}

function isUserStage(stage: StageInput): boolean {
  return stage.builtin == null
}

function workflowStageToInput(workflow: WorkflowWithStages, stage: WorkflowStage): StageInput {
  const source = stage.exits ?? {}
  const exits: StageExitInput[] = STAGE_EXIT_GUARDS.flatMap<StageExitInput>((guard) => {
    const exit = source[guard]
    if (exit === undefined) return []
    if (exit.do !== 'goto') return [{ on: guard, do: exit.do }]
    const index = workflow.stages.findIndex((item) => item.id === exit.stageId)
    return [{ on: guard, do: 'goto', stageIndex: index >= 0 ? index : null }]
  })
  return {
    id: stage.id,
    name: stage.name,
    entryMode: stage.entryMode,
    builtin: stage.builtin ?? null,
    agentId: stage.agentId,
    script: stage.script ?? null,
    exits,
    handoffs: stage.handoffs,
    subtaskStageId: stage.subtaskStageId ?? null,
    onChildrenSettled: stage.onChildrenSettled ?? null,
    spawnPolicy: stage.spawnPolicy ?? null,
    instructions: stage.instructions ?? '',
    acceptance: stage.acceptance ?? [],
    runTimeoutMs: stage.runTimeoutMs ?? null,
    notifyOnPark: stage.notifyOnPark ?? false,
    minTier: stage.minTier ?? 'quick',
    judge: stage.judge === null ? null : { maxFails: stage.judge.maxFails },
  }
}

/** 画布草稿：已有工作流按定义还原，新建按模板预填（未知模板按空白），不落库。 */
export function canvasDraftFor(
  workflow: WorkflowWithStages | null,
  templateId?: string | null,
): CanvasDraft {
  if (workflow !== null) {
    return {
      name: workflow.name,
      description: workflow.description,
      stages: withBuiltinStages(
        workflow.stages.map((stage) => workflowStageToInput(workflow, stage)),
      ),
    }
  }
  const template = SOP_TEMPLATES.find((item) => item.id === templateId)
  if (template !== undefined) {
    const seed = draftFromTemplate(template)
    return {
      name: seed.name,
      description: seed.description ?? '',
      stages: withBuiltinStages(seed.stages),
    }
  }
  return { name: '', description: '', stages: withBuiltinStages([]) }
}

export interface CanvasPosition {
  x: number
  y: number
}

export interface CanvasSlot {
  key: string
  index: number
  stageName: string
  position: CanvasPosition
}

export interface CanvasTerminal {
  key: string
  stageName: string
  position: CanvasPosition
}

export interface CanvasLayout {
  slots: CanvasSlot[]
  terminal: CanvasTerminal
}

function findBuiltin(stages: readonly StageInput[], key: 'blocked' | 'done'): number {
  return stages.findIndex((stage) => stage.builtin === key)
}

function nextUserStageIndex(stages: readonly StageInput[], from: number): number | null {
  for (let index = from + 1; index < stages.length; index += 1) {
    if (isUserStage(stages[index])) return index
  }
  return null
}

/** 主行：待办 → 自建阶段（按阶段顺序）→ 已完成 → 已取消；已阻塞在旁路行，终端固定最右。 */
export function layoutCanvas(stages: readonly StageInput[]): CanvasLayout {
  const main = stages.flatMap((stage, index) =>
    stage.builtin === 'blocked' ? [] : [{ stage, index }],
  )
  const userCount = stages.filter(isUserStage).length
  const slots: CanvasSlot[] = main.map(({ stage, index }, column) => ({
    key: canvasStageKey(stage, index),
    index,
    stageName: canvasStageName(stage, index),
    position: { x: column * CANVAS_LAYOUT.columnGap, y: 0 },
  }))
  const blockedIndex = findBuiltin(stages, 'blocked')
  if (blockedIndex >= 0) {
    const stage = stages[blockedIndex]
    slots.push({
      key: canvasStageKey(stage, blockedIndex),
      index: blockedIndex,
      stageName: canvasStageName(stage, blockedIndex),
      position: { x: userCount * CANVAS_LAYOUT.columnGap, y: CANVAS_LAYOUT.bypassRowY },
    })
  }
  return {
    slots,
    terminal: {
      key: CANVAS_TERMINAL_ID,
      stageName: CANVAS_TERMINAL_LABEL,
      position: { x: main.length * CANVAS_LAYOUT.columnGap, y: 0 },
    },
  }
}

export type CanvasEdgeKind = 'explicit' | 'loop' | 'close' | 'default-success' | 'default-failure'

export interface CanvasEdge {
  id: string
  sourceKey: string
  sourceIndex: number
  sourceName: string
  guard: StageExitGuard
  targetKey: string | null
  targetIndex: number | null
  targetName: string
  kind: CanvasEdgeKind
  label: string
  dashed: boolean
  explicit: boolean
}

export interface CanvasGraph {
  edges: CanvasEdge[]
  /** 显式 await 的等待标签：按来源节点 id 与触发键记。 */
  waits: Record<string, Partial<Record<StageExitGuard, string>>>
}

export const CANVAS_WAIT_LABEL = '停在这里等人'

function exitFor(stage: StageInput, guard: StageExitGuard): StageExitInput | undefined {
  return (stage.exits ?? []).find((exit) => exit.on === guard)
}

/** 只读出口连线：显式 goto / close / await 与未配置触发键的默认虚线都从草稿现算，不写回。 */
export function buildCanvasGraph(stages: readonly StageInput[]): CanvasGraph {
  const edges: CanvasEdge[] = []
  const waits: Record<string, Partial<Record<StageExitGuard, string>>> = {}
  const blockedIndex = findBuiltin(stages, 'blocked')
  const doneIndex = findBuiltin(stages, 'done')

  stages.forEach((stage, sourceIndex) => {
    const guards = canvasGuardsOf(stage)
    if (guards.length === 0) return
    const sourceKey = canvasStageKey(stage, sourceIndex)
    const sourceName = canvasStageName(stage, sourceIndex)
    const pushEdge = (
      guard: StageExitGuard,
      target: { key: string; index: number | null; name: string },
      kind: CanvasEdgeKind,
      label: string,
      dashed: boolean,
      explicit: boolean,
    ): void => {
      edges.push({
        id: `${sourceKey}:${guard}`,
        sourceKey,
        sourceIndex,
        sourceName,
        guard,
        targetKey: target.key,
        targetIndex: target.index,
        targetName: target.name,
        kind,
        label,
        dashed,
        explicit,
      })
    }
    const stageTarget = (index: number) => ({
      key: canvasStageKey(stages[index], index),
      index,
      name: canvasStageName(stages[index], index),
    })
    const terminalTarget = {
      key: CANVAS_TERMINAL_ID,
      index: null,
      name: CANVAS_TERMINAL_LABEL,
    }
    const guardLabel = (guard: StageExitGuard): string => CANVAS_GUARD_LABEL[guard]

    for (const guard of guards) {
      const exit = exitFor(stage, guard)
      if (exit !== undefined) {
        if (exit.do === 'await') {
          waits[sourceKey] = { ...waits[sourceKey], [guard]: CANVAS_WAIT_LABEL }
          continue
        }
        if (exit.do === 'close') {
          pushEdge(
            guard,
            terminalTarget,
            'close',
            `${guardLabel(guard)} → ${CANVAS_TERMINAL_LABEL}`,
            false,
            true,
          )
          continue
        }
        const targetIndex = exit.stageIndex
        if (
          targetIndex == null ||
          targetIndex < 0 ||
          targetIndex >= stages.length ||
          targetIndex === sourceIndex
        ) {
          continue
        }
        const loop = targetIndex < sourceIndex
        const target = stageTarget(targetIndex)
        const maxFails = stage.judge?.maxFails ?? null
        const suffix = loop && maxFails != null ? ` · ${maxFails} 次后放行` : ''
        pushEdge(
          guard,
          target,
          loop ? 'loop' : 'explicit',
          `${guardLabel(guard)} → ${target.name}${suffix}`,
          false,
          true,
        )
        continue
      }

      if (guard === 'done' || guard === 'passed') {
        const nextUser = nextUserStageIndex(stages, sourceIndex)
        if (nextUser !== null) {
          pushEdge(guard, stageTarget(nextUser), 'default-success', '默认：下一阶段', true, false)
        } else if (doneIndex >= 0) {
          pushEdge(guard, stageTarget(doneIndex), 'default-success', '默认：下一阶段', true, false)
        } else {
          pushEdge(guard, terminalTarget, 'default-success', '默认：下一阶段', true, false)
        }
        continue
      }

      if (blockedIndex >= 0) {
        pushEdge(guard, stageTarget(blockedIndex), 'default-failure', '默认：已阻塞', true, false)
      }
    }
  })

  return { edges, waits }
}
