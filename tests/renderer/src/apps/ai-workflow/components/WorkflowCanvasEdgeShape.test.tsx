import { render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it } from 'vitest'
import { CanvasEdgeShape } from '@workbench/client-app-ai-workflow/components/WorkflowCanvasPage'

type EdgeShapeProps = ComponentProps<typeof CanvasEdgeShape>

function edgeProps(over: Partial<EdgeShapeProps> = {}): EdgeShapeProps {
  return {
    id: 'edge-1',
    sourceX: 200,
    sourceY: 40,
    targetX: 400,
    targetY: 120,
    sourcePosition: 'right',
    targetPosition: 'left',
    ...over,
  } as EdgeShapeProps
}

function edgeData(laneX: number | null): EdgeShapeProps['data'] {
  return { laneX }
}

function pathOf(props: EdgeShapeProps): SVGPathElement {
  const { container } = render(
    <svg>
      <CanvasEdgeShape {...props} />
    </svg>,
  )
  const path = container.querySelector<SVGPathElement>('.react-flow__edge-path')
  if (path === null) throw new Error('edge path not rendered')
  return path
}

describe('画布自定义连线', () => {
  it('绕行连线经右侧通道折线绕开中间卡片', () => {
    const path = pathOf(
      edgeProps({
        id: 'close-edge',
        sourceX: 112,
        sourceY: 272,
        targetX: 112,
        targetY: 640,
        sourcePosition: 'bottom' as EdgeShapeProps['sourcePosition'],
        targetPosition: 'top' as EdgeShapeProps['targetPosition'],
        data: edgeData(272),
      }),
    )
    expect(path.getAttribute('d')).toBe(
      'M 112,272 L 112,284 Q 112,296 124,296 L 260,296 Q 272,296 272,308 L 272,604 Q 272,616 260,616 L 124,616 Q 112,616 112,628 L 112,640',
    )
  })

  it('回环连线同样经右侧通道折返向上', () => {
    const path = pathOf(
      edgeProps({
        id: 'loop-edge',
        sourceX: 112,
        sourceY: 432,
        targetX: 112,
        targetY: 160,
        sourcePosition: 'bottom' as EdgeShapeProps['sourcePosition'],
        targetPosition: 'top' as EdgeShapeProps['targetPosition'],
        data: edgeData(286),
      }),
    )
    expect(path.getAttribute('d')).toBe(
      'M 112,432 L 112,444 Q 112,456 124,456 L 274,456 Q 286,456 286,444 L 286,148 Q 286,136 274,136 L 124,136 Q 112,136 112,148 L 112,160',
    )
  })

  it('直达连线走圆角平滑折线，沿用传入的描边样式', () => {
    const path = pathOf(
      edgeProps({
        id: 'plain-edge',
        style: { stroke: 'red', strokeWidth: 2 },
        data: edgeData(null),
      }),
    )
    expect(path.getAttribute('d')).toBe(
      'M200 40L 288,40Q 300,40 300,52L 300,108Q 300,120 312,120L400 120',
    )
    expect(path.getAttribute('style')).toContain('stroke: red')
  })

  it('缺少连线数据时按普通平滑折线兜底', () => {
    const path = pathOf(edgeProps({ id: 'bare-edge' }))
    expect(path.getAttribute('d')).toBe(
      'M200 40L 288,40Q 300,40 300,52L 300,108Q 300,120 312,120L400 120',
    )
  })
})
