import { useMemo, type ReactElement } from 'react'
import {
  BaseEdge,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ViewportPortal,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ArrowLeftIcon, PlusIcon } from 'lucide-react'
import type { StageExitGuard, WorkflowWithStages } from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'
import { Button } from '@workbench/client-ui-primitives/button'
import { Input } from '@workbench/client-ui-primitives/input'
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
  layoutCanvas,
  type CanvasEdge,
  type CanvasEntryKind,
  type CanvasGraph,
  type CanvasLayout,
} from '../model/canvas'

export interface WorkflowCanvasPageProps {
  workflowId: string | null
  workflow: WorkflowWithStages | null
  templateId?: string
  onBack: () => void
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
  const { stageName, index, entryKind, entryLabel, entryChip, builtin, guards, waits } = data
  return (
    <div
      role="group"
      aria-label={`阶段 ${stageName}，${CANVAS_ENTRY_LABEL[entryKind]}${builtin ? '，内置' : ''}`}
      data-stage-card=""
      data-stage-name={stageName}
      data-builtin={builtin ? 'true' : 'false'}
      className={cn(
        'relative flex w-full flex-col gap-2 rounded-xl border p-3 text-sm',
        builtin
          ? 'border-dashed border-border bg-muted text-muted-foreground'
          : 'border-border bg-card text-foreground shadow-xs',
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
                isConnectable={false}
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
        isConnectable={false}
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
        isConnectable={false}
        aria-label={`${data.label} 入口`}
        style={{ opacity: 0 }}
      />
    </div>
  )
}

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

const nodeTypes = { stage: StageCardNode, terminal: TerminalNode }
const edgeTypes = { canvas: CanvasEdgeShape }

const EDGE_STROKE = 'var(--muted-foreground)'
const EDGE_DEFAULT_STROKE = 'var(--faint-foreground)'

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
        const source = positions.get(edge.sourceKey)
        const target = edge.targetKey === null ? undefined : positions.get(edge.targetKey)
        if (source === undefined || target === undefined) return null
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
      draggable: false,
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
      },
    }
  })
  nodes.push({
    id: layout.terminal.key,
    type: 'terminal',
    position: layout.terminal.position,
    width: 168,
    draggable: false,
    selectable: false,
    connectable: false,
    focusable: false,
    data: { label: CANVAS_TERMINAL_LABEL },
  })
  return nodes
}

function buildEdges(graph: CanvasGraph): CanvasFlowEdge[] {
  return graph.edges.flatMap<CanvasFlowEdge>((edge) => {
    if (edge.targetKey === null) return []
    const color = edge.dashed ? EDGE_DEFAULT_STROKE : EDGE_STROKE
    return [
      {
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
      },
    ]
  })
}

/** 只读阶段画布：呈现阶段卡片、自动布局与出口可视化；编辑/保存/拖线留给后续票据。 */
export function WorkflowCanvasPage({
  workflowId,
  workflow,
  templateId,
  onBack,
}: WorkflowCanvasPageProps): ReactElement {
  const draft = useMemo(
    () => canvasDraftFor(workflowId === null ? null : workflow, templateId),
    [workflowId, workflow, templateId],
  )
  const layout = useMemo(() => layoutCanvas(draft.stages), [draft.stages])
  const graph = useMemo(() => buildCanvasGraph(draft.stages), [draft.stages])
  const nodes = useMemo(
    () => buildNodes(draft.stages, layout, graph),
    [draft.stages, layout, graph],
  )
  const edges = useMemo(() => buildEdges(graph), [graph])

  if (workflowId !== null && workflow === null) return <></>

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header
        role="toolbar"
        aria-label="画布工具条"
        className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-2.5"
      >
        <Button type="button" variant="quiet" size="sm" onClick={onBack} aria-label="返回工作流">
          <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
          返回工作流
        </Button>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Input
            aria-label="工作流名称"
            readOnly
            value={draft.name}
            placeholder="工作流名称"
            className="h-8 w-44 shrink-0 bg-card text-sm font-medium"
          />
          <Input
            aria-label="工作流描述"
            readOnly
            value={draft.description}
            placeholder="工作流描述"
            className="h-8 min-w-48 flex-1 basis-48 bg-card text-sm"
          />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" variant="secondary" size="sm">
            <PlusIcon className="size-3.5" aria-hidden="true" />
            添加阶段
          </Button>
          <Button type="button" variant="default" size="sm">
            保存
          </Button>
          <Button type="button" variant="quiet" size="sm">
            取消
          </Button>
        </div>
      </header>
      <section aria-label="阶段画布" className="relative min-h-0 flex-1 bg-background">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          minZoom={0.2}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          proOptions={{ hideAttribution: true }}
        >
          <CanvasEdgeLabels graph={graph} layout={layout} />
        </ReactFlow>
      </section>
    </div>
  )
}
