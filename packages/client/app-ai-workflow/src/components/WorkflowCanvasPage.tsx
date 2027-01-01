import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from 'react'
import {
  BaseEdge,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ViewportPortal,
  getSmoothStepPath,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type OnConnectStartParams,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ArrowLeftIcon, PlusIcon } from 'lucide-react'
import {
  stageKindOf,
  type StageExitGuard,
  type StageInput,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'
import { ConfirmDialog } from '@workbench/client-ui-kit/confirm-dialog'
import { Field } from '@workbench/client-ui-kit/field'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { SortHandle } from '@workbench/client-ui-kit/sort-handle'
import { useRowDrag } from '@workbench/client-ui-kit/use-row-drag'
import { Button } from '@workbench/client-ui-primitives/button'
import { Input } from '@workbench/client-ui-primitives/input'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelView } from '@workbench/client-shell/useKernelView'
import {
  CANVAS_ENTRY_CHIP,
  CANVAS_ENTRY_LABEL,
  CANVAS_GUARD_LABEL,
  CANVAS_LAYOUT,
  CANVAS_TERMINAL_LABEL,
  buildCanvasGraph,
  canvasDraftFor,
  canvasEntryKind,
  canvasGuardsOf,
  canvasStageName,
  layoutCanvas,
  type CanvasDraft,
  type CanvasEdge,
  type CanvasEntryKind,
  type CanvasGraph,
  type CanvasLayout,
} from '../model/canvas'
import {
  applyExitDrop,
  canvasDropFromHit,
  connectionPoint,
  type CanvasDragNotice,
} from '../model/canvas-drop'
import {
  layoutWithCanvasPositions,
  readCanvasPositions,
  saveCanvasPosition,
  stageDragTarget,
  type CanvasPositions,
} from '../model/canvas-positions'
import { STAGE_KIND_META } from '../model/stage-kinds'
import {
  addUserStage,
  draftToInput,
  dropVanishedStages,
  firstUserStageIndex,
  moveStageToIndex,
  removeStageAt,
  userStageRange,
  validateDraft,
  withBuiltinStages,
  type DraftErrors,
} from '../model/stage-draft'
import { StageMetrics } from './StageMetrics'
import { StagePanel } from './StagePanel'

export interface WorkflowCanvasPageProps {
  workflowId: string | null
  workflow: WorkflowWithStages | null
  templateId?: string
  /** 返回工作流清单；离开确认由外层路由壳负责 */
  onBack: () => void
  /** 丢弃草稿回清单，不走离开确认 */
  onCancel: () => void
  /** 新建保存成功：携带命令返回的实体，由外层把地址替换为 /settings/workflows/<id> */
  onCreated: (workflow: WorkflowWithStages) => void
  /** 草稿未保存改动状态，外层离开守卫据此询问 */
  onDirtyChange: (dirty: boolean) => void
}

type StageNodeData = {
  stageName: string
  index: number
  entryKind: CanvasEntryKind
  entryLabel: string
  entryChip: string
  builtin: boolean
  guards: StageExitGuard[]
  waits: Partial<Record<StageExitGuard, string>>
  notice: CanvasDragNotice | null
  selected: boolean
  onSelect: (index: number) => void
}

type TerminalNodeData = {
  label: string
}

type StageFlowNode = Node<StageNodeData, 'stage'>
type TerminalFlowNode = Node<TerminalNodeData, 'terminal'>
type CanvasFlowNode = StageFlowNode | TerminalFlowNode

type CanvasEdgeData = {
  edge: CanvasEdge
}

type CanvasFlowEdge = Edge<CanvasEdgeData, 'canvas'>

