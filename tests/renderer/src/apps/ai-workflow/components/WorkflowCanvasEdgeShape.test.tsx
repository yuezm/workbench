import { render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it } from 'vitest'
import { CanvasEdgeShape } from '@workbench/client-app-ai-workflow/components/WorkflowCanvasPage'
import type { CanvasEdge } from '@workbench/client-app-ai-workflow/model/canvas'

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

function edgeData(kind: CanvasEdge['kind']): EdgeShapeProps['data'] {
  return {
    edge: {
      id: 'edge-1',
      sourceKey: 'a',
      sourceIndex: 1,
      sourceName: '评审',
      guard: 'failed',
      targetKey: 'b',
      targetIndex: 0,
      targetName: '写代码',
      kind,
      label: '',
      dashed: false,
      explicit: true,
    },
  }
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
  it('回环连线画带抬升的弧线，不走向上折线', () => {
    const path = pathOf(
      edgeProps({
        id: 'loop-edge',
        sourceX: 100,
        sourceY: 10,
        targetX: 0,
        targetY: 10,
        data: edgeData('loop'),
      }),
    )
    expect(path.getAttribute('d')).toBe('M 100,10 C 150,-62 -50,-62 0,10')
  })

  it('普通连线走圆角平滑折线，沿用传入的描边样式', () => {
    const path = pathOf(
      edgeProps({
        id: 'plain-edge',
        style: { stroke: 'red', strokeWidth: 2 },
        data: edgeData('explicit'),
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
