import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from 'react'
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  ViewportPortal,
  getSmoothStepPath,
  useReactFlow,
  useViewport,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type OnConnectStartParams,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  FocusIcon,
  MinusIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react'
import {
  type StageExitGuard,
  type StageInput,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'
import { ConfirmDialog } from '@workbench/client-ui-kit/confirm-dialog'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Button } from '@workbench/client-ui-primitives/button'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelView } from '@workbench/client-shell/useKernelView'
import {
  CANVAS_ENTRY_CHIP,
  CANVAS_GUARD_LABEL,
  CANVAS_LAYOUT,
  buildCanvasGraph,
  canvasDraftFor,
  canvasGuardsOf,
  canvasStageAccessibleName,
  type CanvasDraft,
  type CanvasGraph,
  type CanvasLayout,
} from '../model/canvas'
import {
  edgeLabelPoint,
  laneEdgePath,
  planCanvasScene,
  type CanvasEdgeRoute,
} from '../model/canvas-geometry'
import {
  applyExitDrop,
  canvasDropFromHit,
  connectionPoint,
  type CanvasDragNotice,
} from '../model/canvas-drop'
import { ENTRY_KIND_LABEL, entryKindOf } from '../model/stage-form'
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
import { StagePanel } from './StagePanel'
import { WorkflowSettingsPanel } from './WorkflowSettingsPanel'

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
  accessibleName: string
  index: number
  entryLabel: string
  entryChip: string
  builtin: boolean
  guards: StageExitGuard[]
  waits: Partial<Record<StageExitGuard, string>>
  notice: CanvasDragNotice | null
  selected: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  onSelect: (index: number) => void
  onInsert: (index: number) => void
  onMoveUp: (index: number) => void
  onMoveDown: (index: number) => void
  onDelete: (index: number) => void
}

type StageFlowNode = Node<StageNodeData, 'stage'>

type CanvasEdgeData = {
  laneX: number | null
}

export type CanvasFlowEdge = Edge<CanvasEdgeData, 'canvas'>

/**
 * 在 ViewportPortal 里为每条连线放一个定位标记（无标签时不可见），只给配了 maxFails 的回环连线叠文字标签；
 * 路径由自定义连线单画（svg 在无测量环境的测试里也能渲染节点）。
 */
