import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from 'react'
import { createPortal } from 'react-dom'
import { cn } from './cn'
import { Button, type ButtonProps } from '@workbench/client-ui-primitives/button'

export interface MenuItem {
  id: string
  label: string
  description?: string
  badge?: string
  ariaLabel?: string
  /** 禁用条目仍显示（解释为什么现在点不了），点击或回车不触发、不收起 */
  disabled?: boolean
  onSelect: () => void
}

export interface MenuSection {
  title?: string
  items: MenuItem[]
}

export interface MenuProps {
  label: string
  ariaLabel?: string
  icon?: ReactElement
  variant?: ButtonProps['variant']
  disabled?: boolean
  sections: MenuSection[]
}

interface PopupPosition {
  left: number
  top: number
  width: number
  maxHeight: number
}

/** 条目含说明，最小宽度避免文字折成两行。 */
const MIN_MENU_WIDTH = 280
/** 条目过多时只滚菜单本身，避免连带页面滚动。 */
const MAX_MENU_HEIGHT = 480
/** jsdom 无布局时按行数与内边距估算高度。 */
const ROW_HEIGHT = 56
const POPUP_PADDING = 16
const GAP = 8

function ChevronIcon({ open }: { open: boolean }): ReactElement {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('shrink-0 transition-transform duration-200', open && 'rotate-180')}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

function placeLeft(rect: DOMRect, width: number): number {
  return Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
}

