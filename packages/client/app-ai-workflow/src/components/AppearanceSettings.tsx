import type { ReactElement } from 'react'
import { CheckIcon, MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'
import { cn } from '@workbench/client-ui-kit/cn'
import { useTheme, type ThemePreference } from '@workbench/client-ui-kit/theme'
import { SettingsGroup } from './SettingsGroup'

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
    <SettingsGroup title="主题" description="选择界面主题，切换立即生效并保存在当前浏览器。">
      <div role="group" aria-label="主题" className="flex flex-col divide-y divide-border/70">
        {OPTIONS.map(({ value, label, description, Icon }) => {
          const active = value === preference
          return (
            <button
              key={value}
              type="button"
              aria-label={label}
              aria-pressed={active}
              className={cn(
                'flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-200 outline-none first:rounded-t-xl last:rounded-b-xl',
                'focus-visible:ring-[3px] focus-visible:ring-ring/50',
                active
                  ? 'bg-accent text-accent-foreground'
                  : 'text-foreground hover:bg-accent hover:text-accent-foreground',
              )}
              onClick={() => setPreference(value)}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  'size-4 shrink-0 translate-y-px',
                  active ? 'text-foreground' : 'text-muted-foreground',
                )}
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium">{label}</span>
                <span className="text-xs text-muted-foreground">{description}</span>
              </span>
              {active && (
                <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-foreground" />
              )}
            </button>
          )
        })}
      </div>
    </SettingsGroup>
  )
}