function StageCardNode({ data }: NodeProps<StageFlowNode>): ReactElement {
  const {
    stageName,
    accessibleName,
    index,
    entryLabel,
    entryChip,
    builtin,
    guards,
    waits,
    notice,
  } = data
  // 卡片标题行图标随画布一起缩小后太难看清、点中：按缩放反向放大（封顶 2 倍，仍不超出卡片）
  const { zoom } = useViewport()
  const actionScale = Math.min(1 / zoom, 2)
  const showActions = !builtin && data.selected
  return (
    <div className="relative w-full">
      <div
        role="button"
        tabIndex={0}
        aria-label={accessibleName}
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
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          data.onSelect(index)
        }}
        className={cn(
          'relative flex w-full flex-col gap-2 rounded-xl border p-3 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
          builtin
            ? 'border-dashed border-border bg-muted/60 text-muted-foreground'
            : 'border-border bg-card text-foreground',
          data.selected && 'border-primary ring-2 ring-primary/20',
        )}
      >
        <div className="flex items-center gap-2">
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-xs font-medium text-muted-foreground">
            {index + 1}
          </span>
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-sm font-semibold',
              builtin ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {stageName}
          </span>
          {builtin && (
            <span className="shrink-0 rounded-sm border border-border px-1.5 py-0.5 text-xs text-muted-foreground">
              内置
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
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
          <div className="flex items-start gap-1">
            {guards.map((guard, guardIndex) => (
              <div
                key={guard}
                className="flex min-h-5 flex-1 flex-col items-center gap-1 text-xs text-muted-foreground"
              >
                {waits[guard] !== undefined && (
                  <span className="rounded-sm bg-warning/15 px-1.5 py-0.5 text-xs text-warning">
                    {waits[guard]}
                  </span>
                )}
                <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  {CANVAS_GUARD_LABEL[guard]}
                </span>
                <Handle
                  type="source"
                  position={Position.Bottom}
                  id={guard}
                  isConnectableStart
                  isConnectableEnd={false}
                  aria-label={`${stageName} ${CANVAS_GUARD_LABEL[guard]}出口`}
                  style={{
                    left: `${((guardIndex + 0.5) / guards.length) * 100}%`,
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
          position={Position.Top}
          id="in"
          isConnectableStart={false}
          aria-label={`${stageName} 入口`}
          style={{ opacity: 0 }}
        />
      </div>
      {showActions && (
        // 选中卡片右侧悬浮操作条：在当前阶段下方插入 + 上移 / 下移 / 删除，按缩放反向放大保持可点
        <div className="absolute top-1/2 left-full z-20 ml-2 -translate-y-1/2">
          <div
            className="nodrag relative flex origin-left items-center gap-0.5 rounded-lg border border-border bg-card p-0.5 shadow-md"
            style={{ transform: `scale(${actionScale})` }}
            onClick={(event) => event.stopPropagation()}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`在 ${stageName} 下方插入阶段`}
              title="在下方插入阶段"
              onClick={() => data.onInsert(index)}
            >
              <PlusIcon className="size-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`上移阶段 ${stageName}`}
              title="上移"
              disabled={!data.canMoveUp}
              onClick={() => data.onMoveUp(index)}
            >
              <ArrowUpIcon className="size-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`下移阶段 ${stageName}`}
              title="下移"
              disabled={!data.canMoveDown}
              onClick={() => data.onMoveDown(index)}
            >
              <ArrowDownIcon className="size-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost-destructive"
              size="icon-sm"
              aria-label={`删除阶段 ${stageName}`}
              title="删除"
              onClick={() => data.onDelete(index)}
            >
              <Trash2Icon className="size-4" aria-hidden="true" />
            </Button>
            {/* 向左的小尖角指向所属卡片 */}
            <span
              aria-hidden="true"
              className="absolute top-1/2 right-full size-2 translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[1px] border-b border-l border-border bg-card"
            />
          </div>
        </div>
      )}
    </div>
  )
}

export function CanvasEdgeShape({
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
  const laneX = data?.laneX ?? null
  const path =
    laneX !== null
      ? laneEdgePath(sourceX, sourceY, targetX, targetY, laneX)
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

const nodeTypes = { stage: StageCardNode }
const edgeTypes = { canvas: CanvasEdgeShape }

const EDGE_STROKE = 'var(--muted-foreground)'
const EDGE_DEFAULT_STROKE = 'var(--faint-foreground)'
const CANVAS_MIN_FLOW_WIDTH = 720
const CANVAS_MIN_FLOW_HEIGHT = 420
/** fitView 留白 8%、最小缩放 0.2：画布尺寸至少为内容跨度的 1/3 才不会压到缩放下限而裁切 */
const FIT_FRAMING_DIVISOR = 3

function CanvasEdgeLabels({
  graph,
  layout,
  routes,
}: {
  graph: CanvasGraph
  layout: CanvasLayout
  routes: ReadonlyMap<string, CanvasEdgeRoute>
}): ReactElement {
  const positions = new Map<string, { x: number; y: number }>(
    layout.slots.map((slot) => [slot.key, slot.position]),
  )
  return (
    <ViewportPortal>
      {graph.edges.map((edge, index) => {
        // 连线两端都由同一份 layout 生成，键必然在 positions 里；路由也按同一批边生成
        const source = positions.get(edge.sourceKey)!
        const target = positions.get(edge.targetKey)!
        const point = edgeLabelPoint(source, target, index, routes.get(edge.id)!)
        const hasLabel = edge.label !== null
        return (
          <div
            key={edge.id}
            data-edge-id={edge.id}
            data-edge-kind={edge.kind}
            data-edge-target={edge.targetName}
            data-edge-dashed={edge.dashed ? 'true' : 'false'}
            data-guard={edge.guard}
            data-edge-label={hasLabel ? '' : undefined}
            style={{ left: point.x, top: point.y }}
            className={cn(
              'pointer-events-none absolute -translate-x-1/2 -translate-y-1/2',
              hasLabel &&
                cn(
                  'rounded-sm border bg-card px-1.5 py-0.5 text-xs whitespace-nowrap',
                  edge.dashed
                    ? 'border-dashed border-border text-faint-foreground'
                    : 'border-border text-foreground',
                ),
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

interface StageCardActions {
  range: { start: number; end: number }
  onInsert: (index: number) => void
  onMoveUp: (index: number) => void
  onMoveDown: (index: number) => void
  onDelete: (index: number) => void
}

function buildNodes(
  draftStages: CanvasDraftStages,
  layout: CanvasLayout,
  graph: CanvasGraph,
  selected: number | null,
  onSelect: (index: number) => void,
  dragNotice: { sourceIndex: number; notice: CanvasDragNotice } | null,
  actions: StageCardActions,
): StageFlowNode[] {
  const nodes: StageFlowNode[] = layout.slots.map((slot) => {
    const stage = draftStages[slot.index]
    const entryKind = entryKindOf(stage)
    const builtin = stage.builtin != null
    const key = slot.key
    return {
      id: key,
      type: 'stage',
      position: slot.position,
      width: CANVAS_LAYOUT.nodeWidth,
      height: CANVAS_LAYOUT.nodeHeight,
      // 节点不可拖后 React Flow 不再自动加 nopan：补上避免按住卡片误触发画布平移
      className: 'nopan',
      // 节点选择关闭后 React Flow 默认把指针事件关掉，卡片点击与落点命中要靠它
      style: { pointerEvents: 'all' },
      selectable: false,
      connectable: false,
      focusable: false,
      data: {
        stageName: slot.stageName,
        accessibleName: canvasStageAccessibleName(stage, slot.index),
        index: slot.index,
        entryLabel: ENTRY_KIND_LABEL[entryKind],
        entryChip: CANVAS_ENTRY_CHIP[entryKind],
        builtin,
        guards: canvasGuardsOf(stage),
        waits: graph.waits[key] ?? {},
        notice:
          dragNotice !== null && dragNotice.sourceIndex === slot.index ? dragNotice.notice : null,
        selected: slot.index === selected,
        canMoveUp: !builtin && slot.index > actions.range.start,
        canMoveDown: !builtin && slot.index < actions.range.end - 1,
        onSelect,
        onInsert: actions.onInsert,
        onMoveUp: actions.onMoveUp,
        onMoveDown: actions.onMoveDown,
        onDelete: actions.onDelete,
      },
    }
  })
  return nodes
}

function buildEdges(
  graph: CanvasGraph,
  routes: ReadonlyMap<string, CanvasEdgeRoute>,
): CanvasFlowEdge[] {
  return graph.edges.map<CanvasFlowEdge>((edge) => {
    const color = edge.explicit ? EDGE_STROKE : EDGE_DEFAULT_STROKE
    return {
      id: edge.id,
      type: 'canvas',
      source: edge.sourceKey,
      sourceHandle: edge.guard,
      target: edge.targetKey,
      targetHandle: 'in',
      data: { laneX: routes.get(edge.id)!.laneX },
      selectable: false,
      focusable: false,
      style: {
        stroke: color,
        // 画布缩小时连线描边保持屏幕像素宽度，避免缩到亚像素后看不见
        vectorEffect: 'non-scaling-stroke',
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

/** 画布右下角缩放条：缩小 / 百分比 / 放大 / 聚焦适应图标，与 Kettu 画布控件同区。 */
function CanvasZoomControls(): ReactElement {
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const { zoom } = useViewport()
  return (
    <div
      role="group"
      aria-label="画布缩放"
      className="flex items-center gap-0.5 rounded-lg border border-border bg-card p-1"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="缩小"
        onClick={() => void zoomOut()}
      >
        <MinusIcon className="size-3.5" aria-hidden="true" />
      </Button>
      <span
        data-zoom-value=""
        className="min-w-10 text-center text-xs text-muted-foreground tabular-nums"
      >
        {Math.round(zoom * 100)}%
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="放大"
        onClick={() => void zoomIn()}
      >
        <PlusIcon className="size-3.5" aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="适应画布"
        title="适应画布"
        onClick={() => void fitView({ padding: '8%', maxZoom: 1 })}
      >
        <FocusIcon className="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  )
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

  const range = useMemo(() => userStageRange(draft.stages), [draft.stages])

  const moveStage = useCallback(
    (active: number, direction: -1 | 1): void => {
      const next = moveStageToIndex(draft.stages, active, active, active + direction)
      setDraft((current) => ({ ...current, stages: next.stages }))
      setSelected(next.selected)
    },
    [draft.stages],
  )

  const requestDeleteStage = useCallback(
    (index: number): void => {
      setPendingDelete({ index, name: draft.stages[index].name })
    },
    [draft.stages],
  )

  /** 在当前阶段下方插入一个新阶段并选中（after 为被选阶段下标；null 时追加到自建区块末尾） */
  const addStage = useCallback(
    (after: number | null): void => {
      const inserted = addUserStage(draft.stages, after)
      setDraft((current) => ({ ...current, stages: inserted.stages }))
      setSelected(inserted.index)
    },
    [draft.stages],
  )

  const graph = useMemo(() => buildCanvasGraph(draft.stages), [draft.stages])
  const { layout, routes } = useMemo(
    () => planCanvasScene(draft.stages, graph.edges),
    [draft.stages, graph],
  )
  const flowMinSize = useMemo(() => {
    const xs = layout.slots.flatMap((slot) => [
      slot.position.x,
      slot.position.x + CANVAS_LAYOUT.nodeWidth,
    ])
    const ys = layout.slots.flatMap((slot) => [
      slot.position.y,
      slot.position.y + CANVAS_LAYOUT.nodeHeight,
    ])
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
  const nodes = useMemo(
    () =>
      buildNodes(draft.stages, layout, graph, selected, selectStage, dragNotice, {
        range,
        onInsert: (index) => addStage(index),
        onMoveUp: (index) => moveStage(index, -1),
        onMoveDown: (index) => moveStage(index, 1),
        onDelete: requestDeleteStage,
      }),
    [
      draft.stages,
      layout,
      graph,
      selected,
      selectStage,
      dragNotice,
      range,
      addStage,
      moveStage,
      requestDeleteStage,
    ],
  )
  const edges = useMemo(() => buildEdges(graph, routes), [graph, routes])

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

  const removeConfirmed = (index: number): void => {
    const next = removeStageAt(draft.stages, index, index)
    setDraft((current) => ({ ...current, stages: next.stages }))
    setSelected(next.selected)
    setPendingDelete(null)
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
      if (next.stageIndex !== undefined) {
        setSelected(next.stageIndex)
      } else {
        // 非阶段错误（工作流名称必填）显示在右侧工作流设置里：取消选中让面板可见，好让输入框能被聚焦
        setSelected(null)
      }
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

  // 卡片与操作条自己吞掉点击，冒泡到画布容器的点击就是画布空白或连线：取消选中
  const onCanvasClick = (): void => {
    setSelected(null)
  }

  const onCanvasDoubleClick = (event: ReactMouseEvent<HTMLElement>): void => {
    if ((event.target as Element).closest('[data-stage-card],button,[role="button"]') !== null) {
      return
    }
    addStage(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-border bg-card">
        <div className="px-4 pt-3">
          <Button type="button" variant="quiet" size="sm" onClick={onBack} aria-label="返回工作流">
            <ArrowLeftIcon className="size-3.5 translate-y-px" aria-hidden="true" />
            返回工作流
          </Button>
        </div>
        <div className="px-4 pt-4 pb-3">
          <div role="toolbar" aria-label="画布工具条" className="flex min-w-0 items-center gap-3">
            <h1 className="min-w-0 truncate text-lg font-semibold text-foreground">
              {draft.name.trim() === '' ? '未命名工作流' : draft.name}
            </h1>
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <Button type="button" variant="default" disabled={saving} onClick={() => void save()}>
                {saving ? '保存中…' : '保存'}
              </Button>
              <Button type="button" variant="quiet" onClick={onCancel}>
                取消
              </Button>
            </div>
          </div>
        </div>
      </header>

      {(formError !== undefined || submitError !== null) && (
        <div className="flex shrink-0 flex-col gap-1 px-4 pt-2">
          <FormError message={formError} />
          <FormError message={submitError} />
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <section
          ref={canvasRef}
          aria-label="阶段画布"
          style={flowStyle}
          className="relative min-h-0 w-full min-w-0 shrink-0 overflow-auto border-b border-border bg-background max-lg:h-[420px] lg:flex-1 lg:border-b-0"
          onClickCapture={onCanvasClickCapture}
          onClick={onCanvasClick}
          onDoubleClick={onCanvasDoubleClick}
        >
          <div
            data-canvas-flow=""
            className="h-full w-full max-lg:min-h-[var(--canvas-flow-min-h)] max-lg:min-w-[var(--canvas-flow-min-w)]"
          >
            <ReactFlow
              // 增删阶段会改变纵向跨度：节点数变化时重挂载，让 fitView 重新框住整张图
              key={layout.slots.length}
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              fitView
              fitViewOptions={{ padding: '8%', maxZoom: 1 }}
              minZoom={0.2}
              maxZoom={1.5}
              nodesConnectable
              nodesDraggable={false}
              connectOnClick={false}
              autoPanOnConnect={false}
              elementsSelectable={false}
              nodesFocusable={false}
              edgesFocusable={false}
              zoomOnDoubleClick={false}
              onConnectStart={startConnection}
              onConnectEnd={endConnection}
              isValidConnection={isValidConnection}
              connectionLineStyle={{
                stroke: 'var(--primary)',
                strokeWidth: 2,
                vectorEffect: 'non-scaling-stroke',
              }}
              proOptions={{ hideAttribution: true }}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={16}
                size={1}
                color="var(--border)"
              />
              <CanvasEdgeLabels graph={graph} layout={layout} routes={routes} />
              <Panel position="top-left" className="m-3">
                <div
                  role="toolbar"
                  aria-label="画布操作"
                  className="flex items-center gap-0.5 rounded-lg border border-border bg-card p-1"
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => event.stopPropagation()}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-foreground"
                    aria-label="添加阶段"
                    onClick={() => addStage(selected)}
                  >
                    <PlusIcon className="size-3.5" aria-hidden="true" />
                    阶段
                  </Button>
                </div>
              </Panel>
              <Panel position="bottom-right" className="m-3">
                <CanvasZoomControls />
              </Panel>
            </ReactFlow>
          </div>
        </section>

        <aside
          aria-label="属性面板"
          className="w-full shrink-0 border-border bg-card lg:w-96 lg:overflow-y-auto lg:border-l"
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
              onDelete={() => requestDeleteStage(selected)}
            />
          ) : (
            <WorkflowSettingsPanel
              name={draft.name}
              description={draft.description}
              nameError={errors.name}
              onNameChange={(value) => {
                setDraft((current) => ({ ...current, name: value }))
                setErrors((current) => ({ ...current, name: undefined }))
              }}
              onDescriptionChange={(value) =>
                setDraft((current) => ({ ...current, description: value }))
              }
            />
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