/** 浮层用 fixed 定位，避免被父级 overflow 裁剪，并在上方空间不足时上翻。 */
export function Menu({
  label,
  ariaLabel,
  icon,
  variant = 'secondary',
  disabled = false,
  sections,
}: MenuProps): ReactElement {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [position, setPosition] = useState<PopupPosition | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  /** 缓存触发器矩形：Button 不转发 ref，浮层渲染后无法再取。 */
  const anchorRef = useRef<DOMRect | null>(null)
  const menuId = useId()

  const items = sections.flatMap((section) => section.items)
  const count = items.length
  const itemId = (index: number): string => `${menuId}-item-${index}`
  const firstIndex = count > 0 ? 0 : -1
  const lastIndex = count - 1
  const iconOnly = icon !== undefined

  const closeMenu = useCallback((): void => {
    setOpen(false)
    setPosition(null)
    setActiveIndex(-1)
  }, [])

  const reposition = useCallback((): void => {
    const rect = anchorRef.current as DOMRect
    const popup = popupRef.current as HTMLDivElement
    const spaceBelow = window.innerHeight - rect.bottom - GAP
    const spaceAbove = rect.top - GAP
    // jsdom 的 offsetHeight 为 0，按条目数估算高度。
    const measured = popup.offsetHeight
    const needed = measured > 0 ? measured : count * ROW_HEIGHT + POPUP_PADDING
    const flip = needed > spaceBelow && spaceAbove > spaceBelow
    const maxHeight = Math.max(60, Math.min(MAX_MENU_HEIGHT, flip ? spaceAbove : spaceBelow))
    const height = Math.min(needed, maxHeight)
    const width = Math.max(rect.width, MIN_MENU_WIDTH)
    setPosition({
      left: placeLeft(rect, width),
      top: flip ? rect.top - GAP - height : rect.bottom + GAP,
      width,
      maxHeight,
    })
  }, [count])

  const openMenu = useCallback((active: number, rect: DOMRect): void => {
    const width = Math.max(rect.width, MIN_MENU_WIDTH)
    anchorRef.current = rect
    setActiveIndex(active)
    setPosition({
      left: placeLeft(rect, width),
      top: rect.bottom + GAP,
      width,
      maxHeight: MAX_MENU_HEIGHT,
    })
    setOpen(true)
  }, [])

  const choose = (index: number): void => {
    const item = items[index] as MenuItem | undefined
    if (item === undefined || item.disabled === true) return
    closeMenu()
    item.onSelect()
  }

  /** 打开后 activeIndex 必在 [0,count-1]，可直接环绕；空列表无目标。 */
  const moveActive = (step: 1 | -1): void => {
    if (count === 0) return
    setActiveIndex((activeIndex + step + count) % count)
  }

  useLayoutEffect(() => {
    if (!open) return
    reposition()
  }, [open, count, reposition])

  useEffect(() => {
    if (!open || activeIndex < 0) return
    const el = document.getElementById(`${menuId}-item-${activeIndex}`)
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex, menuId, open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node
      if (rootRef.current?.contains(target) || popupRef.current?.contains(target)) return
      closeMenu()
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [closeMenu, open])

  // 视口变化或外部滚动会错位，直接收起；放行浮层内部滚动，否则选不到下方条目。
  useEffect(() => {
    if (!open) return
    const onResize = (): void => closeMenu()
    const onScroll = (event: Event): void => {
      const target = event.target as Node | null
      if (target instanceof Node && popupRef.current?.contains(target)) return
      closeMenu()
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [closeMenu, open])

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        if (!open) {
          openMenu(step > 0 ? firstIndex : lastIndex, event.currentTarget.getBoundingClientRect())
          return
        }
        moveActive(step)
        return
      }
      case 'Enter':
      case ' ':
      case 'Spacebar': {
        // 未打开时让按钮默认点击处理开关，这里只处理打开后的选中。
        if (!open) return
        event.preventDefault()
        choose(activeIndex)
        return
      }
      case 'Escape': {
        if (!open) return
        event.preventDefault()
        closeMenu()
        return
      }
      case 'Tab': {
        if (open) closeMenu()
        return
      }
      default:
    }
  }

  const groupStarts = sections.map((_, index) =>
    sections.slice(0, index).reduce((sum, section) => sum + section.items.length, 0),
  )

  const popup =
    open && position
      ? createPortal(
          <div
            ref={popupRef}
            id={menuId}
            role="menu"
            aria-label={ariaLabel ?? label}
            style={{
              position: 'fixed',
              left: position.left,
              top: position.top,
              width: position.width,
              maxHeight: position.maxHeight,
            }}
            className="z-50 animate-rise overflow-y-auto overscroll-contain rounded-lg border border-input/60 bg-card p-1 shadow-[0_24px_60px_-24px_rgb(0_0_0/90%)]"
          >
            {sections.map((section, sectionIndex) => (
              <div
                key={section.title ?? `section-${sectionIndex}`}
                role="group"
                aria-label={section.title}
              >
                {section.title !== undefined && (
                  <div className="px-2.5 pt-2 pb-1 text-xs text-faint-foreground">
                    {section.title}
                  </div>
                )}
                {section.items.map((item, offset) => {
                  const index = groupStarts[sectionIndex] + offset
                  return (
                    <div
                      key={item.id}
                      id={itemId(index)}
                      role="menuitem"
                      aria-label={item.ariaLabel}
                      aria-current={index === activeIndex ? true : undefined}
                      aria-disabled={item.disabled === true ? true : undefined}
                      // 阻止 mousedown 默认行为，避免点击选项时焦点离开触发器而中断键盘导航。
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => choose(index)}
                      className={cn(
                        'flex cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-2 transition-colors duration-150 aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                        index === activeIndex ? 'bg-accent' : 'hover:bg-accent',
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-foreground">
                          {item.label}
                        </span>
                        {item.badge !== undefined && (
                          <span className="shrink-0 rounded-sm bg-accent px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                            {item.badge}
                          </span>
                        )}
                      </span>
                      {item.description !== undefined && (
                        <span className="text-xs text-muted-foreground">{item.description}</span>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>,
          document.body,
        )
      : null

  return (
    <div ref={rootRef} className="inline-flex">
      <Button
        variant={variant}
        size={iconOnly ? 'icon-sm' : 'sm'}
        disabled={disabled}
        aria-label={ariaLabel ?? label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? itemId(activeIndex) : undefined}
        onClick={(event) => {
          if (open) {
            closeMenu()
            return
          }
          openMenu(firstIndex, event.currentTarget.getBoundingClientRect())
        }}
        onKeyDown={handleKeyDown}
      >
        {iconOnly ? (
          icon
        ) : (
          <>
            {label}
            <ChevronIcon open={open} />
          </>
        )}
      </Button>
      {popup}
    </div>
  )
}
