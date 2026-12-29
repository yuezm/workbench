import type { ReactElement } from 'react'
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'
import { cn } from '@workbench/client-ui-kit/cn'
import { Panel } from '@workbench/client-ui-kit/panel'
import { useTheme, type ThemePreference } from '@workbench/client-ui-kit/theme'

interface ThemeOption {
  value: ThemePreference
  label: string
  description: string
  Icon: typeof SunIcon
}

const OPTIONS: readonly ThemeOption[] = [
  { value: 'light', label: '亮色', description: '始终使用亮色主题', Icon: SunIcon },
  { value: 'dark', label: '暗色', description: '始终使用暗色主题', Icon: MoonIcon },
  { value: 'system', label: '跟随系统', description: '随系统明暗设置自动切换', Icon: MonitorIcon },
]

/** 外观设置：主题三档偏好，复用 ui-kit 的主题存储与跟随系统解析。 */
export function AppearanceSettings(): ReactElement {
  const { preference, setPreference } = useTheme()
  return (
    <Panel className="flex animate-rise flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-semibold text-foreground">主题</h3>
        <p className="text-xs text-muted-foreground">
          选择界面主题，切换立即生效并保存在当前浏览器。
        </p>
      </div>
      <div role="group" aria-label="主题" className="grid gap-2 sm:grid-cols-3">
        {OPTIONS.map(({ value, label, description, Icon }) => {
          const active = value === preference
          return (
            <button
              key={value}
              type="button"
              aria-label={label}
              aria-pressed={active}
              className={cn(
                'flex items-start gap-2.5 rounded-lg border px-3 py-3 text-left transition-colors duration-200 outline-none',
                'focus-visible:ring-[3px] focus-visible:ring-ring/50',
                active
                  ? 'border-primary/40 bg-accent text-accent-foreground'
                  : 'border-border bg-background/60 text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
              onClick={() => setPreference(value)}
            >
              <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 translate-y-px" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium">{label}</span>
                <span className="text-xs text-muted-foreground">{description}</span>
              </span>
            </button>
          )
        })}
      </div>
    </Panel>
  )
}
