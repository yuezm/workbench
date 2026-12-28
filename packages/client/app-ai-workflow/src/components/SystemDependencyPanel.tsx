import type { ReactElement } from 'react'
import { RefreshCwIcon } from 'lucide-react'
import type { SystemDependency, SystemDependencyStatus } from '@workbench/protocol/system-deps'
import { Button } from '@workbench/client-ui-primitives/button'
import { Badge, type BadgeTone } from '@workbench/client-ui-kit/badge'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Panel, badgeCls } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { DependencyIcon } from './icons'
import { useSystemDependencies } from './useSystemDependencies'

const DEPENDENCY_IDS = ['node', 'git'] as const

const STATUS: Record<SystemDependencyStatus, { label: string; tone: BadgeTone }> = {
  ok: { label: '可用', tone: 'success' },
  missing: { label: '未安装', tone: 'danger' },
  needs_login: { label: '未登录', tone: 'danger' },
}

function authLabel(source: NonNullable<SystemDependency['authSource']>): string {
  return source === 'gh' ? 'gh 登录' : source
}

export function SystemDependencyList({
  items,
}: {
  items: readonly SystemDependency[]
}): ReactElement {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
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
              <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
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
    <Panel className="flex animate-rise flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <DependencyIcon className="translate-y-px text-faint-foreground" />
        <h3 className="text-base font-semibold text-foreground">检测结果</h3>
        {items !== null && (
          <span className={badgeCls} aria-label={`可用 ${ready}/${items.length}`}>
            {ready}/{items.length}
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="ml-auto"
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

      <FormError message={error} onDismiss={clearError} />

      {items === null ? (
        <p className="rounded-xl border border-dashed border-border px-3 py-4 text-sm text-faint-foreground">
          {checking ? '正在检查…' : '暂无检查结果。'}
        </p>
      ) : (
        <SystemDependencyList items={items} />
      )}
    </Panel>
  )
}