/** 只在 ViewportPortal 里叠加标签；路径由自定义连线单画（svg 在无测量环境的测试里也能渲染节点）。 */
function StageCardNode({ data }: NodeProps<StageFlowNode>): ReactElement {
  const { stageName, index, entryKind, entryLabel, entryChip, builtin, guards, waits, notice } =
    data
  return (
    <div
      role="group"
      aria-label={`阶段 ${stageName}，${CANVAS_ENTRY_LABEL[entryKind]}${builtin ? '，内置' : ''}`}
      aria-current={data.selected ? 'true' : undefined}
      data-stage-card=""
      data-stage-index={index}
      data-stage-name={stageName}
      data-builtin={builtin ? 'true' : 'false'}
      data-selected={data.selected ? 'true' : 'false'}
      onClick={(event) => {
        event.stopPropagation()
        data.onSelect(index)
      }}
      className={cn(
        'relative flex w-full flex-col gap-2 rounded-xl border p-3 text-sm',
        builtin
          ? 'border-dashed border-border bg-muted text-muted-foreground'
          : 'border-border bg-card text-foreground shadow-xs',
        data.selected && 'border-primary/50 ring-2 ring-primary/30',
      )}
    >
      <div className="flex items-center gap-2">
        <span className="grid size-5 shrink-0 place-items-center rounded-md bg-accent text-xs font-medium text-accent-foreground">
          {index + 1}
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-sm font-medium',
            builtin ? 'text-muted-foreground' : 'text-foreground',
          )}
        >
          {stageName}
        </span>
        {builtin && (
          <span className="shrink-0 rounded-sm bg-accent px-1.5 py-0.5 text-xs text-muted-foreground">
            内置
          </span>
        )}
        <span
          className={cn(
            'shrink-0 rounded-sm px-1.5 py-0.5 text-xs whitespace-nowrap',
            builtin ? 'bg-muted text-muted-foreground' : entryChip,
          )}
        >
          {entryLabel}
        </span>
      </div>
      {notice !== null && (
        <p
          role="status"
          data-drag-notice=""
          className={cn(
            'rounded-sm px-1.5 py-0.5 text-xs',
            notice.tone === 'error'
              ? 'bg-destructive/10 text-destructive'
              : 'bg-warning/15 text-warning',
          )}
        >
          {notice.message}
        </p>
      )}
      {guards.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-border pt-2">
          {guards.map((guard, guardIndex) => (
            <div
              key={guard}
              className="flex min-h-5 items-center justify-end gap-1.5 text-xs text-muted-foreground"
            >
              {waits[guard] !== undefined && (
                <span className="rounded-sm bg-warning/15 px-1.5 py-0.5 text-xs text-warning">
                  {waits[guard]}
                </span>
              )}
              <span>{CANVAS_GUARD_LABEL[guard]}</span>
              <Handle
                type="source"
                position={Position.Right}
                id={guard}
                isConnectableStart
                isConnectableEnd={false}
                aria-label={`${stageName} ${CANVAS_GUARD_LABEL[guard]}出口`}
                style={{
                  top: 59 + guardIndex * 24,
                  background: 'var(--card)',
                  borderColor: 'var(--primary)',
                }}
              />
            </div>
          ))}
        </div>
      )}
      <Handle
        type="target"
        position={Position.Left}
        id="in"
        isConnectableStart={false}
        aria-label={`${stageName} 入口`}
        style={{ opacity: 0 }}
      />
    </div>
  )
}

function TerminalNode({ data }: NodeProps<TerminalFlowNode>): ReactElement {
  return (
    <div
      role="group"
      aria-label={data.label}
      data-terminal-node=""
      className="relative rounded-xl border border-dashed border-border bg-card px-4 py-3 text-sm font-medium text-foreground"
    >
      {data.label}
      <Handle
        type="target"
        position={Position.Left}
        id="in"
        isConnectableStart={false}
        aria-label={`${data.label} 入口`}
        style={{ opacity: 0 }}
      />
    </div>
  )
}

/* v8 ignore start -- React Flow 只在真实布局测量出节点/句柄后挂载自定义边；jsdom 不测量，
   连线种类、虚线与标签已由渲染测试断言，这两处只做 SVG 路径绘制 */
