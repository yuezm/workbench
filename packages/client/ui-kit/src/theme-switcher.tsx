import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from 'react'
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'
import { cn } from './cn'
import { useTheme, type ThemePreference } from './theme'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'

/**
 * 主题切换器：图标按钮 + hover 浮层。
 *
 * - 触发器图标跟随「当前偏好」（亮色 = 太阳 / 暗色 = 月亮 / 跟随系统 = 显示器）。
 * - 浮层向下弹出（挂在顶部栏右侧，向下不遮内容），三个图标按钮即选即用。
 * - 鼠标移出后延迟关闭（`CLOSE_DELAY_MS`），给「从触发器移到浮层」的途中留余量。
 * - 键盘可达：触发器是按钮（Enter / Space 开关），浮层内按钮可 Tab 到，Esc 关闭。
 * - 视觉走语义 token（`bg-card` / `border-input/60`），不用玻璃拟态（SPEC-ui-视觉与交互规范.md §6）。
 */

const OPTIONS: { value: ThemePreference; label: string; Icon: typeof SunIcon }[] = [
  { value: 'light', label: '亮色', Icon: SunIcon },
  { value: 'dark', label: '暗色', Icon: MoonIcon },
  { value: 'system', label: '跟随系统', Icon: MonitorIcon },
]

const ICON_BY_PREFERENCE: Record<ThemePreference, typeof SunIcon> = {
  light: SunIcon,
  dark: MoonIcon,
  system: MonitorIcon,
}

/** 触发器文案带「主题：」前缀，避免与浮层选项同名。 */
const TRIGGER_LABEL: Record<ThemePreference, string> = {
  light: '主题：亮色',
  dark: '主题：暗色',
  system: '主题：跟随系统',
}

/** 给从触发器移到浮层的指针留余量，避免途中误关。 */
const CLOSE_DELAY_MS = 150

export function ThemeSwitcher(): ReactElement {
  const { preference, setPreference } = useTheme()
  const [open, setOpen] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelId = useId()

  const cancelPendingClose = useCallback((): void => {
    if (closeTimer.current === null) return
    clearTimeout(closeTimer.current)
    closeTimer.current = null
  }, [])

  const scheduleClose = useCallback((): void => {
    cancelPendingClose()
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null
      setOpen(false)
    }, CLOSE_DELAY_MS)
  }, [cancelPendingClose])

  // 卸载时清掉挂起定时器，避免对已卸载组件 setState。
  useEffect(() => cancelPendingClose, [cancelPendingClose])

  // hover 打开的浮层焦点不一定在组件内，Esc 监听需挂在 document。
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      cancelPendingClose()
      setOpen(false)
      rootRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [cancelPendingClose, open])

  const openPanel = (): void => {
    cancelPendingClose()
    setOpen(true)
  }

  const choose = (next: ThemePreference): void => {
    cancelPendingClose()
    setPreference(next)
    setOpen(false)
  }

  const toggle = (): void => {
    cancelPendingClose()
    setOpen((current) => !current)
  }

  const TriggerIcon = ICON_BY_PREFERENCE[preference]

  return (
    <div ref={rootRef} className="relative" onMouseEnter={openPanel} onMouseLeave={scheduleClose}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={TRIGGER_LABEL[preference]}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={toggle}
      >
        <TriggerIcon />
      </Button>

      {open && (
        <div
          id={panelId}
          role="group"
          aria-label="主题"
          onMouseEnter={cancelPendingClose}
          className="absolute top-full right-0 z-50 mt-1 flex items-center gap-0.5 rounded-lg border border-input/60 bg-card p-1 shadow-lg"
        >
          {OPTIONS.map(({ value, label, Icon }) => {
            const selected = value === preference
            return (
              <Tooltip key={value}>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={label}
                    aria-pressed={selected}
                    className={cn(
                      selected
                        ? 'bg-accent text-foreground'
                        : 'text-muted-foreground hover:bg-accent',
                    )}
                    onClick={() => choose(value)}
                  >
                    <Icon />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      )}
    </div>
  )
}
