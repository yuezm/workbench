import type { ReactElement } from 'react'
import { cn } from '@workbench/client-ui-kit/cn'
import { SETTINGS_SECTION_LABELS, type SettingsSection } from '../model/route'
import {
  AgentIcon,
  DependencyIcon,
  PluginIcon,
  RuntimeIcon,
  ScheduleIcon,
  ServiceIcon,
  UsageIcon,
  WorkflowIcon,
} from './icons'

interface SettingsNavProps {
  value: SettingsSection
  onChange: (value: SettingsSection) => void
}

interface NavItem {
  value: SettingsSection
  Icon: (props: { className?: string }) => ReactElement
}

const ITEMS: NavItem[] = [
  { value: 'runtimes', Icon: RuntimeIcon },
  { value: 'agents', Icon: AgentIcon },
  { value: 'workflows', Icon: WorkflowIcon },
  { value: 'schedules', Icon: ScheduleIcon },
  { value: 'usage', Icon: UsageIcon },
  { value: 'plugins', Icon: PluginIcon },
  { value: 'dependencies', Icon: DependencyIcon },
  { value: 'service', Icon: ServiceIcon },
]

export function SettingsNav({ value, onChange }: SettingsNavProps): ReactElement {
  return (
    <nav aria-label="设置栏目" className="flex flex-col gap-1">
      {ITEMS.map((item) => {
        const active = item.value === value
        const Icon = item.Icon
        return (
          <button
            key={item.value}
            type="button"
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-2 text-left text-sm transition-colors duration-200 outline-none',
              'focus-visible:ring-2 focus-visible:ring-ring/60',
              active
                ? 'border-border bg-card text-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
            onClick={() => onChange(item.value)}
          >
            <span
              aria-hidden="true"
              className={cn(
                'grid size-6 shrink-0 place-items-center rounded-lg transition-colors duration-200',
                active ? 'text-foreground' : 'text-faint-foreground',
              )}
            >
              <Icon className="size-3 translate-y-px" />
            </span>
            <span className="font-medium">{SETTINGS_SECTION_LABELS[item.value]}</span>
          </button>
        )
      })}
    </nav>
  )
}
