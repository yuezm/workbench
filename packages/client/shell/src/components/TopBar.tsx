import type { ReactElement } from 'react'
import type { AppPlugin } from '../types'
import { cn } from '@workbench/client-ui-kit/cn'
import { ThemeSwitcher } from '@workbench/client-ui-kit/theme-switcher'
import { useServerInfo } from '../server-info'

interface TopBarProps {
  apps: AppPlugin[]
  activeId: string
  onSelect: (id: string) => void
}

export function TopBar({ apps, activeId, onSelect }: TopBarProps): ReactElement {
  const info = useServerInfo()
  return (
    <header className="relative z-10 flex h-12 shrink-0 items-center gap-4 border-b border-border bg-sidebar px-4">
      <div className="flex shrink-0 items-center gap-2.5">
        <span className="grid size-7 place-items-center rounded-md bg-primary bg-linear-to-b from-highlight/25 to-transparent shadow-[inset_0_1px_0_rgb(255_255_255/20%)]">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="white" aria-hidden="true">
            <path d="M12 2c.6 4.8 3.2 7.4 8 8-4.8.6-7.4 3.2-8 8-.6-4.8-3.2-7.4-8-8 4.8-.6 7.4-3.2 8-8z" />
          </svg>
        </span>
        <span className="text-sm font-semibold text-foreground">Workbench</span>
      </div>

      <nav
        aria-label="应用导航"
        className="flex items-center gap-0.5 rounded-lg border border-border bg-background/60 p-0.5"
      >
        {apps.map((app) => {
          const active = app.id === activeId
          return (
            <button
              key={app.id}
              type="button"
              className={cn(
                'relative flex items-center gap-1.5 rounded-md px-2.5 py-1.5',
                'text-sm font-medium transition-[color,background-color,box-shadow] duration-200 outline-none',
                'focus-visible:ring-2 focus-visible:ring-ring/50',
                active
                  ? 'bg-card text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/6%)] ring-1 ring-border'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelect(app.id)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'transition-colors duration-200',
                  active ? 'text-brand' : 'text-faint-foreground',
                )}
              >
                <app.icon size={15} />
              </span>
              <span>{app.name}</span>
            </button>
          )
        })}
      </nav>

      <div className="ml-auto flex items-center gap-2">
        <ThemeSwitcher />
        {info === null ? null : (
          <span className="text-xs text-faint-foreground tabular-nums">v{info.version}</span>
        )}
      </div>
    </header>
  )
}
