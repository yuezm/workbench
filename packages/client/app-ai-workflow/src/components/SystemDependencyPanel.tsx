import type { ReactElement } from 'react'
import { RefreshCwIcon } from 'lucide-react'
import type { SystemDependency } from '@workbench/protocol/system-deps'
import { Button } from '@workbench/client-ui-primitives/button'
import { Badge } from '@workbench/client-ui-kit/badge'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { badgeCls } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { DEPENDENCY_STATUS_META } from '../model/display'
import { DependencyIcon } from './icons'
import { SettingsGroup } from './SettingsGroup'
import { useSystemDependencies } from './useSystemDependencies'

const DEPENDENCY_IDS = ['node', 'git'] as const

function authLabel(source: NonNullable<SystemDependency['authSource']>): string {
  return source === 'gh' ? 'gh 登录' : source
}

export function SystemDependencyList({
  items,
  framed = true,
}: {
  items: readonly SystemDependency[]
  framed?: boolean
}): ReactElement {
  return (
    <ul
      className={cn(
        'divide-y divide-border/70 overflow-hidden',
        framed && 'rounded-xl border border-border',
      )}
    >
      {items.map((item) => (
        <li key={item.id} className="flex items-start gap-3 px-4 py-3">
          <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
            <DependencyIcon className="size-3.5" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-foreground">{item.label}</span>
              {item.version !== null && (
                <span className="text-xs text-faint-foreground">v{item.version}</span>
              )}
              <Badge tone={DEPENDENCY_STATUS_META[item.status].tone}>
                {DEPENDENCY_STATUS_META[item.status].label}
              </Badge>
            </div>
            <span className="text-xs text-muted-foreground">{item.purpose}</span>
            {item.path !== null && (
              <span className="truncate font-mono text-xs text-faint-foreground">{item.path}</span>
            )}
            {item.authSource !== null && (
              <span className="text-xs text-faint-foreground">
                凭据来源：{authLabel(item.authSource)}
              </span>
            )}
            {item.hint !== null && (
              <p className="rounded-lg border border-destructive/20 bg-destructive/[0.06] px-2.5 py-2 text-sm text-destructive">
                {item.hint}
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

/** 系统依赖体检：每次进页或点重新检查都现场探测，不进投影缓存。 */
export function SystemDependencyPanel(): ReactElement {
  const { items, checking, error, clearError, rescan } = useSystemDependencies(DEPENDENCY_IDS)

  const ready = items?.filter((item) => item.status === 'ok').length ?? 0

  return (
    <SettingsGroup
      title="检测结果"
      action={
        <div className="flex shrink-0 items-center gap-1.5">
          {items !== null && (
            <span className={badgeCls} aria-label={`可用 ${ready}/${items.length}`}>
              {ready}/{items.length}
            </span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={checking}
            aria-label={checking ? '检查中…' : '重新检查系统依赖'}
            onClick={rescan}
          >
            <RefreshCwIcon
              className={cn('size-3.5', checking && 'animate-spin')}
              aria-hidden="true"
            />
          </Button>
        </div>
      }
    >
      <FormError message={error} onDismiss={clearError} className="m-3" />

      {items === null ? (
        <p className="px-4 py-4 text-sm text-faint-foreground">
          {checking ? '正在检查…' : '暂无检查结果。'}
        </p>
      ) : (
        <SystemDependencyList items={items} framed={false} />
      )}
    </SettingsGroup>
  )
}
