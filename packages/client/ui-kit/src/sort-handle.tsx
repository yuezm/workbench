import type { KeyboardEvent, ReactElement } from 'react'
import { GripVerticalIcon } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { cn } from './cn'

interface SortHandleProps {
  /** 写成「拖动排序：<对象名>」，让读屏知道拖动对象。 */
  label: string
  /** 到头时传 undefined；不拦截按键，也不阻断默认行为。 */
  onMoveUp?: () => void
  onMoveDown?: () => void
  className?: string
}

/**
 * 拖拽排序抓手（覆盖层组件，契约见 RULE-ui.md「覆盖层组件契约」）。
 *
 * 鼠标路径靠整行的 HTML5 拖拽（`useRowDrag`），这个图标只负责「看起来能拖」；
 * 键盘路径留在这里：原生拖拽不可键盘操作，所以抓手聚焦后按 ↑ / ↓ 挪一格——
 * 去掉了行内箭头按钮，排序的可操作性不能因此只剩鼠标。
 */
export function SortHandle({
  label,
  onMoveUp,
  onMoveDown,
  className,
}: SortHandleProps): ReactElement {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'ArrowUp' && onMoveUp) {
      event.preventDefault()
      onMoveUp()
      return
    }
    if (event.key === 'ArrowDown' && onMoveDown) {
      event.preventDefault()
      onMoveDown()
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          // 阶段列表在 <form> 里：抓手不能顺手提交表单
          type="button"
          aria-label={label}
          onKeyDown={onKeyDown}
          className={cn(
            'grid size-6 shrink-0 cursor-grab place-items-center rounded-md text-faint-foreground transition-colors duration-150 outline-none',
            'hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 active:cursor-grabbing',
            className,
          )}
        >
          <GripVerticalIcon className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent>拖动排序</TooltipContent>
    </Tooltip>
  )
}