function loopPath(sourceX: number, sourceY: number, targetX: number, targetY: number): string {
  const lift = Math.max(72, Math.min(120, Math.abs(sourceX - targetX) * 0.25))
  const bend = Math.max(48, Math.abs(sourceX - targetX) / 2)
  return `M ${sourceX},${sourceY} C ${sourceX + bend},${sourceY - lift} ${targetX - bend},${targetY - lift} ${targetX},${targetY}`
}

function CanvasEdgeShape({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  data,
}: EdgeProps<CanvasFlowEdge>): ReactElement {
  const edge = data?.edge
  const path =
    edge?.kind === 'loop'
      ? loopPath(sourceX, sourceY, targetX, targetY)
      : getSmoothStepPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
          borderRadius: 12,
        })[0]
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
}
/* v8 ignore stop */

const nodeTypes = { stage: StageCardNode, terminal: TerminalNode }
const edgeTypes = { canvas: CanvasEdgeShape }

const EDGE_STROKE = 'var(--muted-foreground)'
const EDGE_DEFAULT_STROKE = 'var(--faint-foreground)'
const TERMINAL_WIDTH = 168
const CANVAS_MIN_FLOW_WIDTH = 720
const CANVAS_MIN_FLOW_HEIGHT = 420
/** fitView 留白 0.2、最小缩放 0.2：画布尺寸至少为内容跨度的 1/3 才不会压到缩放下限而裁切 */
const FIT_FRAMING_DIVISOR = 3

function edgeLabelPoint(
  edge: CanvasEdge,
  source: { x: number; y: number },
  target: { x: number; y: number },
  index: number,
): { x: number; y: number } {
  const sourceX = source.x + CANVAS_LAYOUT.nodeWidth
  const sourceY = source.y + CANVAS_LAYOUT.nodeHeight / 2
  const targetX = target.x
  const targetY = target.y + CANVAS_LAYOUT.nodeHeight / 2
  if (edge.kind === 'loop') {
    const lift = Math.max(72, Math.min(120, Math.abs(sourceX - targetX) * 0.25))
    return {
      x: (sourceX + targetX) / 2,
      y: Math.min(sourceY, targetY) - lift - 12,
    }
  }
  const spread = ((index % 3) - 1) * 14
  return {
    x: (sourceX + targetX) / 2,
    y: (sourceY + targetY) / 2 + spread,
  }
}

function CanvasEdgeLabels({
  graph,
  layout,
}: {
  graph: CanvasGraph
  layout: CanvasLayout
}): ReactElement {
  const positions = new Map<string, { x: number; y: number }>()
  for (const slot of layout.slots) positions.set(slot.key, slot.position)
  positions.set(layout.terminal.key, layout.terminal.position)
  return (
    <ViewportPortal>
      {graph.edges.map((edge, index) => {
        // 连线两端都由同一份 layout 生成，键必然在 positions 里
        const source = positions.get(edge.sourceKey)!
        const target = positions.get(edge.targetKey)!
        const point = edgeLabelPoint(edge, source, target, index)
        return (
          <div
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-kind={edge.kind}
            data-edge-dashed={edge.dashed ? 'true' : 'false'}
            data-guard={edge.guard}
            style={{ left: point.x, top: point.y }}
            className={cn(
              'pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-sm border bg-card px-1.5 py-0.5 text-xs whitespace-nowrap',
              edge.dashed
                ? 'border-dashed border-border text-faint-foreground'
                : 'border-border text-foreground',
            )}
          >
            {edge.label}
          </div>
        )
      })}
    </ViewportPortal>
  )
}

type CanvasDraftStages = ReturnType<typeof canvasDraftFor>['stages']

