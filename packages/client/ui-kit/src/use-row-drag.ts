import { useState, type DragEvent } from 'react'

/** 用 React 状态而非 dataTransfer 记录拖拽源；落点语义是把源移到目标下标，不是交换。 */
export interface RowDragProps {
  draggable: boolean
  onDragStart: () => void
  onDragEnd: () => void
  onDragOver: (event: DragEvent<HTMLElement>) => void
  onDragLeave: () => void
  onDrop: (event: DragEvent<HTMLElement>) => void
}

export interface RowDrag {
  draggingId: string | null
  overId: string | null
  rowProps: (id: string) => RowDragProps
}

/** 源与落点都存在且不同时调用一次；重排与重映射规则由调用方纯函数负责。 */
export function useRowDrag(commit: (from: string, to: string) => void): RowDrag {
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)

  const stop = (): void => {
    setDraggingId(null)
    setOverId(null)
  }

  return {
    draggingId,
    overId,
    rowProps: (id) => ({
      draggable: true,
      onDragStart: () => {
        setDraggingId(id)
        // 清掉上次拖拽的落点，否则新一轮按下时会有行莫名高亮。
        setOverId(null)
      },
      onDragEnd: stop,
      onDragOver: (event) => {
        // 无拖拽源或悬停自身时不 preventDefault：不产生 drop，也不画高亮。
        if (draggingId === null || draggingId === id) return
        event.preventDefault()
        setOverId(id)
      },
      onDragLeave: () => {
        // 仅离开当前落点时清除，避免行内子元素移动导致高亮抖动。
        setOverId((prev) => (prev === id ? null : prev))
      },
      onDrop: (event) => {
        event.preventDefault()
        const from = draggingId
        stop()
        if (from === null || from === id) return
        commit(from, id)
      },
    }),
  }
}
