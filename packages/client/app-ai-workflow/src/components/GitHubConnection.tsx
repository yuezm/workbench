import type { ReactElement } from 'react'
import { ChevronRightIcon, RefreshCwIcon } from 'lucide-react'
import type { SystemDependency, SystemDependencyStatus } from '@workbench/protocol/system-deps'
import { Button } from '@workbench/client-ui-primitives/button'
import { Badge, type BadgeTone } from '@workbench/client-ui-kit/badge'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Panel } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { DependencyIcon } from './icons'
import { SystemDependencyList } from './SystemDependencyPanel'
import { useSystemDependencies } from './useSystemDependencies'

export const GITHUB_DEPENDENCY_IDS = ['gh'] as const

const GITHUB_PURPOSE = '为 git:mr 自动创建 GitHub PR 提供凭据'

const STATUS: Record<SystemDependencyStatus, { label: string; tone: BadgeTone }> = {
  ok: { label: '可用', tone: 'success' },
  missing: { label: '未安装', tone: 'danger' },
  needs_login: { label: '未登录', tone: 'danger' },
}

function summaryOf(
  item: SystemDependency | null,
  checking: boolean,
  error: string | null,
): { label: string; tone: BadgeTone } {
  if (item !== null) return STATUS[item.status]
  if (error !== null) return { label: '检查失败', tone: 'danger' }
  if (checking) return { label: '检查中…', tone: 'neutral' }
  return { label: '未检测', tone: 'neutral' }
}

export function GitHubConnectionCard({
  item,
  checking,
  error,
  onOpen,
}: {
  item: SystemDependency | null
  checking: boolean
  error: string | null
  onOpen: () => void
}): ReactElement {
  const summary = summaryOf(item, checking, error)
  return (
    <button
      type="button"
      aria-label="打开连接 GitHub"
      className={cn(
        'flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-left transition-colors duration-200 outline-none',
        'hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60',
      )}
      onClick={onOpen}
    >
      <span
        aria-hidden="true"
        className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-muted-foreground"
      >
        <DependencyIcon className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-foreground">GitHub</span>
          <Badge tone={summary.tone}>{summary.label}</Badge>
          <span className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-faint-foreground">
            内置
          </span>
        </span>
        <span className="text-xs text-faint-foreground">{item?.purpose ?? GITHUB_PURPOSE}</span>
        <span className="text-xs text-faint-foreground">
          GitHub CLI{item !== null && item.version !== null ? ` · v${item.version}` : ''}
        </span>
      </span>
      <ChevronRightIcon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 translate-y-px text-faint-foreground"
      />
    </button>
  )
}

/** GitHub 连接子页：只读展示 GitHub CLI 现场探测结果，无启停/授权/config。 */
export function GitHubConnectionDetail(): ReactElement {
  const { items, checking, error, clearError, rescan } =
    useSystemDependencies(GITHUB_DEPENDENCY_IDS)
  const item = items?.find((entry) => entry.id === 'gh') ?? null

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h2 className="text-lg font-semibold text-foreground">GitHub</h2>
      </header>
      <Panel className="flex animate-rise flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <DependencyIcon className="translate-y-px text-faint-foreground" />
          <h3 className="text-base font-semibold text-foreground">连接状态</h3>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="ml-auto"
            disabled={checking}
            aria-label={checking ? '检查中…' : '重新检查 GitHub 连接'}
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
        ) : item === null ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-4 text-sm text-faint-foreground">
            未获取到 GitHub CLI 检测结果。
          </p>
        ) : (
          <SystemDependencyList items={[item]} />
        )}
      </Panel>
    </div>
  )
}
