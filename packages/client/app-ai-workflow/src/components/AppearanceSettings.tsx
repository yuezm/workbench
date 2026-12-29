import type { ReactElement } from 'react'
import { cn } from '@workbench/client-ui-kit/cn'
import { useTheme, type ThemePreference } from '@workbench/client-ui-kit/theme'
import { SettingsGroup } from './SettingsGroup'

interface ThemeOption {
  value: ThemePreference
  label: string
}

const OPTIONS: readonly ThemeOption[] = [
  { value: 'light', label: '亮色' },
  { value: 'dark', label: '暗色' },
  { value: 'system', label: '跟随系统' },
]

/** 外观设置：主题三档偏好收在一行设置项里（左说明、右分段控件），复用 ui-kit 的主题存储与跟随系统解析。 */
export function AppearanceSettings(): ReactElement {
  const { preference, setPreference } = useTheme()
  return (
    <SettingsGroup title="主题">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground">颜色模式</span>
          <span className="text-xs text-muted-foreground">
            切换界面主题，立即生效并保存在当前浏览器。
          </span>
        </div>
        <div
          role="group"
          aria-label="主题"
          className="flex shrink-0 items-center gap-0.5 rounded-lg border border-border bg-background/60 p-0.5"
        >
          {OPTIONS.map(({ value, label }) => {
            const active = value === preference
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                className={cn(
                  'rounded-md px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition-[color,background-color,box-shadow] duration-200 outline-none',
                  'focus-visible:ring-2 focus-visible:ring-ring/50',
                  active
                    ? 'bg-card text-foreground ring-1 ring-border'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )}
                onClick={() => setPreference(value)}
              >
                {label}
              </button>
            )
          })}
        </div>
      </div>
    </SettingsGroup>
  )
}