function buildNodes(
  draftStages: CanvasDraftStages,
  layout: CanvasLayout,
  graph: CanvasGraph,
  selected: number | null,
  onSelect: (index: number) => void,
  dragNotice: { sourceIndex: number; notice: CanvasDragNotice } | null,
): CanvasFlowNode[] {
  const nodes: CanvasFlowNode[] = layout.slots.map((slot) => {
    const stage = draftStages[slot.index]
    const entryKind = canvasEntryKind(stage)
    const key = slot.key
    return {
      id: key,
      type: 'stage',
      position: slot.position,
      width: CANVAS_LAYOUT.nodeWidth,
      height: CANVAS_LAYOUT.nodeHeight,
      // 节点选择关闭后 React Flow 默认把指针事件关掉，卡片点击与落点命中要靠它
      style: { pointerEvents: 'all' },
      // 自建阶段可拖动摆位；内置阶段固定
      draggable: stage.builtin == null,
      selectable: false,
      connectable: false,
      focusable: false,
      data: {
        stageName: slot.stageName,
        index: slot.index,
        entryKind,
        entryLabel: CANVAS_ENTRY_LABEL[entryKind],
        entryChip: CANVAS_ENTRY_CHIP[entryKind],
        builtin: stage.builtin != null && stage.builtin !== undefined,
        guards: canvasGuardsOf(stage),
        waits: graph.waits[key] ?? {},
        notice:
          dragNotice !== null && dragNotice.sourceIndex === slot.index ? dragNotice.notice : null,
        selected: slot.index === selected,
        onSelect,
      },
    }
  })
  nodes.push({
    id: layout.terminal.key,
    type: 'terminal',
    position: layout.terminal.position,
    width: TERMINAL_WIDTH,
    style: { pointerEvents: 'all' },
    draggable: false,
    selectable: false,
    connectable: false,
    focusable: false,
    data: { label: CANVAS_TERMINAL_LABEL },
  })
  return nodes
}

