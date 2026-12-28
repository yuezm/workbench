import type { ReactElement } from 'react'
import { cn } from '@workbench/client-ui-kit/cn'
import {
  SETTINGS_NAV,
  type SettingsNavEntry,
  type SettingsSection,
  type SettingsTarget,
} from '../model/route'
import {
  AgentIcon,
  AppearanceIcon,
  DependencyIcon,
  GeneralIcon,
  NotificationIcon,
  PluginIcon,
  RuntimeIcon,
  ScheduleIcon,
  ServiceIcon,
  UsageIcon,
  WorkflowIcon,
} from './icons'

interface IconComponent {
  (props: { className?: string }): ReactElement
}

const ICONS: Record<string, IconComponent> = {
  general: GeneralIcon,
  appearance: AppearanceIcon,
  notifications: NotificationIcon,
  agents: AgentIcon,
  workflows: WorkflowIcon,
  schedules: ScheduleIcon,
  usage: UsageIcon,
  plugins: PluginIcon,
  runtimes: RuntimeIcon,
  dependencies: DependencyIcon,
  service: ServiceIcon,
  connections: PluginIcon,
  harness: RuntimeIcon,
}

/** 未登记的栏目/分组复用插件图标，新增分组无需改导航渲染。 */
function iconFor(id: string): IconComponent {
  return ICONS[id] ?? PluginIcon
}

interface SettingsNavProps<S extends string = SettingsSection> {
  value: SettingsTarget<S>
  onChange: (target: SettingsTarget<S>) => void
  /** 导航目录，默认使用设置唯一目录；分组子项可由页面按数据追加 */
  entries?: readonly (SettingsNavEntry & { id: S })[]
}

export function SettingsNav<S extends string = SettingsSection>({
  value,
  onChange,
  entries = SETTINGS_NAV as unknown as readonly (SettingsNavEntry & { id: S })[],
}: SettingsNavProps<S>): ReactElement {
  const isActive = (section: S, item?: string): boolean =>
    value.section === section && value.item === item

  const itemButton = (target: SettingsTarget<S>, label: string): ReactElement => {
    const active = isActive(target.section, target.item)
    const Icon = iconFor(target.section)
    return (
      <button
        key={target.item ?? target.section}
        type="button"
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-2 text-left text-sm transition-colors duration-200 outline-none',
          'focus-visible:ring-2 focus-visible:ring-ring/60',
          active
            ? 'border-border bg-card text-foreground'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
        onClick={() => onChange(target)}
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
        <span className="font-medium">{label}</span>
      </button>
    )
  }

  const childButton = (section: S, item: { id: string; label: string }): ReactElement => {
    const target: SettingsTarget<S> = { section, item: item.id }
    const active = isActive(section, item.id)
    return (
      <button
        key={item.id}
        type="button"
        aria-current={active ? 'page' : undefined}
        className={cn(
          'rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors duration-200 outline-none',
          'focus-visible:ring-2 focus-visible:ring-ring/60',
          active
            ? 'bg-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
        onClick={() => onChange(target)}
      >
        {item.label}
      </button>
    )
  }

  return (
    <nav aria-label="设置栏目" className="flex flex-col gap-1">
      {entries.map((entry) => {
        if (entry.kind === 'leaf') {
          return itemButton({ section: entry.id }, entry.label)
        }
        return (
          <div key={entry.id} className="flex flex-col gap-1">
            {itemButton({ section: entry.id }, entry.label)}
            {entry.items !== undefined && entry.items.length > 0 && (
              <div
                role="group"
                aria-label={entry.label}
                className="ml-4 flex flex-col gap-1 border-l border-border pl-2"
              >
                {entry.items.map((item) => childButton(entry.id, item))}
              </div>
            )}
          </div>
        )
      })}
    </nav>
  )
}
