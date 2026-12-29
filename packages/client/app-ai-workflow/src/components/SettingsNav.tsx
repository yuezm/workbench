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

const ICONS: Record<SettingsSection, IconComponent> = {
  general: GeneralIcon,
  appearance: AppearanceIcon,
  notifications: NotificationIcon,
  agents: AgentIcon,
  workflows: WorkflowIcon,
  schedules: ScheduleIcon,
  usage: UsageIcon,
  dependencies: DependencyIcon,
  service: ServiceIcon,
  connections: PluginIcon,
  harness: RuntimeIcon,
}

const NAV_GROUPS: readonly { label: string; sections: readonly SettingsSection[] }[] = [
  { label: '偏好', sections: ['general', 'appearance', 'notifications'] },
  { label: '运行', sections: ['agents', 'workflows', 'schedules', 'usage'] },
  { label: '集成与系统', sections: ['connections', 'harness', 'dependencies', 'service'] },
]

interface SettingsNavProps {
  value: SettingsTarget
  onChange: (target: SettingsTarget) => void
  /** 导航目录，默认使用设置唯一目录；分组子项可由页面按数据追加 */
  entries?: readonly (SettingsNavEntry & { id: SettingsSection })[]
}

type Entry = SettingsNavEntry & { id: SettingsSection }

/** 按分组切分导航项；组内保持目录原顺序，空组不渲染。 */
function groupEntries(entries: readonly Entry[]): readonly { label: string; items: Entry[] }[] {
  return NAV_GROUPS.map((group) => ({
    label: group.label,
    items: entries.filter((entry) => group.sections.includes(entry.id)),
  })).filter((group) => group.items.length > 0)
}

export function SettingsNav({
  value,
  onChange,
  entries = SETTINGS_NAV,
}: SettingsNavProps): ReactElement {
  const isActive = (section: SettingsSection, item?: string): boolean =>
    value.section === section && value.item === item

  const itemButton = (
    target: SettingsTarget,
    label: string,
    active = isActive(target.section, target.item),
  ): ReactElement => {
    const Icon = ICONS[target.section]
    return (
      <button
        key={target.item ?? target.section}
        type="button"
        aria-current={active ? 'page' : undefined}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors duration-200 outline-none',
          'focus-visible:ring-[3px] focus-visible:ring-ring/50',
          active
            ? 'bg-accent font-medium text-accent-foreground'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
        onClick={() => onChange(target)}
      >
        <Icon className="size-3.5 shrink-0 translate-y-px" />
        <span className="truncate">{label}</span>
      </button>
    )
  }

  const childButton = (
    section: SettingsSection,
    item: { id: string; label: string },
  ): ReactElement => {
    const target: SettingsTarget = { section, item: item.id }
    const active = isActive(section, item.id)
    return (
      <button
        key={item.id}
        type="button"
        aria-current={active ? 'page' : undefined}
        className={cn(
          'rounded-md px-2.5 py-1.5 text-left text-sm transition-colors duration-200 outline-none',
          'focus-visible:ring-[3px] focus-visible:ring-ring/50',
          active
            ? 'bg-accent font-medium text-accent-foreground'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
        onClick={() => onChange(target)}
      >
        <span className="block truncate">{item.label}</span>
      </button>
    )
  }

  return (
    <nav aria-label="设置栏目" className="flex flex-col gap-3">
      {groupEntries(entries).map((group) => (
        <div key={group.label} className="flex flex-col gap-0.5">
          <div className="px-2.5 pt-1 pb-1 text-xs font-medium text-muted-foreground">
            {group.label}
          </div>
          {group.items.map((entry) => {
            if (entry.kind === 'leaf') {
              return itemButton({ section: entry.id }, entry.label)
            }
            const childIds = entry.items?.map((item) => item.id) ?? []
            /** 子页不出现在侧栏时，父项自身标记为当前页 */
            const parentActive =
              value.section === entry.id &&
              (value.item === undefined || !childIds.includes(value.item))
            return (
              <div key={entry.id} className="flex flex-col gap-0.5">
                {itemButton({ section: entry.id }, entry.label, parentActive)}
                {entry.items !== undefined && entry.items.length > 0 && (
                  <div role="group" aria-label={entry.label} className="ml-6 flex flex-col gap-0.5">
                    {entry.items.map((item) => childButton(entry.id, item))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ))}
    </nav>
  )
}