function buildEdges(graph: CanvasGraph): CanvasFlowEdge[] {
  return graph.edges.map<CanvasFlowEdge>((edge) => {
    const color = edge.dashed ? EDGE_DEFAULT_STROKE : EDGE_STROKE
    return {
      id: edge.id,
      type: 'canvas',
      source: edge.sourceKey,
      sourceHandle: edge.guard,
      target: edge.targetKey,
      targetHandle: 'in',
      data: { edge },
      selectable: false,
      focusable: false,
      style: {
        stroke: color,
        strokeWidth: 1.5,
        strokeDasharray: edge.dashed ? '5 4' : undefined,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 14,
        height: 14,
        color,
      },
    }
  })
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function draftSignature(draft: CanvasDraft): string {
  return JSON.stringify({ name: draft.name, description: draft.description, stages: draft.stages })
}

function draftFromInput(input: {
  name: string
  description: string
  stages: readonly StageInput[]
}): CanvasDraft {
  return {
    name: input.name,
    description: input.description,
    stages: withBuiltinStages(input.stages),
  }
}

/** 画布外壳：既有工作流视图未就绪时先不挂载编辑器，避免空草稿吞掉稍后到达的定义。 */
export function WorkflowCanvasPage(props: WorkflowCanvasPageProps): ReactElement {
  if (props.workflowId !== null && props.workflow === null) return <></>
  return <CanvasEditor key={props.workflowId ?? `new:${props.templateId ?? ''}`} {...props} />
}

/** 阶段画布编辑页：选中、阶段表单、增删排序、出口联动与草稿保存。 */
function CanvasEditor({
  workflowId,
  workflow,
  templateId,
  onBack,
  onCancel,
  onCreated,
  onDirtyChange,
}: WorkflowCanvasPageProps): ReactElement {
  const [draft, setDraft] = useState<CanvasDraft>(() => canvasDraftFor(workflow, templateId))
  const [positions, setPositions] = useState<CanvasPositions>(() => readCanvasPositions(workflowId))
  const [baseline, setBaseline] = useState<string>(() => draftSignature(draft))
  const [selected, setSelected] = useState<number | null>(() => firstUserStageIndex(draft.stages))
  const [errors, setErrors] = useState<DraftErrors>({})
  const [focusRequest, setFocusRequest] = useState<{ selector: string } | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<{ index: number; name: string } | null>(null)
  const [dragNotice, setDragNotice] = useState<{
    sourceIndex: number
    notice: CanvasDragNotice
  } | null>(null)
  const canvasRef = useRef<HTMLElement>(null)
  const connectSourceRef = useRef<{ index: number; guard: StageExitGuard }>({
    index: -1,
    guard: 'done',
  })
  const connectingRef = useRef(false)
  const cancelledConnectRef = useRef(false)
  const suppressCanvasClickRef = useRef(false)

  const agents = useKernelView('agents.all') ?? []
  // 阶段脚本的连接候选：只列已启用的命令执行器（内核不校验 executorKey，界面替人挡一层）
  const runtimes = useKernelView('runtimes.all') ?? []
  const commandRuntimes = runtimes.filter(
    (runtime) => runtime.enabled && runtime.executorKey === 'command',
  )
  const workflows = useKernelView('workflows.all') ?? []
  const handoffWorkflows = workflows.filter((item) => item.id !== workflowId)

  const dirty = draftSignature(draft) !== baseline

  const selectStage = useCallback((index: number): void => {
    setSelected(index)
  }, [])

  const layout = useMemo(
    () => layoutWithCanvasPositions(draft.stages, layoutCanvas(draft.stages), positions),
    [draft.stages, positions],
  )
  const flowMinSize = useMemo(() => {
    const xs = [
      layout.terminal.position.x,
      layout.terminal.position.x + TERMINAL_WIDTH,
      ...layout.slots.flatMap((slot) => [
        slot.position.x,
        slot.position.x + CANVAS_LAYOUT.nodeWidth,
      ]),
    ]
    const ys = [
      layout.terminal.position.y,
      ...layout.slots.flatMap((slot) => [
        slot.position.y,
        slot.position.y + CANVAS_LAYOUT.nodeHeight,
      ]),
    ]
    const spanX = Math.max(...xs) - Math.min(...xs)
    const spanY = Math.max(...ys) - Math.min(...ys)
    return {
      width: Math.max(CANVAS_MIN_FLOW_WIDTH, Math.ceil(spanX / FIT_FRAMING_DIVISOR)),
      height: Math.max(CANVAS_MIN_FLOW_HEIGHT, Math.ceil(spanY / FIT_FRAMING_DIVISOR)),
    }
  }, [layout])
  const flowStyle = {
    '--canvas-flow-min-w': `${flowMinSize.width}px`,
    '--canvas-flow-min-h': `${flowMinSize.height}px`,
  } as CSSProperties
  const onNodeDragStop = useCallback(
    (_event: unknown, node: Node): void => {
      const target = stageDragTarget(draft.stages, layout, node.id, node.position)
      setPositions((current) => ({ ...current, [target.key]: target.position }))
      if (workflowId !== null && target.stageId !== null) {
        saveCanvasPosition(workflowId, target.stageId, target.position)
      }
    },
    [draft.stages, layout, workflowId],
  )
  const graph = useMemo(() => buildCanvasGraph(draft.stages), [draft.stages])
  const nodes = useMemo(
    () => buildNodes(draft.stages, layout, graph, selected, selectStage, dragNotice),
    [draft.stages, layout, graph, selected, selectStage, dragNotice],
  )
  const edges = useMemo(() => buildEdges(graph), [graph])

  useEffect(() => {
    onDirtyChange(dirty)
    return () => {
      onDirtyChange(false)
    }
  }, [dirty, onDirtyChange])

  useEffect(() => {
    if (focusRequest === null) return
    // 定位选择器只指向当前草稿里已渲染的控件或小节
    document.querySelector<HTMLElement>(focusRequest.selector)!.focus()
  }, [focusRequest])

  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [dirty])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (connectingRef.current) {
        cancelledConnectRef.current = true
        return
      }
      // 关闭动画中的浮层带 data-state="closed"，不阻塞画布 Esc
      if (
        document.querySelector(
          '[role="dialog"]:not([data-state="closed"]),[role="listbox"]:not([data-state="closed"]),[role="menu"]:not([data-state="closed"])',
        ) !== null
      ) {
        return
      }
      // 画布页 Esc 只取消选中，不触发出栈或关闭页面
      event.preventDefault()
      setSelected(null)
    }
    // 捕获阶段先于 Radix 的 document 监听：打开中的下拉/弹窗仍优先（见上），
    // 但 Tooltip 等轻浮层不会吞掉画布 Esc
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])

  const patchStage = (index: number, patch: Partial<StageInput>): void => {
    setDraft((current) => ({
      ...current,
      stages: current.stages.map((stage, at) => (at === index ? { ...stage, ...patch } : stage)),
    }))
    if ('name' in patch) setErrors((current) => ({ ...current, stageName: undefined }))
  }

  const addStage = (): void => {
    const inserted = addUserStage(draft.stages)
    setDraft((current) => ({ ...current, stages: inserted.stages }))
    setSelected(inserted.index)
  }

  const removeConfirmed = (index: number): void => {
    const next = removeStageAt(draft.stages, index, index)
    setDraft((current) => ({ ...current, stages: next.stages }))
    setSelected(next.selected)
    setPendingDelete(null)
  }

  const applyStageMove = (from: number, to: number): void => {
    const next = moveStageToIndex(draft.stages, selected ?? -1, from, to)
    setDraft((current) => ({ ...current, stages: next.stages }))
    setSelected(next.selected < 0 ? null : next.selected)
  }

  const stageKeys = draft.stages.map((stage, index) => stage.id ?? `new-${index}`)
  const drag = useRowDrag((fromKey, toKey) => {
    applyStageMove(stageKeys.indexOf(fromKey), stageKeys.indexOf(toKey))
  })

  const moveStage = (index: number, direction: -1 | 1): void => {
    applyStageMove(index, index + direction)
  }

  const adopt = (next: CanvasDraft): void => {
    setDraft(next)
    setBaseline(draftSignature(next))
  }

  const save = async (): Promise<void> => {
    setSubmitError(null)
    const input = draftToInput(draft)
    const next = validateDraft(input, commandRuntimes)
    setErrors(next)
    if (Object.keys(next).length > 0) {
      if (next.stageIndex !== undefined) setSelected(next.stageIndex)
      const selector =
        next.stageName !== undefined && next.stageIndex !== undefined
          ? `input[aria-label="阶段${next.stageIndex + 1}名称"]`
          : next.formSection !== undefined
            ? `[data-stage-section="${next.formSection}"]`
            : 'input[aria-label="工作流名称"]'
      setFocusRequest({ selector })
      return
    }

    setSaving(true)
    try {
      const store = getKernelStore()
      if (workflowId === null) {
        const result = await store.dispatch({ type: 'workflow.create', commandId: '', input })
        const saved = draftFromInput(input)
        adopt(saved)
        if (result.value !== null) onCreated(result.value)
      } else {
        // 编辑期间别处可能改过阶段：保存前用一次性查询滤掉已不存在的阶段，避免内核整份拒收
        const latest = await store.query('workflows.all').catch(() => null)
        const live = latest?.find((item) => item.id === workflowId)
        const stages =
          live === undefined
            ? input.stages
            : dropVanishedStages(input.stages, new Set(live.stages.map((item) => item.id)))
        const result = await store.dispatch({
          type: 'workflow.update',
          commandId: '',
          id: workflowId,
          input: { ...input, stages },
        })
        const saved =
          result.value !== null
            ? canvasDraftFor(result.value)
            : draftFromInput({ ...input, stages })
        adopt(saved)
        setSelected((current) =>
          current === null ? null : Math.min(current, saved.stages.length - 1),
        )
      }
    } catch (e) {
      setSubmitError(`保存失败：${errMsg(e)}`)
    } finally {
      setSaving(false)
    }
  }

  const range = userStageRange(draft.stages)
  const descIdPrefix = useId()
  const stage = selected === null ? undefined : draft.stages[selected]
  const stageErrors = selected !== null && errors.stageIndex === selected ? errors : null
  const formError = stageErrors?.form ?? errors.form

  const startConnection = useCallback(
    (_event: MouseEvent | TouchEvent, params: OnConnectStartParams): void => {
      // 只有画布阶段卡片上的出口手柄可起拖，键必在 layout 里且 id 为触发键
      const slot = layout.slots.find((item) => item.key === params.nodeId)!
      connectSourceRef.current = { index: slot.index, guard: params.handleId! as StageExitGuard }
      connectingRef.current = true
      cancelledConnectRef.current = false
      setDragNotice(null)
    },
    [layout],
  )

  const endConnection = useCallback(
    (event: MouseEvent | TouchEvent): void => {
      const source = connectSourceRef.current
      const cancelled = cancelledConnectRef.current
      connectingRef.current = false
      cancelledConnectRef.current = false
      // 拖线松手后浏览器还会在公共祖先上补一次 click，别让它改选中
      suppressCanvasClickRef.current = true
      window.setTimeout(() => {
        suppressCanvasClickRef.current = false
      }, 0)
      if (cancelled) return
      const point = connectionPoint(event)
      const hit = document.elementFromPoint(point.x, point.y)
      const outcome = applyExitDrop(
        draft.stages,
        source.index,
        source.guard,
        canvasDropFromHit(hit, canvasRef.current),
      )
      if (outcome.applied) {
        setDraft((current) => ({ ...current, stages: outcome.stages }))
      }
      setDragNotice(
        outcome.notice === null ? null : { sourceIndex: source.index, notice: outcome.notice },
      )
    },
    [draft.stages],
  )

  const isValidConnection = useCallback(
    (connection: Edge | Connection): boolean => connection.source !== connection.target,
    [],
  )

  const onCanvasClickCapture = (event: ReactMouseEvent<HTMLElement>): void => {
    if (!suppressCanvasClickRef.current) return
    event.stopPropagation()
    event.preventDefault()
  }

  const onCanvasClick = (event: ReactMouseEvent<HTMLElement>): void => {
    if ((event.target as Element).closest('[data-stage-card],[data-terminal-node]') !== null) return
    setSelected(null)
  }

  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLElement>): void => {
    if ((event.target as Element).closest('[data-stage-card],[data-terminal-node]') !== null) return
    addStage()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header
        role="toolbar"
        aria-label="画布工具条"
        className="flex shrink-0 flex-wrap items-end gap-2 border-b border-border bg-card px-4 py-2.5"
      >
        <Button
          type="button"
          variant="quiet"
          size="sm"
          onClick={onBack}
          aria-label="返回工作流"
          className="mb-0.5"
        >
          <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
          返回工作流
        </Button>
        <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2">
          <Field label="名称" required error={errors.name} className="w-44 shrink-0">
            <Input
              aria-label="工作流名称"
              value={draft.name}
              placeholder="工作流名称"
              onChange={(event) => {
                setDraft((current) => ({ ...current, name: event.target.value }))
                setErrors((current) => ({ ...current, name: undefined }))
              }}
              className="h-8 bg-card text-sm font-medium"
            />
          </Field>
          <Input
            aria-label="工作流描述"
            value={draft.description}
            placeholder="工作流描述"
            onChange={(event) =>
              setDraft((current) => ({ ...current, description: event.target.value }))
            }
            className="h-8 min-w-48 flex-1 basis-48 bg-card text-sm"
          />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" variant="secondary" size="sm" onClick={addStage}>
            <PlusIcon className="size-3.5" aria-hidden="true" />
            添加阶段
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? '保存中…' : '保存'}
          </Button>
          <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
            取消
          </Button>
        </div>
      </header>

      <div className="flex shrink-0 flex-col gap-1 px-4 pt-2">
        <FormError message={formError} />
        <FormError message={submitError} />
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <aside
          aria-label="阶段列表侧栏"
          className="flex w-full shrink-0 flex-col gap-2 border-b border-border p-3 lg:w-44 lg:overflow-y-auto lg:border-r lg:border-b-0"
        >
          <span className="text-xs font-medium text-faint-foreground">阶段</span>
          <ul className="flex flex-col gap-1" aria-label="阶段列表">
            {draft.stages.map((item, index) => {
              const isActive = index === selected
              const movable = item.builtin == null
              const key = stageKeys[index]
              const descriptionId = `${descIdPrefix}-stage-${index}`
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
                    aria-label={`阶段${index + 1}`}
                    aria-describedby={descriptionId}
                    aria-current={isActive ? 'true' : undefined}
                    className={cn(
                      'flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors duration-150 outline-none',
                      'focus-visible:ring-2 focus-visible:ring-ring/60',
                      isActive
                        ? 'bg-primary/15 text-foreground'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                    onClick={() => setSelected(index)}
                  >
                    <span
                      className={cn(
                        'grid size-5 shrink-0 place-items-center rounded-md text-xs font-medium',
                        isActive ? 'bg-primary/25 text-brand' : 'bg-accent text-faint-foreground',
                      )}
                    >
                      {index + 1}
                    </span>
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        STAGE_KIND_META[stageKindOf(item)].dot,
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.name || `阶段${index + 1}`}</span>
                  </button>
                  <span id={descriptionId} className="sr-only">
                    {`${canvasStageName(item, index)}，${CANVAS_ENTRY_LABEL[canvasEntryKind(item)]}${item.builtin != null ? '，内置' : ''}`}
                  </span>

                  {/* 抓手支持鼠标拖行与聚焦后按 ↑ / ↓；内置阶段无抓手 */}
                  {movable && (
                    <SortHandle
                      label={`拖动排序：阶段${index + 1}`}
                      onMoveUp={index > range.start ? () => moveStage(index, -1) : undefined}
                      onMoveDown={index < range.end - 1 ? () => moveStage(index, 1) : undefined}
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
        </aside>

        <section
          ref={canvasRef}
          aria-label="阶段画布"
          style={flowStyle}
          className="relative order-first min-h-0 w-full min-w-0 shrink-0 overflow-auto border-b border-border bg-background max-lg:h-[420px] lg:order-none lg:flex-1 lg:border-b-0"
          onClickCapture={onCanvasClickCapture}
          onClick={onCanvasClick}
          onDoubleClick={onCanvasDoubleClick}
        >
          <div
            data-canvas-flow=""
            className="h-full w-full max-lg:min-h-[var(--canvas-flow-min-h)] max-lg:min-w-[var(--canvas-flow-min-w)]"
          >
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              minZoom={0.2}
              maxZoom={1.5}
              nodesConnectable
              connectOnClick={false}
              autoPanOnConnect={false}
              elementsSelectable={false}
              nodesFocusable={false}
              edgesFocusable={false}
              zoomOnDoubleClick={false}
              onNodeDragStop={onNodeDragStop}
              onConnectStart={startConnection}
              onConnectEnd={endConnection}
              isValidConnection={isValidConnection}
              connectionLineStyle={{ stroke: 'var(--primary)', strokeWidth: 1.5 }}
              proOptions={{ hideAttribution: true }}
            >
              <CanvasEdgeLabels graph={graph} layout={layout} />
            </ReactFlow>
          </div>
        </section>

        <aside
          aria-label="属性面板"
          className="w-full shrink-0 border-border bg-card p-3 lg:w-80 lg:overflow-y-auto lg:border-l"
        >
          {stage !== undefined && selected !== null ? (
            <StagePanel
              stage={stage}
              index={selected}
              options={{
                stages: draft.stages,
                agents,
                commandRuntimes,
                handoffWorkflows,
                workflows,
              }}
              nameError={errors.stageIndex === selected ? errors.stageName : undefined}
              onPatch={(patch) => patchStage(selected, patch)}
              onDelete={() => setPendingDelete({ index: selected, name: stage.name })}
            />
          ) : (
            <StageMetrics workflowId={workflowId} />
          )}
        </aside>
      </div>

      {pendingDelete !== null && (
        <ConfirmDialog
          title="删除阶段"
          description={`删除阶段「${pendingDelete.name}」会清掉指向它的出口，且不可撤销。`}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => removeConfirmed(pendingDelete.index)}
        />
      )}
    </div>
  )
}
